// Rows for the mutants of fix 2's lines that the client tests leave alive. Each goes through
// createClient.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
  customTypes: [
    model("page", ["name", "Name", "title", "extra", "xy"]),
    model("note", ["name"]),
    model("pagex", ["y"]),
  ],
  slices: [],
});

let dir: string;
let db: Db;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "client-05w-"));
  db = openDb({ url: `file:${join(dir, "test.db")}` });
  await migrate(db, migrations);
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

const DAY = "2026-01-01T00:00:00.000Z";
async function put(id: string, data: Rec, type = "page", last = DAY): Promise<void> {
  await db.client.execute({
    sql: "insert into documents (id, type, uid, lang, locale_group, first_published_at, last_published_at, created_at, created_by) values (?, ?, ?, 'en-us', ?, ?, ?, '', '')",
    args: [id, type, id, id, DAY, last],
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

describe("orderings that are not repeats", () => {
  it("asks a second field of the same field type", async () => {
    await put("a", { name: "x", title: "zz" });
    await put("b", { name: "x", title: "aa" });
    expect(await order(["my.page.name", "my.page.title"])).toBe("b a");
  });

  it("asks the fourth of four fields", async () => {
    await put("a", { extra: "zz" });
    await put("b", { extra: "aa" });
    expect(await order(["my.page.name", "my.page.title", "my.page.xy", "my.page.extra"])).toBe(
      "b a",
    );
  });

  it("asks a field of the same name on another type", async () => {
    await put("a", { name: "zz" }, "note");
    await put("b", { name: "aa" }, "note");
    expect(await order(["my.page.name", "my.note.name"])).toBe("b a");
  });

  it("asks the last date after an equal first date", async () => {
    await put("a", {}, "page", "2026-02-02T00:00:00.000Z");
    await put("b", {}, "page", "2026-02-01T00:00:00.000Z");
    const dates = ["document.first_publication_date", "document.last_publication_date"];
    expect(await order(dates)).toBe("b a");
  });

  it("asks fields that differ only in case, or only in where the dot is", async () => {
    await put("a", { name: "x", Name: "zz" });
    await put("b", { name: "x", Name: "aa" });
    expect(await order(["my.page.name", "my.page.Name"])).toBe("b a");
    await put("c", { y: "zz" }, "pagex");
    await put("d", { y: "aa" }, "pagex");
    expect(await order(["my.page.xy", "my.pagex.y"])).toBe("a b d c");
  });
});

describe("the field of an ordering object", () => {
  it("is read in its own case", async () => {
    await put("a", { name: "aa", Name: "zz" });
    await put("b", { name: "zz", Name: "aa" });
    expect(await order({ field: "my.page.Name" })).toBe("b a");
  });

  it.each<[string, unknown, string]>([
    ["0", 0, "orderings: field must be a string."],
    ["false", false, "orderings: field must be a string."],
    ["a bigint", 7n, "orderings: field must be a string."],
    ["a symbol", Symbol("my.page.name"), "orderings: field must be a string."],
    ["a function", () => "my.page.name", "orderings: field must be a string."],
    [
      "text with spaces round it",
      " my.page.name ",
      'orderings: " my.page.name " is not a publication date or a my.type.field of this site\'s models.',
    ],
  ])("is refused when it is %s", async (_name, field, message) => {
    const error: unknown = await order({ field }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(QueryError);
    expect((error as Error).message).toBe(message);
  });
});
