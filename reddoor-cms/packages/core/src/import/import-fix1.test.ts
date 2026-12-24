import { spawn } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { directoryStore } from "../media/store.ts";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import { AssetFetchError, createAssetFetcher, type AssetFetcher } from "./fetch.ts";
import { prepareDocuments } from "./prepare.ts";
import { ImportError, importDocuments, type ImportOptions, type ImportResult } from "./run.ts";
import { parseAssetUrl, safeFileName } from "./urls.ts";

// Rows for fix 1 of task 04b (docs/tasks/04b-importer-fix-1.md). Each name starts with the
// finding it answers. The rows that need a database run on a file: database and, when SQLD_BIN
// names an sqld, on a fresh local sqld too.

type Obj = Record<string, unknown>;

const REPO = "caltex-landing";
const HOST = "https://images.prismic.io/caltex-landing";
const CDN = "https://caltex-landing.cdn.prismic.io/caltex-landing";
const NOW = new Date("2026-12-24T12:00:00.000Z");
const IMAGE = "documents/0/slices/0/primary/image";
const schema = loadSchema(caltexInput());
const fixtures = readFixture("content/documents.json") as Obj[];
const obj = (value: unknown): Obj => value as Obj;
const contact = (): Obj => structuredClone(fixtures.find((doc) => doc.uid === "contact") ?? {});

// contact with no picture of its own and with `extra` as an unknown field.
function page(change: Obj = {}, extra?: unknown): Obj {
  const doc = contact();
  Object.assign(obj(doc.data), { slices: [], meta_image: {} });
  if (extra !== undefined) obj(doc.data).extra = extra;
  return { ...doc, ...change };
}

// A page of its own id and uid.
const named = (id: string, extra?: unknown, change: Obj = {}): Obj =>
  page({ id, uid: id, ...change }, extra);

const picture = (id: string, query = "", change: Obj = {}): Obj => ({
  url: `${HOST}/${id}_pic.png${query}`,
  id,
  dimensions: { width: 4, height: 4 },
  alt: null,
  copyright: null,
  ...change,
});

// contact whose picture has this `edit`: an Image field, so step 3 checks its urls.
const withEdit = (edit: Obj): Obj => {
  const doc = contact();
  obj(obj((obj(doc.data).slices as Obj[])[0]?.primary).image).edit = edit;
  return doc;
};

const prepare = (...documents: unknown[]) => prepareDocuments(schema, REPO, documents);
const issuesOf = (...documents: unknown[]): string[][] =>
  prepare(...documents).issues.map((issue) => [issue.code, issue.path]);

let dir: string;
let png: Uint8Array;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-import-fix1-"));
  const create = { width: 4, height: 3, channels: 3 as const, background: "#336699" };
  png = new Uint8Array(await sharp({ create }).png().toBuffer());
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

describe("fix 1: addresses and names", () => {
  it("S1: takes an address of 2,048 characters and refuses one of 2,049", () => {
    const address = (length: number) => `${HOST}/${"a".repeat(length - HOST.length - 1)}`;
    expect(parseAssetUrl(REPO, address(2_048))?.url).toBe(address(2_048));
    expect(parseAssetUrl(REPO, address(2_049))).toBeUndefined();
    const long = picture("V1", "", { url: `${HOST}/V1_a${"-".repeat(200_000)}a` });
    expect(issuesOf(page({}, long))).toEqual([["asset_host", "documents/0/extra/url"]]);
  });

  it("S1: counts the query in the length", () => {
    const url = `${HOST}/a?w=${"1".repeat(2_048)}`;
    expect(parseAssetUrl(REPO, url)).toBeUndefined();
  });

  // The pattern this replaced took 27 seconds here; the row fails on the 5 second default.
  it("S1: names a file with 200,000 hyphens inside it in linear time", () => {
    expect(safeFileName(`ID_a${"-".repeat(200_000)}a`, "ID")).toBe("a");
  });

  it.each([
    ["ID_.-.a.b-.-", "a.b"],
    ["ID_-", "file"],
    ["ID_-.-", "file"],
    ["ID_a", "a"],
  ])("S1: trims both ends of %s", (segment, name) => {
    expect(safeFileName(segment, "ID")).toBe(name);
  });

  it.each([
    [`${"x".repeat(94)}.${"y".repeat(50)}.jpeg`, `${"x".repeat(94)}.jpeg`],
    [`${"x".repeat(94)}-yyyyyyy.jpeg`, `${"x".repeat(94)}.jpeg`],
    [`${"x".repeat(99)}-${"z".repeat(20)}`, "x".repeat(99)],
    [`${"x".repeat(99)}.${"z".repeat(60)}`, "x".repeat(99)],
  ])("C8: leaves no dot or hyphen at the cut, case %#", (segment, name) => {
    expect(safeFileName(segment, "ID")).toBe(name);
  });

  it.each(["..%2Fother%2Fx", "a%2fb", "..%5Cother", "a%5cb", "%00", "a%00.png"])(
    "S8: refuses the part %s",
    (part) => {
      expect(parseAssetUrl(REPO, `${HOST}/${part}`)).toBeUndefined();
      expect(issuesOf(page({}, picture("A", "", { url: `${HOST}/${part}` })))).toEqual([
        ["asset_host", "documents/0/extra/url"],
      ]);
    },
  );

  it.each(["a%20b", "a%2Bb", "a%252Fb", "a%01", "2f5c00"])("S8: takes the part %s", (part) => {
    expect(parseAssetUrl(REPO, `${HOST}/${part}`)?.segment).toBe(part);
  });

  it("S4: refuses a repository name that is not valid", () => {
    expect(parseAssetUrl("a/b", "https://images.prismic.io/a/b/x")).toBeUndefined();
    expect(parseAssetUrl("A", "https://images.prismic.io/A/x")).toBeUndefined();
  });
});

describe("fix 1: the fetcher", () => {
  const address = `${HOST}/a`;
  const never = () => new Promise<never>(() => undefined);
  const fetchWith = (body: ReadableStream<Uint8Array>, init: ResponseInit = {}, timeoutMs = 50) =>
    createAssetFetcher({
      repository: REPO,
      timeoutMs,
      fetch: (async () => new Response(body, init)) as unknown as typeof fetch,
    }).fetch(address);
  const codeOf = async (promise: Promise<unknown>): Promise<string> => {
    const error = await promise.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AssetFetchError);
    return (error as AssetFetchError).code;
  };

  it("C6: ends a body that ignores the signal at the time-out, and cancels it", async () => {
    const cancel = vi.fn(never);
    const start = (controller: ReadableStreamDefaultController<Uint8Array>) =>
      controller.enqueue(new Uint8Array(3));
    expect(await codeOf(fetchWith(new ReadableStream({ start, cancel })))).toBe("asset_fetch");
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("C6: does not wait for a cancel that never settles", async () => {
    const cancel = vi.fn(never);
    const refused = fetchWith(new ReadableStream({ cancel }), { status: 404 }, 60_000);
    expect(await codeOf(refused)).toBe("asset_status");
    const pull = (controller: ReadableStreamDefaultController<Uint8Array>) =>
      controller.enqueue(new Uint8Array(9_000_000));
    const large = fetchWith(new ReadableStream({ pull, cancel }), {}, 60_000);
    expect(await codeOf(large)).toBe("asset_size");
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  // A rejection that nobody handles fails the run.
  it("C6: leaves nothing behind when the time-out passes after a good or a refused answer", async () => {
    const body = () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2]));
          controller.close();
        },
      });
    expect(Array.from((await fetchWith(body())).bytes)).toEqual([1, 2]);
    expect(await codeOf(fetchWith(body(), { status: 500 }))).toBe("asset_status");
    await new Promise((resolve) => setTimeout(resolve, 120));
  });

  it("S4: refuses a body of one byte over the limit", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(20_000_000));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });
    expect(await codeOf(fetchWith(body, {}, 60_000))).toBe("asset_size");
  });

  it("S5: cancels a refused body, and names neither the address nor the cause", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const error = await fetchWith(body, { status: 302 }).catch((caught: unknown) => caught);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect((error as Error).message).toBe("The file was not served with status 200.");
    const failing = createAssetFetcher({
      repository: REPO,
      fetch: () => Promise.reject(new Error(`SECRET ${address}`)),
    });
    const failed = await failing.fetch(address).catch((caught: unknown) => caught);
    expect((failed as Error).message).toBe("The file could not be fetched.");
    expect((failed as Error).cause).toBeUndefined();
  });
});

describe("fix 1: documents to rows", () => {
  it.each([
    "2025-02-30T00:00:00+0000",
    "2025-02-29T00:00:00Z",
    "2025-04-31T10:00:00+0000",
    "1900-02-29T00:00:00Z",
    "2025-02-30T24:00:00Z",
    "2025-01-01T25:00:00Z",
    "2025-13-01T00:00:00Z",
    "9999-12-31T23:59:59-1200",
    "0000-01-01T00:00:00+0100",
  ])("C3: refuses the date %s", (date) => {
    for (const key of ["first_publication_date", "last_publication_date"]) {
      expect(issuesOf(page({ [key]: date }))).toEqual([["bad_document", `documents/0/${key}`]]);
    }
  });

  it.each([
    ["2024-02-29T23:30:00-0100", "2024-03-01T00:30:00.000Z"],
    ["2025-01-31T00:00:00+0100", "2025-01-30T23:00:00.000Z"],
    ["2025-12-31T24:00:00Z", "2026-01-01T00:00:00.000Z"],
    ["2025-01-09T01:58Z", "2025-01-09T01:58:00.000Z"],
    ["0000-01-01T00:00:00Z", "0000-01-01T00:00:00.000Z"],
    ["9999-12-31T23:59:59Z", "9999-12-31T23:59:59.000Z"],
  ])("C3: takes the date %s", (date, stored) => {
    const prepared = prepare(page({ first_publication_date: date }));
    expect(prepared.documents[0]?.firstPublishedAt).toBe(stored);
  });

  it("C3: reads the calendar in UTC, wherever it runs", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect(new Date(0).getDate()).toBe(31);
    expect(prepare(page({ first_publication_date: "2025-01-09T01:58:59Z" })).issues).toEqual([]);
  });

  it("C2: lists 199,998 leftovers, as many as the validator lets through", () => {
    const extra = Array.from({ length: 199_998 }, () => "a.prismic.io");
    const prepared = prepare(page({ data: { extra } }));
    expect(prepared.issues).toEqual([]);
    expect(prepared.leftovers).toHaveLength(199_998);
    expect(prepared.leftovers.at(-1)).toBe("documents/0/extra/199997");
    expect(issuesOf(page({ data: { extra: [...extra, ""] } }))).toEqual([
      ["too_large", "documents/0/data"],
    ]);
  });

  it("S3: stops at the 5,001st picture, and reads no document after it", () => {
    const pictures = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => picture(`I${from + i}`));
    const bad = (id: string) => named(id, picture("X", "?rect=1"));
    const all = pictures(0, 5_000);
    // 5,000 are taken, over two documents, and met again in a third.
    const three = [named("a", all.slice(0, 3_000)), named("b", all.slice(3_000)), named("c", all)];
    const prepared = prepare(...three);
    expect(prepared.issues).toEqual([]);
    expect(prepared.assets).toHaveLength(5_000);
    expect(prepared.documents[2]?.assets).toHaveLength(5_000);
    // The count is of the import, not of a document.
    expect(issuesOf(...three, named("d", picture("I5000")))).toEqual([
      ["too_many_assets", "documents"],
    ]);
    expect(prepare(bad("a"), named("b", pictures(0, 5_001)), bad("c")).issues).toEqual([
      {
        code: "bad_rect",
        path: "documents/0/extra/url",
        message: "A crop is four whole numbers.",
      },
      { code: "too_many_assets", path: "documents", message: "At most 5000 pictures." },
    ]);
    // The refusal does not wait for the end of the document.
    const late = [...pictures(0, 5_001), picture("X", "?rect=1")];
    expect(issuesOf(named("a", late))).toEqual([["too_many_assets", "documents"]]);
  });

  // This took 12.7 seconds; the row fails on the 5 second default.
  it("S3: refuses 45,000 files in one document in linear time", () => {
    const links = Array.from({ length: 45_000 }, (_, i) => ({
      link_type: "Media",
      id: `asset_identifier${i}`,
      url: `${HOST}/asset_identifier${i}_a.jpg`,
    }));
    expect(issuesOf(page({}, links))).toEqual([["too_many_assets", "documents"]]);
  });

  it("C4: gives each document its own view of a picture, and the first of each in all", () => {
    const { documents, assets } = prepare(
      named("d1", [picture("A"), picture("A", "?rect=0,0,1,1", { copyright: "One" })]),
      named("d2", picture("A", "", { url: `${CDN}/A_pic.png`, alt: "Two", copyright: "Two" })),
    );
    const one = {
      id: "A",
      url: `${HOST}/A_pic.png`,
      filename: "pic.png",
      alt: null,
      credit: "One",
      uses: [
        { path: "documents/0/extra/0/url", rect: null },
        { path: "documents/0/extra/1/url", rect: [0, 0, 1, 1] },
      ],
    };
    const uses = [{ path: "documents/1/extra/url", rect: null }];
    const two = { ...one, url: `${CDN}/A_pic.png`, alt: "Two", credit: "Two", uses };
    expect(documents.map((doc) => doc.pictures)).toEqual([[one], [two]]);
    expect(documents.map((doc) => doc.assets)).toEqual([["A"], ["A"]]);
    expect(assets).toEqual([{ ...one, alt: "Two", uses: [...one.uses, ...uses] }]);
    const third = named("d3", picture("A", "", { alt: "Three", copyright: "Three" }));
    const [asset] = prepare(
      named("d1", picture("A")),
      named("d2", picture("A", "", { alt: "Two", copyright: "Two" })),
      third,
    ).assets;
    expect([asset?.alt, asset?.credit]).toEqual(["Two", "Two"]);
  });

  it("C7, S6: stores a well-formed alt text and credit with no NUL", () => {
    const texts = (alt: unknown, copyright: unknown) => {
      const [asset] = prepare(
        page({}, [picture("A", "", { alt, copyright }), picture("A", "", { alt: "Next" })]),
      ).assets;
      return [asset?.alt, asset?.credit];
    };
    expect(texts("a\u0000b\u0000\ud800c\ud800", "\udc00d\u0000")).toEqual([
      "ab\ufffdc\ufffd",
      "\ufffdd",
    ]);
    expect(texts("\u{1f600} \u0001", "By A")).toEqual(["\u{1f600} \u0001", "By A"]);
    expect(texts(" \u0000", "\u0000")).toEqual(["Next", null]);
    expect(texts(7, { a: 1 })).toEqual(["Next", null]);
  });

  it("S7: repeats no text of a document in a message", () => {
    const secret = "https://evil/SECRET";
    const block = (change: Obj) => [{ type: "paragraph", text: "ab", spans: [], ...change }];
    const slice = obj((obj(contact().data).slices as Obj[])[0]);
    const messages = (change: Obj, type: unknown = "page") => {
      const doc = page({ type });
      Object.assign(obj(doc.data), change);
      return prepare(doc).issues.map((issue) => [issue.code, issue.message]);
    };
    expect(messages({}, secret)).toEqual([
      ["unknown_type", "This document's type is not in the schema."],
    ]);
    expect(messages({ title: block({ type: secret }) })).toEqual([
      ["unknown_block", "This block's type is not one Prismic serves."],
    ]);
    expect(messages({ title: block({ spans: [{ start: 0, end: 1, type: secret }] }) })).toEqual([
      ["unknown_span", "This span's type is not strong, em, hyperlink or label."],
    ]);
    expect(messages({ slices: [{ ...slice, slice_type: secret }] })).toEqual([
      ["slice_not_allowed", "This slice's type is not in its zone's choices."],
    ]);
    expect(messages({ slices: [{ ...slice, variation: secret }] })).toEqual([
      ["unknown_variation", "This variation is not in its slice."],
    ]);
    // The other messages are the validator's own.
    expect(messages({ title: "x" })).toEqual([
      ["bad_shape", "rich text must be an array of blocks"],
    ]);
  });

  it("S7: repeats no value of a Select", () => {
    const input = caltexInput();
    const model = structuredClone(input) as unknown;
    const text = JSON.stringify(model).replace(
      '"meta_title":{"type":"Text"',
      '"kind":{"type":"Select","config":{"label":"Kind","options":["a","/cms/media/a/b"]}},"meta_title":{"type":"Text"',
    );
    const withSelect = loadSchema(JSON.parse(text) as Parameters<typeof loadSchema>[0]);
    const types = Object.keys(withSelect.types).filter((type) =>
      Object.hasOwn(withSelect.types[type]?.fields ?? {}, "kind"),
    );
    expect(types.length).toBeGreaterThan(0);
    const doc = page({ type: types[0], data: { kind: "SECRET" } });
    expect(prepareDocuments(withSelect, REPO, [doc]).issues).toEqual([
      {
        code: "bad_option",
        path: "documents/0/kind",
        message: "This value is not one of the Select's options.",
      },
    ]);
    // Only a url is checked with the stand-in origin in front.
    const good = page({ type: types[0], data: { kind: "/cms/media/a/b" } });
    expect(prepareDocuments(withSelect, REPO, [good]).issues).toEqual([]);
  });

  describe("T2: refuses an address on the stand-in host that is already in the input", () => {
    const held = "/cms/media/Z6vBlpbqstJ9-gJu/carried_aed.jpg";
    it.each([
      `https://cms.invalid${held}`,
      `HTTPS://CMS.INVALID${held}`,
      `https://cms.invalid:443${held}`,
      `https://u@cms.invalid${held}`,
      `http://cms.invalid${held}`,
      `//cms.invalid${held}`,
      "https://cms.invalid/",
    ])("%s", (url) => {
      expect(issuesOf(withEdit({ url }))).toEqual([["foreign_asset", `${IMAGE}/edit/url`]]);
      expect(issuesOf(withEdit({ more: [{ url }] }))).toEqual([
        ["foreign_asset", `${IMAGE}/edit/more/0/url`],
      ]);
      expect(issuesOf(page({}, { link_type: "Web", url }), named("b"))).toEqual([
        ["foreign_asset", "documents/0/extra/url"],
      ]);
      // An object as a url, a list, and a text that is an address and nothing else.
      expect(issuesOf(page({}, { url: { url } }))).toEqual([
        ["foreign_asset", "documents/0/extra/url/url"],
      ]);
      expect(issuesOf(page({}, { list: ["a", url] }))).toEqual([
        ["foreign_asset", "documents/0/extra/list/1"],
      ]);
      expect(issuesOf(page({}, [url]))).toEqual([["foreign_asset", "documents/0/extra/0"]]);
      // A document link keeps its text as it is.
      const link = { link_type: "Document", id: "A", text: { url } };
      expect(issuesOf(page({}, link))).toEqual([["foreign_asset", "documents/0/extra/text/url"]]);
    });

    it("in a file's own address, where it is asset_host, and says nothing of the address", () => {
      expect(issuesOf(page({}, picture("A", "", { url: `https://cms.invalid${held}` })))).toEqual([
        ["asset_host", "documents/0/extra/url"],
      ]);
      const [issue] = prepare(withEdit({ url: `https://cms.invalid${held}` })).issues;
      expect(issue?.message).toBe("This address is not one a site can have.");
    });

    it("and no other: a relative address, another host, and one that cannot be parsed", () => {
      const urls = [
        "/about",
        "",
        held,
        "https://example.com/?a=cms.invalid",
        "https://x.cms.invalid/",
      ];
      const links = urls.map((url) => ({ link_type: "Web", url }));
      expect(
        issuesOf(
          page({}, [...links, { url: { a: 1 } }, { url: "//[" }, "cms.invalid", "of cms.invalid"]),
        ),
      ).toEqual([]);
      expect(issuesOf(withEdit({ url: held }))).toEqual([]);
    });
  });

  it("S4: takes for our own only an address of the stand-in origin", () => {
    const url = "https://evil.example/cms/media/Z6vBlpbqstJ9-gJu/carried_aed.jpg";
    expect(issuesOf(withEdit({ url }))).toEqual([["foreign_asset", `${IMAGE}/edit/url`]]);
  });

  it("T5: names too_deep, at the depth it stopped", () => {
    let deep: unknown = [];
    for (let i = 0; i < 20_000; i++) deep = [deep];
    expect(issuesOf(page({}, deep))).toEqual([["too_deep", `documents/0/extra${"/0".repeat(64)}`]]);
  });

  it("T5: keeps an image's views, an empty one and a null one", () => {
    const doc = contact();
    const image = obj(obj((obj(doc.data).slices as Obj[])[0]?.primary).image);
    const view = { ...picture("Z6vBlpbqstJ9-gJu"), url: `${String(image.url)}&rect=1,2,3,4` };
    Object.assign(image, { mobile: view, tablet: {}, wide: null });
    const prepared = prepare(doc);
    expect(prepared.issues).toEqual([]);
    const stored = obj(JSON.parse(prepared.documents[0]?.data ?? "{}"));
    const base = "/cms/media/Z6vBlpbqstJ9-gJu/carried_aed.jpg";
    expect(obj((stored.slices as Obj[])[0]?.primary).image).toEqual({
      ...image,
      url: base,
      mobile: { ...view, url: `${base}?rect=1,2,3,4` },
    });
  });

  it("T5: gives the path of each leftover", () => {
    const extra = {
      note: "see images.prismic.io",
      web: { link_type: "Web", url: `${CDN}/x.pdf` },
      list: ["no", "a-prismic-io"],
    };
    expect(prepare(named("a"), page({}, extra)).leftovers).toEqual([
      "documents/1/extra/note",
      "documents/1/extra/web/url",
      "documents/1/extra/list/1",
    ]);
  });
});

// A database of its own for a row: a file, or a fresh sqld on 127.0.0.1 given only PATH.
async function withFile(use: (db: Db) => Promise<void>): Promise<void> {
  const db = openDb({ url: `file:${join(dir, "test.db")}` });
  try {
    await migrate(db, migrations);
    await use(db);
  } finally {
    await db.close();
  }
}

async function withSqld(use: (db: Db) => Promise<void>): Promise<void> {
  const server = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  const listen = `127.0.0.1:${port}`;
  const child = spawn(
    process.env.SQLD_BIN ?? "",
    ["--db-path", join(dir, "sqld"), "--http-listen-addr", listen],
    { env: { PATH: process.env.PATH ?? "" }, stdio: "ignore" },
  );
  const exited = new Promise((resolve) => child.once("exit", resolve));
  // If the test process exits first, sqld must not outlive it.
  const kill = () => void child.kill();
  process.once("exit", kill);
  try {
    const answers = () =>
      fetch(`http://${listen}/health`).then(
        (response) => response.ok,
        () => false,
      );
    await vi.waitUntil(answers, { timeout: 15_000, interval: 50 });
    const db = openDb({ url: `http://${listen}` });
    try {
      await migrate(db, migrations);
      await use(db);
    } finally {
      await db.close();
    }
  } finally {
    process.off("exit", kill);
    kill();
    await exited;
  }
}

const databases: [string, typeof withFile, boolean][] = [
  ["a file", withFile, true],
  ["sqld", withSqld, Boolean(process.env.SQLD_BIN)],
];

for (const [name, withDb, available] of databases) {
  describe.skipIf(!available)(`fix 1: the import, on ${name}`, { timeout: 60_000 }, () => {
    const pdf = new TextEncoder().encode("%PDF-1.7");
    const serves = (calls: string[] = []): AssetFetcher => ({
      async fetch(url) {
        calls.push(url);
        return url.endsWith(".pdf")
          ? { bytes: pdf, contentType: "application/pdf" }
          : { bytes: png, contentType: "image/png" };
      },
    });
    const run = (db: Db, documents: unknown[], change: Partial<ImportOptions> = {}) =>
      importDocuments({
        db,
        schema,
        repository: REPO,
        documents,
        fetcher: serves(),
        store: directoryStore(join(dir, "store")),
        now: () => NOW,
        ...change,
      });
    const rowsOf = async (db: Db, query: string): Promise<unknown[][]> => {
      const { columns, rows } = await db.client.execute(query);
      return rows.map((row) => columns.map((_, index) => row[index]));
    };
    const counts = (db: Db) =>
      rowsOf(
        db,
        `SELECT (SELECT count(*) FROM documents), (SELECT count(*) FROM revisions),
          (SELECT count(*) FROM assets), (SELECT count(*) FROM audit)`,
      );

    // The import is refused with this one issue, asks for no file and writes no row.
    async function refuses(db: Db, documents: unknown[], code: string, path: string) {
      const before = await counts(db);
      const calls: string[] = [];
      const error = await run(db, documents, { fetcher: serves(calls) }).then(
        () => undefined,
        (caught: unknown) => caught,
      );
      if (!(error instanceof ImportError)) throw new Error("not refused", { cause: error });
      expect(error.issues.map((issue) => [issue.code, issue.path])).toEqual([[code, path]]);
      expect(error.issues[0]?.message).not.toMatch(/prismic|SECRET/);
      expect(calls).toEqual([]);
      expect(await counts(db)).toEqual(before);
    }

    it("C1: checks each crop of a held picture against its size", async () => {
      await withDb(async (db) => {
        const url = `${HOST}/F_a.pdf`;
        const file = (query = "") => picture("F", "", { url: `${url}${query}` });
        await run(db, [named("first", [picture("A"), file()])]);
        // The picture is 4 by 3.
        for (const rect of ["5000,5000,900,900", "1,0,4,3", "0,1,4,3", "0,0,5,3", "0,0,4,4"]) {
          const uses = [picture("A", "?rect=0,0,1,1"), picture("A", `?rect=${rect}`)];
          await refuses(db, [named("next", uses)], "bad_rect", "documents/0/extra/1/url");
        }
        const pages = [named("other"), named("next", [picture("A"), file("?rect=0,0,1,1")])];
        await refuses(db, pages, "bad_rect", "documents/1/extra/1/url");
        const good = [picture("A", "?rect=0,0,4,3"), picture("A", "?rect=3,2,1,1"), file()];
        const result = await run(db, [named("next", good)]);
        expect(result.assets).toEqual({ imported: [], present: ["A", "F"] });
      });
    });

    it("C1: tests a held picture's name before its crop", async () => {
      await withDb(async (db) => {
        await run(db, [named("first", picture("A"))]);
        const url = `${HOST}/A_other.png?rect=0,0,9,9`;
        const pages = [named("next", picture("A", "", { url }))];
        await refuses(db, pages, "asset_conflict", "documents/0/extra/url");
      });
    });

    it("C4: lets a page that is not written change nothing about a picture", async () => {
      await withDb(async (db) => {
        await run(db, [named("old"), named("same", picture("S"))]);
        const texts = { alt: "Unwritten", copyright: "Unwritten" };
        const unwritten = named("old", [
          picture("N", "?rect=5000,0,9,9", { ...texts, url: `${CDN}/N_pic.png?rect=5000,0,9,9` }),
          picture("O", "?rect=5000,0,9,9"),
          picture("S", "?rect=5000,0,9,9"),
        ]);
        const written = named("new", [picture("N", "", { alt: "Written" }), picture("S")]);
        const calls: string[] = [];
        const same = named("same", picture("S"));
        const result = await run(db, [unwritten, same, written], { fetcher: serves(calls) });
        expect(result.documents).toEqual({
          imported: ["new"],
          unchanged: ["same"],
          changed: ["old"],
        });
        expect(result.assets).toEqual({ imported: ["N"], present: ["S"] });
        expect(calls).toEqual([`${HOST}/N_pic.png`]);
        expect(await rowsOf(db, "SELECT id, alt, credit FROM assets ORDER BY id")).toEqual([
          ["N", "Written", null],
          ["S", null, null],
        ]);
      });
    });

    it("C4: names the first use in a page that is written", async () => {
      await withDb(async (db) => {
        await run(db, [named("old")]);
        const bad = picture("N", "?rect=0,0,5,3");
        const pages = [named("old", picture("N")), named("new", [picture("N"), bad])];
        const error = await run(db, pages).catch((caught: unknown) => caught);
        expect((error as ImportError).issues.map((issue) => issue.path)).toEqual([
          "documents/1/extra/1/url",
        ]);
        const fetcher: AssetFetcher = { fetch: () => Promise.reject(new Error("no")) };
        const failed = await run(db, pages, { fetcher }).catch((caught: unknown) => caught);
        expect((failed as ImportError).issues.map((issue) => [issue.code, issue.path])).toEqual([
          ["asset_fetch", "documents/1/extra/0/url"],
        ]);
      });
    });

    // A page in one language of a group, with its translations' ids.
    const translated = (id: string, lang: string, others: string[]) =>
      named(id, undefined, { lang, alternate_languages: others.map((other) => ({ id: other })) });
    const groupsOf = async (db: Db) =>
      Object.fromEntries(await rowsOf(db, "SELECT id, locale_group FROM documents")) as Obj;

    it("C5: puts a later translation in the group of the held ones", async () => {
      await withDb(async (db) => {
        const [mm, zz] = [translated("mm", "en-us", ["zz"]), translated("zz", "fr-fr", ["mm"])];
        await run(db, [mm, zz]);
        // aa sorts before the group's name. It comes with the held pages, and cc without them.
        await run(db, [mm, zz, translated("aa", "de-de", ["mm", "zz"])]);
        await run(db, [named("alone"), translated("cc", "it-it", ["absent", "zz"])]);
        expect(await groupsOf(db)).toEqual({
          mm: "mm",
          zz: "mm",
          aa: "mm",
          cc: "mm",
          alone: "alone",
        });
      });
    });

    it("C5: keeps pages of one new group together when one of them names a held page", async () => {
      await withDb(async (db) => {
        // Held under the name of a page that is not here yet.
        await run(db, [translated("zz", "fr-fr", ["mm"])]);
        await run(db, [
          translated("bb", "de-de", ["aa"]),
          translated("aa", "it-it", ["bb", "zz"]),
          translated("dd", "en-us", ["cc"]),
          translated("cc", "de-de", ["dd"]),
        ]);
        expect(await groupsOf(db)).toEqual({ zz: "mm", bb: "mm", aa: "mm", dd: "cc", cc: "cc" });
      });
    });

    it("C5: refuses a page whose translations are held in two groups", async () => {
      await withDb(async (db) => {
        await run(db, [translated("mm", "en-us", []), translated("zz", "fr-fr", [])]);
        const split = translated("aa", "de-de", ["mm", "zz"]);
        await refuses(
          db,
          [named("other"), split],
          "locale_split",
          "documents/1/alternate_languages",
        );
      });
    });

    it("C5: refuses a second page of one language in a held group", async () => {
      await withDb(async (db) => {
        await run(db, [translated("mm", "en-us", ["zz"]), translated("zz", "fr-fr", ["mm"])]);
        const second = translated("nn", "fr-fr", ["mm"]);
        await refuses(db, [named("other"), second], "locale_conflict", "documents/1/lang");
        // Two new pages that the import alone does not join.
        const two = [translated("aa", "de-de", ["mm"]), translated("bb", "de-de", ["zz"])];
        await refuses(db, two, "locale_conflict", "documents/1/lang");
      });
    });

    it("C5: tests a held address before a held group", async () => {
      await withDb(async (db) => {
        await run(db, [translated("mm", "en-us", [])]);
        const copy = { ...translated("nn", "en-us", ["mm"]), uid: "mm" };
        await refuses(db, [copy], "address_taken", "documents/0/uid");
      });
    });

    it("C5: asks for each translation and each group once", async () => {
      await withDb(async (db) => {
        const pages = Array.from({ length: 51 }, (_, i) =>
          translated(`p${i}`, `l${i}`, [i === 0 ? "p1" : "p0"]),
        );
        const execute = vi.spyOn(db.client, "execute");
        await run(db, pages);
        const asked = execute.mock.calls
          .map(([statement]) => (statement as unknown as { sql: string }).sql)
          .filter((text) => /^select .*locale_group/i.test(text));
        expect(asked).toHaveLength(2);
      });
    });

    it("C5: finds translations and groups past the first 50", async () => {
      await withDb(async (db) => {
        const pages = (prefix: string, lang: string, other: string) =>
          Array.from({ length: 60 }, (_, i) => translated(`${prefix}${i}`, lang, [`${other}${i}`]));
        await run(db, pages("m", "en-us", "z"));
        await run(db, pages("a", "de-de", "m"));
        const wrong = "SELECT count(*) FROM documents WHERE locale_group <> 'm' || substr(id, 2)";
        expect(await rowsOf(db, wrong)).toEqual([[0]]);
        const last = [
          ...pages("b", "it-it", "m").slice(0, 59),
          ...pages("c", "de-de", "m").slice(59),
        ];
        await refuses(db, last, "locale_conflict", "documents/59/lang");
      });
    });

    it("C7, S6: stores and reads back an alt text and a credit whole", async () => {
      await withDb(async (db) => {
        const texts = { alt: "a\u0000b\ud800c", copyright: "c\u0000<x>\udfff" };
        await run(db, [page({}, picture("A", "", texts))]);
        expect(await rowsOf(db, "SELECT alt, credit FROM assets")).toEqual([
          ["ab\ufffdc", "c<x>\ufffd"],
        ]);
        const hex = Buffer.from("ab\ufffdc").toString("hex").toUpperCase();
        expect(await rowsOf(db, "SELECT hex(alt) FROM assets")).toEqual([[hex]]);
      });
    });

    it("S4: a file with no size takes no crop", async () => {
      await withDb(async (db) => {
        const url = `${HOST}/F_a.pdf?rect=0,0,1,1`;
        const error = await run(db, [page({}, picture("F", "", { url }))]).catch(
          (caught: unknown) => caught,
        );
        expect((error as ImportError).issues.map((issue) => [issue.code, issue.path])).toEqual([
          ["bad_rect", "documents/0/extra/url"],
        ]);
      });
    });

    it("T5: writes nothing for no documents", async () => {
      await withDb(async (db) => {
        const none: ImportResult = {
          documents: { imported: [], unchanged: [], changed: [] },
          assets: { imported: [], present: [] },
          unknown: [],
          leftovers: [],
        };
        expect(await run(db, [])).toEqual(none);
        expect(await counts(db)).toEqual([[0, 0, 0, 0]]);
      });
    });

    it("T5: keeps every key of a PDF link, and the same files after a second run", async () => {
      await withDb(async (db) => {
        const link = { link_type: "Media", id: "V1", kind: "file", name: "sheet.pdf", size: "9" };
        const pages = [page({}, { ...link, url: `${CDN}/V1_sheet.pdf` })];
        await run(db, pages);
        const [row] = await rowsOf(db, "SELECT data FROM revisions");
        const extra = obj(JSON.parse(String(row?.[0]))).extra;
        expect(extra).toEqual({ ...link, url: "/cms/media/V1/sheet.pdf" });
        const files = () => readdir(join(dir, "store"), { recursive: true });
        const before = await files();
        expect(before).toHaveLength(2);
        await run(db, pages);
        expect(await files()).toEqual(before);
      });
    });

    it("T6: sends nothing through client.batch or executeMultiple", async () => {
      await withDb(async (db) => {
        const batch = vi.spyOn(db.client, "batch");
        const multiple = vi.spyOn(db.client, "executeMultiple");
        await run(db, [page({}, picture("A"))]);
        await run(db, [page({}, picture("A")), named("next", picture("A"))]);
        expect(batch).not.toHaveBeenCalled();
        expect(multiple).not.toHaveBeenCalled();
      });
    });
  });
}
