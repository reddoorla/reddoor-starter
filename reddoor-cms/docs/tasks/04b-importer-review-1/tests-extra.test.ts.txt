import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Transaction } from "@libsql/client";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, ReadOnlyError } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { directoryStore } from "../media/store.ts";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import { AssetFetchError, createAssetFetcher, type AssetFetcher } from "./fetch.ts";
import { MAX_ASSETS, MAX_DOCUMENTS, prepareDocuments } from "./prepare.ts";
import { ImportError, importDocuments, type ImportOptions } from "./run.ts";
import { parseAssetUrl, safeFileName } from "./urls.ts";

// Rows beside the gate tests. Each one goes red on a change that import.test.ts lets through.

type Obj = Record<string, unknown>;

const REPO = "caltex-landing";
const HOST = "https://images.prismic.io/caltex-landing";
const CDN = "https://caltex-landing.cdn.prismic.io/caltex-landing";
const NOW = new Date("2026-12-24T12:00:00.000Z");
const schema = loadSchema(caltexInput());
const fixtures = readFixture("content/documents.json") as Obj[];
const obj = (value: unknown): Obj => value as Obj;

// The fixture document with this uid, with no picture of its own and with `extra` as an unknown field.
function page(change: Obj = {}, extra?: unknown, uid: string | null = "contact"): Obj {
  const doc = structuredClone(fixtures.find((candidate) => candidate.uid === uid) ?? {});
  Object.assign(obj(doc.data), { slices: [], meta_image: {} });
  if (extra !== undefined) obj(doc.data).extra = extra;
  return { ...doc, ...change };
}

const picture = (id: string, query = "", change: Obj = {}): Obj => ({
  url: `${HOST}/${id}_pic.png${query}`,
  id,
  dimensions: { width: 4, height: 4 },
  alt: null,
  copyright: null,
  ...change,
});

// contact as it is, with its picture's `edit` replaced: an Image field, so step 3 checks its urls.
const withEdit = (edit: Obj): Obj => {
  const doc = structuredClone(fixtures.find((candidate) => candidate.uid === "contact") ?? {});
  obj(obj((obj(doc.data).slices as Obj[])[0]?.primary).image).edit = edit;
  return doc;
};

const prepare = (...documents: unknown[]) => prepareDocuments(schema, REPO, documents);
const issuesOf = (...documents: unknown[]): string[][] =>
  prepare(...documents).issues.map((issue) => [issue.code, issue.path]);
const extraOf = (doc: Obj): unknown =>
  obj(JSON.parse(prepare(doc).documents[0]?.data ?? "{}")).extra;

let dir: string;
let png: Uint8Array;
const opened: Db[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-import-extra-"));
  const create = { width: 4, height: 4, channels: 3 as const, background: "#336699" };
  png = new Uint8Array(await sharp({ create }).png().toBuffer());
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await Promise.allSettled(opened.splice(0).map((db) => db.close()));
  await rm(dir, { recursive: true, force: true });
});

async function freshDb(): Promise<Db> {
  const db = openDb({ url: `file:${join(dir, "test.db")}` });
  opened.push(db);
  await migrate(db, migrations);
  return db;
}

const serves = (bytes: Uint8Array, contentType = "image/png"): AssetFetcher => ({
  fetch: async () => ({ bytes, contentType }),
});

const run = (db: Db, documents: unknown, change: Partial<ImportOptions> = {}) =>
  importDocuments({
    db,
    schema,
    repository: REPO,
    documents,
    fetcher: serves(png),
    store: directoryStore(join(dir, "store")),
    now: () => NOW,
    ...change,
  });

async function refusal(promise: Promise<unknown>): Promise<ImportError> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  if (!(error instanceof ImportError)) throw new Error("not an ImportError", { cause: error });
  return error;
}

const refusedWith = async (promise: Promise<unknown>): Promise<string[][]> =>
  (await refusal(promise)).issues.map((issue) => [issue.code, issue.path]);

const rowsOf = async (db: Db, query: string): Promise<Obj[]> => {
  const { columns, rows } = await db.client.execute(query);
  return rows.map((row) => Object.fromEntries(columns.map((name, index) => [name, row[index]])));
};

// The SQL sent inside a transaction, shortened to its verb and table, with its number of values.
function watchWrites(db: Db): string[] {
  const writes: string[] = [];
  const begin = db.client.transaction.bind(db.client) as (mode: "write") => Promise<Transaction>;
  vi.spyOn(db.client, "transaction").mockImplementation((async (mode: "write") => {
    const tx = await begin(mode);
    const execute = tx.execute.bind(tx) as (statement: unknown) => ReturnType<typeof tx.execute>;
    tx.execute = ((statement: { sql: string; args: unknown[] }) => {
      writes.push(/^(\w+)(?: into)? "?(\w+)/i.exec(statement.sql)?.slice(1).join(" ") ?? "");
      return execute(statement);
    }) as unknown as typeof tx.execute;
    return tx;
  }) as unknown as typeof db.client.transaction);
  return writes;
}

describe("import, more rows: addresses and names", () => {
  it.each([
    "ftp://images.prismic.io/caltex-landing/x",
    "https://evilimages.prismic.io/caltex-landing/x",
    "https://x-caltex-landing.cdn.prismic.io/caltex-landing/x",
    "https://u@images.prismic.io/caltex-landing/x",
    "https://:p@images.prismic.io/caltex-landing/x",
    "https://images.prismic.io//x",
  ])("refuses the address %s", (raw) => {
    expect(parseAssetUrl(REPO, raw)).toBeUndefined();
  });

  it("refuses a repository name that is not valid, and values that are not strings", () => {
    expect(parseAssetUrl("", "https://images.prismic.io//x")).toBeUndefined();
    expect(parseAssetUrl(REPO, new URL(`${HOST}/x`) as unknown as string)).toBeUndefined();
    const prepared = prepareDocuments(schema, [REPO] as unknown as string, []);
    expect(prepared.issues.map((issue) => issue.code)).toEqual(["bad_repository"]);
  });

  it.each([
    ["other_ID_a.jpg", "other_ID_a.jpg"],
    ["ID_a%20%20b.jpg", "a-b.jpg"],
    ["ID_-a-", "a"],
    ["ID_a~b", "a-b"],
    ["y".repeat(101), "y".repeat(100)],
    [`${"x".repeat(60)}.${"y".repeat(60)}`, `${"x".repeat(60)}.${"y".repeat(39)}`],
  ])("names the file %s as %s", (segment, name) => {
    expect(safeFileName(segment, "ID")).toBe(name);
  });
});

describe("import, more rows: the fetcher", () => {
  const address = `${HOST}/a`;
  const fetcherOf = (answer: () => Response | Promise<Response>) => {
    const fake = vi.fn(answer);
    return {
      fake,
      fetcher: createAssetFetcher({ repository: REPO, fetch: fake as unknown as typeof fetch }),
    };
  };
  const failure = async (fetcher: AssetFetcher): Promise<AssetFetchError> => {
    const error = await fetcher.fetch(address).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AssetFetchError);
    return error as AssetFetchError;
  };

  it("uses the global fetch, waits 30 seconds, and sends three options and no header", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fake = vi.fn(async (...sent: [string, RequestInit]) => new Response(sent[0]));
    vi.stubGlobal("fetch", fake);
    await createAssetFetcher({ repository: REPO }).fetch(address);
    expect(timeout.mock.calls).toEqual([[30_000]]);
    expect(Object.keys(fake.mock.calls[0]?.[1] ?? {}).sort()).toEqual([
      "credentials",
      "redirect",
      "signal",
    ]);
  });

  it("joins the pieces of a body in order, and trims the content type", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const piece of [[1, 2], [3], [4, 5, 6]]) controller.enqueue(new Uint8Array(piece));
        controller.close();
      },
    });
    const headers = { "content-type": "image/png ; charset=x" };
    const result = await fetcherOf(() => new Response(body, { headers })).fetcher.fetch(address);
    expect(Array.from(result.bytes)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(result.contentType).toBe("image/png");
  });

  it('gives "" for an absent content type', async () => {
    const { fetcher } = fetcherOf(() => new Response(new Uint8Array([1])));
    expect((await fetcher.fetch(address)).contentType).toBe("");
  });

  it("cancels a refused body, and keeps the code when a cancel fails", async () => {
    const cancel = vi.fn(() => Promise.reject(new Error("no cancel")));
    const refused = fetcherOf(() => new Response(new ReadableStream({ cancel }), { status: 203 }));
    const error = await failure(refused.fetcher);
    expect(error.code).toBe("asset_status");
    expect(error.message).not.toContain("prismic");
    expect(cancel).toHaveBeenCalledTimes(1);
    const large = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array(20_000_001)),
      cancel,
    });
    expect((await failure(fetcherOf(() => new Response(large)).fetcher)).code).toBe("asset_size");
  });

  it("gives asset_fetch, after one call and without the cause, for a failed call or body", async () => {
    const thrown = fetcherOf(() => Promise.reject(new Error("SECRET")));
    const broken = fetcherOf(() => {
      const pull = (controller: ReadableStreamDefaultController) =>
        controller.error(new Error("SECRET"));
      return new Response(new ReadableStream({ pull }));
    });
    for (const { fetcher, fake } of [thrown, broken]) {
      const error = await failure(fetcher);
      expect(error.code).toBe("asset_fetch");
      expect(error.message).not.toContain("SECRET");
      expect(fake).toHaveBeenCalledTimes(1);
    }
  });
});

describe("import, more rows: documents to rows", () => {
  const outerRows: [string, unknown][] = [
    ["id", 7],
    ["lang", ""],
    ["lang", "en_us"],
    ["lang", "a".repeat(65)],
    ["lang", 7],
    ["tags", ["a", 1]],
    ["first_publication_date", "2025-13-45T00:00:00Z"],
    ["first_publication_date", "x2025-01-09T01:58:59Z"],
    ["first_publication_date", "2025-01-09T01:58:59Zx"],
    ["first_publication_date", ["2025-01-09T01:58:59Z"]],
    ["alternate_languages", [null]],
    ["alternate_languages", [{ id: "a/b" }]],
  ];
  it.each(outerRows)("refuses the outer key %s with %j", (key, value) => {
    expect(issuesOf(page({ [key]: value }))).toEqual([["bad_document", `documents/0/${key}`]]);
  });

  it("checks the outer keys in order, one issue a document", () => {
    const keys = ["id", "type", "uid", "lang", "tags"];
    keys.push("first_publication_date", "last_publication_date", "alternate_languages");
    const docs = keys.map((_, from) =>
      page(Object.fromEntries(keys.slice(from).map((key) => [key, 7]))),
    );
    docs.forEach((doc, index) => (doc.id = index === 0 ? 7 : `doc${index}`));
    expect(issuesOf(...docs)).toEqual(
      keys.map((key, index) => ["bad_document", `documents/${index}/${key}`]),
    );
  });

  it("holds the limits of 2,000 documents and 5,000 pictures, and ids of 64 letters", () => {
    expect([MAX_DOCUMENTS, MAX_ASSETS]).toEqual([2_000, 5_000]);
    const many = Array.from({ length: 5_000 }, (_, i) => picture(`I${i}`));
    expect(prepare(page({ id: "a".repeat(64) }, many)).assets).toHaveLength(5_000);
  });

  it("keeps the time's fraction, and the tags as they are", () => {
    const [doc] = prepare(
      page({ first_publication_date: "2025-01-09T01:58:59.5-0800", tags: ["b", "a", "b"] }),
    ).documents;
    expect(doc?.firstPublishedAt).toBe("2025-01-09T09:58:59.500Z");
    expect(doc?.tags).toBe('["b","a","b"]');
  });

  it("tells pages apart by type and language, and checks the address before the group", () => {
    const home = page({ uid: "contact" }, undefined, null);
    expect(issuesOf(page(), page({ id: "fr", lang: "fr-fr" }), home)).toEqual([]);
    const both = page({ id: "zz", alternate_languages: [{ id: page().id }] });
    expect(issuesOf(page(), both)).toEqual([["address_taken", "documents/1/uid"]]);
  });

  it("lists every problem of every document, and returns no row beside an issue", () => {
    const foreign = page({ id: "d1", uid: "d1" }, picture("A", "", { url: "https://x.example/" }));
    const title = [{ type: "embed" }, { type: "embed" }];
    const embeds = page({ id: "d2", uid: "d2" });
    obj(embeds.data).title = title;
    const edits = withEdit({ url: "https://x.example/", more: { url: "https://x.example/" } });
    const prepared = prepare(
      foreign,
      embeds,
      edits,
      { ...foreign, id: "d4", uid: "d4" },
      page({ id: "d5", uid: "d5" }),
    );
    expect(prepared.issues.map((issue) => [issue.code, issue.path])).toEqual([
      ["asset_host", "documents/0/extra/url"],
      ["unknown_block", "documents/1/title/0/type"],
      ["unknown_block", "documents/1/title/1/type"],
      ["foreign_asset", "documents/2/slices/0/primary/image/edit/url"],
      ["foreign_asset", "documents/2/slices/0/primary/image/edit/more/url"],
      ["asset_host", "documents/3/extra/url"],
    ]);
    expect({ ...prepared, issues: [] }).toEqual(prepareDocuments(schema, REPO, []));
  });

  it.each(["fit=crop", "q=1", "dpr=2", "crop=faces", "RECT=0,0,1,1"])("refuses ?%s", (query) => {
    expect(issuesOf(page({}, picture("A", `?${query}`)))).toEqual([
      ["bad_param", "documents/0/extra/url"],
    ]);
  });

  it("tests a crop before the picture's other file", () => {
    const other = picture("A", "", { url: `${HOST}/A_other.png?rect=1` });
    expect(issuesOf(page({}, [picture("A"), other]))).toEqual([
      ["bad_rect", "documents/0/extra/1/url"],
    ]);
  });

  it.each([
    "https://evil.example/cms/media/Z6vBlpbqstJ9-gJu/carried_aed.jpg",
    "/cms/media/Z6vBlpbqstJ9-gJu/other.jpg",
    "/cms/media/other/carried_aed.jpg",
  ])("refuses an address made to look like ours: %s", (url) => {
    const path = "documents/0/slices/0/primary/image/edit";
    expect(issuesOf(withEdit({ url }))).toEqual([["foreign_asset", `${path}/url`]]);
    const hidden = JSON.parse(`{"__proto__": {"url": "${url}"}}`) as Obj;
    expect(issuesOf(withEdit(hidden))).toEqual([["foreign_asset", `${path}/__proto__/url`]]);
  });

  it("takes a relative address inside a picture", () => {
    expect(issuesOf(withEdit({ url: "/about" }))).toEqual([]);
  });

  it("keeps what is not a file, a link's own words, and every key of a file", () => {
    const kept = [
      { link_type: "Media", url: "" },
      { link_type: "Media", url: {} },
      { url: "https://x.example/", dimensions: null },
      { link_type: "Document", id: "A", key: "k", text: "Read more", variant: "Primary" },
    ];
    expect(extraOf(page({}, kept))).toEqual(kept);
    const file = { ...picture("A", "?rect=0,0,04,4"), ...JSON.parse('{"__proto__": 1}') } as Obj;
    const stored = obj(extraOf(page({}, file)));
    expect(Object.entries(stored)).toEqual(
      Object.entries(file).map(([key, value]) =>
        key === "url" ? [key, "/cms/media/A/pic.png?rect=0,0,4,4"] : [key, value],
      ),
    );
  });

  it("works on an input that cannot be changed", () => {
    const freeze = <T>(value: T): T => {
      if (typeof value === "object" && value !== null) Object.values(value).forEach(freeze);
      return Object.freeze(value);
    };
    expect(prepareDocuments(schema, REPO, freeze(structuredClone(fixtures))).issues).toEqual([]);
  });

  it("takes texts and the address from the first use that has them, and none from a Media link", () => {
    const link = { link_type: "Media", id: "M", url: `${CDN}/M_a.pdf`, alt: "x", copyright: "x" };
    const prepared = prepare(
      page({ id: "d1", uid: "d1" }, [
        link,
        picture("A", "", { copyright: " " }),
        picture("A", "", { url: `${CDN}/A_pic.png`, alt: " Two ", copyright: "By B" }),
        picture("A", "", { url: `${CDN}/A_pic.png`, alt: "Three", copyright: "By C" }),
      ]),
      page({ id: "d2", uid: "d2" }, picture("B")),
    );
    expect(prepared.assets.map((asset) => ({ ...asset, uses: undefined }))).toEqual([
      { id: "M", url: `${CDN}/M_a.pdf`, filename: "a.pdf", alt: null, credit: null },
      { id: "A", url: `${HOST}/A_pic.png`, filename: "pic.png", alt: " Two ", credit: "By B" },
      { id: "B", url: `${HOST}/B_pic.png`, filename: "pic.png", alt: null, credit: null },
    ]);
    expect(prepared.documents.map((doc) => doc.assets)).toEqual([["M", "A"], ["B"]]);
  });

  it("repeats nothing from a document in a message", () => {
    const messages = prepare(
      page({ id: "../SECRET" }),
      page({ id: "d1", uid: "d1" }, picture("A", "", { url: "https://SECRET.example/" })),
      page({ id: "d2", uid: "d2" }, [
        picture("SECRET"),
        picture("SECRET", "", { url: `${HOST}/other` }),
      ]),
    ).issues.map((issue) => issue.message);
    expect(messages).toHaveLength(3);
    expect(messages.join()).not.toMatch(/secret/i);
  });
});

describe("import, more rows: the rows and the run", () => {
  it("writes every column, with one reading of the clock", async () => {
    const db = await freshDb();
    let tick = 0;
    const now = () => new Date(NOW.getTime() + 1000 * tick++);
    const use = picture("A", "", { alt: "Alt", copyright: "By A" });
    const extra = [use, "at IMAGES.PRISMIC.IO", "a-prismic-io"];
    const result = await run(db, [page({ tags: ["t"] }, extra)], { now });
    expect(result.unknown).toEqual(["documents/0/extra"]);
    expect(result.leftovers).toEqual(["documents/0/extra/1", "documents/0/extra/2"]);
    const at = NOW.toISOString();
    const by = "system:import";
    const [asset] = await rowsOf(db, "SELECT * FROM assets");
    const key = (await readdir(join(dir, "store", "originals")))[0];
    expect(asset).toEqual({
      id: "A",
      filename: "pic.png",
      mime: "image/png",
      size: expect.any(Number),
      width: 4,
      height: 4,
      sha256: key,
      alt: "Alt",
      decorative: 0,
      credit: "By A",
      tags: "[]",
      store_key: `originals/${key}`,
      replaced_by: null,
      created_by: by,
      created_at: at,
      hidden_at: null,
    });
    const columns = "document_id, uid, tags, meta, reason, author, created_at";
    expect(await rowsOf(db, `SELECT ${columns} FROM revisions`)).toEqual([
      {
        document_id: page().id,
        uid: "contact",
        tags: '["t"]',
        meta: "{}",
        reason: "import",
        author: by,
        created_at: at,
      },
    ]);
    expect(await rowsOf(db, "SELECT created_at FROM documents")).toEqual([{ created_at: at }]);
    expect(await rowsOf(db, "SELECT at FROM audit")).toEqual([{ at }]);
  });

  it("uses the time of day when no clock is given", async () => {
    const db = await freshDb();
    const before = new Date().toISOString();
    const store = directoryStore(join(dir, "store"));
    const options = { db, schema, repository: REPO, fetcher: serves(png), store };
    await importDocuments({ ...options, documents: [page()] });
    const [row] = await rowsOf(db, "SELECT created_at FROM documents");
    expect(String(row?.created_at) >= before).toBe(true);
  });

  it("writes a page that has no picture", async () => {
    const db = await freshDb();
    expect((await run(db, [page()])).documents.imported).toHaveLength(1);
    expect(await rowsOf(db, "SELECT count(*) AS n FROM documents")).toEqual([{ n: 1 }]);
  });

  it("tests the read-only handle before the documents", async () => {
    const db = await freshDb();
    await expect(run({ ...db, readOnly: true }, null)).rejects.toBeInstanceOf(ReadOnlyError);
  });

  it("compares the newest import revision, and its uid", async () => {
    const db = await freshDb();
    const add = (id: unknown, reason: string) =>
      db.client.execute({
        sql: `INSERT INTO revisions (document_id, data, uid, reason, author, created_at)
          VALUES (?, '{}', 'contact', ?, 'x', 'x')`,
        args: [String(id), reason],
      });
    await run(db, [page()]);
    expect((await run(db, [page({ uid: "moved" })])).documents.changed).toEqual([page().id]);
    await add(page().id, "edit");
    expect((await run(db, [page()])).documents.unchanged).toEqual([page().id]);
    await add(page().id, "import");
    expect((await run(db, [page()])).documents.changed).toEqual([page().id]);
    await db.client.execute(
      `INSERT INTO documents (id, type, lang, locale_group, created_at, created_by)
        VALUES ('byhand', 'page', 'en-us', 'byhand', 'x', 'x')`,
    );
    const held = await run(db, [page({ id: "byhand", uid: null })]);
    expect(held.documents.changed).toEqual(["byhand"]);
  });

  it("tells a held address apart by type and language, and names its place in the input", async () => {
    const db = await freshDb();
    await run(db, [page()]);
    const french = page({ id: "fr", lang: "fr-fr" });
    const home = page({ uid: "contact" }, undefined, null);
    expect((await run(db, [french, home])).documents.imported).toHaveLength(2);
    const copy = page({ id: "SECRETid" });
    const error = await refusal(run(db, [french, home, copy]));
    expect(error.issues.map((issue) => [issue.code, issue.path])).toEqual([
      ["address_taken", "documents/2/uid"],
    ]);
    expect(error.issues[0]?.message).not.toMatch(/contact|SECRET/);
  });

  it("writes at most 50 rows a statement, and finds more than 50 held rows", async () => {
    const db = await freshDb();
    const pages = (name: string) =>
      Array.from({ length: 60 }, (_, i) =>
        page({ id: `${name}${i}`, uid: `${name}${i}` }, picture(`P${i}`)),
      );
    const writes = watchWrites(db);
    await run(db, pages("a"));
    const group = ["insert documents", "insert revisions", "update documents"];
    const both = ["insert assets", "insert assets", ...group, ...group, "insert audit"];
    expect(writes).toEqual(both);
    const second = await run(db, [...pages("a"), ...pages("b")]);
    expect(second.documents.unchanged).toHaveLength(60);
    expect(second.documents.imported).toHaveLength(60);
    expect(second.assets.imported).toEqual([]);
    expect(second.assets.present).toHaveLength(60);
    const audit = await rowsOf(db, "SELECT detail FROM audit WHERE detail LIKE '%\"assets\":0%'");
    expect(audit).toEqual([{ detail: `{"repository":"${REPO}","documents":60,"assets":0}` }]);
  });

  // However the statement is spelled: a row that appears after the check is never replaced or passed over.
  it.each(["assets", "documents"])(
    "fails when a row of %s appears during the import",
    async (table) => {
      const db = await freshDb();
      const values = {
        assets: `INSERT INTO assets (id, filename, mime, size, sha256, store_key, created_by, created_at)
        VALUES ('A', 'x', 'x', 1, 'x', 'x', 'other', 'x')`,
        documents: `INSERT INTO documents (id, type, lang, locale_group, created_at, created_by)
        VALUES ('${String(page().id)}', 'x', 'x', 'x', 'x', 'other')`,
      }[table];
      const fetcher: AssetFetcher = {
        async fetch() {
          await db.client.execute(values ?? "");
          return { bytes: png, contentType: "image/png" };
        },
      };
      await expect(run(db, [page({}, picture("A"))], { fetcher })).rejects.toThrow(/UNIQUE/);
      expect(await rowsOf(db, `SELECT created_by FROM ${table}`)).toEqual([
        { created_by: "other" },
      ]);
      expect(await rowsOf(db, "SELECT id FROM audit")).toEqual([]);
    },
  );

  it("fetches and stores one file at a time", async () => {
    const db = await freshDb();
    const steps: string[] = [];
    const fetcher: AssetFetcher = {
      fetch: async (url) => {
        steps.push(`fetch ${url.slice(-9, -8)}`);
        return { bytes: png, contentType: "image/png" };
      },
    };
    const store = { put: async () => void steps.push("put"), get: async () => undefined };
    await run(db, [page({}, [picture("A"), picture("B")])], { fetcher, store });
    expect(steps).toEqual(["fetch A", "put", "fetch B", "put"]);
  });

  describe("a refused file", () => {
    const pdf = new TextEncoder().encode("%PDF-1.7");
    const rows: [string, () => AssetFetcher, Obj[], string[]][] = [
      [
        "is named at its first use",
        () => serves(png, "x"),
        [picture("A"), picture("A")],
        ["asset_type", "0"],
      ],
      [
        "is named at the use whose crop is outside",
        () => serves(png),
        [picture("A"), picture("A", "?rect=1,0,4,4")],
        ["bad_rect", "1"],
      ],
      [
        "has its type tested before its crop",
        () => serves(png, "x"),
        [picture("A", "?rect=0,0,5,5")],
        ["asset_type", "0"],
      ],
      [
        "with no size takes no crop",
        () => serves(pdf, "application/pdf"),
        [picture("A", "?rect=0,0,1,1")],
        ["bad_rect", "0"],
      ],
      [
        "keeps the cleaner's code",
        () => serves(png.slice(0, 40)),
        [picture("A")],
        ["asset_unreadable", "0"],
      ],
      [
        "does not pass the fetcher's words on",
        () => ({ fetch: () => Promise.reject(new Error("SECRET")) }),
        [picture("A")],
        ["asset_fetch", "0"],
      ],
    ];
    it.each(rows)("%s", async (_name, fetcher, uses, [code, index]) => {
      const db = await freshDb();
      const error = await refusal(run(db, [page({}, uses)], { fetcher: fetcher() }));
      expect(error.issues.map((issue) => [issue.code, issue.path])).toEqual([
        [code, `documents/0/extra/${index}/url`],
      ]);
      expect(error.issues[0]?.message).not.toMatch(/SECRET|prismic/);
    });

    it("is named at its first use when another name is held, and keeps an AssetFetchError's words", async () => {
      const db = await freshDb();
      const words = new AssetFetchError("asset_status", "words");
      const fetcher: AssetFetcher = { fetch: () => Promise.reject(words) };
      const uses = [picture("A"), picture("A")];
      expect((await refusal(run(db, [page({}, uses)], { fetcher }))).issues).toEqual([
        { code: "asset_status", path: "documents/0/extra/0/url", message: "words" },
      ]);
      await run(db, [page({ id: "d1", uid: "d1" }, picture("A"))]);
      await db.client.execute("UPDATE assets SET filename = 'x'");
      expect(await refusedWith(run(db, [page({}, uses)]))).toEqual([
        ["asset_conflict", "documents/0/extra/0/url"],
      ]);
    });
  });
});
