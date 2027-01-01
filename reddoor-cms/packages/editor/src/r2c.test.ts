// Round 2, correctness. Copy to packages/editor/src/ and run with vitest.
import { mkdtemp } from "node:fs/promises";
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
import { afterEach, describe, expect, it, vi } from "vitest";
import { Copy, type Saving, type Wire } from "./copy.ts";

const ADA = "u-ada";
const WHO: Who = { kind: "person", id: ADA, role: "editor" };
const ok = (id: string) => ({ kind: "ok" as const, value: { person: { id } } });
const schema = loadSchema({
  customTypes: [
    {
      id: "page",
      label: "Page",
      repeatable: true,
      json: { Main: { uid: { type: "UID" }, title: { type: "Text" }, old: { type: "Text" } } },
    },
  ],
  slices: [],
});
async function real() {
  const db = openDb({ url: `file:${join(await mkdtemp(join(tmpdir(), "r2c-")), "cms.db")}` });
  await migrate(db, migrations);
  const options = {
    db,
    schema,
    publicOrigin: "https://www.example.com",
    imageKey: "test-image-key-0123456789abcdefghij",
    routes: [{ type: "page", path: "/:uid" }],
  } as unknown as ClientOptions;
  const writer = createWriter(options);
  const make = async (uid: string) =>
    (
      (await writer.create({ type: "page", uid, release: "next-publish" }, WHO)) as {
        document: DocumentDetail;
      }
    ).document;
  return { db, options, writer, reader: createReader(options), make };
}
const answerOf = (a: Awaited<ReturnType<ReturnType<typeof createWriter>["save"]>>): Saving =>
  "document" in a
    ? { kind: "ok", value: a.document }
    : ({ kind: "refused", ...a.refused } as Saving);
afterEach(() => vi.useRealTimers());

describe("round 2, correctness", () => {
  it("K1 no answer, then address_taken: the corrected address is sent", async () => {
    const { db, writer, reader, make } = await real();
    await make("taken");
    const page = await make("mine");
    const sent: unknown[] = [];
    let n = 0;
    // As the app: who() answers, and then tells the copy.
    const wire: Wire = {
      who: async () => {
        queueMicrotask(() => copy.signedIn(ADA));
        return ok(ADA);
      },
      put: async (_, body) => {
        sent.push((body as { uid?: string }).uid);
        if (++n === 1) return { kind: "failed" }; // never arrived
        return answerOf(await writer.save(page.id, body as Record<string, unknown>, WHO));
      },
    };
    const copy: Copy = Copy.of(page, ADA, wire, () => undefined) as Copy;
    copy.change((p) => ({ ...p, uid: "taken" }));
    await vi.waitFor(() => expect(copy.notice?.kind).toBe("refused"), 5000);
    copy.change((p) => ({ ...p, uid: "free", data: { title: "An hour of work" } }));
    for (let i = 0; i < 3; i += 1) {
      copy.now();
      await new Promise((r) => setTimeout(r, 2300));
    }
    console.log("K1", sent, copy.notice, (await reader.get(page.id))?.draft);
    await db.close();
    expect(copy.unsaved).toBe(false);
  }, 30_000);

  it("K1b control: the same with no lost answer is saved", async () => {
    const { db, writer, make } = await real();
    await make("taken");
    const page = await make("mine");
    const copy = Copy.of(
      page,
      ADA,
      {
        who: async () => ok(ADA),
        put: async (_, b) =>
          answerOf(await writer.save(page.id, b as Record<string, unknown>, WHO)),
      },
      () => undefined,
    ) as Copy;
    copy.change((p) => ({ ...p, uid: "taken" }));
    await vi.waitFor(() => expect(copy.notice?.kind).toBe("refused"), 5000);
    copy.change((p) => ({ ...p, uid: "free" }));
    await vi.waitFor(() => expect(copy.unsaved).toBe(false), 5000);
    await db.close();
  }, 30_000);

  it("K2 gap 7: a text that landed, resent once its field is gone, is `stale`, never 400", async () => {
    const { db, options, writer, make } = await real();
    const page = await make("mine");
    const body = { version: 1, data: { title: "t", old: "x" } };
    expect("document" in (await writer.save(page.id, body, WHO))).toBe(true);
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
    const again = await createWriter({ ...options, schema: later }).save(page.id, body, WHO);
    const fresh = await createWriter({ ...options, schema: later }).save(
      page.id,
      { ...body, version: 2 },
      WHO,
    );
    console.log(
      "K2",
      "refused" in again && [again.refused.status, again.refused.code],
      "refused" in fresh && [fresh.refused.status, fresh.refused.code],
    );
    await db.close();
    expect("refused" in again && again.refused.code).toBe("stale");
  });
});
