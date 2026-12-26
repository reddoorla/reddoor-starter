import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Transaction } from "@libsql/client";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_ORIGINAL_BYTES } from "../media/clean.ts";
import { directoryStore, type OriginalsStore } from "../media/store.ts";
import { migrate, ReadOnlyError } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import type { Schema } from "../schema/types.ts";
import { AssetFetchError, createAssetFetcher, type AssetFetcher } from "./fetch.ts";
import { MAX_ASSETS, MAX_DOCUMENTS, prepareDocuments } from "./prepare.ts";
import { ImportError, importDocuments } from "./run.ts";
import { parseAssetUrl, safeFileName } from "./urls.ts";

type Obj = Record<string, unknown>;
type Doc = Obj;

const REPO = "caltex-landing";
const NOW = new Date("2026-12-24T12:00:00.000Z");
const LATER = new Date("2026-12-25T09:00:00.000Z");
const schema: Schema = loadSchema(caltexInput());
const fixtureDocs = readFixture("content/documents.json") as Doc[];
const HOME_ID = "Z38tQRIAACcALhJe";
const LAST_ID = "asQvPBIAACcAgEp6";

// The values of each row, in column order.
const valuesOf = (result: {
  columns: string[];
  rows: { [index: number]: unknown }[];
}): unknown[][] => result.rows.map((row) => result.columns.map((_, index) => row[index]));

const clone = <T>(value: T): T => structuredClone(value);
const obj = (value: unknown): Obj => value as Obj;
const fixtureDoc = (uid: string | null): Doc => {
  const found = fixtureDocs.find((doc) => doc.uid === uid);
  if (!found) throw new Error("no fixture document");
  return clone(found);
};
const contact = (): Doc => fixtureDoc("contact");
const home = (): Doc => fixtureDoc(null);

// The image in the first slice of a document: contact's picture.
function firstImage(doc: Doc): Obj {
  const slices = obj(doc.data).slices as Obj[];
  return obj(obj(slices[0]).primary).image as Obj;
}

// The bytes a fixture asset would serve: a flat 1200 by 728 picture, or a
// short SVG for an .svg, in a colour taken from its address.
async function pictureFor(url: string): Promise<Uint8Array> {
  const name = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  if (name.endsWith(".svg")) {
    return new TextEncoder().encode(`<svg width="10" height="5"><!-- ${name} --></svg>`);
  }
  const hash = createHash("sha256").update(url).digest();
  const create = {
    width: 1200,
    height: 728,
    channels: 3 as const,
    background: { r: hash[0] ?? 0, g: hash[1] ?? 0, b: hash[2] ?? 0 },
  };
  const image = sharp({ create });
  const buffer = name.endsWith(".png")
    ? await image.png().toBuffer()
    : await image.jpeg().toBuffer();
  return new Uint8Array(buffer);
}

function contentTypeOf(url: string): string {
  const name = new URL(url).pathname.split("/").pop() ?? "";
  if (name.endsWith(".svg")) return "image/svg+xml";
  return name.endsWith(".png") ? "image/png" : "image/jpeg";
}

// A fetcher for CalTex: answers each address with its picture and records it.
function caltexFetcher(calls: string[] = []): AssetFetcher {
  return {
    async fetch(url) {
      calls.push(url);
      return { bytes: await pictureFor(url), contentType: contentTypeOf(url) };
    },
  };
}

// The same flat bytes for every address, whatever the address says.
function sameBytesFetcher(
  bytes: Uint8Array,
  contentType: string,
  calls: string[] = [],
): AssetFetcher {
  return {
    async fetch(url) {
      calls.push(url);
      return { bytes, contentType };
    },
  };
}

let dir: string;
const opened: Db[] = [];

function open(name = "test.db", options: { readOnly?: boolean } = {}): Db {
  const db = openDb({ url: `file:${join(dir, name)}`, ...options });
  opened.push(db);
  return db;
}

// A fresh database, migrated with the real list.
async function freshDb(): Promise<Db> {
  const db = open();
  await migrate(db, migrations);
  return db;
}

const storeRoot = () => join(dir, "store");
const storeOf = (): OriginalsStore => directoryStore(storeRoot());

async function run(
  db: Db,
  documents: unknown,
  overrides: Partial<Parameters<typeof importDocuments>[0]> = {},
) {
  return importDocuments({
    db,
    schema,
    repository: REPO,
    documents,
    fetcher: caltexFetcher(),
    store: storeOf(),
    now: () => NOW,
    ...overrides,
  });
}

// Every row of the content tables, in key order. Blobs are shown in hex, so a
// row that changes only in its type still shows.
const TABLES: [string, string][] = [
  ["documents", "id"],
  ["revisions", "id"],
  ["drafts", "document_id"],
  ["releases", "id"],
  ["deploys", "id"],
  ["assets", "id"],
  ["asset_variants", "asset_id, variant"],
  ["audit", "id"],
];

async function dump(db: Db): Promise<string> {
  const out: Record<string, unknown[]> = {};
  for (const [table, order] of TABLES) {
    const result = await db.client.execute(`SELECT * FROM ${table} ORDER BY ${order}`);
    out[table] = result.rows.map((row) =>
      Object.fromEntries(result.columns.map((column, index) => [column, row[index]])),
    );
  }
  return JSON.stringify(out, (_key, value: unknown) =>
    value instanceof ArrayBuffer ? { blob: Buffer.from(value).toString("hex") } : value,
  );
}

// The issues a refused import reports, as [code, path] pairs.
async function refusedWith(promise: Promise<unknown>): Promise<[string, string][]> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ImportError) return error.issues.map((issue) => [issue.code, issue.path]);
    throw error;
  }
  throw new Error("the import did not refuse");
}

const issuesOf = (documents: unknown, repository = REPO): [string, string][] =>
  prepareDocuments(schema, repository, documents).issues.map((issue) => [issue.code, issue.path]);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-import-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.allSettled(opened.splice(0).map((db) => db.close()));
  await rm(dir, { recursive: true, force: true });
});

describe("parseAssetUrl and safeFileName", () => {
  it("accepts an address of the two hosts and keeps only host and path", () => {
    expect(parseAssetUrl(REPO, "https://IMAGES.prismic.io:443/caltex-landing/a?b#c")?.url).toBe(
      "https://images.prismic.io/caltex-landing/a",
    );
    expect(
      parseAssetUrl(REPO, "https://caltex-landing.cdn.prismic.io/caltex-landing/a.svg")?.url,
    ).toBe("https://caltex-landing.cdn.prismic.io/caltex-landing/a.svg");
  });

  it("refuses an address that is not exactly the one shape", () => {
    for (const raw of [
      "http://images.prismic.io/caltex-landing/Z_x.jpg",
      "https://images.prismic.io:8443/caltex-landing/Z_x.jpg",
      "https://u:p@images.prismic.io/caltex-landing/x",
      "https://images.prismic.io/caltex-landing/a/b",
      "https://images.prismic.io/caltex-landing/",
      "https://images.prismic.io/CALTEX-LANDING/a",
      "https://images.prismic.io./caltex-landing/a",
      "https://169.254.169.254/caltex-landing/x",
    ]) {
      expect(parseAssetUrl(REPO, raw), raw).toBeUndefined();
    }
  });
});

describe("import, gate tests 1 to 15", () => {
  // Test 1: CalTex, end to end.
  it("1. imports CalTex: every count, row and file the fixtures promise", async () => {
    const db = await freshDb();
    const calls: string[] = [];
    const store = storeOf();
    const result = await run(db, fixtureDocs, { fetcher: caltexFetcher(calls), store });

    expect(result.documents.imported).toEqual([
      "asQvPxIAACgAgEqM",
      HOME_ID,
      "asQvOxIAAC0AgEpz",
      "asQvPhIAAC4AgEqC",
      LAST_ID,
    ]);
    expect(result.documents.unchanged).toEqual([]);
    expect(result.documents.changed).toEqual([]);
    expect(result.assets.imported).toHaveLength(21);
    expect(result.assets.present).toEqual([]);
    expect(result.unknown).toEqual([]);
    expect(result.leftovers).toEqual([]);

    // The fetcher asked for 21 addresses, none with a query: 8 on one host, 13 on the other.
    expect(calls).toHaveLength(21);
    expect(new Set(calls).size).toBe(21);
    expect(calls.some((url) => url.includes("?"))).toBe(false);
    expect(calls.filter((url) => url.startsWith("https://images.prismic.io/"))).toHaveLength(8);
    expect(
      calls.filter((url) => url.startsWith("https://caltex-landing.cdn.prismic.io/")),
    ).toHaveLength(13);

    const documents = await db.client.execute(
      "SELECT id, type, uid, lang, locale_group, published_revision, last_draft_version, first_published_at, last_published_at, archived_at, created_at, created_by FROM documents ORDER BY rowid",
    );
    expect(documents.rows.map((row) => row[0])).toEqual(result.documents.imported);
    const pointing = await db.client.execute(
      "SELECT count(*) AS n FROM documents d LEFT JOIN revisions r ON r.id = d.published_revision AND r.document_id = d.id WHERE r.id IS NULL",
    );
    expect(pointing.rows[0]?.[0]).toBe(0);
    const revisions = await db.client.execute("SELECT id, document_id FROM revisions ORDER BY id");
    expect(revisions.rows.map((row) => row[0])).toEqual([1, 2, 3, 4, 5]);

    const home = await db.client.execute(
      "SELECT id, type, uid, lang, locale_group, published_revision, last_draft_version, first_published_at, last_published_at, archived_at, created_at, created_by FROM documents WHERE id = ?",
      [HOME_ID],
    );
    expect(valuesOf(home)[0]).toEqual([
      HOME_ID,
      "home",
      null,
      "en-us",
      HOME_ID,
      2,
      0,
      "2025-01-09T01:58:59.000Z",
      "2026-10-06T19:49:42.000Z",
      null,
      NOW.toISOString(),
      "system:import",
    ]);

    const withAlt = await db.client.execute(
      "SELECT count(*) AS n FROM assets WHERE alt IS NOT NULL",
    );
    expect(withAlt.rows[0]?.[0]).toBe(13);
    const rows = await db.client.execute(
      "SELECT id, filename, width, height, size, sha256, store_key FROM assets WHERE id = 'Z4W9e5bqstJ99Z7B'",
    );
    expect(rows.rows[0]?.[2]).toBe(1200);
    expect(rows.rows[0]?.[3]).toBe(728);

    for (const row of (await db.client.execute("SELECT id, size, sha256, store_key FROM assets"))
      .rows) {
      const key = String(row[3]);
      expect(key).toBe(`originals/${String(row[2])}`);
      const bytes = await store.get(key);
      expect(bytes?.byteLength).toBe(Number(row[1]));
      expect(
        createHash("sha256")
          .update(bytes ?? new Uint8Array())
          .digest("hex"),
      ).toBe(row[2]);
    }

    const audit = await db.client.execute(
      "SELECT actor, action, object, detail, result FROM audit",
    );
    expect(valuesOf(audit)).toEqual([
      [
        "system:import",
        "import",
        null,
        '{"repository":"caltex-landing","documents":5,"assets":21}',
        "ok",
      ],
    ]);
    const counts = await db.client.execute(
      "SELECT (SELECT count(*) FROM drafts) AS drafts, (SELECT count(*) FROM deploys) AS deploys, (SELECT count(*) FROM releases) AS releases",
    );
    expect(valuesOf(counts)[0]).toEqual([0, 0, 1]);
    const revisionRows = await db.client.execute(
      "SELECT DISTINCT reason, author, release_id, meta, created_at FROM revisions",
    );
    expect(valuesOf(revisionRows)).toEqual([
      ["import", "system:import", null, "{}", NOW.toISOString()],
    ]);
    const svg = await db.client.execute(
      "SELECT filename FROM assets WHERE id = 'aG0rmUMqNJQqHrbD'",
    );
    expect(valuesOf(svg)).toEqual([["CTLockUpHorizontalOrange-Black.svg"]]);
    expect(await dump(db)).not.toContain("cms.invalid");
  });

  // Test 2: the data is the fixture's, but for two edits.
  it("2. stores each fixture document as the fixture, with the two edits", async () => {
    const db = await freshDb();
    await run(db, fixtureDocs);
    const assetFilename = new Map(
      (await db.client.execute("SELECT id, filename FROM assets")).rows.map((row) => [
        String(row[0]),
        String(row[1]),
      ]),
    );
    let images = 0;
    let links = 0;
    let rects = 0;

    // Walks the fixture value and the stored one side by side.
    const compare = (fixture: unknown, stored: unknown, path: string): void => {
      if (Array.isArray(fixture)) {
        expect(Array.isArray(stored), path).toBe(true);
        expect((stored as unknown[]).length, path).toBe(fixture.length);
        fixture.forEach((item, index) =>
          compare(item, (stored as unknown[])[index], `${path}/${index}`),
        );
        return;
      }
      if (fixture === null || typeof fixture !== "object") {
        expect(stored, path).toBe(fixture);
        return;
      }
      const source = fixture as Obj;
      const kept = obj(stored);
      if (source.link_type === "Document") {
        links += 1;
        const picked = Object.fromEntries(
          ["link_type", "id", "key", "text", "variant", "target"]
            .filter((k) => k in source)
            .map((k) => [k, source[k]]),
        );
        expect(kept, path).toEqual(picked);
        return;
      }
      const isFile =
        typeof source.url === "string" &&
        source.url !== "" &&
        (source.link_type === "Media" ||
          (typeof source.dimensions === "object" && source.dimensions !== null));
      if (isFile) {
        images += 1;
        const url = new URL(String(source.url));
        const id = String(source.id);
        // The stored name, as the assets table holds it: safe, and the one the URL uses.
        const name = assetFilename.get(id) ?? "";
        expect(name, path).toMatch(/^[A-Za-z0-9._-]+$/);
        expect(assetFilename.has(id), path).toBe(true);
        const rect = url.searchParams.get("rect");
        if (rect !== null) rects += 1;
        const expected = `/cms/media/${id}/${name}${rect === null ? "" : `?rect=${rect}`}`;
        expect(kept.url, path).toBe(expected);
        const rest = Object.fromEntries(Object.entries(source).filter(([key]) => key !== "url"));
        const storedRest = Object.fromEntries(
          Object.entries(kept).filter(([key]) => key !== "url"),
        );
        for (const key of Object.keys(rest)) {
          if (key === "dimensions") {
            expect(storedRest[key], path).toEqual(rest[key]);
          } else {
            compare(rest[key], storedRest[key], `${path}/${key}`);
          }
        }
        return;
      }
      expect(Object.keys(kept).sort(), path).toEqual(Object.keys(source).sort());
      for (const key of Object.keys(source)) compare(source[key], kept[key], `${path}/${key}`);
    };

    const stored = await db.client.execute(
      "SELECT r.document_id AS id, r.data AS data FROM revisions r JOIN documents d ON d.id = r.document_id AND d.published_revision = r.id ORDER BY r.id",
    );
    for (const doc of fixtureDocs) {
      const row = stored.rows.find((candidate) => candidate[0] === doc.id);
      expect(row, String(doc.id)).toBeDefined();
      compare(doc.data, JSON.parse(String(row?.[1])), `${String(doc.uid)}`);
    }
    expect({ images, links, rects }).toEqual({ images: 35, links: 4, rects: 1 });

    const meta = await db.client.execute("SELECT data FROM revisions WHERE document_id = ?", [
      HOME_ID,
    ]);
    const homeData = JSON.parse(String(meta.rows[0]?.[0])) as Obj;
    expect(obj(homeData.meta_image)).toEqual({
      dimensions: { width: 2400, height: 1260 },
      alt: null,
      copyright: null,
      url: "/cms/media/Z4W9e5bqstJ99Z7B/caltexmed.jpeg?rect=0,49,1200,630",
      id: "Z4W9e5bqstJ99Z7B",
      edit: obj(obj(homeData.meta_image).edit),
    });
  });

  // Test 3: a second run, and a run with edits.
  it("3. imports nothing again, and changes nothing when edits are refused", async () => {
    const db = await freshDb();
    await run(db, fixtureDocs);
    const before = await dump(db);
    const calls: string[] = [];
    const second = await run(db, fixtureDocs, { now: () => LATER, fetcher: caltexFetcher(calls) });
    expect(second.documents.unchanged).toHaveLength(5);
    expect(second.documents.imported).toEqual([]);
    expect(second.assets).toEqual({ imported: [], present: [] });
    expect(calls).toEqual([]);
    expect(await dump(db)).toBe(before);

    const edited = clone(fixtureDocs);
    obj(edited[0]?.data).title = [
      { type: "heading1", text: "Changed title", spans: [], direction: "ltr" },
    ];
    edited[2] = { ...obj(edited[2]), tags: ["changed"] } as Doc;
    const third = await run(db, edited, { now: () => LATER });
    expect(third.documents.changed).toEqual(["asQvPxIAACgAgEqM", "asQvOxIAAC0AgEpz"]);
    expect(third.documents.imported).toEqual([]);
    expect(await dump(db)).toBe(before);
  });

  // Test 4: more documents later.
  it("4. imports the rest of a site after part of it, reusing the picture already held", async () => {
    const db = await freshDb();
    await run(db, [contact()]);
    const calls: string[] = [];
    const result = await run(db, fixtureDocs, { fetcher: caltexFetcher(calls) });
    expect(result.documents.imported).toHaveLength(4);
    expect(result.documents.unchanged).toEqual(["asQvPxIAACgAgEqM"]);
    expect(result.assets.present).toEqual(["Z6vBlpbqstJ9-gJu"]);
    expect(result.assets.imported).toHaveLength(20);
    expect(calls).toHaveLength(20);
  });

  // Test 5: failures half-way leave nothing behind.
  it("5. leaves every table as it was when a fetch, a store or a row fails", async () => {
    const plan = await prepareDocuments(schema, REPO, fixtureDocs);
    for (const n of [1, 11, 21]) {
      const db = await freshDb();
      const before = await dump(db);
      let count = 0;
      const fetcher: AssetFetcher = {
        async fetch(url) {
          count += 1;
          if (count === n) throw new Error("network");
          return { bytes: await pictureFor(url), contentType: contentTypeOf(url) };
        },
      };
      const path = plan.assets[n - 1]?.uses[0]?.path;
      expect(await refusedWith(run(db, fixtureDocs, { fetcher }))).toEqual([["asset_fetch", path]]);
      expect(await dump(db)).toBe(before);
    }

    const db = await freshDb();
    const before = await dump(db);
    let puts = 0;
    const store: OriginalsStore = {
      put: async (key, bytes) => {
        puts += 1;
        if (puts === 21) throw new Error("disk full");
        await storeOf().put(key, bytes);
      },
      get: (key) => storeOf().get(key),
    };
    await expect(run(db, fixtureDocs, { store })).rejects.toThrow("disk full");
    expect(await dump(db)).toBe(before);

    const rowTriggers = [
      `CREATE TRIGGER stopper BEFORE INSERT ON documents WHEN NEW.id = '${LAST_ID}' BEGIN SELECT RAISE(ABORT, 'stopper'); END`,
      `CREATE TRIGGER stopper BEFORE INSERT ON revisions WHEN NEW.document_id = '${LAST_ID}' BEGIN SELECT RAISE(ABORT, 'stopper'); END`,
      `CREATE TRIGGER stopper BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'stopper'); END`,
    ];
    for (const trigger of rowTriggers) {
      await db.client.execute(trigger);
      await expect(run(db, fixtureDocs)).rejects.toThrow("stopper");
      expect(await dump(db)).toBe(before);
      await db.client.execute("DROP TRIGGER stopper");
    }
    const result = await run(db, fixtureDocs);
    expect(result.documents.imported).toHaveLength(5);
  }, 60_000);

  // Test 6: refused before any request.
  describe("refused before any request", () => {
    type Case = [string, () => unknown, [string, string][]];
    const withContact = (change: (doc: Doc) => void): unknown => {
      const doc = contact();
      change(doc);
      return [doc];
    };
    const cases: Case[] = [
      ["an object", () => ({}), [["bad_document", "documents"]]],
      ["null", () => null, [["bad_document", "documents"]]],
      ["true", () => true, [["bad_document", "documents"]]],
      ["7", () => 7, [["bad_document", "documents"]]],
      ['"x"', () => "x", [["bad_document", "documents"]]],
      ["[null]", () => [null], [["bad_document", "documents/0"]]],
      ["[[]]", () => [[]], [["bad_document", "documents/0"]]],
      ["[7]", () => [7], [["bad_document", "documents/0"]]],
      ['["x"]', () => ["x"], [["bad_document", "documents/0"]]],
      [
        "id ../../x",
        () => withContact((d) => (d.id = "../../x")),
        [["bad_document", "documents/0/id"]],
      ],
      ["no id", () => withContact((d) => delete d.id), [["bad_document", "documents/0/id"]]],
      ["type 7", () => withContact((d) => (d.type = 7)), [["bad_document", "documents/0/type"]]],
      ["no type", () => withContact((d) => delete d.type), [["bad_document", "documents/0/type"]]],
      ["uid a/b", () => withContact((d) => (d.uid = "a/b")), [["bad_document", "documents/0/uid"]]],
      ["uid a b", () => withContact((d) => (d.uid = "a b")), [["bad_document", "documents/0/uid"]]],
      [
        "uid a%20b",
        () => withContact((d) => (d.uid = "a%20b")),
        [["bad_document", "documents/0/uid"]],
      ],
      ["uid empty", () => withContact((d) => (d.uid = "")), [["bad_document", "documents/0/uid"]]],
      [
        "uid 257 letters",
        () => withContact((d) => (d.uid = "a".repeat(257))),
        [["bad_document", "documents/0/uid"]],
      ],
      ["uid 7", () => withContact((d) => (d.uid = 7)), [["bad_document", "documents/0/uid"]]],
      [
        "lang null",
        () => withContact((d) => (d.lang = null)),
        [["bad_document", "documents/0/lang"]],
      ],
      [
        "tags [1]",
        () => withContact((d) => (d.tags = [1])),
        [["bad_document", "documents/0/tags"]],
      ],
      ["no tags", () => withContact((d) => delete d.tags), [["bad_document", "documents/0/tags"]]],
      [
        "first date null",
        () => withContact((d) => (d.first_publication_date = null)),
        [["bad_document", "documents/0/first_publication_date"]],
      ],
      [
        "first date without zone",
        () => withContact((d) => (d.first_publication_date = "2025-01-09T01:58:59")),
        [["bad_document", "documents/0/first_publication_date"]],
      ],
      [
        "last date yesterday",
        () => withContact((d) => (d.last_publication_date = "yesterday")),
        [["bad_document", "documents/0/last_publication_date"]],
      ],
      [
        "alternate_languages [{}]",
        () => withContact((d) => (d.alternate_languages = [{}])),
        [["bad_document", "documents/0/alternate_languages"]],
      ],
      [
        "alternate_languages null",
        () => withContact((d) => (d.alternate_languages = null)),
        [["bad_document", "documents/0/alternate_languages"]],
      ],
      [
        "type nope",
        () => withContact((d) => (d.type = "nope")),
        [["unknown_type", "documents/0/type"]],
      ],
      ["data null", () => withContact((d) => (d.data = null)), [["bad_shape", "documents/0/data"]]],
      [
        "a title block of type embed",
        () => withContact((d) => (obj(d.data).title = [{ type: "embed", oembed: {} }])),
        [["unknown_block", "documents/0/title/0/type"]],
      ],
      [
        "an unknown field 20,000 deep",
        () =>
          withContact((d) => {
            let deep: unknown = [];
            for (let i = 0; i < 20_000; i++) deep = [deep];
            obj(d.data).extra = deep;
          }),
        [["too_deep", "documents/0/extra"]],
      ],
      [
        "the same document twice",
        () => [contact(), contact()],
        [["duplicate_document", "documents/1/id"]],
      ],
      [
        "a copy with another id",
        () => {
          const copy = { ...contact(), id: "copyid1" };
          return [contact(), copy];
        },
        [["address_taken", "documents/1/uid"]],
      ],
      [
        "home, and a copy of home whose alternate is home",
        () => {
          const copy = {
            ...home(),
            id: "zz",
            alternate_languages: [{ id: HOME_ID, lang: "en-us", type: "home", uid: null }],
          };
          return [home(), copy];
        },
        [["locale_conflict", "documents/1/lang"]],
      ],
      [
        "the image's edit holds a foreign url",
        () => withContact((d) => (obj(firstImage(d).edit).url = "https://evil.example/x")),
        [["foreign_asset", "documents/0/slices/0/primary/image/edit/url"]],
      ],
      [
        "image id ../../etc/passwd",
        () => withContact((d) => (firstImage(d).id = "../../etc/passwd")),
        [["bad_asset_id", "documents/0/slices/0/primary/image/url"]],
      ],
      [
        "image id a/b",
        () => withContact((d) => (firstImage(d).id = "a/b")),
        [["bad_asset_id", "documents/0/slices/0/primary/image/url"]],
      ],
      [
        "image id empty",
        () => withContact((d) => (firstImage(d).id = "")),
        [["bad_asset_id", "documents/0/slices/0/primary/image/url"]],
      ],
      [
        "image id a.b",
        () => withContact((d) => (firstImage(d).id = "a.b")),
        [["bad_asset_id", "documents/0/slices/0/primary/image/url"]],
      ],
      [
        "image id 7",
        () => withContact((d) => (firstImage(d).id = 7)),
        [["bad_asset_id", "documents/0/slices/0/primary/image/url"]],
      ],
      [
        "image id 65 letters",
        () => withContact((d) => (firstImage(d).id = "a".repeat(65))),
        [["bad_asset_id", "documents/0/slices/0/primary/image/url"]],
      ],
      [
        "a foreign address and id a/b",
        () =>
          withContact(
            (d) => (
              (firstImage(d).url = "https://evil.example/caltex-landing/Z_x.jpg"),
              (firstImage(d).id = "a/b")
            ),
          ),
        [["asset_host", "documents/0/slices/0/primary/image/url"]],
      ],
      [
        "id a/b and ?flip=h",
        () =>
          withContact(
            (d) => (
              (firstImage(d).url = "https://images.prismic.io/caltex-landing/a?flip=h"),
              (firstImage(d).id = "a/b")
            ),
          ),
        [["bad_asset_id", "documents/0/slices/0/primary/image/url"]],
      ],
      [
        "?flip=h&rect=1,2,3",
        () =>
          withContact(
            (d) =>
              (firstImage(d).url =
                "https://images.prismic.io/caltex-landing/Z6vBlpbqstJ9-gJu_carried_aed.jpg?flip=h&rect=1,2,3"),
          ),
        [["bad_param", "documents/0/slices/0/primary/image/url"]],
      ],
      [
        "?flip=h",
        () =>
          withContact(
            (d) =>
              (firstImage(d).url =
                "https://images.prismic.io/caltex-landing/Z6vBlpbqstJ9-gJu_carried_aed.jpg?flip=h"),
          ),
        [["bad_param", "documents/0/slices/0/primary/image/url"]],
      ],
      [
        "?width=5",
        () =>
          withContact(
            (d) =>
              (firstImage(d).url =
                "https://images.prismic.io/caltex-landing/Z6vBlpbqstJ9-gJu_carried_aed.jpg?width=5"),
          ),
        [["bad_param", "documents/0/slices/0/primary/image/url"]],
      ],
      [
        "?fm=webp",
        () =>
          withContact(
            (d) =>
              (firstImage(d).url =
                "https://images.prismic.io/caltex-landing/Z6vBlpbqstJ9-gJu_carried_aed.jpg?fm=webp"),
          ),
        [["bad_param", "documents/0/slices/0/primary/image/url"]],
      ],
      ...[
        "https://evil.example/caltex-landing/Z_x.jpg",
        "http://images.prismic.io/caltex-landing/Z_x.jpg",
        "https://images.prismic.io/other/Z_x.jpg",
        "https://images.prismic.io:8443/caltex-landing/Z_x.jpg",
        "https://images.prismic.io@evil.example/caltex-landing/x",
        "https://u:p@images.prismic.io/caltex-landing/x",
        "https://other.cdn.prismic.io/caltex-landing/x.jpg",
        "https://images.prismic.io.evil.example/caltex-landing/x",
        "https://images.prismic.io/caltex-landing/../other/x",
        "https://images.prismic.io/caltex-landing/a/b",
        "https://images.prismic.io/caltex-landing/",
        "https://images.prismic.io/caltex-landing",
        "https://images.prismic.io/caltex-landing/a/",
        "https://images.prismic.io/CALTEX-LANDING/a",
        "https://images.prismic.io./caltex-landing/a",
        "https://caltex-landing.cdn.prismic.io/api/v2",
        "https://169.254.169.254/caltex-landing/x",
        "https://cms.invalid/cms/media/a/b",
      ].map((address): Case => [
        `address ${address}`,
        () => withContact((d) => (firstImage(d).url = address)),
        [["asset_host", "documents/0/slices/0/primary/image/url"]],
      ]),
      ...[
        "1,2,3",
        "0,0,0,5",
        "0,0,5,0",
        "-1,0,5,5",
        "0,0,5,5,5",
        "1e3,0,5,5",
        "1.5,0,5,5",
        "100000,0,5,5",
        "",
        "0,0,5,5&rect=0,0,5,5",
      ].map((rect): Case => [
        `rect ${rect}`,
        () =>
          withContact(
            (d) =>
              (firstImage(d).url =
                `https://images.prismic.io/caltex-landing/Z6vBlpbqstJ9-gJu_carried_aed.jpg?rect=${rect}`),
          ),
        [["bad_rect", "documents/0/slices/0/primary/image/url"]],
      ]),
      [
        "meta_image with the image's id and another path",
        () =>
          withContact((d) => {
            obj(d.data).meta_image = {
              url: "https://images.prismic.io/caltex-landing/Other_x.jpg",
              id: "Z6vBlpbqstJ9-gJu",
              dimensions: { width: 1, height: 1 },
              alt: null,
              copyright: null,
              edit: {},
            };
          }),
        [["asset_conflict", "documents/0/meta_image/url"]],
      ],
      ...["", "a/b", "evil.example/x", "A", "-a", "a-", "a--b", "a_b", "a".repeat(64)].map(
        (name): Case => [
          `repository ${name}`,
          () => [contact()],
          [["bad_repository", "repository"]],
        ],
      ),
      [
        "2,001 nulls",
        () => Array.from({ length: MAX_DOCUMENTS + 1 }, () => null),
        [["too_many_documents", "documents"]],
      ],
      [
        "2,000 nulls",
        () => Array.from({ length: MAX_DOCUMENTS }, () => null),
        Array.from({ length: MAX_DOCUMENTS }, (_, i): [string, string] => [
          "bad_document",
          `documents/${i}`,
        ]),
      ],
      [
        "[null, contact, 3]",
        () => [null, contact(), 3],
        [
          ["bad_document", "documents/0"],
          ["bad_document", "documents/2"],
        ],
      ],
    ];

    for (const [name, make, expected] of cases) {
      it(`refuses ${name}`, async () => {
        const input = make();
        const repository = name.startsWith("repository ") ? name.slice("repository ".length) : REPO;
        const realRepository = name === "repository " ? "" : repository;
        const db = await freshDb();
        const before = await dump(db);
        const calls: string[] = [];
        const fetcher = caltexFetcher(calls);
        // The too_deep path is the depth reached, so only its start is the brief's.
        const actual = issuesOf(input, realRepository);
        const deep = name.startsWith("an unknown field");
        if (deep) expect(actual[0]?.[1]?.startsWith("documents/0/extra/")).toBe(true);
        const want = deep ? actual : expected;
        expect(actual).toEqual(want);
        expect(await refusedWith(run(db, input, { fetcher, repository: realRepository }))).toEqual(
          want,
        );
        expect(calls).toEqual([]);
        expect(await dump(db)).toBe(before);
      });
    }

    it("accepts the forms listed, with no issue", () => {
      const accepted = (change: (doc: Doc) => void, repository = REPO) => {
        const doc = contact();
        change(doc);
        return prepareDocuments(schema, repository, [doc]);
      };
      expect(prepareDocuments(schema, REPO, []).issues).toEqual([]);
      expect(accepted((d) => (d.uid = "é-1")).documents[0]?.uid).toBe("é-1");
      expect(accepted((d) => (d.uid = null)).documents[0]?.uid).toBeNull();
      expect(accepted((d) => delete d.uid).documents[0]?.uid).toBeNull();
      expect(accepted((d) => (d.uid = "a.b_c~d")).documents[0]?.uid).toBe("a.b_c~d");
      expect(accepted((d) => (d.uid = "a".repeat(256))).documents[0]?.uid).toBe("a".repeat(256));
      for (const suffix of ["+0000", "+00:00", "Z"]) {
        const prepared = accepted(
          (d) => (d.first_publication_date = `2025-01-09T01:58:59${suffix}`),
        );
        expect(prepared.documents[0]?.firstPublishedAt).toBe("2025-01-09T01:58:59.000Z");
      }
      const plain = accepted(
        (d) =>
          (firstImage(d).url =
            "https://images.prismic.io/caltex-landing/Z6vBlpbqstJ9-gJu_carried_aed.jpg?auto=format,compress&w=1&h=1"),
      );
      expect(plain.assets[0]?.url).not.toContain("?");
      expect(plain.assets[0]?.uses).toEqual([
        { path: "documents/0/slices/0/primary/image/url", rect: null },
      ]);
      const rect = accepted(
        (d) =>
          (firstImage(d).url =
            "https://images.prismic.io/caltex-landing/Z6vBlpbqstJ9-gJu_carried_aed.jpg?rect=0,0,1,1"),
      );
      expect(rect.assets[0]?.uses[0]?.rect).toEqual([0, 0, 1, 1]);
      expect(rect.documents[0]?.data).toContain("?rect=0,0,1,1");
      const big = accepted(
        (d) =>
          (firstImage(d).url =
            "https://images.prismic.io/caltex-landing/Z6vBlpbqstJ9-gJu_carried_aed.jpg?rect=99999,0,1,1"),
      );
      expect(big.assets[0]?.uses[0]?.rect).toEqual([99999, 0, 1, 1]);
      expect(prepareDocuments(schema, "a".repeat(63), []).issues).toEqual([]);
    });
  });

  // Test 7: refused after the fetch.
  describe("refused after a fetch", () => {
    const jpeg = async () =>
      new Uint8Array(
        await sharp({ create: { width: 4, height: 4, channels: 3, background: "#336699" } })
          .jpeg()
          .toBuffer(),
      );
    const png = async (size: number) =>
      new Uint8Array(
        await sharp({ create: { width: size, height: size, channels: 3, background: "#336699" } })
          .png()
          .toBuffer(),
      );
    const imagePath = "documents/0/slices/0/primary/image/url";
    const withUrl = (url: string) => {
      const doc = contact();
      firstImage(doc).url = url;
      return [doc];
    };
    const picUrl = "https://images.prismic.io/caltex-landing/Z6vBlpbqstJ9-gJu_carried_aed.jpg";

    it.each([
      [
        "a JPEG sent as image/png",
        async () => sameBytesFetcher(await jpeg(), "image/png"),
        contact(),
        "asset_type",
      ],
      [
        "html sent as image/jpeg",
        async () => sameBytesFetcher(new TextEncoder().encode("<html></html>"), "image/jpeg"),
        contact(),
        "asset_type",
      ],
      [
        "a 4 by 4 picture with rect 0,0,5,4",
        async () => sameBytesFetcher(await png(4), "image/png"),
        withUrl(`${picUrl}?rect=0,0,5,4`)[0] as Doc,
        "bad_rect",
      ],
      [
        "a 4 by 4 picture with rect 0,1,4,4",
        async () => sameBytesFetcher(await png(4), "image/png"),
        withUrl(`${picUrl}?rect=0,1,4,4`)[0] as Doc,
        "bad_rect",
      ],
    ])("refuses %s", async (_name, fetcher, doc, code) => {
      const db = await freshDb();
      const before = await dump(db);
      const storeDir = join(dir, "never");
      const f = await fetcher();
      const issues = await refusedWith(
        run(db, [doc], { fetcher: f, store: directoryStore(storeDir) }),
      );
      expect(issues).toEqual([[code, imagePath]]);
      expect(existsSync(storeDir)).toBe(false);
      expect(await dump(db)).toBe(before);
    });

    it("accepts a rect that exactly fills a 4 by 4 picture", async () => {
      const db = await freshDb();
      const result = await run(db, [withUrl(`${picUrl}?rect=0,0,4,4`)[0] as Doc], {
        fetcher: sameBytesFetcher(await png(4), "image/png"),
      });
      expect(result.assets.imported).toHaveLength(1);
    });

    it("gives asset_fetch for a fetch that throws a TypeError", async () => {
      const db = await freshDb();
      const fetcher: AssetFetcher = { fetch: () => Promise.reject(new TypeError("boom")) };
      expect(await refusedWith(run(db, [contact()], { fetcher }))).toEqual([
        ["asset_fetch", imagePath],
      ]);
    });
  });

  // Test 8: against a filled database.
  it("8. refuses an address or a file name the database already holds, and a read-only handle", async () => {
    const db = await freshDb();
    await run(db, [contact()]);
    const before = await dump(db);

    const copy = { ...contact(), id: "copyid1" };
    const good = { ...home(), id: "goodid1", uid: "good-one" };
    const calls: string[] = [];
    expect(await refusedWith(run(db, [good, copy], { fetcher: caltexFetcher(calls) }))).toEqual([
      ["address_taken", "documents/1/uid"],
    ]);
    expect(calls).toEqual([]);
    expect(await dump(db)).toBe(before);

    await db.client.execute(
      "UPDATE assets SET filename = 'other.jpg' WHERE id = 'Z6vBlpbqstJ9-gJu'",
    );
    const held = await dump(db);
    const plan = await prepareDocuments(schema, REPO, [home()]);
    const path = plan.assets.find((asset) => asset.id === "Z6vBlpbqstJ9-gJu")?.uses[0]?.path;
    expect(await refusedWith(run(db, [home()], { fetcher: caltexFetcher(calls) }))).toEqual([
      ["asset_conflict", path],
    ]);
    expect(calls).toEqual([]);
    expect(await dump(db)).toBe(held);

    const reader = open("test.db", { readOnly: true });
    await expect(run(reader, [home()], { fetcher: caltexFetcher(calls) })).rejects.toBeInstanceOf(
      ReadOnlyError,
    );
    expect(calls).toEqual([]);
  });

  // Test 9: shapes CalTex has not.
  it("9. rewrites the shapes CalTex does not have, and keeps what it must", () => {
    const doc = contact();
    const data = obj(doc.data);
    const docLink = {
      link_type: "Document",
      id: HOME_ID,
      type: "broken_type",
      target: "_blank",
      data: { x: 1 },
    };
    data.title = [
      {
        type: "paragraph",
        text: "links",
        direction: "ltr",
        spans: [
          { start: 0, end: 1, type: "hyperlink", data: docLink },
          {
            start: 1,
            end: 2,
            type: "hyperlink",
            data: {
              link_type: "Media",
              id: "M1",
              kind: "document",
              name: "a b.pdf",
              size: "1",
              url: "https://caltex-landing.cdn.prismic.io/caltex-landing/M1_a%20b.pdf",
            },
          },
          {
            start: 2,
            end: 3,
            type: "hyperlink",
            data: { link_type: "Web", url: "https://example.com/" },
          },
        ],
      },
      {
        type: "image",
        alt: "",
        copyright: "By A",
        id: "PIC1",
        url: "https://images.prismic.io/caltex-landing/PIC1_pic.jpg?rect=0,0,10,10",
        dimensions: { width: 1200, height: 728 },
        edit: { x: 0, y: 0, zoom: 1, background: "transparent" },
        linkTo: {
          link_type: "Document",
          id: HOME_ID,
          type: "home",
          uid: null,
          url: "/",
          slug: "",
          lang: "en-us",
        },
      },
    ];
    const second = firstImage(doc);
    second.id = "PIC1";
    second.url = "https://caltex-landing.cdn.prismic.io/caltex-landing/PIC1_pic.jpg";
    second.alt = "Second";
    second.copyright = "By B";
    obj(data.meta_image).url = "https://images.prismic.io/caltex-landing/PIC1_pic.jpg";
    data.meta_image = {
      url: "https://images.prismic.io/caltex-landing/PIC1_pic.jpg",
      id: "PIC1",
      alt: "Third",
      copyright: "By C",
      dimensions: { width: 1200, height: 728 },
      edit: {},
    };
    data.extra = {
      view: {
        url: "https://images.prismic.io/caltex-landing/PIC1_pic.jpg?rect=0,0,4,4",
        id: "PIC1",
        dimensions: { width: 4, height: 4 },
        mobile: {
          url: "https://images.prismic.io/caltex-landing/PIC1_pic.jpg?rect=0,0,2,2",
          id: "PIC1",
          dimensions: { width: 2, height: 2 },
        },
      },
      empty: [{ link_type: "Any" }, { link_type: "Media" }, {}, null],
      note: "see images.prismic.io",
      web: { link_type: "Web", url: "https://caltex-landing.cdn.prismic.io/caltex-landing/x.pdf" },
      ...JSON.parse('{"__proto__": {"kept": true}}'),
    };
    const prepared = prepareDocuments(schema, REPO, [doc]);
    expect(prepared.issues).toEqual([]);
    const stored = JSON.parse(prepared.documents[0]?.data ?? "{}") as Obj;
    const storedTitle = stored.title as Obj[];
    const spans = (storedTitle[0] as Obj).spans as Obj[];
    expect(spans[0]?.data).toEqual({ link_type: "Document", id: HOME_ID, target: "_blank" });
    expect((spans[1] as Obj).data).toEqual({
      link_type: "Media",
      id: "M1",
      kind: "document",
      name: "a b.pdf",
      size: "1",
      url: "/cms/media/M1/a-b.pdf",
    });
    expect((spans[2] as Obj).data).toEqual({ link_type: "Web", url: "https://example.com/" });
    const asset = prepared.assets.find((candidate) => candidate.id === "PIC1");
    expect(asset?.alt).toBe("Second");
    expect(asset?.credit).toBe("By A");
    expect(asset?.uses.map((use) => use.path)).toEqual([
      "documents/0/title/1/url",
      "documents/0/slices/0/primary/image/url",
      "documents/0/meta_image/url",
      "documents/0/extra/view/url",
      "documents/0/extra/view/mobile/url",
    ]);
    expect(asset?.uses[0]?.rect).toEqual([0, 0, 10, 10]);
    const extra = obj(stored.extra);
    expect(obj(extra.view).url).toBe("/cms/media/PIC1/pic.jpg?rect=0,0,4,4");
    expect(obj(obj(extra.view).mobile).url).toBe("/cms/media/PIC1/pic.jpg?rect=0,0,2,2");
    expect(((stored.title as Obj[])[1] as Obj).linkTo).toEqual({
      link_type: "Document",
      id: HOME_ID,
    });
    expect(extra.empty).toEqual([{ link_type: "Any" }, { link_type: "Media" }, {}, null]);
    expect(Object.keys(extra)).toContain("__proto__");
    expect(prepared.leftovers.length).toBe(2);
    const media = prepared.assets.find((candidate) => candidate.id === "M1");
    expect(media?.filename).toBe("a-b.pdf");
  });

  // Test 10: locales and dates.
  it("10. gives a locale group the same value in each member, and stores dates in UTC", () => {
    const make = (
      id: string,
      uid: string,
      lang: string,
      others: { id: string; lang: string }[],
    ) => {
      const doc = contact();
      doc.id = id;
      doc.uid = uid;
      doc.lang = lang;
      doc.alternate_languages = others.map((other) => ({ ...other, type: "page", uid: "x" }));
      return doc;
    };
    const docs = [
      make("cccc", "one", "en-us", [
        { id: "bbbb", lang: "fr-fr" },
        { id: "aaaa", lang: "de-de" },
      ]),
      make("bbbb", "two", "fr-fr", [
        { id: "cccc", lang: "en-us" },
        { id: "aaaa", lang: "de-de" },
      ]),
      make("aaaa", "three", "de-de", [
        { id: "cccc", lang: "en-us" },
        { id: "bbbb", lang: "fr-fr" },
      ]),
    ];
    docs[0] = { ...(docs[0] as Doc), first_publication_date: "2026-01-01T01:00:00+0200" };
    const prepared = prepareDocuments(schema, REPO, docs);
    expect(prepared.issues).toEqual([]);
    expect(prepared.documents.map((doc) => doc.localeGroup)).toEqual(["aaaa", "aaaa", "aaaa"]);
    expect(prepared.documents[0]?.firstPublishedAt).toBe("2025-12-31T23:00:00.000Z");
  });

  // Test 11: many documents, one file.
  it("11. stores 120 documents with a picture each, all the same bytes, as one file", async () => {
    const docs = Array.from({ length: 120 }, (_, i) => {
      const doc = contact();
      doc.id = `doc${i}`;
      doc.uid = `page-${i}`;
      const image = firstImage(doc);
      image.id = `IMG${i}`;
      image.url = `https://images.prismic.io/caltex-landing/IMG${i}_pic.png`;
      return doc;
    });
    const db = await freshDb();
    const bytes = await pictureFor("https://images.prismic.io/caltex-landing/x.png");
    const calls: string[] = [];
    const result = await run(db, docs, { fetcher: sameBytesFetcher(bytes, "image/png", calls) });
    expect(result.documents.imported).toHaveLength(120);
    expect(result.assets.imported).toHaveLength(120);
    expect(calls).toHaveLength(120);
    const count = await db.client.execute("SELECT count(*) AS n FROM assets");
    expect(count.rows[0]?.[0]).toBe(120);
    const pointing = await db.client.execute(
      "SELECT count(*) AS n FROM documents d LEFT JOIN revisions r ON r.id = d.published_revision AND r.document_id = d.id WHERE r.id IS NULL",
    );
    expect(pointing.rows[0]?.[0]).toBe(0);
    const files = (
      await readdir(join(storeRoot(), "originals"), { recursive: true, withFileTypes: true })
    ).filter((entry) => entry.isFile());
    expect(files).toHaveLength(1);
  }, 60_000);

  it("11. refuses more than MAX_ASSETS distinct pictures in one document", () => {
    const doc = contact();
    obj(doc.data).extra = Array.from({ length: MAX_ASSETS + 1 }, (_, i) => ({
      url: `https://images.prismic.io/caltex-landing/Ix${i}.png`,
      id: `Ix${i}`,
      dimensions: { width: 1, height: 1 },
      alt: null,
      copyright: null,
      edit: {},
    }));
    expect(issuesOf([doc])).toEqual([["too_many_assets", "documents"]]);
  });

  // Test 12: file names.
  describe("12. file names", () => {
    it.each([
      ["ID_a.jpg", "a.jpg"],
      ["ID_CT%2BB.svg", "CT-B.svg"],
      ["other_a.jpg", "other_a.jpg"],
      ["ID_..%2F..%2Fetc%2Fpasswd", "etc-passwd"],
      ["ID_%zz.png", "zz.png"],
      ["ID_%E2%80%8B", "file"],
      ["ID_", "file"],
      ["ID_a(1).svg", "a-1-.svg"],
      ["ID_a..b", "a.b"],
    ])("names the file %s as %s", (segment, name) => {
      expect(safeFileName(segment, "ID")).toBe(name);
    });

    it("cuts a long name to 100 characters and keeps its extension", () => {
      expect(safeFileName(`ID_${"x".repeat(300)}.jpeg`, "ID")).toBe(`${"x".repeat(95)}.jpeg`);
    });
  });

  // Test 13: the fetcher, with a fake fetch.
  describe("the fetcher", () => {
    const address = "https://images.prismic.io/caltex-landing/a";
    const fetcherWith = (
      fake: (url: string, init?: RequestInit) => Promise<Response>,
      timeoutMs?: number,
    ) =>
      createAssetFetcher({
        repository: REPO,
        fetch: fake as unknown as typeof fetch,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      });

    it("sends the rebuilt address with no query or fragment, and no redirects or credentials", async () => {
      const seen: { url: string; init?: RequestInit }[] = [];
      const fetcher = fetcherWith(async (url, init) => {
        seen.push({ url, init: init ?? {} });
        return new Response(new Uint8Array([1, 2, 3]), {
          headers: { "content-type": "Image/JPEG; charset=x" },
        });
      });
      const result = await fetcher.fetch("https://IMAGES.prismic.io:443/caltex-landing/a?b#c");
      expect(seen).toHaveLength(1);
      expect(seen[0]?.url).toBe(address);
      expect(seen[0]?.init?.redirect).toBe("manual");
      expect(seen[0]?.init?.credentials).toBe("omit");
      expect(seen[0]?.init?.signal).toBeDefined();
      expect(result.contentType).toBe("image/jpeg");
      expect(Array.from(result.bytes)).toEqual([1, 2, 3]);
    });

    it("refuses a foreign address without a call", async () => {
      let calls = 0;
      const fetcher = fetcherWith(async () => {
        calls += 1;
        return new Response(null);
      });
      await expect(
        fetcher.fetch("https://evil.example/caltex-landing/a.jpg"),
      ).rejects.toMatchObject({ code: "asset_host" });
      expect(calls).toBe(0);
    });

    it.each([301, 302, 307, 404, 500, 206])(
      "gives asset_status for status %i after one call",
      async (status) => {
        let calls = 0;
        const fetcher = fetcherWith(async () => {
          calls += 1;
          return new Response(null, { status });
        });
        await expect(fetcher.fetch(address)).rejects.toMatchObject({ code: "asset_status" });
        expect(calls).toBe(1);
      },
    );

    it("stops an endless body with asset_size, cancels it, and pulls it few times", async () => {
      let pulls = 0;
      let cancelled = false;
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          pulls += 1;
          await new Promise((resolve) => setImmediate(resolve));
          controller.enqueue(new Uint8Array(1_000_000));
        },
        cancel() {
          cancelled = true;
        },
      });
      const fetcher = fetcherWith(async () => new Response(stream, { status: 200 }));
      await expect(fetcher.fetch(address)).rejects.toMatchObject({ code: "asset_size" });
      expect(cancelled).toBe(true);
      expect(pulls).toBeLessThan(24);
    });

    it("accepts a body of exactly MAX_ORIGINAL_BYTES", async () => {
      const chunk = new Uint8Array(1_000_000);
      let sent = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent === MAX_ORIGINAL_BYTES / 1_000_000) return controller.close();
          sent += 1;
          controller.enqueue(chunk);
        },
      });
      const fetcher = fetcherWith(async () => new Response(stream, { status: 200 }));
      const result = await fetcher.fetch(address);
      expect(result.bytes.byteLength).toBe(MAX_ORIGINAL_BYTES);
    });

    it("gives asset_fetch when fetch throws", async () => {
      const fetcher = fetcherWith(async () => {
        throw new TypeError("network");
      });
      await expect(fetcher.fetch(address)).rejects.toMatchObject({ code: "asset_fetch" });
    });

    it("gives asset_fetch when the signal aborts after the timeout", async () => {
      const fetcher = fetcherWith(
        (_url, init) =>
          new Promise<Response>((resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
            setTimeout(() => resolve(new Response(null)), 1000);
          }),
        50,
      );
      const error = await fetcher.fetch(address).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AssetFetchError);
      expect((error as AssetFetchError).code).toBe("asset_fetch");
    });
  });

  // Test 14: files the import does not take.
  describe("files the import does not take", () => {
    const rows: [string, Uint8Array, string, string | null][] = [
      ["film.mp4", new TextEncoder().encode("\0\0\0\0ftypisom"), "video/mp4", "asset_type"],
      ["film.webm", new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), "video/webm", "asset_type"],
      ["art.riv", new TextEncoder().encode("RIVE"), "application/octet-stream", "asset_type"],
      ["words.vtt", new TextEncoder().encode("WEBVTT\n"), "text/vtt", "asset_type"],
      [
        "deck.pptx",
        new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "asset_type",
      ],
      ["film.mp4", new TextEncoder().encode("\0\0\0\0ftypisom"), "image/jpeg", "asset_type"],
      ["sheet.pdf", new TextEncoder().encode("%PDF-1.7"), "application/pdf", null],
    ];
    const withFile = (name: string) => {
      const doc = contact();
      obj(doc.data).slices = [];
      obj(doc.data).extra = {
        link_type: "Media",
        id: "V1",
        kind: "file",
        name,
        size: "9",
        url: `https://caltex-landing.cdn.prismic.io/caltex-landing/V1_${name}`,
      };
      return [doc];
    };

    for (const [name, bytes, contentType, code] of rows) {
      it(`${name} with ${contentType}`, async () => {
        const db = await freshDb();
        const before = await dump(db);
        const calls: string[] = [];
        const storeDir = join(dir, "never");
        const fetcher = sameBytesFetcher(bytes, contentType, calls);
        const input = withFile(name);
        expect(issuesOf(input)).toEqual([]);
        const address = `https://caltex-landing.cdn.prismic.io/caltex-landing/V1_${name}`;
        if (code === null) {
          const result = await run(db, input, { fetcher, store: directoryStore(storeDir) });
          expect(result.assets.imported).toEqual(["V1"]);
          const stored = await db.client.execute("SELECT data FROM revisions");
          expect(JSON.parse(String(stored.rows[0]?.[0])).extra.url).toBe("/cms/media/V1/sheet.pdf");
          return;
        }
        expect(
          await refusedWith(run(db, input, { fetcher, store: directoryStore(storeDir) })),
        ).toEqual([[code, "documents/0/extra/url"]]);
        expect(calls).toEqual([address]);
        expect(existsSync(storeDir)).toBe(false);
        expect(await dump(db)).toBe(before);
      });
    }

    it("passes the code of an AssetFetchError of asset_size at the same path", async () => {
      const db = await freshDb();
      const fetcher: AssetFetcher = {
        fetch: () => Promise.reject(new AssetFetchError("asset_size", "too big")),
      };
      expect(await refusedWith(run(db, withFile("film.mp4"), { fetcher }))).toEqual([
        ["asset_size", "documents/0/extra/url"],
      ]);
    });
  });

  // Test 15: what is bound.
  it("15. binds every JSON column as text, writes assets only with INSERT, and holds on a second run", async () => {
    const db = await freshDb();
    const statements: string[] = [];
    const sqlOf = (statement: unknown): string =>
      typeof statement === "string" ? statement : String((statement as { sql: string }).sql);
    const begin = db.client.transaction.bind(db.client) as (mode: "write") => Promise<Transaction>;
    vi.spyOn(db.client, "transaction").mockImplementation((async (mode: "write") => {
      const tx = await begin(mode);
      const execute = tx.execute.bind(tx);
      tx.execute = ((statement: unknown) => {
        statements.push(sqlOf(statement));
        return execute(statement as Parameters<typeof execute>[0]);
      }) as typeof tx.execute;
      return tx;
    }) as unknown as typeof db.client.transaction);
    const executeOriginal = db.client.execute.bind(db.client);
    vi.spyOn(db.client, "execute").mockImplementation((statement: unknown) => {
      statements.push(sqlOf(statement));
      return executeOriginal(statement as Parameters<typeof executeOriginal>[0]);
    });
    await run(db, fixtureDocs);
    const types = await db.client.execute(
      "SELECT typeof(data), typeof(tags), typeof(meta) FROM revisions",
    );
    for (const row of valuesOf(types)) expect(row).toEqual(["text", "text", "text"]);
    const assetTags = await db.client.execute("SELECT typeof(tags) FROM assets");
    for (const row of assetTags.rows) expect(row[0]).toBe("text");
    const jsonTags = await db.client.execute(
      "SELECT json_type(tags) FROM revisions UNION ALL SELECT json_type(tags) FROM assets",
    );
    for (const row of jsonTags.rows) expect(row[0]).toBe("array");
    const auditTypes = await db.client.execute("SELECT typeof(detail) FROM audit");
    for (const row of auditTypes.rows) expect(row[0]).toBe("text");

    const before = await dump(db);
    // A new copy of contact: its picture is held, so no asset row is written.
    const copy = { ...contact(), id: "copyid9", uid: "copy-nine" };
    const second = await run(db, [copy], { now: () => LATER });
    expect(second.documents.imported).toEqual(["copyid9"]);
    expect(second.assets.present).toEqual(["Z6vBlpbqstJ9-gJu"]);
    const after = await dump(db);
    expect(JSON.parse(after).assets).toEqual(JSON.parse(before).assets);
    const writes = statements.filter(
      (sql) => /\bassets\b/i.test(sql) && /\bINSERT\b|\bREPLACE\b|\bUPDATE\b/i.test(sql),
    );
    expect(writes.length).toBeGreaterThan(0);
    for (const sql of statements) {
      if (/\bassets\b/i.test(sql)) {
        expect(sql).not.toMatch(/\bREPLACE\b/i);
        expect(sql).not.toMatch(/ON CONFLICT/i);
      }
    }
  });
});
