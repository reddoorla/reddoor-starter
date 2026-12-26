import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import type { OriginalsStore } from "../media/store.ts";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import type { AssetFetcher } from "./fetch.ts";
import { MAX_ALTERNATES, prepareDocuments } from "./prepare.ts";
import { ImportError, importDocuments } from "./run.ts";
import { parseAssetUrl } from "./urls.ts";

// Rows from review round 2 of task 04b, for the lines of fix 1, and the rows of fix 2.

type Obj = Record<string, unknown>;

const REPO = "caltex-landing";
const HOST = "https://images.prismic.io/caltex-landing";
const schema = loadSchema(caltexInput());
const fixtures = readFixture("content/documents.json") as Obj[];

// contact under this id, with no picture of its own and with `extra` as an unknown field.
function page(id: string, extra: unknown, change: Obj = {}): Obj {
  const doc = structuredClone(fixtures.find((candidate) => candidate.uid === "contact") ?? {});
  Object.assign(doc.data as Obj, { slices: [], meta_image: {}, extra });
  return { ...doc, id, uid: id, ...change };
}

const translated = (id: string, lang: string, others: string[], extra: unknown = "x"): Obj =>
  page(id, extra, { lang, alternate_languages: others.map((other) => ({ id: other })) });

const picture = (id: string, query = "", alt: string | null = null): Obj => ({
  url: `${HOST}/${id}_pic.png${query}`,
  id,
  dimensions: { width: 4, height: 4 },
  alt,
  copyright: null,
});

const issuesOf = (extra: unknown): string[][] =>
  prepareDocuments(schema, REPO, [page("a", extra)]).issues.map((issue) => [
    issue.code,
    issue.path,
  ]);

describe("fix 1, more rows: documents to rows", () => {
  it("reads an encoded slash in the last part of an address only", () => {
    expect(parseAssetUrl(REPO, `${HOST}/a?auto=x%2Fy`)?.segment).toBe("a");
  });

  it.each(["https://cms.invalid:8443/x", "http:cms.invalid/x"])(
    "refuses the stand-in host on any port, and with no slashes: %s",
    (url) => {
      expect(issuesOf({ link_type: "Web", url })).toEqual([
        ["foreign_asset", "documents/0/extra/url"],
      ]);
    },
  );

  it("makes no character out of two halves with a NUL between them", () => {
    const { assets } = prepareDocuments(schema, REPO, [
      page("a", picture("A", "", "\ud83d\u0000\ude00")),
    ]);
    expect(assets[0]?.alt).toBe("\ufffd\ufffd");
  });
});

describe("fix 1, more rows: the import", () => {
  let dir: string;
  let db: Db;
  let png: Uint8Array;
  let steps: string[];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "cms-import-extra2-"));
    db = openDb({ url: `file:${join(dir, "test.db")}` });
    await migrate(db, migrations);
    const create = { width: 4, height: 3, channels: 3 as const, background: "#336699" };
    png = new Uint8Array(await sharp({ create }).png().toBuffer());
    steps = [];
  });

  afterEach(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  const run = (documents: unknown[]) => {
    const fetcher: AssetFetcher = {
      async fetch() {
        steps.push("fetch");
        return { bytes: png, contentType: "image/png" };
      },
    };
    const store: OriginalsStore = {
      async put() {
        steps.push("put");
      },
      get: async () => undefined,
    };
    return importDocuments({ db, schema, repository: REPO, documents, fetcher, store });
  };

  // Refused with this one issue, before any file is asked for.
  async function refuses(documents: unknown[], code: string, path: string): Promise<void> {
    steps = [];
    const error = await run(documents).catch((caught: unknown) => caught);
    if (!(error instanceof ImportError)) throw new Error("not refused", { cause: error });
    expect(error.issues.map((issue) => [issue.code, issue.path])).toEqual([[code, path]]);
    expect(steps).toEqual([]);
  }

  it("tests a held picture's crop before it asks for a new picture", async () => {
    await run([page("first", picture("A"))]);
    expect(steps).toEqual(["fetch", "put"]);
    const uses = [picture("N"), picture("A", "?rect=0,0,5,3")];
    await refuses([page("next", uses)], "bad_rect", "documents/0/extra/1/url");
  });

  it("tests the locale groups before it asks for a new picture", async () => {
    await run([translated("mm", "en-us", []), translated("zz", "fr-fr", [])]);
    const split = translated("aa", "de-de", ["mm", "zz"], picture("N"));
    await refuses([split], "locale_split", "documents/0/alternate_languages");
    const second = translated("nn", "en-us", ["mm"], picture("N"));
    await refuses([second], "locale_conflict", "documents/0/lang");
  });

  it("refuses two pages of one new group whose held translations are in two groups", async () => {
    await run([translated("mm", "en-us", []), translated("zz", "fr-fr", [])]);
    const pages = [
      translated("aa", "de-de", ["bb", "mm"]),
      translated("bb", "it-it", ["aa", "zz"]),
    ];
    await refuses(pages, "locale_split", "documents/1/alternate_languages");
  });

  it("tells a group and a language apart from another pair with the same letters", async () => {
    const result = await run([translated("a", "bc", []), translated("ab", "c", [])]);
    expect(result.documents.imported).toEqual(["a", "ab"]);
  });
});

describe("fix 2: one parse for an address", () => {
  const held = "/cms/media/A/pic.png";
  // An image with its own picture A, and this address in its edit.
  const edited = (url: string): Obj => ({ ...picture("A"), edit: { url } });

  // R2-S2 and N1: each spelling is the stand-in host to a browser.
  it.each([
    "https://cms.invalid",
    "https:cms.invalid",
    "https:/cms.invalid",
    "HTTPS:\\cms.invalid",
    "https:///cms.invalid",
    "http:cms.invalid",
    "https://cms.invalid:8443",
    "https://cms.invalid.",
    "https://cms.invalid..",
    "https://CMS.INVALID",
    "https://cms%2Einvalid",
    "https://cms\u3002invalid",
    "https://user@cms.invalid",
    " https://cms.invalid",
    "ht\ttps://cms.invalid",
    "//cms.invalid",
    "/\\cms.invalid",
    "\t//cms.invalid",
  ])("refuses the stand-in host spelled %j, in a picture and in a link", (host) => {
    const url = `${host}${held}`;
    expect(issuesOf(edited(url))).toEqual([["foreign_asset", "documents/0/extra/edit/url"]]);
    expect(issuesOf({ link_type: "Web", url })).toEqual([
      ["foreign_asset", "documents/0/extra/url"],
    ]);
    expect(issuesOf(url)).toEqual([["foreign_asset", "documents/0/extra"]]);
  });

  it.each(["https://cms.invalid.example/x", "https://xcms.invalid/x", "/cms.invalid/x"])(
    "takes an address that only looks like the stand-in host: %s",
    (url) => {
      expect(issuesOf({ link_type: "Web", url })).toEqual([]);
    },
  );

  // R2-S3 and round 3's S1 to S3: stored, each of these could load a picture from another host.
  it.each([
    "//evil.example/x.jpg",
    "/\\evil.example/x.jpg",
    "\t//evil.example/x.jpg",
    "//site.invalid/x.jpg",
    "//other.invalid/x.jpg",
    "https://evil.example/x.jpg",
    "http://evil.example/x.jpg",
    "https:evil.example/x.jpg",
    "mailto:a@evil.example",
  ])("refuses an address inside a file that does not stay on the site: %j", (url) => {
    const own = "This address is not one a site can have.";
    const inPicture = prepareDocuments(schema, REPO, [page("a", edited(url))]).issues;
    expect(inPicture).toEqual([
      { code: "foreign_asset", path: "documents/0/extra/edit/url", message: own },
    ]);
    // In a view, in a view that calls itself a Media link, and in a Media link.
    expect(issuesOf({ ...picture("A"), mobile: { ...picture("B"), edit: { url } } })).toEqual([
      ["foreign_asset", "documents/0/extra/mobile/edit/url"],
    ]);
    const media = { ...picture("B"), link_type: "Media", edit: { url } };
    expect(issuesOf({ ...picture("A"), mobile: media })).toEqual([
      ["foreign_asset", "documents/0/extra/mobile/edit/url"],
    ]);
    expect(issuesOf(media)).toEqual([["foreign_asset", "documents/0/extra/edit/url"]]);
    expect(issuesOf({ ...picture("A"), thumb: { url } })).toEqual([
      ["foreign_asset", "documents/0/extra/thumb/url"],
    ]);
  });

  it("lists each one of a document, and a later refusal after them", () => {
    const url = "//evil.example/x.jpg";
    const two = { ...picture("A"), edit: { url }, thumb: { url } };
    expect(issuesOf([two, picture("B", "?rect=x")])).toEqual([
      ["foreign_asset", "documents/0/extra/0/edit/url"],
      ["foreign_asset", "documents/0/extra/0/thumb/url"],
      ["bad_rect", "documents/0/extra/1/url"],
    ]);
  });

  // Round 3's T3 and T4: whatever the object calls itself, and under any key but linkTo.
  it("refuses it in an object that calls itself a link, and in an image block's view", () => {
    const url = "//evil.example/x.jpg";
    expect(issuesOf({ ...picture("A"), edit: { link_type: "Web", url } })).toEqual([
      ["foreign_asset", "documents/0/extra/edit/url"],
    ]);
    const block = { type: "image", ...picture("A"), mobile: { url } };
    expect(issuesOf([block])).toEqual([["foreign_asset", "documents/0/extra/0/mobile/url"]]);
    const media = { type: "image", ...picture("A"), link_type: "Media", edit: { url } };
    expect(issuesOf([media])).toEqual([["foreign_asset", "documents/0/extra/0/edit/url"]]);
  });

  // Round 4's D1: a Document link's keys were copied without a look inside.
  it.each(["id", "key", "text", "variant", "target"])(
    "refuses it under the %s of an object that calls itself a Document link",
    (key) => {
      const url = "https://evil.example/x.jpg";
      const link = { link_type: "Document", id: "x", [key]: { url } };
      expect(issuesOf({ ...picture("A"), edit: link })).toEqual([
        ["foreign_asset", `documents/0/extra/edit/${key}/url`],
      ]);
      const doc = page("a", "x");
      const block = { type: "image", ...picture("A"), edit: link };
      Object.assign(doc.data as Obj, { title: [block] });
      const issues = prepareDocuments(schema, REPO, [doc]).issues;
      expect(issues.map((issue) => [issue.code, issue.path])).toContainEqual([
        "foreign_asset",
        `documents/0/title/0/edit/${key}/url`,
      ]);
    },
  );

  it("rewrites a file under a Document link's key, and keeps a real link as it is", () => {
    const real = {
      link_type: "Document",
      id: "A",
      key: "k",
      text: "Read more",
      variant: "Primary",
    };
    const prepared = prepareDocuments(schema, REPO, [
      page("a", [real, { link_type: "Document", id: "x", text: picture("P") }]),
    ]);
    expect(prepared.issues).toEqual([]);
    expect(prepared.assets.map((asset) => asset.id)).toEqual(["P"]);
    const extra = (JSON.parse(prepared.documents[0]?.data ?? "{}") as Obj).extra as Obj[];
    expect(extra[0]).toEqual(real);
    expect((extra[1]?.text as Obj).url).toBe("/cms/media/P/pic.png");
    expect(prepared.leftovers).toEqual([]);
  });

  it("refuses it at any depth of a file", () => {
    const url = "//evil.example/x.jpg";
    expect(issuesOf({ ...picture("A"), edit: { more: [{ url }] } })).toEqual([
      ["foreign_asset", "documents/0/extra/edit/more/0/url"],
    ]);
  });

  // Round 3's S1: the validator judges a block's own url only.
  it("refuses it in an image block of a field the schema knows", () => {
    const doc = page("a", "x");
    const block = { type: "image", ...picture("A"), edit: { url: "https://evil.example/x.jpg" } };
    Object.assign(doc.data as Obj, { title: [block] });
    const issues = prepareDocuments(schema, REPO, [doc]).issues;
    expect(issues.map((issue) => [issue.code, issue.path])).toContainEqual([
      "foreign_asset",
      "documents/0/title/0/edit/url",
    ]);
  });

  it("takes the same address in a link, and in a picture's own link", () => {
    const url = "//other.example/page";
    expect(issuesOf({ link_type: "Web", url })).toEqual([]);
    expect(issuesOf({ ...picture("A"), linkTo: { link_type: "Web", url } })).toEqual([]);
    expect(issuesOf({ url })).toEqual([]);
  });

  it.each(["/local.jpg", "", "#top", "/cms/media/A/pic.png"])(
    "takes an address inside a file that stays on the site: %j",
    (url) => {
      expect(issuesOf(edited(url))).toEqual([]);
    },
  );

  // R2-S4: the validator's message repeats the document's numbers.
  it("gives a span outside its text the importer's own message", () => {
    const doc = page("a", "x");
    const title = [
      { type: "heading1", text: "ab", spans: [{ start: 0, end: 987_654, type: "strong" }] },
    ];
    Object.assign(doc.data as Obj, { title });
    const issues = prepareDocuments(schema, REPO, [doc]).issues;
    expect(issues.map((issue) => [issue.code, issue.message])).toEqual([
      ["span_range", "This span starts or ends outside its text."],
    ]);
  });

  // R2-C1: each alternate costs a query.
  it("takes 200 alternates and refuses 201", () => {
    expect(MAX_ALTERNATES).toBe(200);
    const ids = (count: number) => Array.from({ length: count }, (_, index) => `alt${index}`);
    const full = prepareDocuments(schema, REPO, [translated("a", "en-us", ids(200))]);
    expect(full.issues).toEqual([]);
    expect(full.documents[0]?.alternates).toHaveLength(200);
    const over = prepareDocuments(schema, REPO, [translated("a", "en-us", ids(201))]);
    expect(over.issues.map((issue) => [issue.code, issue.path])).toEqual([
      ["bad_document", "documents/0/alternate_languages"],
    ]);
  });
});
