// Rows for round 2 of review: a repeated ordering, numbers that subtract to NaN, a field that is
// no text.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { loadSchema } from "../schema/load.ts";
import { createClient, QueryError, type CmsDocument, type ContentClient } from "./index.ts";
import { readOptions } from "./params.ts";

const KEY = "test-image-key-0123456789abcdefghij";
const model = (id: string) => ({
  id,
  label: id,
  repeatable: true,
  status: true,
  format: "custom",
  json: {
    Main: {
      uid: { type: "UID" },
      name: { type: "Text" },
      size: { type: "Number" },
      body: { type: "StructuredText" },
    },
  },
});
const SCHEMA = loadSchema({ customTypes: [model("page"), model("note")], slices: [] });

let dir: string;
let db: Db;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "client-05z-"));
  db = openDb({ url: `file:${join(dir, "test.db")}` });
  await migrate(db, migrations);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

// `data` is the stored text itself, so that a row can hold a number JSON.stringify cannot write.
async function put(id: string, data: string, first = "2026-01-01T00:00:00.000Z"): Promise<void> {
  await db.client.execute({
    sql: "insert into documents (id, type, uid, lang, locale_group, first_published_at, last_published_at, created_at, created_by) values (?, 'page', ?, 'en-us', ?, ?, ?, '', '')",
    args: [id, id, id, first, first],
  });
  await db.client.execute({
    sql: "insert into revisions (document_id, data, reason, author, created_at) values (?, ?, 'import', '', '')",
    args: [id, data],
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
    imageKey: KEY,
    routes: [{ type: "page", path: "/:uid" }],
  });
const ids = (docs: CmsDocument[]): string => docs.map((doc) => doc.id).join(" ");
const sorts = (orderings: unknown): unknown[] => readOptions({ orderings }, SCHEMA, true).orderings;

async function caught(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("nothing was thrown");
}

describe("a repeated ordering", () => {
  const name = { source: { kind: "field", type: "page", field: "name", fieldType: "Text" } };

  it("is read once, however often it is listed", () => {
    expect(sorts(Array.from({ length: 12_000 }, () => "my.page.name"))).toStrictEqual([
      { ...name, direction: "asc" },
    ]);
  });

  it("keeps the first of two directions for one field", async () => {
    expect(sorts(["my.page.name desc", "my.page.name"])).toStrictEqual([
      { ...name, direction: "desc" },
    ]);
    expect(sorts([{ field: "my.page.name" }, "my.page.name desc"])).toStrictEqual([
      { ...name, direction: "asc" },
    ]);
    await put("a", '{"name":"x"}');
    await put("b", '{"name":"y"}');
    const orderings = ["my.page.name desc", "my.page.name"];
    expect(ids(await client().getAllByType("page", { orderings }))).toBe("b a");
  });

  it("keeps a field of the same name on another type", () => {
    expect(sorts(["my.page.name", "my.note.name", "my.page.name"])).toStrictEqual([
      { ...name, direction: "asc" },
      {
        source: { kind: "field", type: "note", field: "name", fieldType: "Text" },
        direction: "asc",
      },
    ]);
  });

  it("keeps another field of the same type", () => {
    expect(sorts(["my.page.name", "my.page.size", "my.page.size desc"])).toStrictEqual([
      { ...name, direction: "asc" },
      {
        source: { kind: "field", type: "page", field: "size", fieldType: "Number" },
        direction: "asc",
      },
    ]);
  });

  it("keeps both publication dates, each once", () => {
    const dates = [
      "document.first_publication_date desc",
      "document.last_publication_date",
      "document.first_publication_date",
      "document.last_publication_date desc",
    ];
    expect(sorts(dates)).toStrictEqual([
      { source: { kind: "published", which: "first" }, direction: "desc" },
      { source: { kind: "published", which: "last" }, direction: "asc" },
    ]);
  });

  it("still refuses a bad entry that comes after a repeat", () => {
    expect(() => sorts(["my.page.name", "my.page.name", "my.page.nope"])).toThrow(QueryError);
  });

  it("uses the entries after a repeat", async () => {
    await put("a", '{"name":"x","size":1}');
    await put("b", '{"name":"x","size":2}');
    const orderings = ["my.page.name", "my.page.name desc", "my.page.size desc"];
    expect(ids(await client().getAllByType("page", { orderings }))).toBe("b a");
  });
});

describe("a type called document", () => {
  const named = (id: string) => ({
    ...model(id),
    json: { Main: { first: { type: "Text" }, last: { type: "Text" } } },
  });

  it("keeps its fields first and last apart from the two publication dates", () => {
    const own = loadSchema({ customTypes: [named("document")], slices: [] });
    for (const which of ["first", "last"]) {
      const orderings = [`document.${which}_publication_date`, `my.document.${which} desc`];
      expect(readOptions({ orderings }, own, true).orderings).toStrictEqual([
        { source: { kind: "published", which }, direction: "asc" },
        {
          source: { kind: "field", type: "document", field: which, fieldType: "Text" },
          direction: "desc",
        },
      ]);
    }
  });

  it("sorts by the field after the date", async () => {
    const own = loadSchema({ customTypes: [named("document")], slices: [] });
    for (const [id, first] of [
      ["a", "z"],
      ["b", "y"],
    ] as const) {
      await db.client.execute({
        sql: "insert into documents (id, type, uid, lang, locale_group, first_published_at, last_published_at, created_at, created_by) values (?, 'document', null, 'en-us', ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '', '')",
        args: [id, id],
      });
      await db.client.execute({
        sql: "insert into revisions (document_id, data, reason, author, created_at) values (?, ?, 'import', '', '')",
        args: [id, JSON.stringify({ first, last: first })],
      });
      await db.client.execute({
        sql: "update documents set published_revision = (select id from revisions where document_id = ?) where id = ?",
        args: [id, id],
      });
    }
    const c = createClient({
      db,
      schema: own,
      publicOrigin: "https://www.example.com",
      imageKey: KEY,
      routes: [],
    });
    for (const which of ["first", "last"]) {
      const orderings = [`document.${which}_publication_date`, `my.document.${which}`];
      expect(ids(await c.getAllByType("document", { orderings }))).toBe("b a");
    }
  });
});

describe("an ordering that is neither text nor an object", () => {
  const thrower = Object.assign(() => 0, {
    toString(): string {
      throw new Error("mine");
    },
  });
  const speaker = Object.assign(() => 0, { toString: () => "my.page.name" });
  const bare = Object.setPrototypeOf(() => 0, null) as unknown;

  it.each<[string, unknown]>([
    ["a function whose toString throws", thrower],
    ["a function whose toString names a field", speaker],
    ["a function with no prototype", bare],
    ["a number", 7],
    ["true", true],
    ["a symbol", Symbol("my.page.name")],
    ["a bigint", 7n],
  ])("refuses %s, before any statement", async (_name, entry) => {
    const spy = vi.spyOn(db.client, "execute");
    for (const orderings of [entry, ["my.page.name", entry]]) {
      const error = await caught(() => client().getAllByType("page", { orderings } as never));
      expect(error).toBeInstanceOf(QueryError);
      expect(error.message).toBe("orderings: an entry must be a string or an object.");
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it("refuses a hole in the list as the empty name", async () => {
    const orderings: unknown[] = ["my.page.name"];
    orderings[2] = "my.page.size";
    const error = await caught(() => client().getAllByType("page", { orderings } as never));
    expect(error).toBeInstanceOf(QueryError);
    expect(error.message).toBe(
      'orderings: "" is not a publication date or a my.type.field of this site\'s models.',
    );
  });
});

describe("numbers in an ordering", () => {
  it("passes two equal infinite numbers on to the next ordering", async () => {
    await put("a", '{"size":1e999,"name":"zz"}');
    await put("b", '{"size":1e999,"name":"aa"}');
    const c = client();
    expect(ids(await c.getAllByType("page", { orderings: ["my.page.size", "my.page.name"] }))).toBe(
      "b a",
    );
    expect(
      ids(await c.getAllByType("page", { orderings: ["my.page.size desc", "my.page.name desc"] })),
    ).toBe("a b");
  });

  it("passes two equal numbers on to the next ordering", async () => {
    await put("a", '{"size":7,"name":"zz"}');
    await put("b", '{"size":7,"name":"aa"}');
    const orderings = ["my.page.size", "my.page.name"];
    expect(ids(await client().getAllByType("page", { orderings }))).toBe("b a");
  });

  it("puts a smaller number first, and an infinite one last", async () => {
    await put("a", '{"size":1e999}');
    await put("b", '{"size":10}');
    await put("c", '{"size":9}');
    await put("d", '{"size":-1e999}');
    const c = client();
    expect(ids(await c.getAllByType("page", { orderings: "my.page.size" }))).toBe("d c b a");
    expect(ids(await c.getAllByType("page", { orderings: "my.page.size desc" }))).toBe("a b c d");
  });
});

describe("an ordering whose field or direction is no text", () => {
  const bare = Object.create(null) as object;

  it.each<[string, unknown]>([
    ["an object with no prototype", { field: bare }],
    ["a number", { field: 7 }],
    ["a list", { field: ["my.page.name"] }],
    ["true", { field: true }],
    ["a String object", { field: new String("my.page.name") }],
  ])("refuses a field that is %s, before any statement", async (_name, orderings) => {
    const spy = vi.spyOn(db.client, "execute");
    const error = await caught(() => client().getAllByType("page", { orderings } as never));
    expect(error).toBeInstanceOf(QueryError);
    expect(error.message).toBe("orderings: field must be a string.");
    expect(spy).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ["an object with no prototype", bare],
    ["a list", ["desc"]],
    ["a String object", new String("desc")],
    ["a number", 1],
  ])("refuses a direction that is %s", async (_name, direction) => {
    const orderings = { field: "my.page.name", direction };
    const error = await caught(() => client().getAllByType("page", { orderings } as never));
    expect(error).toBeInstanceOf(QueryError);
    expect(error.message).toBe('orderings: the direction of "my.page.name" must be asc or desc.');
  });

  it("reads a null field as the empty name", async () => {
    const error = await caught(() =>
      client().getAllByType("page", { orderings: { field: null } } as never),
    );
    expect(error).toBeInstanceOf(QueryError);
    expect(error.message).toBe(
      'orderings: "" is not a publication date or a my.type.field of this site\'s models.',
    );
  });
});
