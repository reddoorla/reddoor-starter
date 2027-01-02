// Tests C of docs/tasks/24-working-copy.md: the working copy against a server whose answers come late,
// out of order, twice or not at all. No browser.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createReader,
  createWriter,
  loadSchema,
  migrate,
  migrations,
  openDb,
  type ClientOptions,
  type DocumentDetail,
  type Who,
} from "@reddoorla/cms-core";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  Copy,
  DELAY,
  holds,
  PAGE_LINK_KEYS,
  QUIET,
  teller,
  WAITS,
  type Content,
  type Saving,
  type Wire,
} from "./copy.ts";
import { LINKS } from "../../core/src/writing/stored.ts";

const ERIN = "u-erin";
const nOf = (data: unknown) => (data as { n: number }).n;
const BOB = "u-bob";
type Body = {
  version?: number;
  base_revision?: number | null;
  release?: string;
  uid?: string | null;
  data: unknown;
  meta?: unknown;
};
const code = (name: string, document?: DocumentDetail, status?: number): Saving => ({
  kind: "refused",
  message: `Said: ${name}.`,
  code: name,
  ...(status !== undefined && { status }),
  ...(document && { document }),
});
const LOST: Saving = { kind: "failed" };
const OUT: Saving = { kind: "signedOut" };

/** What `documents.ts` of core does with a save, in memory. The last test holds it to the real one. */
class Server {
  live: { revision: number } & Content = { revision: 7, uid: "a", data: { n: 0 }, meta: {} };
  draft: ({ version: number } & Content) | null = null;
  last = 0;
  bodies: Body[] = [];
  /** Everything that was saved, in the order it was. */
  saves: unknown[] = [];
  /** The same saves, whole: the address and the notes as well. */
  stored: Content[] = [];
  /** How many there were at the last discard. */
  discarded = 0;
  gone: "published" | "discarded" = "discarded";
  refuses: (data: unknown) => boolean = () => false;

  get document(): DocumentDetail {
    const { live, draft } = structuredClone({ live: this.live, draft: this.draft });
    return { id: "p", title: "Page", live, draft } as unknown as DocumentDetail;
  }
  put(body: Body): Saving {
    this.bodies.push(body);
    const { version, base_revision: base } = body;
    if ((version === undefined) === (base === undefined)) return code("bad_body", undefined, 400);
    if (this.draft !== null) {
      if (version !== this.draft.version) return code("stale", this.document);
    } else if (version !== undefined || base !== this.live.revision) {
      return code(version === undefined ? "published" : this.gone, this.document);
    }
    if (this.draft === null && body.release !== "next-publish") {
      return code("bad_body", undefined, 400);
    }
    if (this.refuses(body.data)) return code("bad_shape", undefined, 400);
    const from = this.draft ?? this.live;
    const { data, uid = from.uid, meta = from.meta } = structuredClone(body);
    this.#store({ uid, data, meta });
    return { kind: "ok", value: this.document };
  }
  #store(content: Content): void {
    this.last += 1;
    this.draft = { ...content, version: this.last };
    this.saves.push(content.data);
    this.stored.push(content);
  }
  rival(data: unknown): void {
    this.#store({ ...(this.draft ?? this.live), data });
  }
  publish(): void {
    if (this.draft === null) return;
    const { uid, data, meta } = this.draft;
    this.live = { uid, data, meta, revision: this.live.revision + 1 };
    this.draft = null;
    this.gone = "published";
  }
  discard(): void {
    if (this.draft === null) return;
    this.draft = null;
    this.discarded = this.saves.length;
    this.gone = "discarded";
  }
}

interface Rig {
  server: Server;
  copy: Copy;
  /** The owner each save carried, in order. */
  persons: string[];
  /** The answers that were asked for and are not given yet, oldest first. */
  waiting: ((answer: Saving) => void)[];
  told: string[];
  asked: () => number;
}
/** A copy whose first saves get `fates` in turn, and then the server's own answers. `sent` is each text. */
function fated(fates: Saving[]) {
  const sent: number[] = [];
  const made = rig((body, server) => {
    sent.push(nOf(body.data));
    return fates.shift() ?? server.put(body);
  });
  return { ...made, sent };
}
/** A copy of the server's page. `answer` is what a save gets; left out, the test gives it by hand. */
function rig(answer?: (body: Body, server: Server) => Saving, me = ERIN): Rig {
  const server = new Server();
  const waiting: Rig["waiting"] = [];
  const told: string[] = [];
  let asked = 0;
  const persons: string[] = [];
  const wire: Wire = {
    put: (_, body, person) => {
      persons.push(person);
      return answer === undefined
        ? new Promise((resolve) => waiting.push(resolve))
        : Promise.resolve(answer(body as Body, server));
    },

    who: async () => {
      asked += 1;
      return { kind: "ok", value: { person: { id: me } } };
    },
  };
  const copy = Copy.of(server.document, me, wire, (one) =>
    told.push(one.notice?.kind ?? one.word),
  ) as Copy;
  return { server, copy, persons, waiting, told, asked: () => asked };
}
/** A wire that answers from `server` as the app's does, with the owner it was given. */
const wireFor = (server: Server): Wire => ({
  put: async (_, body) => server.put(body as Body),

  who: async () => ({ kind: "ok", value: { person: { id: ERIN } } }),
});
const type = (copy: Copy, n: number) => copy.change((page) => ({ ...page, data: { n } }));
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const saving = (body: Body, server: Server) => server.put(body);

// C9's table runs side by side on real timers: a fake clock set for one row would stop the others.
beforeEach(({ task }) => void (task.concurrent || vi.useFakeTimers()));
afterEach(({ task }) => void (task.concurrent || vi.useRealTimers()));

const schema = loadSchema({
  customTypes: [
    {
      ...{ id: "page", label: "Page", repeatable: true },
      json: {
        Main: {
          uid: { type: "UID" },
          title: { type: "Text" },
          old: { type: "Text" },
          text: { type: "StructuredText" },
          loud: { type: "Boolean", config: { default_value: true } },
          link: { type: "Link" },
          image: { type: "Image" },
          rows: { type: "Group", config: { fields: { note: { type: "Text" } } } },
          body: { type: "Slices", config: { choices: { quote: {} } } },
        },
      },
    },
  ],
  slices: [
    {
      id: "quote",
      variations: [
        { id: "default", primary: { said: { type: "Text" }, link: { type: "Link" } }, items: {} },
      ],
    },
  ],
});
const WHO: Who = { kind: "person", id: ERIN, role: "editor" };
const dirs: string[] = [];
const folder = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "cms-24-"));
  dirs.push(dir);
  return dir;
};
afterAll(() => Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))));

type Harness = {
  db: ReturnType<typeof openDb>;
  writer: ReturnType<typeof createWriter>;
  reader: ReturnType<typeof createReader>;
  make: (uid: string, release?: string) => Promise<string>;
  release: (id: string, status: string) => Promise<void>;
  publish: (id: string) => Promise<void>;
  options: ClientOptions;
};
type Row = {
  name: string;
  side: "before" | "after" | "check";
  status: number;
  code: string;
  copy?: "maybe" | "settles";
  /** The state the refusal needs. Returns the document the save is for. */
  ready: (h: Harness) => Promise<string>;
  /** What the save names, when not the page itself. */
  target?: string;
  /** Changes the body that is sent, whether copy.ts or the row sends it. */
  as?: (body: Record<string, unknown>) => Record<string, unknown>;
  /** The text sent, when not the one the rows share. */
  data?: unknown;
  /** A stale save, when it is not the version one. */
  stale?: (version: number) => Record<string, unknown>;
  /** What a stale save gives, when not `stale`. */
  staleCode?: string;
};
const TEXT = { title: "Two" };
const withAs = (row: Row, body: Record<string, unknown>) =>
  row.as === undefined ? body : row.as(body);
const harness = async (): Promise<Harness> => {
  const dir = await folder();
  const db = openDb({ url: `file:${join(dir, "cms.db")}` });
  await migrate(db, migrations);
  const options = {
    db,
    schema,
    publicOrigin: "https://www.example.com",
    imageKey: "test-image-key-0123456789abcdefghij",
    routes: [{ type: "page", path: "/:uid" }],
  } as unknown as ClientOptions;
  const writer = createWriter(options);
  const make = async (uid: string, release = "next-publish") => {
    const made = await writer.create({ type: "page", uid, release }, WHO);
    if ("refused" in made) throw new Error(made.refused.message);
    return made.document.id;
  };
  const release = async (id: string, status: string) => {
    await db.client.execute({
      sql: "insert into releases (id, name, status, created_at) values (?, ?, ?, ?)",
      args: [id, id, status, "2026-12-31T00:00:00.000Z"],
    });
  };
  // As the server publishes: the draft becomes the live revision, and there is no draft.
  const publish = async (id: string) => {
    await db.client.execute({
      sql: "insert into revisions (document_id, data, meta, uid, reason, author, created_at) select document_id, data, meta, uid, 'publish', updated_by, updated_at from drafts where document_id = ?",
      args: [id],
    });
    await db.client.execute({
      sql: "update documents set published_revision = last_insert_rowid() where id = ?",
      args: [id],
    });
    await db.client.execute({ sql: "delete from drafts where document_id = ?", args: [id] });
  };
  return { db, writer, reader: createReader(options), make, release, publish, options };
};
// What a save of the document carries: its draft's version, or a first save from what is live.
const bodyOf = (doc: DocumentDetail, right: boolean, data: unknown) => {
  const { draft, live } = doc;
  if (draft === null)
    return { base_revision: right ? (live?.revision ?? null) : 999, release: "next-publish", data };
  return { version: right ? draft.version : draft.version + 100, data };
};
const answerOf = (a: Awaited<ReturnType<ReturnType<typeof createWriter>["save"]>>): Saving =>
  "document" in a
    ? { kind: "ok", value: a.document }
    : ({ kind: "refused", ...a.refused } as Saving);

describe("C1 a save", () => {
  it("goes within a second of a change, with the newest of them, and the first names where it goes", async () => {
    const { server, copy } = rig(saving);
    expect([copy.word, copy.unsaved]).toStrictEqual(["", false]);
    for (const n of [1, 2, 3]) {
      type(copy, n);
      await after(200);
    }
    expect([copy.word, server.bodies.length]).toStrictEqual(["Saving", 0]);
    await after(DELAY - 600);
    expect(server.bodies).toStrictEqual([
      { base_revision: 7, release: "next-publish", data: { n: 3 } },
    ]);
    expect([copy.word, copy.unsaved, copy.document.draft?.version]).toStrictEqual([
      "Saved",
      false,
      1,
    ]);
    copy.change((page) => ({ ...page, uid: "b", meta: { x: { decorative: true } } }));
    await after(DELAY);
    type(copy, 4);
    await after(DELAY);
    expect(server.bodies.slice(1)).toStrictEqual([
      { version: 1, uid: "b", data: { n: 3 }, meta: { x: { decorative: true } } },
      { version: 2, data: { n: 4 } },
    ]);
    expect(vi.getTimerCount()).toBe(0);
    expect(DELAY).toBeLessThan(1000);
  });

  it("is no copy for a page with neither a live nor a draft version (Copy.of gives undefined)", async () => {
    const server = new Server();
    const document = { ...server.document, live: null, draft: null };
    const wire = {} as Wire;
    expect(Copy.of(document, ERIN, wire, () => undefined)).toBeUndefined();
  });

  it("goes while the typing goes on, and each change is sent within a second of it", async () => {
    const { server, copy } = rig(saving);
    for (let n = 1; n <= 50; n += 1) {
      type(copy, n);
      await after(100);
    }
    await after(DELAY);
    // 5 seconds and the last one.
    expect(server.saves).toHaveLength(8);
    expect(server.saves.at(-1)).toStrictEqual({ n: 50 });
  });

  it("is one at a time; what was typed meanwhile goes at the answer, in time", async () => {
    const { server, copy, waiting } = rig();
    type(copy, 1);
    await after(DELAY);
    type(copy, 2);
    await after(5_000);
    expect(waiting).toHaveLength(1);
    const first = server.put({ base_revision: 7, release: "next-publish", data: { n: 1 } });
    waiting.shift()?.(first);
    await after(0);
    // Two is five seconds old: at once. And the answer, which holds one, did not take its place.
    expect([waiting.length, copy.word, copy.page.data]).toStrictEqual([1, "Saving", { n: 2 }]);
    const quick = rig();
    type(quick.copy, 1);
    await after(DELAY);
    type(quick.copy, 2);
    quick.waiting.shift()?.(first);
    await after(DELAY - 1);
    expect(quick.waiting).toHaveLength(0);
    await after(1);
    expect(quick.waiting).toHaveLength(1);
  });

  it("is not made for no change, nor for one taken back before it went", async () => {
    const { server, copy, told } = rig(saving);
    const before = copy.page;
    copy.change((page) => page);
    expect(told).toStrictEqual([]);
    type(copy, 1);
    expect(copy.word).toBe("Saving");
    copy.change(() => before);
    expect(copy.word).toBe("");
    await after(DELAY);
    expect([server.bodies.length, vi.getTimerCount(), copy.word]).toStrictEqual([0, 0, ""]);
  });

  it("is made for a change taken back while it was on its way", async () => {
    const { server, copy, waiting } = rig();
    const before = copy.page;
    type(copy, 1);
    await after(DELAY);
    copy.change(() => before);
    expect([copy.unsaved, copy.word]).toStrictEqual([true, "Saving"]);
    waiting.shift()?.(server.put({ base_revision: 7, release: "next-publish", data: { n: 1 } }));
    await after(0);
    expect(copy.word).toBe("Saving");
    await after(DELAY);
    expect(waiting).toHaveLength(1);
  });

  it("leaves the page as it was when the change throws", () => {
    const { copy, told } = rig(saving);
    const before = copy.page;
    expect(() =>
      copy.change(() => {
        throw new Error("x");
      }),
    ).toThrow("x");
    expect([copy.page === before, told, vi.getTimerCount()]).toStrictEqual([true, [], 0]);
  });

  it("goes at once when asked, and once", async () => {
    const { server, copy } = rig(saving);
    copy.now();
    expect(vi.getTimerCount()).toBe(0);
    type(copy, 1);
    copy.now();
    copy.now();
    await after(0);
    expect(server.saves).toStrictEqual([{ n: 1 }]);
    copy.now();
    await after(DELAY);
    expect(server.bodies).toHaveLength(1);
  });
  it("now() sends in the same turn: not by a timer, which does not run while the browser asks", () => {
    const { copy, waiting } = rig();
    type(copy, 1);
    copy.now();
    expect(waiting).toHaveLength(1);
  });
  it("every caller that sends carries the owner: the first try, the next after an answer, and Try now", async () => {
    const { copy, persons } = rig(saving);
    type(copy, 1);
    await after(DELAY);
    type(copy, 2);
    await after(DELAY);
    type(copy, 3);
    copy.now();
    await after(0);
    expect(persons).toStrictEqual([ERIN, ERIN, ERIN]);
  });
});

describe("C2 a save that failed", () => {
  it("goes again after 2, 4, 8, 16 and 30 seconds, and then every 30, as the same save", async () => {
    let isDown = true;
    const { server, copy, asked, persons } = rig((body, one) => {
      if (!isDown) return one.put(body);
      one.bodies.push(body);
      return LOST;
    });
    type(copy, 1);
    await after(DELAY);
    expect(copy.notice).toStrictEqual({ kind: "failed", words: "Not saved yet. Trying again." });
    const at: number[] = [];
    let seen = server.bodies.length;
    for (let second = 1; second <= 120; second += 1) {
      // Typing on does not make it try more often.
      type(copy, second + 1);
      await after(1000);
      if (server.bodies.length > seen) at.push(second);
      seen = server.bodies.length;
      expect([copy.word, copy.notice?.kind]).toStrictEqual(["", "failed"]);
    }
    expect(at).toStrictEqual([2, 6, 14, 30, 60, 90, 120]);
    expect(new Set(server.bodies.map(({ data }) => JSON.stringify(data))).size).toBe(1);
    // Nothing asks who is signed in before a try: each one carries its owner, and the server refuses another's.
    expect(asked()).toBe(0);
    expect(new Set(persons)).toStrictEqual(new Set([ERIN]));
    isDown = false;
    copy.now();
    await after(DELAY);
    expect(server.saves).toStrictEqual([{ n: 1 }, { n: 121 }]);
    expect([copy.word, copy.notice]).toStrictEqual(["Saved", undefined]);
    expect(WAITS).toHaveLength(5);
  });

  it("begins with the short wait again after one that did not fail", async () => {
    const fates = [LOST, LOST, undefined, LOST];
    const { server, copy } = rig((body, one) => fates.shift() ?? one.put(body));
    type(copy, 1);
    await after(DELAY + 2_000 + 4_000);
    expect(copy.word).toBe("Saved");
    type(copy, 2);
    await after(DELAY + 2_000);
    expect([copy.word, server.saves]).toStrictEqual(["Saved", [{ n: 1 }, { n: 2 }]]);
  });

  it("and was made all the same is known by what it holds, and the page goes on from it", async () => {
    let isLost = true;
    const { server, copy } = rig((body, one) => {
      const answer = one.put(body);
      if (!isLost) return answer;
      isLost = false;
      return LOST;
    });
    type(copy, 1);
    await after(DELAY);
    type(copy, 2);
    await after(2_000 + DELAY);
    expect(server.saves).toStrictEqual([{ n: 1 }, { n: 2 }]);
    expect(server.bodies.map(({ version }) => version)).toStrictEqual([undefined, undefined, 1]);
    expect([copy.word, copy.notice]).toStrictEqual(["Saved", undefined]);
  });

  it("and was made and then published, starts the next version", async () => {
    let isLost = true;
    const { server, copy } = rig((body, one) => {
      const answer = one.put(body);
      if (!isLost) return answer;
      isLost = false;
      one.publish();
      return LOST;
    });
    type(copy, 1);
    await after(DELAY + 2_000);
    expect([copy.word, copy.notice?.kind]).toStrictEqual(["Saved", "published"]);
    type(copy, 2);
    await after(DELAY);
    expect(server.bodies.at(-1)).toStrictEqual({
      base_revision: 8,
      release: "next-publish",
      data: { n: 2 },
    });
    expect(server.draft?.version).toBe(2);
  });
  it.each([-3_600_000, 86_400_000])(
    "the clock moved by %i ms while a save is out: the next one still goes",
    async (moved) => {
      const { server, copy, waiting } = rig();
      type(copy, 1);
      await after(DELAY);
      type(copy, 2);
      vi.setSystemTime(Date.now() + moved);
      waiting.shift()?.(server.put({ base_revision: 7, release: "next-publish", data: { n: 1 } }));
      await after(DELAY);
      // The next one is out, waiting: it was not put off by the clock.
      expect(waiting).toHaveLength(1);
    },
  );

  it("a try that may have landed, refused by the next with its change undone: it is not called saved", async () => {
    let turn = 0;
    const { server, copy } = rig((body, one) => {
      turn += 1;
      if (turn === 1) {
        one.put(body);
        return LOST;
      }
      return code("archived");
    });
    const before = copy.page;
    type(copy, 1);
    await after(DELAY + 2_100);
    copy.change(() => before);
    await after(5_000);
    expect([server.draft?.data, copy.unsaved]).toStrictEqual([{ n: 1 }, true]);
  });

  it("tried for ever: still after an hour", async () => {
    const { copy, sent } = fated(Array.from({ length: 1000 }, () => LOST));
    type(copy, 1);
    await after(3_600_000);
    const then = sent.length;
    await after(30_000);
    expect(sent).toHaveLength(then + 1);
  });
});

describe("C3 a page that somebody else changed", () => {
  const moves: [string, (server: Server) => void][] = [
    ["saved", (server) => server.rival({ n: "theirs" })],
    [
      "saved and published",
      (server) => {
        server.rival({ n: "theirs" });
        server.publish();
      },
    ],
    ["discarded", (server) => server.discard()],
    [
      "taken down",
      (server) => {
        server.publish();
        Object.assign(server, { live: null });
        vi.spyOn(server, "put").mockReturnValue(code("published", server.document));
      },
    ],
  ];
  it.each(moves)("%s: nothing is sent over it, and what was typed stays", async (_, move) => {
    const { server, copy } = rig(saving);
    type(copy, 1);
    await after(DELAY);
    move(server);
    const { saves, live, draft } = structuredClone({
      ...{ saves: server.saves, live: server.live, draft: server.draft },
    });
    type(copy, 2);
    await after(DELAY);
    expect(copy.notice?.kind).toBe("moved");
    expect(copy.notice?.words).toMatch(/^Said: \w+\. What you typed since isn't saved\. Copy/);
    const sent = server.bodies.length;
    type(copy, 3);
    copy.now();
    copy.signedIn(ERIN);
    await after(600_000);
    expect(server.bodies).toHaveLength(sent);
    expect({ saves: server.saves, live: server.live, draft: server.draft }).toStrictEqual({
      ...{ saves, live, draft },
    });
    expect([copy.word, copy.unsaved, copy.page.data]).toStrictEqual(["", true, { n: 3 }]);
  });

  it("published as it was: the next version, and it is said until the page is left", async () => {
    const { server, copy } = rig(saving);
    type(copy, 1);
    await after(DELAY);
    server.publish();
    type(copy, 2);
    await after(DELAY);
    expect(copy.word).toBe("Saving");
    await after(DELAY);
    const words = "This page was just published. You are now editing the next version.";
    expect([copy.word, copy.notice]).toStrictEqual(["Saved", { kind: "published", words }]);
    expect(server.draft).toMatchObject({ data: { n: 2 } });
    expect(server.live).toMatchObject({ data: { n: 1 }, revision: 8 });
    type(copy, 3);
    await after(DELAY);
    expect([copy.word, copy.notice?.kind]).toStrictEqual(["Saved", "published"]);
  });

  it("saved as it was, in another version: it goes on", async () => {
    const { server, copy } = rig(saving);
    type(copy, 1);
    await after(DELAY);
    server.rival({ n: 1 });
    type(copy, 2);
    await after(2 * DELAY);
    expect([copy.word, copy.notice, server.draft?.data]).toStrictEqual([
      "Saved",
      undefined,
      { n: 2 },
    ]);
  });
  it("a link's new text, with the page published meanwhile, is on the server when it says Saved", async () => {
    const link = { link_type: "Document", id: "x" };
    const server = new Server();
    server.live = { revision: 7, uid: "a", data: { l: link }, meta: {} };
    const copy = Copy.of(server.document, ERIN, wireFor(server), () => undefined) as Copy;
    server.rival({ l: link });
    server.publish();
    copy.change((page) => ({ ...page, data: { l: { ...link, text: "Read more" } } }));
    await after(60_000);
    expect([copy.word, (server.draft ?? server.live).data]).toStrictEqual([
      "Saved",
      { l: { ...link, text: "Read more" } },
    ]);
  });

  it("somebody else took a link's text away: it is not written over without a word", async () => {
    const link = { link_type: "Document", id: "x" };
    const server = new Server();
    server.live = {
      revision: 7,
      uid: "a",
      data: { t: "a", l: { ...link, text: "Old" } },
      meta: {},
    };
    const copy = Copy.of(server.document, ERIN, wireFor(server), () => undefined) as Copy;
    server.rival({ t: "a", l: link });
    copy.change((page) => ({ ...page, data: { ...(page.data as object), t: "b" } }));
    await after(60_000);
    expect([copy.notice?.kind, server.draft?.data]).toStrictEqual(["moved", { t: "a", l: link }]);
  });

  it("discarded where the draft was what is live: it goes on, and nothing was published", async () => {
    const { server, copy } = rig(saving);
    type(copy, 1);
    await after(DELAY);
    type(copy, 0);
    await after(DELAY);
    server.discard();
    type(copy, 2);
    await after(2 * DELAY);
    expect([copy.word, copy.notice, server.draft?.data]).toStrictEqual([
      "Saved",
      undefined,
      { n: 2 },
    ]);
  });
});

describe("C4 a save that is refused", () => {
  it("says why, and goes again with the next change or when asked, not by itself", async () => {
    let refuse = true;
    const { server, copy } = rig((body, one) => (refuse ? code("bad_shape") : one.put(body)));
    type(copy, 1);
    await after(DELAY);
    expect(copy.notice).toStrictEqual({
      kind: "refused",
      words: "Said: bad_shape. What you typed isn't saved yet.",
    });
    await after(600_000);
    expect([copy.word, copy.unsaved, vi.getTimerCount()]).toStrictEqual(["", true, 0]);
    type(copy, 2);
    // Until an answer comes the words stay.
    expect([copy.word, copy.notice?.kind]).toStrictEqual(["", "refused"]);
    await after(DELAY);
    refuse = false;
    copy.now();
    await after(0);
    expect([copy.word, copy.notice, server.saves]).toStrictEqual(["Saved", undefined, [{ n: 2 }]]);
  });
  it("and the change taken back: all is saved", async () => {
    const { copy } = rig(() => code("bad_shape"));
    const before = copy.page;
    type(copy, 1);
    await after(DELAY);
    copy.change(() => before);
    await after(DELAY);
    expect([copy.notice, copy.unsaved, vi.getTimerCount()]).toStrictEqual([undefined, false, 0]);
  });
  it("what was typed while it was on its way goes by itself", async () => {
    const { server, copy, waiting } = rig();
    type(copy, 1);
    await after(DELAY);
    type(copy, 2);
    waiting.shift()?.(code("bad_shape"));
    await after(DELAY);
    expect(waiting).toHaveLength(1);
    waiting.shift()?.(server.put({ base_revision: 7, release: "next-publish", data: { n: 2 } }));
    await after(0);
    expect([copy.word, copy.notice]).toStrictEqual(["Saved", undefined]);
  });
  it.each(["archived", "address_taken", "release_scheduled", "not_found"])(
    "as %s",
    async (name) => {
      const { copy } = rig(() => code(name));
      type(copy, 1);
      await after(DELAY);
      expect(copy.notice?.kind).toBe("refused");
    },
  );
  it("refused, and minutes later Try now: it goes under its owner, and nobody is asked first", async () => {
    const { copy, persons, asked } = rig(() => code("bad_shape"));
    type(copy, 1);
    await after(600_000);
    copy.now();
    await after(10);
    expect([asked(), persons]).toStrictEqual([0, [ERIN, ERIN]]);
  });

  it.each([400, 413])(
    "lost, then refused %i for the content at the next try, then typed: the newest goes and lands",
    async (status) => {
      let turn = 0;
      const sent: number[] = [];
      const { server, copy } = rig((body, one) => {
        turn += 1;
        sent.push(nOf(body.data));
        if (turn === 1) return LOST;
        if (turn === 2) return code("too_big", undefined, status);
        return one.put(body);
      });
      type(copy, 1);
      await after(DELAY + WAITS[0]);
      // Refused for what it says, so it is not there: the line says so, and nothing sends it by itself.
      expect([copy.notice?.kind, sent]).toStrictEqual(["refused", [1, 1]]);
      await after(600_000);
      expect([sent, vi.getTimerCount()]).toStrictEqual([[1, 1], 0]);
      type(copy, 2);
      await after(DELAY);
      expect([copy.word, copy.notice, server.saves]).toStrictEqual([
        "Saved",
        undefined,
        [{ n: 2 }],
      ]);
      expect(sent).toStrictEqual([1, 1, 2]);
    },
  );

  it("lost, then refused for something else at the next try, then typed: the first text goes first", async () => {
    let turn = 0;
    const sent: number[] = [];
    const { server, copy, asked } = rig((body, one) => {
      turn += 1;
      sent.push(nOf(body.data));
      if (turn === 1) return LOST;
      if (turn === 2) return code("not_allowed", undefined, 403);
      return one.put(body);
    });
    type(copy, 1);
    await after(DELAY + WAITS[0]);
    expect([copy.notice?.kind, sent]).toStrictEqual(["refused", [1, 1]]);
    type(copy, 2);
    await after(600_000);
    // Maybe there: the first text waits for the next try, and the newest is not passed over for it.
    expect(sent).toStrictEqual([1, 1]);
    copy.now();
    copy.signedIn(ERIN);
    await after(WAITS[0] + DELAY);
    expect(asked()).toBe(1);
    expect(sent).toStrictEqual([1, 1, 1, 2]);
    expect([copy.word, copy.notice, server.saves]).toStrictEqual([
      "Saved",
      undefined,
      [{ n: 1 }, { n: 2 }],
    ]);
  });

  it("taken back after a refusal: it is told nothing", async () => {
    const { copy, told } = rig(() => code("bad_shape"));
    const before = copy.page;
    type(copy, 1);
    await after(DELAY);
    copy.change(() => before);
    await after(DELAY);
    expect(told.at(-1)).toBe("");
  });

  it("stopped by another's text, and taken back: no Saved beside the line", async () => {
    const { server, copy } = rig((body, one) => one.put(body));
    type(copy, 1);
    await after(DELAY);
    const before = copy.page;
    server.rival({ n: "theirs" });
    type(copy, 2);
    await after(DELAY);
    copy.change(() => before);
    await after(DELAY);
    expect([copy.notice?.kind, copy.word]).toStrictEqual(["moved", ""]);
  });

  it("no answer, then address_taken: the corrected address is sent", async () => {
    vi.useRealTimers();
    const h = await harness();
    try {
      await h.make("taken");
      const id = await h.make("mine");
      const page = (await h.reader.get(id)) as DocumentDetail;
      const uids: unknown[] = [];
      let tries = 0;
      // As the app: who is there is answered, and then the copy is told.
      const wire: Wire = {
        who: async () => {
          queueMicrotask(() => copy.signedIn(ERIN));
          return { kind: "ok", value: { person: { id: ERIN } } };
        },
        put: async (_, body) => {
          uids.push((body as { uid?: string }).uid);
          tries += 1;
          if (tries === 1) return LOST; // never arrived
          return answerOf(await h.writer.save(id, body as Record<string, unknown>, WHO));
        },
      };
      const copy = Copy.of(page, ERIN, wire, () => undefined) as Copy;
      copy.change((p) => ({ ...p, uid: "taken" }));
      await vi.waitFor(() => expect(copy.notice?.kind).toBe("refused"), 5_000);
      copy.change((p) => ({ ...p, uid: "free", data: { title: "An hour of work" } }));
      for (let i = 0; i < 3; i += 1) {
        copy.now();
        await new Promise((r) => setTimeout(r, 2_300));
      }
      expect([uids.at(-1), copy.unsaved]).toStrictEqual(["free", false]);
    } finally {
      await h.db.close();
    }
  }, 30_000);

  it("control: the same with no lost answer is saved", async () => {
    vi.useRealTimers();
    const h = await harness();
    try {
      await h.make("taken");
      const id = await h.make("mine");
      const copy = Copy.of(
        (await h.reader.get(id)) as DocumentDetail,
        ERIN,
        {
          who: async () => ({ kind: "ok", value: { person: { id: ERIN } } }),
          put: async (_, body) =>
            answerOf(await h.writer.save(id, body as Record<string, unknown>, WHO)),
        },
        () => undefined,
      ) as Copy;
      copy.change((p) => ({ ...p, uid: "taken" }));
      await vi.waitFor(() => expect(copy.notice?.kind).toBe("refused"), 5_000);
      copy.change((p) => ({ ...p, uid: "free" }));
      await vi.waitFor(() => expect(copy.unsaved).toBe(false), 5_000);
    } finally {
      await h.db.close();
    }
  }, 30_000);

  it("gap 7: a text that landed, resent once its field is gone, is `stale`, never 400", async () => {
    vi.useRealTimers();
    const h = await harness();
    try {
      const id = await h.make("mine");
      const body = { version: 1, data: { title: "t", old: "x" } };
      expect("document" in (await h.writer.save(id, body, WHO))).toBe(true);
      // The same save, once the schema no longer has the field and the title is a number.
      const later = loadSchema({
        customTypes: [
          {
            id: "page",
            label: "Page",
            repeatable: true,
            json: { Main: { uid: { type: "UID" }, title: { type: "Number" } } },
          },
        ],
        slices: [],
      });
      const again = await createWriter({ ...h.options, schema: later }).save(id, body, WHO);
      expect("refused" in again && again.refused.code).toBe("stale");
    } finally {
      await h.db.close();
    }
  }, 30_000);
});

describe("C5 who is signed in", () => {
  it("signed out, it waits for the one who typed, and then goes", async () => {
    const fates = [OUT, OUT];
    const { server, copy, asked } = rig((body, one) => fates.shift() ?? one.put(body));
    type(copy, 1);
    await after(DELAY);
    const words = "What you typed isn't saved yet. Sign in again, and it will be.";
    expect(copy.notice).toStrictEqual({ kind: "signedOut", words });
    expect(asked()).toBe(1);
    type(copy, 2);
    // Try now asks who is there, and sends nothing until it is known.
    copy.now();
    await after(600_000);
    expect(server.bodies).toHaveLength(0);
    expect(copy.signedIn(ERIN)).toBe(false);
    // The server says no once more: no loop, a wait.
    await after(WAITS[0] - 1);
    expect(asked()).toBe(2);
    await after(1);
    expect([server.bodies.length, copy.notice?.kind]).toStrictEqual([0, "signedOut"]);
    copy.signedIn(ERIN);
    copy.signedIn(ERIN);
    await after(WAITS[0] + DELAY);
    expect([copy.word, server.saves]).toStrictEqual(["Saved", [{ n: 1 }, { n: 2 }]]);
  });

  const steps: [string, Saving | undefined, number][] = [
    ["about to go", undefined, 10],
    ["on its way", undefined, DELAY],
    ["lost", LOST, DELAY],
    ["refused for a sign-in", OUT, DELAY],
    ["refused", code("bad_shape"), DELAY],
  ];
  it.each(steps)("somebody else: what is %s is given up, and never sent", async (_, fate, wait) => {
    const { server, copy, waiting } = rig();
    type(copy, 1);
    await after(wait);
    if (fate !== undefined) {
      waiting.shift()?.(fate);
      await after(0);
    }
    expect(copy.signedIn(BOB)).toBe(true);
    const answer = waiting.shift();
    answer?.({ kind: "ok", value: server.document });
    await after(600_000);
    expect([waiting.length, copy.unsaved, vi.getTimerCount()]).toStrictEqual([0, false, 0]);
    expect(copy.page.data).toStrictEqual({ n: 0 });
  });

  it("the server refuses another's name, and the typing is given up: nothing of it is kept under the other's name", async () => {
    // The server sees BOB signed in, from the moment BOB signs in; the copy still has ERIN's text.
    let signedIn = ERIN;
    const server = new Server();
    const persons: string[] = [];
    const wire: Wire = {
      put: async (_, body, person) => {
        persons.push(person);
        if (person !== signedIn) {
          return {
            kind: "refused",
            message: "Somebody else is signed in here now.",
            code: "someone_else",
          };
        }
        return server.put(body as Body);
      },

      who: async () => {
        copy.signedIn(signedIn);
        return { kind: "ok", value: { person: { id: signedIn } } };
      },
    };
    const copy = Copy.of(server.document, ERIN, wire, () => undefined) as Copy;
    signedIn = BOB;
    type(copy, 1);
    await after(DELAY);
    await after(600_000);
    expect([persons, server.saves, copy.unsaved, copy.page.data]).toStrictEqual([
      [ERIN],
      [],
      false,
      { n: 0 },
    ]);
  });

  it("a 401, then refused for its rights (403) at the next try: nothing was written, so the next change goes by itself", async () => {
    const fates: Saving[] = [OUT, code("not_allowed", undefined, 403)];
    const { server, copy } = rig((body, one) => fates.shift() ?? one.put(body));
    type(copy, 1);
    await after(DELAY);
    copy.signedIn(ERIN);
    await after(WAITS[0]);
    type(copy, 2);
    await after(DELAY);
    expect([server.saves, copy.word]).toStrictEqual([[{ n: 2 }], "Saved"]);
  });

  it("a refusal of a try that may have landed waits, and is not sent again by itself", async () => {
    let fates = 1;
    const bodies: object[] = [];
    const wire: Wire = {
      put: async (_, body) => (bodies.push(body), fates-- > 0 ? LOST : code("x")),

      who: async () => ({ kind: "ok", value: { person: { id: BOB } } }),
    };
    const copy = Copy.of(new Server().document, ERIN, wire, () => undefined) as Copy;
    type(copy, 1);
    await after(600_000);
    expect([bodies.length, copy.notice?.kind, copy.unsaved]).toStrictEqual([2, "refused", true]);
  });

  it("given up by somebody else's sign-in: no word and no line stay", async () => {
    const { copy, told } = rig(() => LOST);
    type(copy, 1);
    await after(DELAY);
    copy.signedIn(BOB);
    expect([told.at(-1), copy.notice]).toStrictEqual(["", undefined]);
  });

  it("whose it is stays the one who typed it, while it is unsaved", async () => {
    const { copy } = rig(() => LOST);
    type(copy, 1);
    await after(DELAY);
    type(copy, 2);
    expect([copy.owner, copy.unsaved]).toStrictEqual([ERIN, true]);
  });

  it("a who that was overtaken, then the same person back: the save goes once", async () => {
    const server = new Server();
    const persons: string[] = [];
    const fates: Saving[] = [OUT];
    let asked = 0;
    const wire: Wire = {
      put: async (_, body, person) => {
        persons.push(person);
        return fates.shift() ?? server.put(body as Body);
      },

      // The app tells the copy who is there by `signedIn`, when the answer comes; this one never comes.
      who: () => {
        asked += 1;
        return new Promise(() => undefined);
      },
    };
    const copy = Copy.of(server.document, ERIN, wire, () => undefined) as Copy;
    type(copy, 1);
    await after(DELAY);
    expect([asked, persons]).toStrictEqual([1, [ERIN]]);
    copy.now();
    expect(asked).toBe(2);
    // The second question is answered: the one who typed is back, and the save is set going.
    copy.signedIn(ERIN);
    // The first question is overtaken, and its answer comes late, for the same person.
    copy.signedIn(ERIN);
    await after(WAITS[0] + DELAY);
    await after(600_000);
    expect([persons, server.saves]).toStrictEqual([[ERIN, ERIN], [{ n: 1 }]]);
  });

  it("after a sign-in by the same person, the save that goes carries the owner, not only the right body", async () => {
    const server = new Server();
    const persons: string[] = [];
    const fates: Saving[] = [OUT];
    const wire: Wire = {
      put: async (_, body, person) => {
        persons.push(person);
        return fates.shift() ?? server.put(body as Body);
      },

      who: async () => ({ kind: "signedOut" }),
    };
    const copy = Copy.of(server.document, ERIN, wire, () => undefined) as Copy;
    type(copy, 1);
    await after(DELAY);
    expect(copy.notice?.kind).toBe("signedOut");
    copy.signedIn(ERIN);
    await after(WAITS[0]);
    expect([persons, server.saves]).toStrictEqual([[ERIN, ERIN], [{ n: 1 }]]);
  });

  it("another is known to the app before the copy is told: the save still carries who typed it", async () => {
    const persons: string[] = [];
    const wire: Wire = {
      put: async (_, _body, person) => (persons.push(person), LOST),

      who: async () => ({ kind: "failed" }),
    };
    const copy = Copy.of(new Server().document, ERIN, wire, () => undefined) as Copy;
    type(copy, 1);
    await after(DELAY + WAITS[0]);
    expect(persons).toStrictEqual([ERIN, ERIN]);
  });

  it("a 401 is no lost answer: refused after the sign-in, the next change goes by itself", async () => {
    const { copy, sent } = fated([OUT, code("address_taken", undefined, 409)]);
    type(copy, 1);
    await after(DELAY);
    copy.signedIn(ERIN);
    await after(WAITS[0]);
    expect([sent, copy.notice?.kind]).toStrictEqual([[1, 1], "refused"]);
    type(copy, 2);
    await after(DELAY);
    expect([sent, copy.word]).toStrictEqual([[1, 1, 2], "Saved"]);
  });
  it("Y1 somebody else's name, and the same person back: refused (403) then, the next change goes by itself", async () => {
    const { copy, sent } = fated([code("someone_else"), code("not_allowed", undefined, 403)]);
    type(copy, 1);
    await after(DELAY);
    copy.signedIn(ERIN);
    await after(WAITS[0]);
    type(copy, 2);
    await after(DELAY);
    expect([sent, copy.word]).toStrictEqual([[1, 1, 2], "Saved"]);
  });
  it.each([
    ["Y2 somebody else's name", code("someone_else")],
    ["Y3 a refusal (403)", code("not_allowed", undefined, 403)],
  ])(
    "lost, then %s, then refused (403), and taken back: it may be there, so it is not called saved",
    async (_, then) => {
      const { copy, sent } = fated([LOST, then, code("not_allowed", undefined, 403)]);
      const before = copy.page;
      type(copy, 1);
      await after(DELAY + WAITS[0]);
      copy.signedIn(ERIN);
      await after(WAITS[0]);
      expect(sent).toStrictEqual([1, 1, 1]);
      copy.change(() => before);
      await after(DELAY);
      expect(copy.unsaved).toBe(true);
    },
  );
  it("lost, then a 401, then refused (403), and taken back: it may be there, so it is not called saved", async () => {
    const { copy } = fated([LOST, OUT, code("not_allowed", undefined, 403)]);
    const before = copy.page;
    type(copy, 1);
    await after(DELAY + WAITS[0]);
    copy.signedIn(ERIN);
    await after(WAITS[0]);
    expect(copy.notice?.kind).toBe("refused");
    copy.change(() => before);
    await after(DELAY);
    expect(copy.unsaved).toBe(true);
  });
});

describe("C6 what is there is what was sent", () => {
  const page = (data: unknown, more: Partial<Content> = {}): Content => ({
    ...{ uid: "a", data, meta: {} },
    ...more,
  });
  const empties = { a: null, b: false, c: [], d: {}, e: { link_type: "Any" } };
  const link = { link_type: "Document", id: "x" };
  it.each<[string, unknown, unknown]>([
    [
      "the same, whatever the order of its keys",
      { a: 1, b: [1, { c: 2 }] },
      { b: [1, { c: 2 }], a: 1 },
    ],
    ["fields that were left out", { t: "x", ...empties }, { t: "x" }],
    ["a block's parts that were left out", [{ primary: empties, items: [] }], [{}]],
    ["what a link said beside its page", link, { ...link, uid: "u", url: "/u" }],
    ["a key that JSON leaves out", {}, { a: undefined }],
    ["null", null, null],
  ])("%s", (_, there, sent) => {
    expect(holds(page(there), page(sent))).toBe(true);
  });
  it.each<[string, unknown, unknown]>([
    ["another text", { a: "x" }, { a: "y" }],
    ["a text that was added", { a: "x", b: "y" }, { a: "x" }],
    ["a number that was added", { b: 0 }, {}],
    ["an empty text that was added", { b: "" }, {}],
    ["a true that was added", { b: true }, {}],
    ["a text in a block that was added", [{ primary: { t: "x" } }], [{}]],
    ["a key that is gone", {}, { a: null }],
    ["a row more", [1, 2], [1]],
    ["a row less", [1], [1, 2]],
    ["rows in another order", [1, 2], [2, 1]],
    ["a list for an object", [], {}],
    ["an object for a list", {}, []],
    ["another page", link, { ...link, id: "y" }],
    ["what a web link said", { link_type: "Web" }, { link_type: "Web", url: "/x" }],
    ["a key that every object inherits", {}, { toString: "x" }],
    ["null for an object", null, {}],
  ])("not %s", (_, there, sent) => {
    expect(holds(page(there), page(sent))).toBe(false);
  });
  it("the address and the notes too", () => {
    const notes = { meta: { x: { sample: "s" } } };
    expect(holds(page({}), page({}, { uid: "b" }))).toBe(false);
    expect(holds(page({}), page({}, notes))).toBe(false);
    expect(holds(page({}, notes), page({}))).toBe(false);
    expect(holds(page({}), page({}, { meta: null }))).toBe(true);
  });
  it.each(["text", "variant", "target", "key"])(
    "a %s only in what was sent is a difference",
    (name) => {
      const link = { link_type: "Document", id: "x" };
      const page = (data: unknown): Content => ({ uid: "a", data, meta: {} });
      expect(holds(page({ l: link }), page({ l: { ...link, [name]: "v" } }))).toBe(false);
    },
  );

  it("a link's kind that was added is a difference", () => {
    const page = (data: unknown): Content => ({ uid: "a", data, meta: {} });
    expect(holds(page({ a: { link_type: "Web" } }), page({}))).toBe(false);
  });

  it("keeps the keys of a link to a page that the server keeps, as `storedForm` has them", () => {
    expect([...PAGE_LINK_KEYS].sort()).toStrictEqual(Object.keys(LINKS["Document"] ?? {}).sort());
  });

  it("a name added to a link to a file is a difference", () => {
    const page = (data: unknown): Content => ({ uid: "a", data, meta: {} });
    const link = { link_type: "Media", id: "x", url: "/f" };
    expect(holds(page({ l: link }), page({ l: { ...link, name: "f.pdf" } }))).toBe(false);
  });

  const fieldOf = (type: string, config = {}) => ({ type, config });
  const EVERY = {
    text: fieldOf("Text"),
    sel: fieldOf("Select", { options: ["a", "b"] }),
    col: fieldOf("Color"),
    num: fieldOf("Number"),
    date: fieldOf("Date"),
    ts: fieldOf("Timestamp"),
    bool: fieldOf("Boolean", { default_value: true }),
    rich: fieldOf("StructuredText"),
    link: fieldOf("Link"),
    web: fieldOf("Link"),
    media: fieldOf("Link"),
    img: fieldOf("Image", {
      constraint: {},
      thumbnails: [{ name: "small", width: 10, height: 10 }],
    }),
  };
  const everySchema = loadSchema({
    customTypes: [
      {
        id: "page",
        label: "Page",
        repeatable: true,
        json: {
          Main: {
            uid: { type: "UID" },
            ...EVERY,
            rows: fieldOf("Group", { fields: EVERY }),
            body: { type: "Slices", config: { choices: { q: {} } } },
          },
        },
      },
    ],
    slices: [{ id: "q", variations: [{ id: "default", primary: EVERY, items: EVERY }] }],
  } as never);

  it("H1 every kind, whole, left out one by one, and each leaf changed, over the real writer", async () => {
    const db = openDb({ url: `file:${join(await folder(), "cms.db")}` });
    await migrate(db, migrations);
    const options = {
      db,
      schema: everySchema,
      publicOrigin: "https://www.example.com",
      imageKey: "test-image-key-0123456789abcdefghij",
      routes: [{ type: "page", path: "/:uid" }],
    } as unknown as ClientOptions;
    const [writer, reader] = [createWriter(options), createReader(options)];
    const cols = (await db.client.execute("pragma table_info(assets)")).rows as unknown as {
      name: string;
      notnull: number;
      dflt_value: unknown;
      type: string;
    }[];
    const row: Record<string, unknown> = { id: "as1", filename: "a.png", width: 100, height: 100 };
    for (const c of cols)
      if (c.notnull && c.dflt_value === null && !(c.name in row))
        row[c.name] = c.type === "INTEGER" ? 1 : c.name === "kind" ? "image" : "x";
    await db.client.execute({
      sql: `insert into assets (${Object.keys(row).join()}) values (${Object.keys(row)
        .map(() => "?")
        .join()})`,
      args: Object.values(row) as never,
    });
    const made = (await writer.create(
      { type: "page", uid: "a", release: "next-publish" },
      WHO,
    )) as {
      document: { id: string };
    };
    const { id } = made.document;
    const url = "/cms/media/as1/a.png";
    const pic = {
      id: "as1",
      url,
      alt: "x",
      copyright: null,
      dimensions: { width: 100, height: 100 },
      edit: { x: 0, y: 0, zoom: 1, background: "#fff" },
    };
    const doc = {
      link_type: "Document",
      id,
      text: "Go",
      variant: "v",
      target: "_blank",
      key: "k",
      uid: "a",
      url: "/a",
      lang: "en",
      tags: ["t"],
      type: "page",
    };
    const fields = {
      text: "t",
      sel: "a",
      col: "#ffffff",
      num: 0,
      date: "2026-01-01",
      ts: "2026-01-01T00:00:00+0000",
      bool: false,
      rich: [
        {
          type: "paragraph",
          text: "Go on",
          spans: [
            { type: "hyperlink", start: 0, end: 2, data: doc },
            { type: "strong", start: 0, end: 1 },
            { type: "label", start: 0, end: 1, data: { label: "l" } },
          ],
        },
        { type: "image", ...pic, linkTo: doc },
      ],
      link: doc,
      web: { link_type: "Web", url: "https://x.example/?a=1&b=2", text: "w", target: "_blank" },
      media: { link_type: "Media", id: "as1", url, name: "a.png", kind: "image", size: 10 },
      img: { ...pic, small: pic },
    };
    let version = 1;
    const save = async (data: object) => {
      const a = await writer.save(id, { version, data }, WHO);
      if ("refused" in a) return a.refused;
      version = a.document.draft?.version ?? 0;
      return (await reader.get(id))?.draft as unknown as Content;
    };
    const c = (data: unknown): Content => ({ uid: "a", data, meta: {} });
    const slice = {
      id: "s$1",
      slice_type: "q",
      variation: "default",
      version: "v",
      slice_label: null,
      primary: fields,
      items: [fields],
    };
    const whole = { ...fields, rows: [fields], body: [slice] };
    const sents: [string, object][] = [
      ["whole", whole],
      ["empty", {}],
    ];
    for (const k of Object.keys(fields)) {
      const rest: Record<string, unknown> = { ...fields };
      delete rest[k];
      sents.push([
        `-${k}`,
        {
          ...whole,
          ...{ [k]: undefined },
          rows: [rest],
          body: [{ ...slice, primary: rest, items: [rest] }],
        },
      ]);
    }
    for (const [name, sent] of sents) {
      const there = await save(sent);
      expect("code" in there ? there : undefined, name).toBeUndefined();
      expect(holds(there as Content, c(sent)), name).toBe(true);
    }
    // Each leaf of what was sent changed or taken away: a difference, but for what a link to a page drops.
    const there = await save(whole);
    const missed: string[] = [];
    let leaves = 0;
    const walk = (value: unknown, path: (string | number)[]) => {
      if (typeof value === "object" && value !== null)
        return Object.entries(value).forEach(([k, v]) => walk(v, [...path, k]));
      for (const to of ["changed!", undefined]) {
        // An empty leaf taken away is no difference: the server keeps its empty form (rule 6).
        if (to === undefined && (value === null || value === false)) continue;
        const copy = structuredClone(whole) as never;
        let at = copy as Record<string | number, unknown>;
        for (const k of path.slice(0, -1)) at = at[k] as typeof at;
        if (to === undefined) delete at[path.at(-1)!];
        else at[path.at(-1)!] = to;
        leaves += 1;
        if (holds(there as Content, c(copy)))
          missed.push(`${path.join("/")} ${to ?? "gone"} (was ${JSON.stringify(value)})`);
      }
    };
    walk(whole, []);
    const real = missed.filter((m) => !/(link|data|linkTo)\/(uid|url|lang|type|tags\/0) /.test(m));
    expect(real, "what the save lost without a sign").toStrictEqual([]);
    expect(leaves).toBeGreaterThan(0);
    await db.close();
  }, 30_000);
});

describe("C7 said aloud", () => {
  it("once each: not at every keystroke, and Saved when the typing has stopped", async () => {
    const said: string[] = [];
    const tell = teller((words) => said.push(words));
    for (let n = 0; n < 10; n += 1) {
      tell("Saving");
      await after(DELAY);
      tell("Saved");
      await after(QUIET - 1);
    }
    expect(said).toStrictEqual(["Saving"]);
    await after(1);
    tell("Saved");
    await after(QUIET);
    expect(said).toStrictEqual(["Saving", "Saved"]);
    tell("Saving");
    tell("Not saved yet.");
    tell("Not saved yet.");
    tell("");
    tell("Not saved yet.");
    await after(QUIET);
    expect(said.slice(2)).toStrictEqual(["Saving", "Not saved yet.", "Not saved yet."]);
  });
});

describe("C9 the real writer, over a database", () => {
  it("fills in and drops what `holds` allows for, so a lost save is known again", async () => {
    vi.useRealTimers();
    const dir = await folder();
    const db = openDb({ url: `file:${join(dir, "cms.db")}` });
    await migrate(db, migrations);
    const options: ClientOptions = {
      ...{ db, schema, publicOrigin: "https://www.example.com" },
      ...{
        imageKey: "test-image-key-0123456789abcdefghij",
        routes: [{ type: "page", path: "/:uid" }],
      },
    };
    const [writer, reader] = [createWriter(options), createReader(options)];
    const made = await writer.create({ type: "page", uid: "a", release: "next-publish" }, WHO);
    if ("refused" in made) throw new Error(made.refused.message);
    const { id } = made.document;
    let lose = false;
    const seen: string[] = [];
    const wire: Wire = {
      put: async (_, body) => {
        const answer = await writer.save(id, body as Record<string, unknown>, WHO);
        if (lose) return ((lose = false), LOST);
        if ("document" in answer) return { kind: "ok", value: answer.document };
        const { message, code: name, document } = answer.refused;
        seen.push(name);
        return { kind: "refused", message, code: name, document: document as DocumentDetail };
      },

      who: async () => ({ kind: "ok", value: { person: { id: ERIN } } }),
    };
    const copy = Copy.of(
      (await reader.get(id)) as DocumentDetail,
      ERIN,
      wire,
      () => undefined,
    ) as Copy;
    const settled = async () => {
      await expect
        .poll(() => [copy.unsaved, copy.notice], { timeout: 5_000 })
        .toStrictEqual([false, undefined]);
    };
    const page = { link_type: "Document", id, uid: "a", url: "/a", lang: "en-us" };
    const texts = [
      // All but the title left out.
      { title: "One" },
      {
        title: "Two",
        link: page,
        body: [{ id: "q$1", slice_type: "quote", variation: "default" }],
      },
      {
        rows: [{}, { note: "n" }],
        text: [
          {
            type: "paragraph",
            text: "Go",
            spans: [{ start: 0, end: 2, type: "hyperlink", data: page }],
          },
        ],
        loud: true,
      },
    ];
    for (const [index, data] of texts.entries()) {
      lose = true;
      copy.change((now) => ({ ...now, data, uid: `a${index}`, meta: { title: { sample: "s" } } }));
      await vi.waitFor(() => expect(copy.notice?.kind).toBe("failed"), 3_000);
      copy.now();
      await settled();
      expect(seen.splice(0), JSON.stringify(data)).toStrictEqual(["stale"]);
    }
    expect((await reader.get(id))?.draft?.version).toBe(1 + texts.length);
    // And somebody else's is not taken for one's own.
    const now = (await reader.get(id))?.draft;
    await writer.save(id, { version: now?.version, data: { title: "Theirs" } }, WHO);
    copy.change((old) => ({ ...old, data: { title: "Mine" } }));
    await expect.poll(() => copy.notice?.kind, { timeout: 3_000 }).toBe("moved");
    expect((await reader.get(id))?.draft?.data).toMatchObject({ title: "Theirs" });
    await db.close();
  }, 30_000);
  it("a link's text, with the page published or another's text meanwhile, over the real writer", async () => {
    vi.useRealTimers();
    const dir = await folder();
    const db = openDb({ url: `file:${join(dir, "cms.db")}` });
    await migrate(db, migrations);
    const options = {
      db,
      schema,
      publicOrigin: "https://www.example.com",
      imageKey: "test-image-key-0123456789abcdefghij",
      routes: [{ type: "page", path: "/:uid" }],
    } as unknown as ClientOptions;
    const [writer, reader] = [createWriter(options), createReader(options)];
    const made = (await writer.create(
      { type: "page", uid: "f1", release: "next-publish" },
      WHO,
    )) as {
      document: { id: string };
    };
    const { id } = made.document;
    const link = { link_type: "Document", id };
    await writer.save(id, { version: 1, data: { title: "T", link } }, WHO);
    const copy = Copy.of(
      (await reader.get(id)) as DocumentDetail,
      ERIN,
      {
        who: async () => ({ kind: "ok", value: { person: { id: ERIN } } }),
        put: async (_, body) => {
          const answer = await writer.save(id, body as Record<string, unknown>, WHO);
          return "document" in answer
            ? { kind: "ok", value: answer.document }
            : {
                kind: "refused",
                ...answer.refused,
                document: answer.refused.document as DocumentDetail,
              };
        },
      },
      () => undefined,
    ) as Copy;
    copy.change((page) => ({
      ...page,
      data: { ...(page.data as object), link: { ...link, text: "Read more" } },
    }));
    await db.client.execute({
      sql: "insert into revisions (document_id, data, meta, uid, reason, author, created_at) select document_id, data, meta, uid, 'publish', updated_by, updated_at from drafts where document_id = ?",
      args: [id],
    });
    await db.client.execute({
      sql: "update documents set published_revision = last_insert_rowid() where id = ?",
      args: [id],
    });
    await db.client.execute({ sql: "delete from drafts where document_id = ?", args: [id] });
    await expect.poll(() => copy.word, { timeout: 5_000 }).toBe("Saved");
    const shown = (await reader.get(id)) as {
      draft?: { data: object } | null;
      live?: { data: object } | null;
    };
    expect((shown.draft ?? shown.live)?.data).toMatchObject({ link: { text: "Read more" } });
    await db.close();
  }, 30_000);

  // C9's table. One row for each refusal `save` can give; 401, 403, 409 someone_else and the body's
  // own 400s and 413 come before `save` (the gate and the handler: B6 of writing.test.ts holds them).
  // `before` and `after` say on which side of the version check the code is: the right version and a
  // stale one are both sent, and the code comes both times (before), or the stale one gives `stale`
  // (after). `copy` is what copy.ts does with the answer after one lost try: `maybe` sends the same text
  // again, `settles` sends the newest. Rule 5 of docs/tasks/24-working-copy.md.
  const ROWS: Row[] = [
    {
      name: "400 a key the save does not take",
      side: "before",
      status: 400,
      code: "bad_body",
      copy: "settles",
      ready: async (h) => h.make("a"),
      as: (b) => ({ ...b, bogus: 1 }),
    },
    {
      name: "400 neither a version nor a base_revision",
      side: "before",
      status: 400,
      code: "bad_body",
      copy: "settles",
      ready: async (h) => h.make("a"),
      as: (body) => {
        const rest = { ...body };
        delete rest.version;
        return rest;
      },
    },
    {
      name: "400 a version that is no whole number from 1",
      side: "before",
      status: 400,
      code: "bad_body",
      copy: "settles",
      ready: async (h) => h.make("a"),
      as: (b) => ({ ...b, version: 0 }),
    },
    {
      name: "400 a base_revision that is no number",
      side: "before",
      status: 400,
      code: "bad_body",
      copy: "settles",
      ready: async (h) => {
        const id = await h.make("a");
        await h.publish(id);
        return id;
      },
      as: (b) => ({ ...b, base_revision: "1" }),
    },
    {
      name: "400 a first save that names no release",
      side: "after",
      status: 400,
      code: "bad_body",
      copy: "settles",
      ready: async (h) => {
        const id = await h.make("a");
        await h.publish(id);
        return id;
      },
      as: (b) => {
        const rest = { ...b };
        delete rest.release;
        return rest;
      },
      staleCode: "published",
    },
    {
      name: "400 a release that is not a name",
      side: "before",
      status: 400,
      code: "bad_body",
      copy: "settles",
      ready: async (h) => h.make("a"),
      as: (b) => ({ ...b, release: 5 }),
    },
    {
      name: "400 the data is not an object",
      side: "before",
      status: 400,
      code: "bad_body",
      copy: "settles",
      ready: async (h) => h.make("a"),
      as: (b) => ({ ...b, data: "Two" }),
    },
    {
      name: "404 not_found: no such document",
      side: "before",
      status: 404,
      code: "not_found",
      copy: "maybe",
      ready: async (h) => h.make("a"),
      target: "missing",
    },
    {
      name: "409 archived",
      side: "before",
      status: 409,
      code: "archived",
      copy: "maybe",
      ready: async (h) => {
        const id = await h.make("a");
        await h.db.client.execute({
          sql: "update documents set archived_at = ? where id = ?",
          args: ["2026-12-31T00:00:00.000Z", id],
        });
        return id;
      },
    },
    {
      name: "409 unknown_type",
      side: "before",
      status: 409,
      code: "unknown_type",
      copy: "maybe",
      ready: async (h) => {
        const id = await h.make("a");
        await h.db.client.execute({
          sql: "update documents set type = 'gone' where id = ?",
          args: [id],
        });
        return id;
      },
    },
    {
      name: "404 not_found in field release: a release that is not there",
      side: "after",
      status: 404,
      code: "not_found",
      copy: "maybe",
      ready: async (h) => {
        const id = await h.make("a");
        await h.publish(id);
        return id;
      },
      as: (b) => ({ ...b, release: "nope" }),
      staleCode: "published",
    },
    {
      name: "409 in_other_release: a draft is in another release",
      side: "after",
      status: 409,
      code: "in_other_release",
      copy: "settles",
      ready: async (h) => {
        await h.release("other", "open");
        return h.make("a");
      },
      as: (b) => ({ ...b, release: "other" }),
    },
    {
      name: "409 release_scheduled",
      side: "after",
      status: 409,
      code: "release_scheduled",
      copy: "settles",
      ready: async (h) => {
        await h.release("other", "open");
        const id = await h.make("a", "other");
        await h.db.client.execute({
          sql: "update releases set status = 'scheduled' where id = 'other'",
          args: [],
        });
        return id;
      },
    },
    {
      name: "409 release_closed",
      side: "after",
      status: 409,
      code: "release_closed",
      copy: "settles",
      ready: async (h) => {
        await h.release("other", "open");
        const id = await h.make("a", "other");
        await h.db.client.execute({
          sql: "update releases set status = 'closed' where id = 'other'",
          args: [],
        });
        return id;
      },
    },
    {
      name: "409 address_taken: another page has the address",
      side: "after",
      status: 409,
      code: "address_taken",
      copy: "settles",
      ready: async (h) => {
        await h.make("taken");
        return h.make("a");
      },
      as: (b) => ({ ...b, uid: "taken" }),
    },
    {
      name: "400 an address that is not one",
      side: "after",
      status: 400,
      code: "bad_body",
      copy: "settles",
      ready: async (h) => h.make("a"),
      as: (b) => ({ ...b, uid: "Not One" }),
    },
    {
      name: "400 the notes are not an object",
      side: "after",
      status: 400,
      code: "bad_body",
      copy: "settles",
      ready: async (h) => h.make("a"),
      as: (b) => ({ ...b, meta: "notes" }),
    },
    {
      name: "400 a picture that is not the site's",
      side: "after",
      status: 400,
      code: "foreign_asset",
      copy: "settles",
      ready: async (h) => h.make("a"),
      data: {
        title: "Two",
        image: {
          url: "/cms/media/nope/nope.png",
          alt: null,
          dimensions: { width: 10, height: 10 },
        },
      },
    },
    {
      name: "400 the data does not fit the type",
      side: "after",
      status: 400,
      code: "bad_shape",
      copy: "settles",
      ready: async (h) => h.make("a"),
      data: { title: 5 },
    },
    {
      name: "409 stale: the version is not the draft's",
      side: "check",
      status: 409,
      code: "stale",
      ready: async (h) => h.make("a"),
    },
    {
      name: "409 published: the page was published meanwhile",
      side: "check",
      status: 409,
      code: "published",
      ready: async (h) => {
        const id = await h.make("a");
        await h.publish(id);
        return id;
      },
    },
    {
      name: "409 discarded: the draft was discarded meanwhile",
      side: "check",
      status: 409,
      code: "discarded",
      ready: async (h) => {
        const id = await h.make("a");
        await h.db.client.execute({
          sql: "insert into revisions (document_id, data, meta, uid, reason, author, created_at) select document_id, data, meta, uid, 'edit', updated_by, updated_at from drafts where document_id = ?",
          args: [id],
        });
        await h.db.client.execute({
          sql: "update documents set published_revision = last_insert_rowid() where id = ?",
          args: [id],
        });
        await h.db.client.execute({ sql: "delete from drafts where document_id = ?", args: [id] });
        return id;
      },
      stale: (version) => ({ version, data: TEXT }),
    },
  ];

  it.concurrent.each(ROWS)(
    "$name",
    async (row) => {
      const h = await harness();
      try {
        const id = await row.ready(h);
        const target = row.target ?? id;
        const doc = (await h.reader.get(id)) as DocumentDetail;
        const data = row.data ?? TEXT;
        const sent = (right: boolean) =>
          withAs(row, !right && row.stale !== undefined ? row.stale(1) : bodyOf(doc, right, data));
        // Both sides of the version check. The stale one goes first: a check that passes writes, and a
        // refusal writes nothing, so the right one after it sees the page it saw.
        const stale = answerOf(await h.writer.save(target, sent(false), WHO));
        const right = answerOf(await h.writer.save(target, sent(true), WHO));
        if (row.side === "check") {
          expect([right.kind, stale.kind === "refused" ? stale.code : stale.kind]).toStrictEqual([
            "ok",
            row.code,
          ]);
        } else {
          expect(right.kind === "refused" ? [right.code, right.status] : right.kind).toStrictEqual([
            row.code,
            row.status,
          ]);
          const again = row.side === "before" ? row.code : (row.staleCode ?? "stale");
          expect(stale.kind === "refused" ? stale.code : stale.kind).toBe(again);
        }
        if (row.copy === undefined) return;
        // The same after one lost try, through copy.ts and the real writer. The row's own text and its
        // changes to the body are sent as the row says.
        const bodies: Record<string, unknown>[] = [];
        const wire: Wire = {
          who: async () => ({ kind: "ok", value: { person: { id: ERIN } } }),
          put: async (_, body) => {
            bodies.push(body as Record<string, unknown>);
            if (bodies.length === 1) return LOST;
            const own = row.data === undefined ? body : { ...body, data: row.data };
            return answerOf(await h.writer.save(target, withAs(row, own as never), WHO));
          },
        };
        const copy = Copy.of(doc, ERIN, wire, () => undefined) as Copy;
        copy.change((page) => ({ ...page, data: { title: "One" } }));
        await vi.waitFor(() => expect(bodies).toHaveLength(1), 5_000);
        copy.change((page) => ({ ...page, data: { title: "Two" } }));
        await vi.waitFor(() => expect(copy.notice?.kind).toBe("refused"), 8_000);
        copy.signedIn(ERIN);
        await vi.waitFor(() => expect(bodies).toHaveLength(3), 8_000);
        const text = (bodies[2]?.data as { title: string }).title;
        expect([row.name, text]).toStrictEqual([row.name, row.copy === "maybe" ? "One" : "Two"]);
      } finally {
        await h.db.close();
      }
    },
    60_000,
  );
});
