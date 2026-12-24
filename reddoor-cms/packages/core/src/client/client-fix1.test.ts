// Rows for round 1 of review: stored bytes, what a call loads, dates, ill-formed text, addresses.
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { asLink, type LinkField } from "@prismicio/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { imageSignature, verifyImageSignature } from "../media/sign.ts";
import { loadSchema } from "../schema/load.ts";
import {
  createClient,
  NotFoundError,
  QueryError,
  type ClientOptions,
  type CmsDocument,
  type ContentClient,
  type Route,
} from "./index.ts";

type Rec = Record<string, unknown>;
const KEY = "test-image-key-0123456789abcdefghij";
const ORIGIN = "https://www.example.com";
const PATHS: readonly Route[] = [
  { type: "page", path: "/:uid" },
  { type: "note", path: "/n/:uid" },
];
const FIRST = "2026-01-01T00:00:00.000Z";
const LAST = "2026-01-02T00:00:00.000Z";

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
      link: { type: "Link" },
      rows: { type: "Group", config: { fields: { link: { type: "Link" } } } },
    },
  },
});
const SCHEMA = loadSchema({ customTypes: [model("page"), model("note")], slices: [] });

// A local sqld, found as in db/remote.test.ts: SQLD_BIN, or one on PATH.
function findSqld(): string | undefined {
  if (process.env.SQLD_BIN) return process.env.SQLD_BIN;
  for (const place of (process.env.PATH ?? "").split(delimiter)) {
    if (!place) continue;
    try {
      accessSync(join(place, "sqld"), constants.X_OK);
      return join(place, "sqld");
    } catch {
      // not in this directory
    }
  }
  return undefined;
}
const binary = findSqld();

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (typeof address === "object" && address !== null) resolve(address.port);
        else reject(new Error("no port"));
      });
    });
  });
}

let dir: string;
let db: Db;
let stopServer: (() => Promise<void>) | undefined;

async function startServer(path: string): Promise<string> {
  const port = await freePort();
  const child = spawn(path, ["--db-path", dir, "--http-listen-addr", `127.0.0.1:${port}`], {
    env: { PATH: process.env.PATH ?? "" },
    stdio: "ignore",
  });
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  const kill = () => void child.kill("SIGTERM");
  process.once("exit", kill);
  stopServer = async () => {
    process.off("exit", kill);
    kill();
    await exited;
  };
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      if ((await fetch(`${url}/health`)).ok) return url;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) throw new Error("sqld did not answer GET /health");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function start(kind: "file" | "sqld"): Promise<void> {
  dir = await mkdtemp(join(tmpdir(), "client-05f-"));
  const url = kind === "file" ? `file:${join(dir, "test.db")}` : await startServer(String(binary));
  db = openDb({ url });
  await migrate(db, migrations);
}

async function stop(): Promise<void> {
  vi.restoreAllMocks();
  await db.close();
  await stopServer?.();
  stopServer = undefined;
  await rm(dir, { recursive: true, force: true });
}

interface Put {
  type?: string;
  uid?: string | null;
  lang?: string;
  first?: string | null;
  last?: string | null;
  data?: unknown;
  // Bound as they are, in place of `data` and of no tags.
  rawData?: string | Uint8Array;
  rawTags?: string | Uint8Array;
  // Stores bytes as text, not as a blob.
  asText?: boolean;
}

async function put(id: string, row: Put = {}): Promise<void> {
  await db.client.execute({
    sql: "insert into documents (id, type, uid, lang, locale_group, first_published_at, last_published_at, created_at, created_by) values (?, ?, ?, ?, ?, ?, ?, '', '')",
    args: [
      id,
      row.type ?? "page",
      row.uid === undefined ? id : row.uid,
      row.lang ?? "en-us",
      id,
      row.first === undefined ? FIRST : row.first,
      row.last === undefined ? LAST : row.last,
    ],
  });
  const value = row.asText === true ? "cast(? as text)" : "?";
  await db.client.execute({
    sql: `insert into revisions (document_id, data, tags, reason, author, created_at) values (?, ${value}, ${value}, 'import', '', '')`,
    args: [id, row.rawData ?? JSON.stringify(row.data ?? {}), row.rawTags ?? "[]"],
  });
  await db.client.execute({
    sql: "update documents set published_revision = (select id from revisions where document_id = ?) where id = ?",
    args: [id, id],
  });
}

const client = (extra: Partial<ClientOptions> = {}): ContentClient =>
  createClient({
    db,
    schema: SCHEMA,
    publicOrigin: ORIGIN,
    imageKey: KEY,
    routes: PATHS,
    ...extra,
  });
const to = (id: string): Rec => ({ link_type: "Document", id });
const ids = (docs: CmsDocument[]): string => docs.map((doc) => doc.id).join(" ");
const utf8 = (text: string) => new TextEncoder().encode(text);
// The text with each "~" as the byte 0xFF, which UTF-8 never holds.
const broken = (text: string) => utf8(text).map((byte) => (byte === 0x7e ? 0xff : byte));

async function caught(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("nothing was thrown");
}
async function unreadable(
  run: () => Promise<unknown>,
  column: "data" | "tags",
  id: string,
): Promise<void> {
  const error = await caught(run);
  expect(error).toBeInstanceOf(Error);
  expect({
    name: error.name,
    code: (error as Error & { code?: unknown }).code,
    message: error.message,
  }).toStrictEqual({
    name: "StoredDataError",
    code: "INVALID_STORED_JSON",
    message: `The published ${column} of document "${id}" cannot be read as UTF-8 JSON.`,
  });
}
async function refused(run: () => Promise<unknown>, message: string): Promise<void> {
  const error = await caught(run);
  expect(error).toBeInstanceOf(QueryError);
  expect(error.message).toBe(message);
}

// The documents whose data each statement of a call brought back, sorted.
async function loaded(run: () => Promise<unknown>): Promise<string[]> {
  const spy = vi.spyOn(db.client, "execute");
  await run();
  const out: string[] = [];
  for (const result of spy.mock.results) {
    const { columns, rows } = (await result.value) as {
      columns: string[];
      rows: { id: string; data: unknown }[];
    };
    if (!columns.includes("data")) continue;
    const read = rows.flatMap((row) => (row.data === null ? [] : [row.id]));
    out.push(read.sort().join(" "));
  }
  spy.mockRestore();
  return out;
}

describe.each(["file", "sqld"] as const)("stored rows, over %s", (kind) => {
  describe.skipIf(kind === "sqld" && binary === undefined)("with a database", () => {
    beforeEach(() => start(kind));
    afterEach(stop);

    it("rejects with a code for data that is not UTF-8, by every method, and goes on", async () => {
      await put("bad", { rawData: broken('{"name":"~"}') });
      await put("good", { type: "note", data: { name: "é" } });
      const c = client();
      await unreadable(() => c.getSingle("page"), "data", "bad");
      await unreadable(() => c.getByUID("page", "bad"), "data", "bad");
      await unreadable(() => c.getByID("bad"), "data", "bad");
      await unreadable(() => c.getAllByType("page"), "data", "bad");
      await unreadable(() => c.dangerouslyGetAll(), "data", "bad");
      expect((await c.getByUID("note", "good")).data).toStrictEqual({ name: "é" });
    });

    it("rejects the same way for text that is not UTF-8, and for tags", async () => {
      await put("text", { rawData: broken('{"name":"~"}'), asText: true });
      await put("tags", { rawTags: broken('["~"]') });
      await put("textTags", { rawTags: broken('["~"]'), asText: true });
      const c = client();
      await unreadable(() => c.getByID("text"), "data", "text");
      await unreadable(() => c.getByID("tags"), "tags", "tags");
      await unreadable(() => c.getByID("textTags"), "tags", "textTags");
    });

    it("rejects the same way for text SQLite takes as JSON and JSON.parse does not", async () => {
      await put("nul", { rawData: '{"name":"a"}\0junk' });
      await unreadable(() => client().getByID("nul"), "data", "nul");
    });

    it("reads bytes of valid JSON as it reads text", async () => {
      const data = { name: "plain", size: 1 };
      const more = { name: "é 😀 \u2028" };
      await put("ascii", { rawData: utf8(JSON.stringify(data)), rawTags: utf8('["t"]') });
      await put("wide", { rawData: utf8(JSON.stringify(more)), rawTags: utf8('["é", "two"]') });
      await put("text", { data: more, rawTags: '["é", "two"]' });
      const docs = await client().getAllByType("page");
      expect(docs.map((doc) => [doc.id, doc.data, doc.tags])).toStrictEqual([
        ["ascii", data, ["t"]],
        ["text", more, ["é", "two"]],
        ["wide", more, ["é", "two"]],
      ]);
    });

    it("fills a link to a document whose data cannot be read, unless it is asked for", async () => {
      await put("bad", { type: "note", rawData: broken('{"name":"~"}') });
      await put("mid", { data: { link: to("bad") } });
      await put("home", { data: { link: to("bad"), rows: [{ link: to("mid") }] } });
      const c = client();
      const link = {
        link_type: "Document",
        id: "bad",
        type: "note",
        tags: [],
        lang: "en-us",
        first_publication_date: "2026-01-01T00:00:00+0000",
        last_publication_date: "2026-01-02T00:00:00+0000",
        isBroken: false,
        uid: "bad",
        url: "/n/bad",
      };
      expect((await c.getByID("home")).data.link).toStrictEqual(link);
      const fetched = await c.getByID("home", { fetchLinks: "page.link" });
      const rows = fetched.data.rows as { link: Rec }[];
      expect(rows[0]?.link.data).toStrictEqual({ link });
      await unreadable(() => c.getByID("home", { fetchLinks: "note.name" }), "data", "bad");
    });

    it("loads a target's data only for the types fetchLinks names", async () => {
      await put("deep", { type: "note", data: { name: "deep" } });
      await put("p", { data: { name: "p", link: to("deep") } });
      await put("n", { type: "note", data: { name: "n" } });
      await put("home", { data: { link: to("p"), rows: [{ link: to("n") }] } });
      const c = client();
      const read = (fetchLinks: string[]) => loaded(() => c.getByID("home", { fetchLinks }));
      expect(await loaded(() => c.getByID("home"))).toStrictEqual(["home", ""]);
      expect(await read(["note.name"])).toStrictEqual(["home", "n"]);
      expect(await read(["note.name", "page.name"])).toStrictEqual(["home", "n p"]);
      // The last statement is for the link inside what was fetched.
      expect(await read(["note.name", "page.link"])).toStrictEqual(["home", "n p", ""]);
    });

    it("finds nothing for ill-formed text, and sends no statement", async () => {
      // A file: database would turn the lone half into U+FFFD, and find this.
      await put("a\ufffd");
      const c = client();
      const spy = vi.spyOn(db.client, "execute");
      for (const text of ["a\ud800", "a\udc00", "\udc00\ud800"]) {
        for (const run of [
          () => c.getSingle(text),
          () => c.getByUID(text, "a"),
          () => c.getByUID("page", text),
          () => c.getByID(text),
          () => c.getByID("a\ufffd", { lang: text }),
        ]) {
          expect(await caught(run)).toBeInstanceOf(NotFoundError);
        }
        expect(await c.getAllByType(text)).toStrictEqual([]);
        expect(await c.getAllByType("page", { lang: text })).toStrictEqual([]);
        expect(await c.dangerouslyGetAll({ lang: text })).toStrictEqual([]);
      }
      // The options are still checked first.
      await refused(() => c.getByID("\ud800", { lang: 7 } as never), "lang must be a string.");
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
      expect((await c.getByID("a\ufffd")).uid).toBe("a\ufffd");
    });

    it("finds a whole pair, and breaks a link with half of one", async () => {
      await put("😀", { data: { link: to("\ud800"), rows: [{ link: to("😀") }] } });
      const { data } = await client().getByUID("page", "😀");
      expect((data.link as Rec).isBroken).toBe(true);
      expect((data.rows as { link: Rec }[])[0]?.link.url).toBe("/%F0%9F%98%80");
    });

    it("orders by the stored dates, fractions of a second included", async () => {
      await put("a", { first: "2026-01-01T00:00:00.100Z", last: "2026-01-01T00:00:00.900Z" });
      await put("b", { first: "2026-01-01T00:00:00.900Z", last: "2026-01-01T00:00:00.100Z" });
      await put("c", { first: null, last: null });
      const order = async (orderings: string) =>
        ids(await client().getAllByType("page", { orderings }));
      expect(await order("document.first_publication_date")).toBe("c a b");
      expect(await order("document.first_publication_date desc")).toBe("b a c");
      expect(await order("document.last_publication_date")).toBe("c b a");
      expect(await order("document.last_publication_date desc")).toBe("a b c");
    });
  });
});

describe.skipIf(binary === undefined)("the response limit of a server", () => {
  beforeEach(() => start("sqld"));
  afterEach(stop);

  it("returns a page that links to 12 MB of documents it does not ask for", async () => {
    const name = "x".repeat(1_000_000);
    const rows = Array.from({ length: 12 }, (_, i) => ({ link: to(`n${i}`) }));
    for (const { link } of rows) await put(String(link.id), { type: "note", data: { name } });
    await put("home", { data: { rows } });
    const { data } = await client().getSingle("page");
    const urls = (data.rows as { link: Rec }[]).map(({ link }) => link.url);
    expect(urls).toStrictEqual(rows.map((_, i) => `/n/n${i}`));
  });
});

describe("dates, options and addresses", () => {
  beforeEach(() => start("file"));
  afterEach(stop);

  it.each<[string, string]>([
    // Text that is not an ISO date with a zone.
    ["Draft 3", "Draft 3"],
    ["7", "7"],
    ["2026", "2026"],
    ["", ""],
    ["2026-01-01", "2026-01-01"],
    ["2026-01-01 09:00:00", "2026-01-01 09:00:00"],
    ["2026-01-01T09:00:00", "2026-01-01T09:00:00"],
    ["2026-01-01 09:00:00Z", "2026-01-01 09:00:00Z"],
    ["2026-01-01T09:00:00Z (draft)", "2026-01-01T09:00:00Z (draft)"],
    ["+010000-01-01T00:00:00.000Z", "+010000-01-01T00:00:00.000Z"],
    // The shape of one, but no such month, zone or day.
    ["2026-13-01T00:00:00Z", "2026-13-01T00:00:00Z"],
    ["2026-01-01T09:00:00+99:99", "2026-01-01T09:00:00+99:99"],
    ["2026-02-30T00:00:00Z", "2026-02-30T00:00:00Z"],
    ["2026-04-31T10:00:00+02:00", "2026-04-31T10:00:00+02:00"],
    // Dates, each written in UTC. A zone can move the day.
    ["2024-02-29T00:00:00.000Z", "2024-02-29T00:00:00+0000"],
    ["2026-01-01T01:00:00+02:00", "2025-12-31T23:00:00+0000"],
    ["2026-01-01T23:00:00.123456-0200", "2026-01-02T01:00:00+0000"],
    ["2026-01-01T09:00Z", "2026-01-01T09:00:00+0000"],
    ["0000-01-01T00:00:00+02:00", "-000001-12-31T22:00:00+0000"],
  ])("writes the date %j as %j", async (stored, written) => {
    await put("a", { first: stored, last: stored });
    const doc = await client().getByID("a");
    expect(doc.first_publication_date).toBe(written);
    expect(doc.last_publication_date).toBe(written);
  });

  it("refuses an ordering with a key it does not know, before all else about it", async () => {
    const field = "my.page.name";
    const c = client();
    const spy = vi.spyOn(db.client, "execute");
    for (const [orderings, key] of [
      [{ field, directon: "desc" }, "directon"],
      [{ field: "nope", direction: "up", nulls: null }, "nulls"],
      [[field, { field, Direction: "desc" }], "Direction"],
    ]) {
      await refused(
        () => c.getAllByType("page", { orderings } as never),
        `orderings: the key "${String(key)}" is not supported.`,
      );
    }
    expect(spy).not.toHaveBeenCalled();
    // A key that holds undefined counts as absent, as rule 14 has it for an option.
    const odd = { orderings: { field, direction: "desc", directon: undefined } };
    expect(await c.getAllByType("page", odd as never)).toStrictEqual([]);
  });

  it.each<[string, string | null, string, string | null]>([
    ["/:lang/:uid", "a", "/evil.example", "/%2Fevil.example/a"],
    ["/:lang?/:uid", "a", "\\evil.example", "/%5Cevil.example/a"],
    ["/:lang/:uid", "a", "x?y#z", "/x%3Fy%23z/a"],
    ["/:lang/:uid", "a", "", null],
    ["/:lang?/:uid", "a", "", null],
    ["/:lang/:uid", "a", "..", null],
    ["/:lang?/:uid", "a", ".", null],
    ["/:uid/about", "", "en-us", null],
    ["/:uid?/about", "", "en-us", null],
    ["/x/:uid", ".", "en-us", null],
    ["/x/:uid", "..", "en-us", null],
    ["/x/:uid?", ".", "en-us", null],
    ["/x/:uid?", "..", "en-us", null],
    // Nothing else is refused: no uid, dots that are part of a name, an encoded "..".
    ["/x/:uid?", null, "en-us", "/x"],
    ["/x/:uid", "...", "en-us", "/x/..."],
    ["/x/:uid", "a..b", "en-us", "/x/a..b"],
    ["/x/:uid", "%2e%2e", "en-us", "/x/%252e%252e"],
    ["/:lang?/:uid", "a", "en-us", "/a"],
  ])("fills %s with uid %j and lang %j as %j", async (path, uid, lang, url) => {
    await put("D", { uid, lang });
    await put("H", { type: "note", data: { link: to("D") } });
    const c = client({ routes: [{ type: "page", path }] });
    expect((await c.getByID("D")).url).toBe(url);
    const link = (await c.getByID("H")).data.link as Rec;
    expect("url" in link ? link.url : null).toBe(url);
  });

  it("copies a field once, however often fetchLinks names it", async () => {
    await put("T", { data: { name: "t", size: 1 } });
    await put("H", { data: { link: to("T") } });
    const spy = vi.spyOn(globalThis, "structuredClone");
    const names = [...Array.from({ length: 5_000 }, () => "page.name"), "page.size,page.name"];
    const { data } = await client().getByID("H", { fetchLinks: names });
    expect((data.link as Rec).data).toStrictEqual({ name: "t", size: 1 });
    expect(spy.mock.calls.map(([value]) => value as unknown)).toStrictEqual(["t", 1]);
  });

  it.each(["toString.name", "page.toString"])("refuses fetchLinks %j", async (name) => {
    await refused(
      () => client().getByID("a", { fetchLinks: name }),
      `fetchLinks: "${name}" is not a type.field of this site's models.`,
    );
  });
});

// Rows the brief's gate tests name and client.test.ts leaves out.
describe("gate rows", () => {
  beforeEach(() => start("file"));
  afterEach(stop);

  it("gives asLink a filled link and a broken one, and fills a link in an array in a row", async () => {
    await put("T");
    const rows = [{ links: [to("T")] }];
    await put("H", { data: { link: to("T"), gone: to("Z"), rows } });
    const { data } = await client().getByID("H");
    expect(asLink(data.link as LinkField)).toBe("/T");
    expect(asLink(data.gone as LinkField)).toBeNull();
    const inRow = (data.rows as { links: Rec[] }[])[0]?.links[0];
    expect(inRow?.isBroken).toBe(false);
    expect(inRow).toStrictEqual(data.link);
  });

  it("orders by a rich text going up", async () => {
    const body = (text: string) => ({ body: [{ type: "paragraph", text, spans: [] }] });
    await put("a", { data: body("beta") });
    await put("b", { data: body("alpha") });
    await put("c", { data: { body: [] } });
    expect(ids(await client().getAllByType("page", { orderings: "my.page.body" }))).toBe("c b a");
  });

  it.each([
    "",
    "hello",
    "document.id",
    "my.page",
    "my.nope.name",
    "my.page.nope",
    "my.page.name.x",
    "page.name",
    "[my.page.name]",
  ])("refuses the ordering { field: %j }", async (field) => {
    await refused(
      () => client().getAllByType("page", { orderings: { field } }),
      `orderings: "${field}" is not a publication date or a my.type.field of this site's models.`,
    );
  });

  it("lists whole documents by type", async () => {
    await put("b", { data: { name: "B" }, rawTags: '["t"]' });
    await put("a", { uid: null, first: null, last: null });
    await put("n", { type: "note" });
    const same = {
      type: "page",
      href: "",
      slugs: [],
      linked_documents: [],
      lang: "en-us",
      alternate_languages: [],
    };
    expect(await client().getAllByType("page")).toStrictEqual([
      {
        ...same,
        id: "a",
        uid: null,
        url: null,
        tags: [],
        first_publication_date: null,
        last_publication_date: null,
        data: {},
      },
      {
        ...same,
        id: "b",
        uid: "b",
        url: "/b",
        tags: ["t"],
        first_publication_date: "2026-01-01T00:00:00+0000",
        last_publication_date: "2026-01-02T00:00:00+0000",
        data: { name: "B" },
      },
    ]);
  });
});

describe("signatures", () => {
  const image = { id: "a", rect: "", fpX: "0.4", fpY: "0.2" };
  const good = imageSignature(KEY, image);

  it("refuses a signature that is no text, without throwing", () => {
    const values = [null, undefined, 7, {}, [], [...Buffer.from(good)], Buffer.from(good)];
    for (const value of values) {
      expect(verifyImageSignature(KEY, image, value as never)).toBe(false);
    }
    expect(verifyImageSignature(KEY, image, good)).toBe(true);
  });

  it("refuses the same values moved to other places", () => {
    for (const moved of [
      { id: "a", rect: "0.4", fpX: "0.2", fpY: "" },
      { id: "a\n", rect: "0.4", fpX: "0.2", fpY: "" },
      { id: "a", rect: "", fpX: "0.4\n0.2", fpY: "" },
    ]) {
      expect(verifyImageSignature(KEY, moved, good)).toBe(false);
    }
  });
});
