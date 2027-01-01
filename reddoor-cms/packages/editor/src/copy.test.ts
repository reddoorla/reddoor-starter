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
import type { Answer } from "./api.ts";
import { Copy, DELAY, holds, QUIET, teller, WAITS, type Content, type Wire } from "./copy.ts";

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
const code = (name: string, document?: DocumentDetail): Answer<DocumentDetail> => ({
  kind: "refused",
  message: `Said: ${name}.`,
  code: name,
  ...(document && { document }),
});
const LOST: Answer<DocumentDetail> = { kind: "failed" };
const OUT: Answer<DocumentDetail> = { kind: "signedOut" };

/** What `documents.ts` of core does with a save, in memory. The last test holds it to the real one. */
class Server {
  live: { revision: number } & Content = { revision: 7, uid: "a", data: { n: 0 }, meta: {} };
  draft: ({ version: number } & Content) | null = null;
  last = 0;
  bodies: Body[] = [];
  /** Everything that was saved, in the order it was. */
  saves: unknown[] = [];
  /** How many there were at the last discard. */
  discarded = 0;
  gone: "published" | "discarded" = "discarded";
  refuses: (data: unknown) => boolean = () => false;

  get document(): DocumentDetail {
    const { live, draft } = structuredClone({ live: this.live, draft: this.draft });
    return { id: "p", title: "Page", live, draft } as unknown as DocumentDetail;
  }
  put(body: Body): Answer<DocumentDetail> {
    this.bodies.push(body);
    const { version, base_revision: base } = body;
    if ((version === undefined) === (base === undefined)) return code("bad_body");
    if (this.draft !== null) {
      if (version !== this.draft.version) return code("stale", this.document);
    } else if (version !== undefined || base !== this.live.revision) {
      return code(version === undefined ? "published" : this.gone, this.document);
    }
    if (this.draft === null && body.release !== "next-publish") return code("bad_body");
    if (this.refuses(body.data)) return code("bad_shape");
    const from = this.draft ?? this.live;
    const { data, uid = from.uid, meta = from.meta } = structuredClone(body);
    this.#store({ uid, data, meta });
    return { kind: "ok", value: this.document };
  }
  #store(content: Content): void {
    this.last += 1;
    this.draft = { ...content, version: this.last };
    this.saves.push(content.data);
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
  /** The answers that were asked for and are not given yet, oldest first. */
  waiting: ((answer: Answer<DocumentDetail>) => void)[];
  told: string[];
  asked: () => number;
}
/** A copy of the server's page. `answer` is what a save gets; left out, the test gives it by hand. */
function rig(answer?: (body: Body, server: Server) => Answer<DocumentDetail>, me = ERIN): Rig {
  const server = new Server();
  const waiting: Rig["waiting"] = [];
  const told: string[] = [];
  let asked = 0;
  const wire: Wire = {
    put: (_, body) =>
      answer === undefined
        ? new Promise((resolve) => waiting.push(resolve))
        : Promise.resolve(answer(body as Body, server)),
    me: () => me,
    who: async () => {
      asked += 1;
      return { kind: "ok", value: { person: { id: me } } };
    },
  };
  const copy = Copy.of(server.document, wire, (one) =>
    told.push(one.notice?.kind ?? one.word),
  ) as Copy;
  return { server, copy, waiting, told, asked: () => asked };
}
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

  it("names no live revision when there is none", async () => {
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
});

describe("C2 a save that failed", () => {
  it("goes again after 2, 4, 8, 16 and 30 seconds, and then every 30, as the same save", async () => {
    let isDown = true;
    const { server, copy, asked } = rig((body, one) => {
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
    // Each time but the first it was asked who is signed in.
    expect(asked()).toBe(7);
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
    copy.now();
    await after(600_000);
    expect(server.bodies).toHaveLength(0);
    expect(copy.signedIn(ERIN)).toBe(false);
    // The server says no once more: no loop, a wait.
    await after(WAITS[0] - 1);
    expect(asked()).toBe(1);
    await after(1);
    expect([server.bodies.length, copy.notice?.kind]).toStrictEqual([0, "signedOut"]);
    copy.signedIn(ERIN);
    copy.signedIn(ERIN);
    await after(WAITS[0] + DELAY);
    expect([copy.word, server.saves]).toStrictEqual(["Saved", [{ n: 1 }, { n: 2 }]]);
  });

  const steps: [string, Answer<DocumentDetail> | undefined, number][] = [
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

  it("is asked before a save goes again, and another one's name ends it", async () => {
    let person = ERIN;
    const bodies: object[] = [];
    let copy: Copy | undefined = undefined;
    const wire: Wire = {
      put: async (_, body) => (bodies.push(body), LOST),
      me: () => ERIN,
      who: async () => {
        copy?.signedIn(person);
        return { kind: "ok", value: { person: { id: person } } };
      },
    };
    copy = Copy.of(new Server().document, wire, () => undefined) as Copy;
    type(copy, 1);
    await after(DELAY + 2_000);
    expect(bodies).toHaveLength(2);
    person = BOB;
    await after(600_000);
    expect([bodies.length, copy.unsaved]).toStrictEqual([2, false]);
  });

  it("is asked, and the answer was overtaken: it waits until it is known", async () => {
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
    expect([bodies.length, copy.notice?.kind]).toStrictEqual([1, "failed"]);
  });

  it("is not known yet: it is the first one who is", async () => {
    const wire: Wire = {
      put: async () => OUT,
      me: () => undefined,
      who: async () => ({ kind: "signedOut" }),
    };
    const copy = Copy.of(new Server().document, wire, () => undefined) as Copy;
    type(copy, 1);
    await after(DELAY);
    expect([copy.signedIn(ERIN), copy.signedIn(BOB)]).toStrictEqual([false, true]);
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

interface Run {
  copy: Copy;
  server: Server;
  typed: number;
  puts: number;
  kinds: Set<string>;
}
/**
 * One evening of one person, by its seed. A save may reach the server late, twice or never; its answer
 * may come late or be lost, and then the save may still arrive, after the ones that came later. With
 * `rivals` somebody else saves, publishes and discards. Everything that must always hold is looked at
 * after every step.
 */
async function evening(seed: number, rivals: boolean): Promise<Run> {
  const next = random(seed);
  const pick = (max: number) => Math.floor(next() * max);
  const server = new Server();
  const run = { typed: 0, puts: 0, kinds: new Set<string>() };
  // Some texts are ones that the server refuses, whenever it is asked.
  server.refuses = (data) => nOf(data) % 7 === 6;
  // Every page there was, in order: a change taken back is the same page once more.
  const pages: Content[] = [];
  const shaky = next();
  let isCalm = false;
  let open = 0;
  let theirs = false;
  const arrive = (body: Body): Answer<DocumentDetail> => {
    const before = server.saves.length;
    const answer = server.put(body);
    if (server.saves.length > before) {
      // Never over the text of somebody else. A draft that is started where it was discarded, from
      // the revision that is still live, is allowed: the server cannot tell it from a first one.
      expect(theirs && body.version !== undefined, "over somebody's text").toBe(false);
      theirs = false;
    }
    return answer;
  };
  const later = (ms: number, act: () => void) => void setTimeout(act, ms);
  const wire: Wire = {
    put: (_, body) =>
      new Promise((resolve) => {
        run.puts += 1;
        open += 1;
        expect(open, "one at a time").toBe(1);
        const give = (answer: Answer<DocumentDetail>) => {
          open -= 1;
          run.kinds.add(answer.kind === "refused" ? `${answer.code}` : answer.kind);
          resolve(answer);
        };
        const sent = structuredClone(body) as Body;
        const fate = isCalm || next() > shaky ? 0 : pick(6);
        const there = pick(isCalm ? 200 : 3_000);
        const back = there + pick(isCalm ? 200 : 3_000);
        if (fate === 0 || fate === 1) {
          later(there, () => {
            const answer = arrive(sent);
            later(back - there, () => give(answer));
          });
          // Twice: the second one's answer goes nowhere.
          if (fate === 1) later(there + pick(9_000), () => void arrive(sent));
        } else if (fate === 2) later(back, () => give(LOST));
        else if (fate === 3) later(back, () => give(OUT));
        else {
          // It is made, or will be: and the answer is that it failed, before it or after it.
          later(pick(9_000), () => void arrive(sent));
          later(back, () => give(LOST));
        }
      }),
    me: () => ERIN,
    who: async () => {
      if (!isCalm && next() < shaky / 4) return LOST as Answer<never>;
      later(pick(2_000), () => void copy.signedIn(ERIN));
      return { kind: "ok", value: { person: { id: ERIN } } };
    },
  };
  const copy = Copy.of(server.document, wire, () => look()) as Copy;
  function look(): void {
    const page = pages.at(-1) as Content;
    expect(copy.page === page, "older text over newer").toBe(true);
    if (!copy.unsaved) {
      const there = (server.draft ?? server.live).data;
      const was = [{ n: 0 }, ...server.saves];
      expect(rivals ? was : [there], "saved, and it is not").toContainEqual(page.data);
    }
    // In the order they were typed. A duplicate that came late was refused; but for one that starts a
    // draft where there is none any more, which the server cannot tell from a first one (gap 5).
    let at = 0;
    for (const data of server.saves.slice(server.discarded)) {
      if (typeof nOf(data) !== "number") continue;
      while (at < pages.length && nOf(pages[at]?.data) !== nOf(data)) at += 1;
      expect(at, "older over newer on the server").toBeLessThan(pages.length);
    }
  }
  const to = (page: Content) => {
    pages.push(page);
    copy.change(() => page);
  };
  pages.push(copy.page);
  for (let step = 0; step < 25; step += 1) {
    const act = pick(rivals ? 12 : 9);
    if (act < 6) {
      run.typed += 1;
      to({ uid: "a", data: { n: run.typed }, meta: {} });
    } else if (act < 8) {
      // Taken back, by one or by more.
      to(pages[pick(pages.length)] as Content);
    } else if (act === 8) copy.now();
    else if (act === 9) {
      server.rival({ n: `theirs ${step}` });
      theirs = true;
    } else if (act === 10) server.publish();
    else {
      theirs ||= server.draft !== null;
      server.discard();
    }
    look();
    await after(pick(next() < 0.2 ? 20_000 : 900));
    look();
  }
  isCalm = true;
  // Signed out in the bad hour, they come back.
  await after(60_000);
  copy.signedIn(ERIN);
  await after(60_000);
  look();
  // The last text may be one that is refused. Then that is said, until there is another.
  if (copy.notice?.kind === "refused") {
    run.kinds.add("ends refused");
    expect(nOf(copy.page.data) % 7).toBe(6);
    to({ uid: "a", data: { n: 1_001 }, meta: {} });
    await after(60_000);
    look();
  }
  return { copy, server, ...run };
}

describe("C8 any order of things", () => {
  const SEEDS = 3_000;
  it(`alone: ${SEEDS} evenings end with the last text on the server, and say so`, async () => {
    const kinds = new Set<string>();
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const run = await evening(seed, false).catch((cause: unknown) => {
        throw new Error(`Seed ${seed}`, { cause });
      });
      const { copy, server } = run;
      const end = [(server.draft ?? server.live).data, copy.unsaved, copy.notice];
      expect(end, `seed ${seed}`).toStrictEqual([copy.page.data, false, undefined]);
      expect(vi.getTimerCount(), `seed ${seed}`).toBe(0);
      for (const kind of run.kinds) kinds.add(kind);
    }
    // The generator did reach what it is here for.
    expect([...kinds].sort()).toStrictEqual([
      ...["bad_shape", "ends refused", "failed", "ok", "signedOut", "stale"],
    ]);
  }, 120_000);

  it(`with others: ${SEEDS} evenings end saved, or say that they are not`, async () => {
    const ends = { saved: 0, moved: 0 };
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
    expect(Math.min(...Object.values(ends))).toBeGreaterThan(SEEDS / 20);
    expect(kinds).toContain("published");
    expect(kinds).toContain("discarded");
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
});
