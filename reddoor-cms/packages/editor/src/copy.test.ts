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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    me: () => me,
    who: async () => {
      asked += 1;
      return { kind: "ok", value: { person: { id: me } } };
    },
  };
  const copy = Copy.of(server.document, wire, (one) =>
    told.push(one.notice?.kind ?? one.word),
  ) as Copy;
  return { server, copy, persons, waiting, told, asked: () => asked };
}
/** A wire that answers from `server` as the app's does, with the owner it was given. */
const wireFor = (server: Server): Wire => ({
  put: async (_, body) => server.put(body as Body),
  me: () => ERIN,
  who: async () => ({ kind: "ok", value: { person: { id: ERIN } } }),
});
const type = (copy: Copy, n: number) => copy.change((page) => ({ ...page, data: { n } }));
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const saving = (body: Body, server: Server) => server.put(body);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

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
    expect(Copy.of(document, wire, () => undefined)).toBeUndefined();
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
    const copy = Copy.of(server.document, wireFor(server), () => undefined) as Copy;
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
    const copy = Copy.of(server.document, wireFor(server), () => undefined) as Copy;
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
      me: () => ERIN,
      who: async () => {
        copy.signedIn(signedIn);
        return { kind: "ok", value: { person: { id: signedIn } } };
      },
    };
    const copy = Copy.of(server.document, wire, () => undefined) as Copy;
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

  it("a refusal of a try that may have landed waits, and is not sent again by itself", async () => {
    let fates = 1;
    const bodies: object[] = [];
    const wire: Wire = {
      put: async (_, body) => (bodies.push(body), fates-- > 0 ? LOST : code("x")),
      me: () => ERIN,
      who: async () => ({ kind: "ok", value: { person: { id: BOB } } }),
    };
    const copy = Copy.of(new Server().document, wire, () => undefined) as Copy;
    type(copy, 1);
    await after(600_000);
    expect([bodies.length, copy.notice?.kind, copy.unsaved]).toStrictEqual([2, "refused", true]);
  });

  it("is not known yet: the first one who answers is the owner, and goes", async () => {
    const bodies: { person: string }[] = [];
    const wire: Wire = {
      put: async (_, body, person) => (
        bodies.push({ person }),
        { kind: "ok", value: new Server().document }
      ),
      me: () => undefined,
      who: async () => ({ kind: "ok", value: { person: { id: ERIN } } }),
    };
    const copy = Copy.of(new Server().document, wire, () => undefined) as Copy;
    type(copy, 1);
    await after(DELAY);
    expect([bodies, copy.word]).toStrictEqual([[{ person: ERIN }], "Saved"]);
  });

  it("is not known, and who is there cannot be asked: the line says it is not saved", async () => {
    const wire: Wire = {
      put: async () => LOST,
      me: () => undefined,
      who: async () => ({ kind: "failed" }),
    };
    const copy = Copy.of(new Server().document, wire, () => undefined) as Copy;
    type(copy, 1);
    await after(DELAY);
    expect([copy.word, copy.notice]).toStrictEqual([
      "",
      { kind: "failed", words: "Not saved yet. Trying again." },
    ]);
  });

  it("the session ended before it was known, and the copy did not ask: the next one does not get it", async () => {
    const persons: string[] = [];
    const wire: Wire = {
      put: async (_, _body, person) => (persons.push(person), LOST),
      me: () => undefined,
      who: async () => ({ kind: "failed" }),
    };
    const copy = Copy.of(new Server().document, wire, () => undefined) as Copy;
    type(copy, 1);
    await after(DELAY);
    copy.signedOut();
    expect(copy.signedIn(BOB)).toBe(true);
    await after(600_000);
    expect([persons, copy.page.data, copy.unsaved]).toStrictEqual([[], { n: 0 }, false]);
  });

  it("a 401 before it was known: the next one to sign in does not get it, and it is given up", async () => {
    const wire: Wire = {
      put: async () => OUT,
      me: () => undefined,
      who: async () => ({ kind: "signedOut" }),
    };
    const copy = Copy.of(new Server().document, wire, () => undefined) as Copy;
    type(copy, 1);
    await after(DELAY);
    expect([copy.notice?.kind, copy.signedIn(ERIN), copy.page.data]).toStrictEqual([
      "signedOut",
      true,
      { n: 0 },
    ]);
  });
  it("given up, and then the same person is back: the one who typed goes again, and is not sent twice", async () => {
    const { copy, told } = rig(() => LOST);
    type(copy, 1);
    await after(DELAY);
    copy.signedIn(BOB);
    expect([told.at(-1), copy.notice]).toStrictEqual(["", undefined]);
  });

  it("whose it is stays settled while it is unsaved, also when nobody is known", () => {
    let known: string | undefined = ERIN;
    const wire: Wire = {
      put: async () => LOST,
      me: () => known,
      who: async () => ({ kind: "failed" }),
    };
    const copy = Copy.of(new Server().document, wire, () => undefined) as Copy;
    type(copy, 1);
    known = undefined;
    type(copy, 2);
    expect(copy.signedIn(BOB)).toBe(true);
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
      me: () => ERIN,
      // The app tells the copy who is there by `signedIn`, when the answer comes; this one never comes.
      who: () => {
        asked += 1;
        return new Promise(() => undefined);
      },
    };
    const copy = Copy.of(server.document, wire, () => undefined) as Copy;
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
    let known: string | undefined = ERIN;
    const persons: string[] = [];
    const fates: Saving[] = [OUT];
    const wire: Wire = {
      put: async (_, body, person) => {
        persons.push(person);
        return fates.shift() ?? server.put(body as Body);
      },
      me: () => known,
      who: async () => ({ kind: "signedOut" }),
    };
    const copy = Copy.of(server.document, wire, () => undefined) as Copy;
    type(copy, 1);
    await after(DELAY);
    // Signed out: the app knows nobody, so what it knows cannot be the owner.
    known = undefined;
    expect(copy.notice?.kind).toBe("signedOut");
    known = ERIN;
    copy.signedIn(ERIN);
    await after(WAITS[0]);
    expect([persons, server.saves]).toStrictEqual([[ERIN, ERIN], [{ n: 1 }]]);
  });

  it("another is known to the app before the copy is told: the save still carries who typed it", async () => {
    let known = ERIN;
    const persons: string[] = [];
    const wire: Wire = {
      put: async (_, _body, person) => (persons.push(person), LOST),
      me: () => known,
      who: async () => ({ kind: "failed" }),
    };
    const copy = Copy.of(new Server().document, wire, () => undefined) as Copy;
    type(copy, 1);
    known = BOB;
    await after(DELAY + WAITS[0]);
    expect(persons).toStrictEqual([ERIN, ERIN]);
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

const nOf = (data: unknown) => (data as { n: number }).n;
// A generator with a seed (mulberry32), so that a run that fails can be run again.
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** What a page is: its address, its data and its notes. What the server keeps of a save. */
const contentOf = ({ uid, data, meta }: Content): Content => ({ uid, data, meta });

interface Run {
  copy: Copy;
  server: Server;
  typed: number;
  puts: number;
  kinds: Set<string>;
}
/**
 * One evening of one person, by its seed. A save may reach the server late, twice or never; its answer
 * may come late or be lost, and then the save may still arrive, after the ones that came later. The
 * server refuses a text for what it says (400), or a request for whose it is (403). The clock moves
 * both ways; the session may end, and the app is asked who is there and hears that nobody is. With
 * `rivals` somebody else saves, publishes and discards, and signs in here: a save is never stored under
 * a name that did not type its text, and the copy gives up what was typed by one who is no longer here.
 * Everything that must always hold is looked at after every step.
 */
async function evening(seed: number, rivals: boolean): Promise<Run> {
  const next = random(seed);
  const pick = (max: number) => Math.floor(next() * max);
  const server = new Server();
  const run = { typed: 0, puts: 0, kinds: new Set<string>() };
  // Some texts are ones that the server refuses for what they say, whenever it is asked.
  server.refuses = (data) => nOf(data) % 7 === 6;
  const initial = contentOf(server.live);
  // Who is signed in on the server, and who the app knows. It learns of a sign-in at once, and of a
  // sign-out only when it is asked or a save is refused. Rule 8.
  let session: string | undefined = ERIN;
  let known: string | undefined = ERIN;
  // Who typed each text, by its number, as it was last typed or taken back; who each save carried.
  const typist = new Map<number, string>();
  const storedBy: string[] = [];
  const pages: Content[] = [];
  const shaky = next();
  let isCalm = false;
  // While the copy is being told of a sign-in, what it says is not yet the model's to check.
  let quiet = false;
  // The save the copy is waiting for, if one is out. A save that a sign-in gives up is not waited for.
  let out: { open: boolean } | undefined;
  let theirs = false;
  // The first thing that was wrong. A check that fails in a timer is kept, and thrown by the loop.
  let failed: unknown;
  const must = (ok: boolean, what: string) => {
    if (!ok) failed ??= new Error(`${what}, seed ${seed}`);
  };
  const later = (ms: number, act: () => void) =>
    void setTimeout(() => {
      try {
        act();
      } catch (error) {
        failed ??= error;
      }
    }, ms);
  const endSession = () => {
    session = known = undefined;
  };
  const recordBy = (by: string) => {
    while (storedBy.length < server.saves.length) storedBy.push(by);
  };
  // The server's answer to a save that arrives. It looks at whose the save is before it reads the body.
  const arrive = (
    body: Body,
    person: string,
    typed: string | undefined,
    forbidden: boolean,
  ): Saving => {
    if (session === undefined) {
      known = undefined;
      return { kind: "signedOut" };
    }
    if (person !== session) {
      return {
        kind: "refused",
        message: "Somebody else is signed in here now.",
        code: "someone_else",
      };
    }
    // A request refused for whose it is, or who may write, is so for each of its deliveries (below).
    if (forbidden) return code("not_allowed", undefined, 403);
    const before = server.saves.length;
    const answer = server.put(body);
    if (server.saves.length > before) {
      // Never over the text of somebody else. A draft that is started where it was discarded, from
      // the revision that is still live, is allowed: the server cannot tell it from a first one.
      must(!(theirs && body.version !== undefined), "over somebody's text");
      // Never under another's name: the one who typed the text is the one who saves it.
      must(
        typed === undefined || typed === person,
        "a text stored under a name that did not type it",
      );
      theirs = false;
      recordBy(person);
    }
    return answer;
  };
  const wire: Wire = {
    put: (_, body, person) =>
      new Promise((resolve) => {
        run.puts += 1;
        must(out === undefined, "one at a time");
        const request = { open: true };
        out = request;
        const give = (answer: Saving) => {
          if (request.open) {
            request.open = false;
            if (out === request) out = undefined;
          }
          run.kinds.add(answer.kind === "refused" ? `${answer.code}` : answer.kind);
          resolve(answer);
        };
        const sent = structuredClone(body) as Body;
        const typed = typist.get(nOf(sent.data));
        const fate = isCalm || next() > shaky ? 0 : pick(6);
        const there = pick(isCalm ? 200 : 3_000);
        const back = there + pick(isCalm ? 200 : 3_000);
        // The same request, delivered twice, gets the same answer: the refusal is decided once, for it.
        const forbidden = !isCalm && next() < 0.05;
        const arriving = () => arrive(sent, person, typed, forbidden);
        if (fate === 0 || fate === 1) {
          later(there, () => {
            const answer = arriving();
            later(back - there, () => give(answer));
          });
          // Twice: the second one's answer goes nowhere.
          if (fate === 1) later(there + pick(9_000), () => void arriving());
        } else if (fate === 2) later(back, () => give(LOST));
        else if (fate === 3) {
          // Signed out as it is answered: the session has ended, and the save did not arrive.
          later(back, () => {
            endSession();
            give(OUT);
          });
        } else {
          // It is made, or will be: and the answer is that it failed, before it or after it.
          later(pick(9_000), () => void arriving());
          later(back, () => give(LOST));
        }
      }),
    me: () => known,
    who: async () => {
      if (session === undefined) {
        known = undefined;
        return { kind: "signedOut" };
      }
      // The session may end as it is asked.
      if (!isCalm && next() < shaky / 8) {
        endSession();
        return { kind: "signedOut" };
      }
      if (!isCalm && next() < shaky / 4) return { kind: "failed" };
      const answered = session;
      known = answered;
      // The copy hears of it a little later; not at all if another is signed in by then.
      later(pick(2_000), () => {
        if (session === answered && known === answered) tellCopy(answered);
      });
      return { kind: "ok", value: { person: { id: answered } } };
    },
  };
  const copy = Copy.of(server.document, wire, () => look()) as Copy;
  // The copy is told of who is signed in, as the app tells it: at once, and what was typed by
  // somebody else is given up.
  function tellCopy(person: string): void {
    quiet = true;
    const gave = copy.signedIn(person);
    quiet = false;
    if (gave) {
      if (out !== undefined) out.open = false;
      out = undefined;
      pages.push(copy.page);
    }
    look();
  }
  function signIn(person: string): void {
    session = known = person;
    tellCopy(person);
  }
  function look(): void {
    if (quiet) return;
    const page = pages.at(-1);
    must(page !== undefined && copy.page === page, "older text over newer");
    if (page === undefined) return;
    if (!copy.unsaved) {
      // Saved: the server has exactly this page, whole, in its current draft or in what is live, or
      // (with others) in what was ever saved.
      const seen = rivals
        ? [initial, ...server.stored.map(contentOf)]
        : [contentOf(server.draft ?? server.live)];
      const wanted = JSON.stringify(contentOf(page));
      must(
        seen.some((one) => JSON.stringify(one) === wanted),
        "saved, and it is not",
      );
    }
    // In the order they were typed. A duplicate that came late was refused; but for one that starts a
    // draft where there is none any more, which the server cannot tell from a first one (gap 5).
    let at = 0;
    for (const data of server.saves.slice(server.discarded)) {
      if (typeof nOf(data) !== "number") continue;
      while (at < pages.length && nOf(pages[at]?.data) !== nOf(data)) at += 1;
      must(at < pages.length, "older over newer on the server");
    }
  }
  const to = (page: Content) => {
    // Nobody is signed in, so nobody types.
    if (session === undefined) return;
    pages.push(page);
    typist.set(nOf(page.data), session);
    copy.change(() => page);
  };
  pages.push(copy.page);
  for (let step = 0; step < 25; step += 1) {
    const act = pick(rivals ? 15 : 12);
    if (act < 6) {
      run.typed += 1;
      to({
        uid: pick(3) === 0 ? "b" : "a",
        data: { n: run.typed },
        meta: pick(4) === 0 ? { x: { decorative: true } } : {},
      });
    } else if (act < 8) {
      // Taken back, by one or by more.
      to(pages[pick(pages.length)] as Content);
    } else if (act === 8) copy.now();
    else if (act === 9) {
      // The clock moves both ways: neither a timer nor a save may be put off by it.
      vi.setSystemTime(Date.now() + (next() < 0.5 ? -1 : 1) * pick(3 * 3_600_000));
    } else if (act === 10) endSession();
    else if (rivals && act === 11) {
      server.rival({ n: `theirs ${step}` });
      recordBy(BOB);
      theirs = true;
    } else if (rivals && act === 12) server.publish();
    else if (rivals && act === 13) {
      theirs ||= server.draft !== null;
      server.discard();
    } else signIn(rivals && session !== BOB ? BOB : ERIN);
    look();
    await after(pick(next() < 0.2 ? 20_000 : 900));
    if (failed !== undefined) throw failed;
    look();
    if (failed !== undefined) throw failed;
  }
  isCalm = true;
  // Signed out in the bad hour, they come back.
  await after(60_000);
  signIn(ERIN);
  await after(60_000);
  look();
  if (failed !== undefined) throw failed;
  // The last text may be one that is refused. Then that is said, until there is another.
  if (copy.notice?.kind === "refused") {
    run.kinds.add("ends refused");
    // A refused text stays unsaved until one lands; the line says why not. It need not be the page's.
    expect(copy.unsaved).toBe(true);
    to({ uid: "a", data: { n: 1_001 }, meta: {} });
    await after(60_000);
    look();
    if (failed !== undefined) throw failed;
  }
  return { copy, server, ...run };
}

/** One evening alone, by its seed: the last text is on the server, or the line says why not. */
async function alone(seed: number): Promise<Set<string>> {
  const { copy, server, kinds } = await evening(seed, false).catch((cause: unknown) => {
    throw new Error(`Seed ${seed}`, { cause });
  });
  if (copy.unsaved) expect(copy.notice, `seed ${seed}`).toBeDefined();
  else
    expect(contentOf(server.draft ?? server.live), `seed ${seed}`).toStrictEqual(
      contentOf(copy.page),
    );
  expect(vi.getTimerCount(), `seed ${seed}`).toBe(0);
  return kinds;
}

describe("C8 any order of things", () => {
  const SEEDS = 3_000;
  it(`alone: ${SEEDS} evenings end with the last text on the server, and say so`, async () => {
    const kinds = new Set<string>();
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      for (const kind of await alone(seed)) kinds.add(kind);
    }
    // The generator did reach what it is here for.
    expect([...kinds].sort()).toStrictEqual([
      ...["bad_shape", "ends refused", "failed", "not_allowed", "ok", "signedOut", "stale"],
    ]);
  }, 120_000);

  it("seed 1 alone, as a row of its own: the same checks, named", async () => {
    await alone(1);
  });

  it(`with others: ${SEEDS} evenings end saved, or say that they are not`, async () => {
    const ends = { saved: 0, moved: 0, refused: 0 };
    const kinds = new Set<string>();
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const run = await evening(seed, true).catch((cause: unknown) => {
        throw new Error(`Seed ${seed}`, { cause });
      });
      const { copy } = run;
      if (run.typed === 0) continue;
      expect(vi.getTimerCount(), `seed ${seed}`).toBe(0);
      const end = copy.unsaved ? copy.notice?.kind : "saved";
      expect(Object.keys(ends), `seed ${seed}`).toContain(end);
      ends[end as keyof typeof ends] += 1;
      for (const kind of run.kinds) kinds.add(kind);
    }
    expect(Math.min(ends.saved, ends.moved)).toBeGreaterThan(SEEDS / 20);
    expect(kinds).toContain("published");
    expect(kinds).toContain("discarded");
    expect(kinds).toContain("someone_else");
  }, 120_000);
});

describe("C9 the real writer, over a database", () => {
  const schema = loadSchema({
    customTypes: [
      {
        ...{ id: "page", label: "Page", repeatable: true },
        json: {
          Main: {
            uid: { type: "UID" },
            title: { type: "Text" },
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
  let dir = "";
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("fills in and drops what `holds` allows for, so a lost save is known again", async () => {
    vi.useRealTimers();
    dir = await mkdtemp(join(tmpdir(), "cms-24-"));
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
      me: () => ERIN,
      who: async () => ({ kind: "ok", value: { person: { id: ERIN } } }),
    };
    const copy = Copy.of((await reader.get(id)) as DocumentDetail, wire, () => undefined) as Copy;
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
    dir = await mkdtemp(join(tmpdir(), "cms-24-f1-"));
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
      {
        me: () => ERIN,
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
});
