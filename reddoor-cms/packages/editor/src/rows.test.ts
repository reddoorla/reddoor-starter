import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import type { DocumentDetail } from "@reddoorla/cms-core";
import { Copy, DELAY, holds, WAITS, type Saving, type Wire, type Content } from "./copy.ts";
const ERIN = "u-erin";
const doc = (n = 0, version?: number) =>
  ({
    id: "p",
    title: "P",
    live: { revision: 7, uid: "a", data: { n: 0 }, meta: {} },
    draft: version === undefined ? null : { version, uid: "a", data: { n }, meta: {} },
  }) as unknown as DocumentDetail;
const LOST: Saving = { kind: "failed" };
const OUT: Saving = { kind: "signedOut" };
const no = (code: string, status: number): Saving => ({
  kind: "refused",
  message: "Said.",
  code,
  status,
});
const type = (copy: Copy, n: number) => copy.change((page) => ({ ...page, data: { n } }));
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const ok = (id: string) => ({ kind: "ok" as const, value: { person: { id } } });
function made(fates: Saving[], wire: Partial<Wire> = {}) {
  const sent: number[] = [];
  const persons: string[] = [];
  const copy = Copy.of(
    doc(),
    ERIN,
    {
      who: async () => ok(ERIN),
      put: async (_, body, person) => {
        const { n } = (body as { data: { n: number } }).data;
        sent.push(n);
        persons.push(person);
        return fates.shift() ?? { kind: "ok", value: doc(n, sent.length) };
      },
      ...wire,
    },
    () => undefined,
  ) as Copy;
  return { copy, sent, persons };
}
describe("rows", () => {
  it("T1 a 401 is no lost answer: refused after the sign-in, the next change goes by itself", async () => {
    const { copy, sent } = made([OUT, no("address_taken", 409)]);
    type(copy, 1);
    await after(DELAY);
    copy.signedIn(ERIN);
    await after(WAITS[0]);
    expect([sent, copy.notice?.kind]).toStrictEqual([[1, 1], "refused"]);
    type(copy, 2);
    await after(DELAY);
    expect([sent, copy.word]).toStrictEqual([[1, 1, 2], "Saved"]);
  });
  it("T2 lost, then a 401, then refused (403), and taken back: it may be there, so it is not called saved", async () => {
    const { copy } = made([LOST, OUT, no("not_allowed", 403)]);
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
  it("T8 tried for ever: still after an hour", async () => {
    const { copy, sent } = made(Array.from({ length: 1000 }, () => LOST));
    type(copy, 1);
    await after(3_600_000);
    const then = sent.length;
    await after(30_000);
    expect(sent).toHaveLength(then + 1);
  });
  it("T9 a name added to a link to a file is a difference", () => {
    const page = (data: unknown): Content => ({ uid: "a", data, meta: {} });
    const link = { link_type: "Media", id: "x", url: "/f" };
    expect(holds(page({ l: link }), page({ l: { ...link, name: "f.pdf" } }))).toBe(false);
  });
});
