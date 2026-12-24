// Rows that kill the mutants of fix 1's lines that the other client tests leave alive.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { imageSignature, verifyImageSignature } from "../media/sign.ts";
import { loadSchema } from "../schema/load.ts";
import { prismicDate } from "./client.ts";
import {
  createClient,
  NotFoundError,
  QueryError,
  type CmsDocument,
  type ContentClient,
} from "./index.ts";

type Rec = Record<string, unknown>;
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
      Name: { type: "Text" },
      link: { type: "Link" },
      other: { type: "Link" },
    },
  },
});
const SCHEMA = loadSchema({ customTypes: [model("page"), model("note")], slices: [] });

let dir: string;
let db: Db;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "client-05y-"));
  db = openDb({ url: `file:${join(dir, "test.db")}` });
  await migrate(db, migrations);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

interface Put {
  type?: string;
  uid?: string | null;
  last?: string | null;
  data?: unknown;
  rawData?: Uint8Array;
}

async function put(id: string, row: Put = {}): Promise<void> {
  await db.client.execute({
    sql: "insert into documents (id, type, uid, lang, locale_group, first_published_at, last_published_at, created_at, created_by) values (?, ?, ?, 'en-us', ?, '2026-01-01T00:00:00.000Z', ?, '', '')",
    args: [id, row.type ?? "page", row.uid === undefined ? id : row.uid, id, row.last ?? null],
  });
  await db.client.execute({
    sql: "insert into revisions (document_id, data, reason, author, created_at) values (?, ?, 'import', '', '')",
    args: [id, row.rawData ?? JSON.stringify(row.data ?? {})],
  });
  await db.client.execute({
    sql: "update documents set published_revision = (select id from revisions where document_id = ?) where id = ?",
    args: [id, id],
  });
}

const client = (path = "/:uid"): ContentClient =>
  createClient({
    db,
    schema: SCHEMA,
    publicOrigin: "https://www.example.com",
    imageKey: KEY,
    routes: [{ type: "page", path }],
  });
const to = (id: string): Rec => ({ link_type: "Document", id });
const ids = (docs: CmsDocument[]): string => docs.map((doc) => doc.id).join(" ");

async function caught(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("nothing was thrown");
}

describe("stored dates", () => {
  // A server returns the text after a NUL; the file: driver cuts it off.
  it.each([
    "2026-01-01T09:00:00Z\0junk",
    "2026-01-01T09:00:00+0200\0",
    "2026-01-01t09:00:00Z",
    "2026-01-01T09:00:00z",
  ])("leaves %j as it is", (text) => {
    expect(prismicDate(text)).toBe(text);
  });

  it("writes a date the same on a host ahead of UTC", () => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(-540);
    expect(prismicDate("2026-01-01T09:00:00Z")).toBe("2026-01-01T09:00:00+0000");
  });

  it("orders by the last date as text, an absent one before an empty one", async () => {
    await put("a", { last: "2026-01-01T09:00:00+02:00" });
    await put("b", { last: "2026-01-01T08:00:00Z" });
    await put("c", { last: "" });
    await put("d", { last: null });
    const orderings = "document.last_publication_date";
    expect(ids(await client().getAllByType("page", { orderings }))).toBe("d c b a");
  });
});

describe("an unreadable row", () => {
  it("names the document by its id, and is neither a missing page nor a bad call", async () => {
    await put("D", { uid: "address", rawData: new Uint8Array([0x22, 0xff, 0x22]) });
    const error = await caught(() => client().getByUID("page", "address"));
    expect(error.message).toBe('The published data of document "D" cannot be read as UTF-8 JSON.');
    expect(error).not.toBeInstanceOf(NotFoundError);
    expect(error).not.toBeInstanceOf(QueryError);
  });
});

describe("ill-formed text", () => {
  it.each(["ab\ud800cd", "\udc00abcd", "abcd\ud800"])("finds nothing for %j", async (text) => {
    await put("x", { uid: text.replace(/\p{Surrogate}/u, "\ufffd") });
    const c = client();
    const spy = vi.spyOn(db.client, "execute");
    expect(await caught(() => c.getByUID("page", text))).toBeInstanceOf(NotFoundError);
    expect(await c.getAllByType("page", { lang: text })).toStrictEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("fetchLinks", () => {
  it("reads a field of one name from each type, and names that differ in case", async () => {
    await put("p", { data: { name: "p", Name: "P" } });
    await put("n", { type: "note", data: { name: "n", Name: "N" } });
    await put("home", { data: { link: to("p"), other: to("n") } });
    const { data } = await client().getByID("home", {
      fetchLinks: ["page.name", "page.Name", "note.name"],
    });
    expect((data.link as Rec).data).toStrictEqual({ name: "p", Name: "P" });
    expect((data.other as Rec).data).toStrictEqual({ name: "n" });
  });
});

describe("the keys of an ordering", () => {
  it("names the first unknown one as written, and reads own keys only", async () => {
    const c = client();
    const orderings = { field: "my.page.name", zeta: 1, alpha: 1 };
    const error = await caught(() => c.getAllByType("page", { orderings } as never));
    expect(error).toBeInstanceOf(QueryError);
    expect(error.message).toBe('orderings: the key "zeta" is not supported.');
    const own = Object.assign(Object.create({ zeta: 1 }) as object, { field: "my.page.name" });
    expect(await c.getAllByType("page", { orderings: own } as never)).toStrictEqual([]);
  });
});

describe("spaces and marks in an address", () => {
  it.each([
    [" ", "/%20/about"],
    [" a ", "/%20a%20/about"],
    ["e\u0301", "/e%CC%81/about"],
  ])("keeps those of uid %j", async (uid, url) => {
    await put("D", { uid });
    expect((await client("/:uid/about").getByID("D")).url).toBe(url);
  });
});

describe("signatures", () => {
  it("refuses a String object", () => {
    const image = { id: "a", rect: "", fpX: "", fpY: "" };
    const good = imageSignature(KEY, image);
    expect(verifyImageSignature(KEY, image, good)).toBe(true);
    expect(verifyImageSignature(KEY, image, Object(good) as never)).toBe(false);
  });
});
