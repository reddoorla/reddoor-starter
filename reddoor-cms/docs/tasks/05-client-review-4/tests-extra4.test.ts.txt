// Rows for the mutants of fix 3's lines that the client tests leave alive. Each goes through
// createClient.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { loadSchema } from "../schema/load.ts";
import { createClient, QueryError, type ContentClient } from "./index.ts";

type Rec = Record<string, unknown>;
const model = (id: string, fields: string[]) => ({
  id,
  label: id,
  repeatable: true,
  status: true,
  format: "custom",
  json: {
    Main: {
      uid: { type: "UID" },
      ...Object.fromEntries(fields.map((field) => [field, { type: "Text" }])),
    },
  },
});
const SCHEMA = loadSchema({
  customTypes: [model("page", ["name", "note"]), model("Page", ["name"])],
  slices: [],
});

let dir: string;
let db: Db;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "client-05v-"));
  db = openDb({ url: `file:${join(dir, "test.db")}` });
  await migrate(db, migrations);
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

const DAY = "2026-01-01T00:00:00.000Z";
async function put(id: string, data: Rec, type = "page"): Promise<void> {
  await db.client.execute({
    sql: "insert into documents (id, type, uid, lang, locale_group, first_published_at, last_published_at, created_at, created_by) values (?, ?, ?, 'en-us', ?, ?, ?, '', '')",
    args: [id, type, id, id, DAY, DAY],
  });
  await db.client.execute({
    sql: "insert into revisions (document_id, data, reason, author, created_at) values (?, ?, 'import', '', '')",
    args: [id, JSON.stringify(data)],
  });
  await db.client.execute({
    sql: "update documents set published_revision = (select id from revisions where document_id = ?) where id = ?",
    args: [id, id],
  });
}

const client = (): ContentClient =>
  createClient({
    db,
    schema: SCHEMA,
    publicOrigin: "https://www.example.com",
    imageKey: "test-image-key-0123456789abcdefghij",
    routes: [],
  });
async function order(orderings: unknown): Promise<string> {
  const docs = await client().dangerouslyGetAll({ orderings } as never);
  return docs.map((doc) => doc.id).join(" ");
}

describe("orderings whose names are close", () => {
  it("asks a second field that starts with the same letter", async () => {
    await put("a", { name: "x", note: "zz" });
    await put("b", { name: "x", note: "aa" });
    expect(await order(["my.page.name", "my.page.note"])).toBe("b a");
  });

  it("asks the same field of a type whose id differs only in case", async () => {
    await put("a", { name: "zz" }, "Page");
    await put("b", { name: "aa" }, "Page");
    expect(await order(["my.page.name", "my.Page.name"])).toBe("b a");
  });
});

describe("the text of an ordering", () => {
  it.each(["my.page.name\tdesc", "my.page.name\n  desc", "\tmy.page.name desc\n"])(
    "is split at any white space: %j",
    async (text) => {
      await put("a", { name: "aa" });
      await put("b", { name: "zz" });
      expect(await order(text)).toBe("b a");
    },
  );
});

describe("an ordering that is falsy and not text", () => {
  it.each<[string, unknown]>([
    ["0", 0],
    ["NaN", Number.NaN],
    ["false", false],
    ["0n", 0n],
  ])("is refused by its type when it is %s, before any statement", async (_name, entry) => {
    const spy = vi.spyOn(db.client, "execute");
    for (const orderings of [entry, ["my.page.name", entry]]) {
      const error: unknown = await order(orderings).catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(QueryError);
      expect((error as Error).message).toBe("orderings: an entry must be a string or an object.");
    }
    expect(spy).not.toHaveBeenCalled();
    // The spy does see a read that is let through.
    await order("my.page.name");
    expect(spy).toHaveBeenCalled();
  });
});
