// Tests C of docs/tasks/24-working-copy.md: the working copy against a server whose answers come late,
// out of order, twice or not at all. No browser.
import { type DocumentDetail } from "@reddoorla/cms-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Copy, type Content, type Saving, type Wire } from "./copy.ts";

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
  /** A text whose address another page has: refused after the version check, so it is not there. */
  takenAddress: (uid: string | null) => boolean = () => false;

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
    if (this.takenAddress(body.uid ?? null)) return code("address_taken", undefined, 409);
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

const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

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
  // The address "b" is another page's all evening: typed now and then, it is refused after the version check.
  server.takenAddress = (uid) => uid === "b";
  const initial = contentOf(server.live);
  // Who is signed in on the server, and who the app knows. It learns of a sign-in at once, and of a
  // sign-out only when it is asked or a save is refused. Rule 8.
  let session: string | undefined = ERIN;
  // Bumped at every change of session: a request is a delivery of a cookie, so one sent in an earlier session
  // arrives as signed out, however late it comes.
  let epoch = 0;
  let known: string | undefined = ERIN;
  // How many times the app asked who is there.
  let asks = 0;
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
    session = undefined;
    epoch += 1;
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
    sentIn: number,
  ): Saving => {
    if (session === undefined || sentIn !== epoch) {
      return { kind: "signedOut" };
    }
    // A request refused for who may write, or from another origin, is so whoever it is for (403 comes first).
    if (forbidden) return code("not_allowed", undefined, 403);
    if (person !== session) {
      return {
        kind: "refused",
        message: "Somebody else is signed in here now.",
        code: "someone_else",
      };
    }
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
          const mine = request.open;
          if (request.open) {
            request.open = false;
            if (out === request) out = undefined;
          }
          run.kinds.add(answer.kind === "refused" ? `${answer.code}` : answer.kind);
          // A 401 or somebody else's name: the copy asks who is there by the time it takes the answer in, so
          // that a sign-in or a sign-out is not waited for in silence (rule 8).
          if (
            mine &&
            (answer.kind === "signedOut" ||
              (answer.kind === "refused" && answer.code === "someone_else"))
          ) {
            later(0, () => {
              if (copy.notice?.kind === "signedOut") {
                must(asks > asksAtSend, "nobody is asked after a 401");
              }
            });
          }
          // Somebody else is here: the copy is given up, or says it waits for a sign-in; it is not "refused".
          if (
            answer.kind === "refused" &&
            answer.code === "someone_else" &&
            out === undefined &&
            mine
          ) {
            later(0, () =>
              must(
                copy.notice?.kind === "signedOut" || !copy.unsaved,
                "another's name is no sign-out",
              ),
            );
          }
          resolve(answer);
        };
        const asksAtSend = asks;
        const sent = structuredClone(body) as Body;
        const typed = typist.get(nOf(sent.data));
        const fate = isCalm || next() > shaky ? 0 : pick(6);
        const there = pick(isCalm ? 200 : 3_000);
        const back = there + pick(isCalm ? 200 : 3_000);
        // The same request, delivered twice, gets the same answer: the refusal is decided once, for it.
        const forbidden = !isCalm && next() < 0.05;
        const sentIn = epoch;
        const arriving = () => arrive(sent, person, typed, forbidden, sentIn);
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
    who: async () => {
      asks += 1;
      if (session === undefined) {
        known = undefined;
        return { kind: "signedOut" };
      }
      // The session may end as it is asked.
      if (!isCalm && next() < shaky / 8) {
        endSession();
        known = undefined;
        return { kind: "signedOut" };
      }
      if (!isCalm && next() < shaky / 4) return { kind: "failed" };
      const answered = session;
      later(0, () => {
        known = answered;
        tellCopy(answered);
      });
      return { kind: "ok", value: { person: { id: answered } } };
    },
  };
  const open = (person: string): Copy =>
    Copy.of(server.document, person, wire, () => look()) as Copy;
  let copy = open(ERIN);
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
    if (copy.owner !== person) {
      copy = open(person);
      // The new copy starts from what the server has, so its save over it is not over somebody else's text.
      theirs = false;
      pages.push(copy.page);
    }
    look();
  }
  function signIn(person: string): void {
    session = known = person;
    epoch += 1;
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
    if (known === undefined) return;
    pages.push(page);
    typist.set(nOf(page.data), known);
    copy.change(() => page);
  };
  pages.push(copy.page);
  for (let step = 0; step < 25; step += 1) {
    const act = pick(rivals ? 17 : 12);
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
    } else if (rivals && act === 14) {
      // Another tab signs somebody in: this one does not know.
      session = session === BOB ? ERIN : BOB;
      epoch += 1;
    } else if (rivals && act === 15) void wire.who();
    else signIn(rivals && session !== BOB ? BOB : ERIN);
    look();
    await after(pick(next() < 0.2 ? 20_000 : 900));
    if (failed !== undefined) throw failed;
    look();
    if (failed !== undefined) throw failed;
  }
  isCalm = true;
  // Signed out in the bad hour, they come back.
  await after(60_000);
  // The server answers again: what failed went by itself, without a sign-in to set it going.
  must(session === undefined || copy.notice?.kind !== "failed", "stopped trying");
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
  expect([copy.unsaved, copy.notice], `seed ${seed}`).toStrictEqual([false, undefined]);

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
      ...[
        "address_taken",
        "bad_shape",
        "ends refused",
        "failed",
        "not_allowed",
        "ok",
        "signedOut",
        "stale",
      ],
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
