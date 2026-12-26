import { createHash } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { type Db, openDb } from "../db/open.ts";
import * as core from "../index.ts";
import { createMediaHandler, type MediaHandler, type MediaHandlerOptions } from "./handler.ts";
import { imageSignature } from "./sign.ts";
import { directoryStore, type OriginalsStore } from "./store.ts";

const KEY = "test-image-key-0123456789abcdefghij";
const CHROME = "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8";
const PICTURE_CACHE = "public, max-age=31536000, immutable";
const enc = new TextEncoder();
const sig = (id: string, rect = "", fpX = "", fpY = ""): string =>
  imageSignature(KEY, { id, rect, fpX, fpY });
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

// Fixtures, made once. P1 is a 1000 by 500 JPEG: red on the left half, blue on the right.
let jpeg: Uint8Array;
let png: Uint8Array;
let webp: Uint8Array;
let avif: Uint8Array;
let gif: Uint8Array;
let twoFrames: Uint8Array;
const svg = enc.encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');
const pdf = enc.encode("%PDF-1.4\n%%EOF\n");

beforeAll(async () => {
  const blue = await sharp({
    create: { width: 500, height: 500, channels: 3, background: "#0000ff" },
  })
    .png()
    .toBuffer();
  jpeg = new Uint8Array(
    await sharp({ create: { width: 1000, height: 500, channels: 3, background: "#ff0000" } })
      .composite([{ input: blue, left: 500, top: 0 }])
      .jpeg({ quality: 95 })
      .toBuffer(),
  );
  png = new Uint8Array(await sharp(jpeg).png().toBuffer());
  webp = new Uint8Array(await sharp(jpeg).webp({ quality: 90 }).toBuffer());
  avif = new Uint8Array(await sharp(jpeg).avif({ quality: 60, effort: 2 }).toBuffer());
  gif = new Uint8Array(
    await sharp({ create: { width: 4, height: 3, channels: 3, background: "#00ff00" } })
      .gif()
      .toBuffer(),
  );
  const red = await sharp({ create: { width: 4, height: 3, channels: 3, background: "#ff0000" } })
    .png()
    .toBuffer();
  const green = await sharp({ create: { width: 4, height: 3, channels: 3, background: "#00ff00" } })
    .png()
    .toBuffer();
  twoFrames = new Uint8Array(
    await sharp([red, green], { join: { animated: true } })
      .webp()
      .toBuffer(),
  );
});

let dir: string;
let db: Db;
let originals: OriginalsStore;
let variants: OriginalsStore;
let originalsRoot: string;
let variantsRoot: string;
let errors: unknown[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "media-06-"));
  db = openDb({ url: `file:${join(dir, "cms.db")}` });
  await migrate(db, migrations);
  originalsRoot = join(dir, "originals-store");
  variantsRoot = join(dir, "variants-store");
  originals = directoryStore(originalsRoot);
  variants = directoryStore(variantsRoot);
  errors = [];
  await addAsset("P1", { mime: "image/jpeg", width: 1000, height: 500, bytes: jpeg });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

async function addAsset(
  id: string,
  row: {
    filename?: string;
    mime: string;
    width: number | null;
    height: number | null;
    bytes: Uint8Array;
    hiddenAt?: string | null;
  },
): Promise<void> {
  const storeKey = `originals/${id.toLowerCase()}`;
  await originals.put(storeKey, row.bytes);
  await db.kysely
    .insertInto("assets")
    .values({
      id,
      filename: row.filename ?? "a.jpg",
      mime: row.mime,
      size: row.bytes.byteLength,
      width: row.width,
      height: row.height,
      sha256: sha256(row.bytes),
      alt: null,
      credit: null,
      store_key: storeKey,
      replaced_by: null,
      created_by: "tester",
      created_at: "2026-12-24T00:00:00.000Z",
      hidden_at: row.hiddenAt ?? null,
    })
    .execute();
}

function handler(overrides: Partial<MediaHandlerOptions> = {}): MediaHandler {
  return createMediaHandler({
    db,
    imageKey: KEY,
    originals,
    variants,
    onError: (error) => {
      errors.push(error);
    },
    ...overrides,
  });
}

const get = (answer: MediaHandler, path: string, init?: RequestInit): Promise<Response> =>
  answer(new Request(`https://media.example${path}`, init));

const headersOf = (response: Response): Record<string, string> =>
  Object.fromEntries(response.headers);

async function bytesOf(response: Response): Promise<Uint8Array> {
  return new Uint8Array(await response.arrayBuffer());
}

async function variantRows(): Promise<
  { asset_id: string; variant: string; signed: number; store_key: string; created_at: string }[]
> {
  return db.kysely
    .selectFrom("asset_variants")
    .selectAll()
    .orderBy("asset_id")
    .orderBy("variant")
    .execute();
}

async function assetRows(): Promise<unknown[]> {
  return db.kysely.selectFrom("assets").selectAll().orderBy("id").execute();
}

// The picture of a made or stored response, as sharp reads it.
async function sizeOf(
  bytes: Uint8Array,
): Promise<{ width?: number; height?: number; format?: string }> {
  const meta = await sharp(bytes).metadata();
  return { width: meta.width, height: meta.height, format: meta.format };
}

const JPEG_HEADERS = { "cache-control": PICTURE_CACHE, "x-content-type-options": "nosniff" };

describe("originals (H1)", () => {
  // The fixtures are made in beforeAll, so each row names one and looks it up when its test runs.
  const fixtures: [string, string, () => Uint8Array][] = [
    ["M-png", "image/png", () => png],
    ["M-webp", "image/webp", () => webp],
    ["M-avif", "image/avif", () => avif],
    ["M-gif", "image/gif", () => gif],
    ["M-svg", "image/svg+xml", () => svg],
    ["M-pdf", "application/pdf", () => pdf],
  ];
  const others: [string, string][] = [
    ["M-html", "text/html"],
    ["M-mp4", "video/mp4"],
    ["M-ctor", "constructor"],
    ["M-upper", "IMAGE/PNG"],
    ["M-line", "image/jpeg\r\nx-a: b"],
  ];

  test.each(fixtures)("%s is sent as its own type", async (id, mime, pick) => {
    const bytes = pick();
    await addAsset(id, { mime, width: 1, height: 1, bytes });
    const response = await get(handler(), `/cms/media/${id}/a.jpg`, {
      headers: { Accept: CHROME },
    });
    expect(response.status).toBe(200);
    const expected: Record<string, string> = {
      "cache-control": PICTURE_CACHE,
      "content-length": String(bytes.byteLength),
      "content-type": mime,
      "x-content-type-options": "nosniff",
    };
    if (mime === "image/svg+xml") expected["content-security-policy"] = "sandbox";
    if (mime === "application/pdf") expected["content-disposition"] = "inline";
    expect(headersOf(response)).toStrictEqual(expected);
    expect(await bytesOf(response)).toStrictEqual(bytes);
  });

  test("the JPEG original is sent whole", async () => {
    const response = await get(handler(), "/cms/media/P1/a.jpg", { headers: { Accept: CHROME } });
    expect(headersOf(response)).toStrictEqual({
      ...JPEG_HEADERS,
      "content-length": String(jpeg.byteLength),
      "content-type": "image/jpeg",
    });
    expect(await bytesOf(response)).toStrictEqual(jpeg);
  });

  test.each(others)("a mime of %j is an attachment of octet-stream", async (id, mime) => {
    await addAsset(id, { mime, width: null, height: null, bytes: enc.encode("<p>hi</p>") });
    const response = await get(handler(), `/cms/media/${id}/a.jpg`, {
      headers: { Accept: CHROME },
    });
    expect(response.status).toBe(200);
    expect(headersOf(response)).toStrictEqual({
      "cache-control": PICTURE_CACHE,
      "content-disposition": "attachment",
      "content-length": String(enc.encode("<p>hi</p>").byteLength),
      "content-type": "application/octet-stream",
      "x-content-type-options": "nosniff",
    });
  });

  test("a signed focal point with no width is the original", async () => {
    const focal = sig("P1", "", "0.4", "0.25");
    const response = await get(handler(), `/cms/media/P1/a.jpg?fp-x=0.4&fp-y=0.25&sig=${focal}`);
    expect(response.status).toBe(200);
    expect(await bytesOf(response)).toStrictEqual(jpeg);
  });

  test("a hidden asset is still sent", async () => {
    await addAsset("P-hidden", {
      mime: "image/jpeg",
      width: 1000,
      height: 500,
      bytes: jpeg,
      hiddenAt: "2026-12-01T00:00:00.000Z",
    });
    const response = await get(handler(), "/cms/media/P-hidden/a.jpg");
    expect(response.status).toBe(200);
    expect(await bytesOf(response)).toStrictEqual(jpeg);
  });

  test("with width and height, a GIF, an SVG, a PDF, a two-frame WebP and a JPEG without a size are their originals", async () => {
    await addAsset("M-gif", { mime: "image/gif", width: 4, height: 3, bytes: gif });
    await addAsset("M-svg", { mime: "image/svg+xml", width: 10, height: 10, bytes: svg });
    await addAsset("M-pdf", { mime: "application/pdf", width: null, height: null, bytes: pdf });
    await addAsset("M-frames", { mime: "image/webp", width: 4, height: 3, bytes: twoFrames });
    await addAsset("M-nosize", { mime: "image/jpeg", width: null, height: null, bytes: jpeg });
    const cases: [string, string, Uint8Array][] = [
      ["M-gif", "image/gif", gif],
      ["M-svg", "image/svg+xml", svg],
      ["M-pdf", "application/pdf", pdf],
      ["M-frames", "image/webp", twoFrames],
      ["M-nosize", "image/jpeg", jpeg],
    ];
    for (const [id, mime, bytes] of cases) {
      const response = await get(handler(), `/cms/media/${id}/a.jpg?width=64&height=64`, {
        headers: { Accept: CHROME },
      });
      expect(response.status).toBe(200);
      expect(headersOf(response)["content-type"]).toBe(mime);
      expect(await bytesOf(response)).toStrictEqual(bytes);
    }
    expect(await variantRows()).toStrictEqual([]);
    expect(errors).toStrictEqual([]);
  });
});

describe("the redirect (H2)", () => {
  const bare = (): MediaHandler =>
    createMediaHandler({
      db: undefined as unknown as Db,
      imageKey: KEY,
      originals: undefined as unknown as OriginalsStore,
      onError: (error) => {
        errors.push(error);
      },
    });
  const redirectHeaders = (location: string): Record<string, string> => ({
    "cache-control": "public, max-age=3600",
    location,
    "x-content-type-options": "nosniff",
  });

  const rows: [string, string][] = [
    ["w=600", "/cms/media/P1/a.jpg?width=640"],
    ["auto=format,compress", "/cms/media/P1/a.jpg"],
    ["rect=0,0,9,9&width=640", "/cms/media/P1/a.jpg?width=640"],
    ["width=600&x=%0d%0aset-cookie:a&//evil.example", "/cms/media/P1/a.jpg?width=640"],
    [
      `rect=1,2,3,4&sig=${sig("P1", "1,2,3,4")}&w=600&h=800&q=1`,
      `/cms/media/P1/a.jpg?rect=1,2,3,4&sig=${sig("P1", "1,2,3,4")}&width=640&height=853&q=60`,
    ],
  ];
  test.each(rows)("?%s redirects to %s", async (query, location) => {
    const response = await get(bare(), `/cms/media/P1/a.jpg?${query}`);
    expect(response.status).toBe(302);
    expect(headersOf(response)).toStrictEqual(redirectHeaders(location));
    expect(await response.text()).toBe("");
    expect(errors).toStrictEqual([]);
  });

  test("a changed rect with the old signature, followed through its redirect, is the whole picture at 320 by 160", async () => {
    const old = sig("P1", "0,49,1200,630");
    const first = await get(bare(), `/cms/media/P1/a.jpg?rect=0,0,500,250&sig=${old}&width=320`);
    expect(first.status).toBe(302);
    const location = first.headers.get("location") ?? "";
    expect(location).toBe("/cms/media/P1/a.jpg?width=320");
    const second = await get(handler(), location);
    expect(second.status).toBe(200);
    expect(await sizeOf(await bytesOf(second))).toStrictEqual({
      width: 320,
      height: 160,
      format: "jpeg",
    });
  });
});

describe("nothing there (H3)", () => {
  const notFound = {
    "cache-control": "no-store",
    "content-type": "application/json",
    "x-content-type-options": "nosniff",
  };
  const paths = [
    "/",
    "/cms/media",
    "/cms/media/",
    "/cms/media/P1",
    "/cms/media/P1/",
    "/cms/media/P1/a.jpg/",
    "/cms/media/P1/b/a.jpg",
    "/x/cms/media/P1/a.jpg",
    "//cms/media/P1/a.jpg",
    "/CMS/media/P1/a.jpg",
    "/cms/media/P1/a%2Ejpg",
    "/cms/media/P1/a.jpg%0a",
    "/cms/media/P1/a.jpg%00",
    "/cms/media/P%31/a.jpg",
    "/cms/media/P.1/a.jpg",
    "/cms/media/P1/..%2fa.jpg",
    "/cms/media/P1/a b.jpg",
    "/cms/media/'%20OR%201=1--/a.jpg",
    `/cms/media/${"A".repeat(65)}/a.jpg`,
    "/cms/media/../../etc/passwd",
    "/cms/media/P1/\u00e9.jpg",
  ];
  test.each(paths)("%s is a 404 that does not look at the database", async (path) => {
    const execute = vi.spyOn(db.client, "execute");
    const selectFrom = vi.spyOn(db.kysely, "selectFrom");
    const response = await get(handler(), `${path}?width=600`);
    expect(response.status).toBe(404);
    expect(headersOf(response)).toStrictEqual(notFound);
    expect(await response.json()).toStrictEqual({
      error: { code: "not_found", message: "There is no file at this address." },
    });
    expect(execute).not.toHaveBeenCalled();
    expect(selectFrom).not.toHaveBeenCalled();
    expect(errors).toStrictEqual([]);
  });

  const looked = [
    "P2/a.jpg",
    "p1/a.jpg",
    "P1/b.jpg",
    "P1/A.jpg",
    "P1/a.jpg.",
    `${"A".repeat(64)}/a.jpg`,
    "__proto__/a.jpg",
  ];
  test.each(
    looked.flatMap(
      (path) =>
        [
          [path, ""],
          [path, "?width=640"],
        ] as const,
    ),
  )("%s%s is a 404 after a look at the database, and nothing is reported", async (path, query) => {
    const selectFrom = vi.spyOn(db.kysely, "selectFrom");
    const response = await get(handler(), `/cms/media/${path}${query}`);
    expect(response.status).toBe(404);
    expect(headersOf(response)).toStrictEqual(notFound);
    expect(await response.json()).toStrictEqual({
      error: { code: "not_found", message: "There is no file at this address." },
    });
    expect(selectFrom).toHaveBeenCalled();
    expect(errors).toStrictEqual([]);
  });

  test.each(["POST", "PUT", "PATCH", "DELETE", "OPTIONS"])("%s is a 405", async (method) => {
    const response = await get(handler(), "/cms/media/P1/a.jpg", { method });
    expect(response.status).toBe(405);
    expect(headersOf(response)).toStrictEqual({
      allow: "GET, HEAD",
      "cache-control": "no-store",
      "content-type": "application/json",
      "x-content-type-options": "nosniff",
    });
    expect(await response.json()).toStrictEqual({
      error: { code: "method_not_allowed", message: "Only GET and HEAD are answered here." },
    });
  });
});

describe("the format (H4)", () => {
  const rows: [string | undefined, "jpeg" | "webp" | "avif"][] = [
    [undefined, "jpeg"],
    ["", "jpeg"],
    ["*/*", "jpeg"],
    ["image/*", "jpeg"],
    ["image/avifx,ximage/webp", "jpeg"],
    [",;,;q=0,", "jpeg"],
    ["image/avif; q=0.000", "jpeg"],
    [CHROME, "avif"],
    ["image/webp , image/avif ; q=0.1", "avif"],
    ["image/avif;q=0.001", "avif"],
    ["image/webp,*/*", "webp"],
    ["IMAGE/WEBP", "webp"],
    ["text/html, image/webp;q=0.8", "webp"],
    ["image/avif;q=0,image/webp", "webp"],
  ];
  const types = { jpeg: "image/jpeg", webp: "image/webp", avif: "image/avif" };
  test.each(rows)("Accept %j gives %s", async (accept, format) => {
    const init: RequestInit = accept === undefined ? {} : { headers: { Accept: accept } };
    const response = await get(handler(), "/cms/media/P1/a.jpg?width=64", init);
    expect(response.status).toBe(200);
    const body = await bytesOf(response);
    expect(headersOf(response)).toStrictEqual({
      ...JPEG_HEADERS,
      "content-length": String(body.byteLength),
      "content-type": types[format],
      vary: "Accept",
    });
    const meta = await sizeOf(body);
    expect([meta.width, meta.height]).toStrictEqual([64, 32]);
    expect(meta.format).toBe(format === "avif" ? "heif" : format);
  });

  test("a PNG, a WebP and an AVIF original asked with */* keep their own type", async () => {
    await addAsset("F-png", { mime: "image/png", width: 1000, height: 500, bytes: png });
    await addAsset("F-webp", { mime: "image/webp", width: 1000, height: 500, bytes: webp });
    await addAsset("F-avif", { mime: "image/avif", width: 1000, height: 500, bytes: avif });
    const expected: [string, string, string][] = [
      ["F-png", "image/png", "png"],
      ["F-webp", "image/webp", "webp"],
      ["F-avif", "image/avif", "heif"],
    ];
    for (const [id, type, format] of expected) {
      const response = await get(handler(), `/cms/media/${id}/a.jpg?width=64`, {
        headers: { Accept: "*/*" },
      });
      expect(response.status).toBe(200);
      expect(headersOf(response)["content-type"]).toBe(type);
      expect((await sizeOf(await bytesOf(response))).format).toBe(format);
    }
  });
});

describe("the right part (H5)", () => {
  const middle = async (response: Response): Promise<[number, number, number]> => {
    const { data, info } = await sharp(await bytesOf(response))
      .raw()
      .toBuffer({ resolveWithObject: true });
    const offset =
      (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels;
    return [data[offset] ?? 0, data[offset + 1] ?? 0, data[offset + 2] ?? 0];
  };
  const red = ([r, , b]: [number, number, number]): boolean => r > 200 && b < 60;
  const blue = ([r, , b]: [number, number, number]): boolean => b > 200 && r < 60;

  test("a rect at 128 is 128 by 160 and red", async () => {
    const rect = "0,0,400,500";
    const response = await get(
      handler(),
      `/cms/media/P1/a.jpg?rect=${rect}&sig=${sig("P1", rect)}&width=128`,
    );
    expect(response.status).toBe(200);
    const body = await bytesOf(response);
    expect(await sizeOf(body)).toStrictEqual({ width: 128, height: 160, format: "jpeg" });
    expect(red(await middle(new Response(body as Uint8Array<ArrayBuffer>)))).toBe(true);
  });

  test("a rect on the right is blue, and with no width it is 400 by 500 and blue", async () => {
    const rect = "600,0,400,500";
    const response = await get(
      handler(),
      `/cms/media/P1/a.jpg?rect=${rect}&sig=${sig("P1", rect)}`,
    );
    expect(response.status).toBe(200);
    const body = await bytesOf(response);
    expect(await sizeOf(body)).toStrictEqual({ width: 400, height: 500, format: "jpeg" });
    expect(blue(await middle(new Response(body as Uint8Array<ArrayBuffer>)))).toBe(true);
  });

  test("the focal point 0.1, 0.5 at 128 by 128 is red, and 0.9, 0.5 is blue", async () => {
    const left = await get(
      handler(),
      `/cms/media/P1/a.jpg?fp-x=0.1&fp-y=0.5&sig=${sig("P1", "", "0.1", "0.5")}&width=128&height=128`,
    );
    expect(red(await middle(left))).toBe(true);
    const right = await get(
      handler(),
      `/cms/media/P1/a.jpg?fp-x=0.9&fp-y=0.5&sig=${sig("P1", "", "0.9", "0.5")}&width=128&height=128`,
    );
    expect(blue(await middle(right))).toBe(true);
  });
});

describe("keeping it (H6)", () => {
  const webpAccept = { headers: { Accept: "image/webp" } };
  const sampled = (bytes: Uint8Array): string => sha256(bytes);

  test("one request keeps one row, and the file holds the bytes; the second answer is the same", async () => {
    const started = new Date().toISOString();
    const answer = handler();
    const first = await get(answer, "/cms/media/P1/a.jpg?width=64", webpAccept);
    expect(first.status).toBe(200);
    const bytes = await bytesOf(first);
    const rows = await variantRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toStrictEqual({
      asset_id: "P1",
      variant: "width=64&height=32&fm=webp&q=75",
      signed: 0,
      store_key: `variants/${sampled(bytes)}`,
      created_at: rows[0]?.created_at,
    });
    expect((rows[0]?.created_at ?? "") >= started).toBe(true);
    expect(await variants.get(`variants/${sampled(bytes)}`)).toStrictEqual(bytes);

    await rm(join(originalsRoot, "originals", "p1"));
    const second = await get(answer, "/cms/media/P1/a.jpg?width=64", webpAccept);
    expect(headersOf(second)).toStrictEqual(headersOf(first));
    expect(await bytesOf(second)).toStrictEqual(bytes);
    expect(await variantRows()).toStrictEqual(rows);
    expect(errors).toStrictEqual([]);
  });

  test("six rows for six variants, and only the rect one and the last say signed", async () => {
    await addAsset("P2", { mime: "image/jpeg", width: 1000, height: 500, bytes: jpeg });
    const answer = handler();
    const requests = [
      "/cms/media/P1/a.jpg?width=64",
      "/cms/media/P1/a.jpg?width=64&q=60",
      "/cms/media/P1/a.jpg?width=64&height=64",
      "/cms/media/P2/a.jpg?width=64",
      `/cms/media/P1/a.jpg?rect=0,0,500,250&sig=${sig("P1", "0,0,500,250")}&width=64`,
      `/cms/media/P1/a.jpg?fp-x=0.1&fp-y=0.5&sig=${sig("P1", "", "0.1", "0.5")}&width=64&height=64`,
    ];
    for (const path of requests) {
      expect((await get(answer, path, webpAccept)).status).toBe(200);
    }
    const focalAlone = `/cms/media/P1/a.jpg?fp-x=0.1&fp-y=0.5&sig=${sig("P1", "", "0.1", "0.5")}&width=64`;
    expect((await get(answer, focalAlone, webpAccept)).status).toBe(200);
    const rows = await variantRows();
    expect(rows.map((row) => [row.asset_id, row.variant, row.signed])).toStrictEqual([
      ["P1", "width=64&height=32&fm=webp&q=60", 0],
      ["P1", "width=64&height=32&fm=webp&q=75", 0],
      ["P1", "width=64&height=32&fm=webp&q=75&rect=0,0,500,250", 1],
      ["P1", "width=64&height=64&fm=webp&q=75&fit=crop", 0],
      ["P1", "width=64&height=64&fm=webp&q=75&fit=crop&fp-x=0.1&fp-y=0.5", 1],
      ["P2", "width=64&height=32&fm=webp&q=75", 0],
    ]);
  });

  test("widths 1024, 1200 and 3840 of P1 share one row", async () => {
    const answer = handler();
    for (const width of [1024, 1200, 3840]) {
      expect((await get(answer, `/cms/media/P1/a.jpg?width=${width}`, webpAccept)).status).toBe(
        200,
      );
    }
    expect((await variantRows()).map((row) => row.variant)).toStrictEqual([
      "width=1000&height=500&fm=webp&q=75",
    ]);
  });

  test("a read-only database sends nothing new and keeps nothing", async () => {
    const readOnly = openDb({ url: `file:${join(dir, "cms.db")}`, readOnly: true });
    try {
      const response = await get(
        handler({ db: readOnly }),
        "/cms/media/P1/a.jpg?width=64",
        webpAccept,
      );
      expect(response.status).toBe(200);
      expect((await sizeOf(await bytesOf(response))).width).toBe(64);
      expect(await variantRows()).toStrictEqual([]);
      await expect(stat(join(variantsRoot, "variants"))).rejects.toThrow();
      expect(errors).toStrictEqual([]);
    } finally {
      await readOnly.close();
    }
  });

  test("a read-only database still sends what is stored, with the original gone", async () => {
    const first = await get(handler(), "/cms/media/P1/a.jpg?width=64", webpAccept);
    const bytes = await bytesOf(first);
    await rm(join(originalsRoot, "originals", "p1"));
    const readOnly = openDb({ url: `file:${join(dir, "cms.db")}`, readOnly: true });
    try {
      const response = await get(
        handler({ db: readOnly }),
        "/cms/media/P1/a.jpg?width=64",
        webpAccept,
      );
      expect(response.status).toBe(200);
      expect(await bytesOf(response)).toStrictEqual(bytes);
    } finally {
      await readOnly.close();
    }
  });

  test("with no variants store, nothing is kept", async () => {
    const response = await get(
      createMediaHandler({
        db,
        imageKey: KEY,
        originals,
        onError: (error) => {
          errors.push(error);
        },
      }),
      "/cms/media/P1/a.jpg?width=64",
      webpAccept,
    );
    expect(response.status).toBe(200);
    expect(await variantRows()).toStrictEqual([]);
    await expect(stat(join(variantsRoot, "variants"))).rejects.toThrow();
    expect(errors).toStrictEqual([]);
  });

  test("a row naming a file that is not in the store is put right and keeps its created_at", async () => {
    await db.kysely
      .insertInto("asset_variants")
      .values({
        asset_id: "P1",
        variant: "width=64&height=32&fm=webp&q=75",
        signed: 0,
        store_key: "variants/missing",
        created_at: "2020-01-01T00:00:00.000Z",
      })
      .execute();
    const response = await get(handler(), "/cms/media/P1/a.jpg?width=64", webpAccept);
    const bytes = await bytesOf(response);
    const rows = await variantRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.store_key).toBe(`variants/${sampled(bytes)}`);
    expect(rows[0]?.created_at).toBe("2020-01-01T00:00:00.000Z");
    expect(await variants.get(`variants/${sampled(bytes)}`)).toStrictEqual(bytes);
  });

  test("another variant's row and every asset row are left as they were", async () => {
    await db.kysely
      .insertInto("asset_variants")
      .values({
        asset_id: "P1",
        variant: "other",
        signed: 0,
        store_key: "variants/other-key",
        created_at: "2020-01-01T00:00:00.000Z",
      })
      .execute();
    const before = await assetRows();
    await get(handler(), "/cms/media/P1/a.jpg?width=64", webpAccept);
    expect(await assetRows()).toStrictEqual(before);
    const other = (await variantRows()).find((row) => row.variant === "other");
    expect(other).toStrictEqual({
      asset_id: "P1",
      variant: "other",
      signed: 0,
      store_key: "variants/other-key",
      created_at: "2020-01-01T00:00:00.000Z",
    });
  });

  test("eight requests at once: eight 200s, one row, its file there, nothing reported", async () => {
    const answer = handler();
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => get(answer, "/cms/media/P1/a.jpg?width=64", webpAccept)),
    );
    expect(responses.map((response) => response.status)).toStrictEqual(Array(8).fill(200));
    const rows = await variantRows();
    expect(rows).toHaveLength(1);
    const bytes = await bytesOf(responses[0] ?? new Response());
    expect(await variants.get(rows[0]?.store_key ?? "")).toStrictEqual(bytes);
    expect(errors).toStrictEqual([]);
  });
});

describe("the order of two requests changes neither picture", () => {
  test.each([
    ["the plain width first", ["width=640", "width=640&height=10"]],
    ["the crop first", ["width=640&height=10", "width=640"]],
  ])("%s", async (_label, queries) => {
    // The first 40 pixels are red. The crop is the middle 1920, so only the whole strip has them.
    const strip = await sharp({
      create: { width: 2000, height: 30, channels: 3, background: "#ffffff" },
    })
      .composite([
        {
          input: { create: { width: 40, height: 30, channels: 3, background: "#ff0000" } },
          left: 0,
          top: 0,
        },
      ])
      .png()
      .toBuffer();
    await addAsset("Strip", {
      mime: "image/png",
      width: 2000,
      height: 30,
      bytes: new Uint8Array(strip),
    });
    const rect = "0,0,2000,30";
    const signature = imageSignature(KEY, { id: "Strip", rect, fpX: "", fpY: "" });
    for (const query of queries) {
      const response = await get(
        handler(),
        `/cms/media/Strip/a.jpg?rect=${rect}&sig=${signature}&${query}`,
      );
      expect(response.status).toBe(200);
      const { data, info } = await sharp(await bytesOf(response))
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect([info.width, info.height]).toStrictEqual([640, 10]);
      const whole = query === "width=640";
      expect([...data.subarray(0, 3)]).toStrictEqual(whole ? [255, 0, 0] : [255, 255, 255]);
    }
    expect(await variantRows()).toHaveLength(2);
    expect(errors).toStrictEqual([]);
  });
});

describe("when something fails (H7)", () => {
  const failure = (): Error => new Error("EMFILE /secret/path", { cause: new Error("/deeper") });
  const refusedBody = (code: string, message: string): unknown => ({ error: { code, message } });

  test("variants.get throws: 200 at 64 wide, the row names the new file, one reported", async () => {
    await db.kysely
      .insertInto("asset_variants")
      .values({
        asset_id: "P1",
        variant: "width=64&height=32&fm=webp&q=75",
        signed: 0,
        store_key: "variants/old",
        created_at: "2020-01-01T00:00:00.000Z",
      })
      .execute();
    const error = failure();
    const broken = { put: variants.put.bind(variants), get: () => Promise.reject(error) };
    const response = await get(handler({ variants: broken }), "/cms/media/P1/a.jpg?width=64", {
      headers: { Accept: "image/webp" },
    });
    expect(response.status).toBe(200);
    const bytes = await bytesOf(response);
    expect((await sizeOf(bytes)).width).toBe(64);
    const rows = await variantRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.store_key).toBe(`variants/${sha256(bytes)}`);
    expect(errors).toStrictEqual([error]);
  });

  test("variants.put rejects: 200, the row is as it was, one reported", async () => {
    const error = failure();
    const broken = { get: variants.get.bind(variants), put: () => Promise.reject(error) };
    const response = await get(handler({ variants: broken }), "/cms/media/P1/a.jpg?width=64", {
      headers: { Accept: "image/webp" },
    });
    expect(response.status).toBe(200);
    expect(await variantRows()).toStrictEqual([]);
    expect(errors).toStrictEqual([error]);
  });

  test("variants.put throws at once: 200, the row is as it was, one reported", async () => {
    const error = failure();
    const broken = {
      get: variants.get.bind(variants),
      put: (): Promise<void> => {
        throw error;
      },
    };
    const response = await get(handler({ variants: broken }), "/cms/media/P1/a.jpg?width=64", {
      headers: { Accept: "image/webp" },
    });
    expect(response.status).toBe(200);
    expect(await variantRows()).toStrictEqual([]);
    expect(errors).toStrictEqual([error]);
  });

  test("the table asset_variants is dropped: 200, two reported, both no such table", async () => {
    await db.client.execute("DROP TABLE asset_variants");
    const response = await get(handler(), "/cms/media/P1/a.jpg?width=64", {
      headers: { Accept: "image/webp" },
    });
    expect(response.status).toBe(200);
    expect(errors).toHaveLength(2);
    for (const error of errors) expect(String((error as Error).message)).toMatch(/no such table/);
  });

  test.each([
    ["without width", "/cms/media/P1/a.jpg"],
    ["at width 64", "/cms/media/P1/a.jpg?width=64"],
  ])("originals.get throws %s: 503, one reported", async (_label, path) => {
    const error = failure();
    const broken: OriginalsStore = {
      put: originals.put.bind(originals),
      get: () => Promise.reject(error),
    };
    const response = await get(handler({ originals: broken }), path);
    expect(response.status).toBe(503);
    expect(await response.json()).toStrictEqual(
      refusedBody("unavailable", "The file could not be read."),
    );
    expect(errors).toStrictEqual([error]);
  });

  test.each([
    ["without width", "/cms/media/P1/a.jpg"],
    ["at width 64", "/cms/media/P1/a.jpg?width=64"],
  ])(
    "originals.get gives undefined %s: 503, one reported as not in the store",
    async (_label, path) => {
      const missing: OriginalsStore = {
        put: originals.put.bind(originals),
        get: () => Promise.resolve(undefined),
      };
      const response = await get(handler({ originals: missing }), path);
      expect(response.status).toBe(503);
      expect(errors).toHaveLength(1);
      expect((errors[0] as Error).message).toBe("originals/p1 is not in the store.");
    },
  );

  test("the table assets is renamed: 503, one reported", async () => {
    await db.client.execute("ALTER TABLE assets RENAME TO assets_old");
    const response = await get(handler(), "/cms/media/P1/a.jpg");
    expect(response.status).toBe(503);
    expect(errors).toHaveLength(1);
  });

  test("an original that is text: 500 and no row, one reported", async () => {
    await addAsset("M-text", {
      mime: "image/jpeg",
      width: 1000,
      height: 500,
      bytes: enc.encode("hello"),
    });
    const response = await get(handler(), "/cms/media/M-text/a.jpg?width=64");
    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual(
      refusedBody("picture_failed", "The picture could not be made."),
    );
    expect(await variantRows()).toStrictEqual([]);
    expect(errors).toHaveLength(1);
  });

  test("a 10 by 10 PNG whose row says 100 by 100: 500 and no row, one reported", async () => {
    const tiny = new Uint8Array(
      await sharp({ create: { width: 10, height: 10, channels: 3, background: "#808080" } })
        .png()
        .toBuffer(),
    );
    await addAsset("M-small", { mime: "image/png", width: 100, height: 100, bytes: tiny });
    const response = await get(handler(), "/cms/media/M-small/a.jpg?width=64");
    expect(response.status).toBe(500);
    expect(await variantRows()).toStrictEqual([]);
    expect(errors).toHaveLength(1);
  });

  test("onError throws, or is absent: still 503", async () => {
    const broken: OriginalsStore = {
      put: originals.put.bind(originals),
      get: () => Promise.reject(failure()),
    };
    const throwing = await get(
      handler({
        originals: broken,
        onError: () => {
          throw new Error("log down");
        },
      }),
      "/cms/media/P1/a.jpg",
    );
    expect(throwing.status).toBe(503);
    const absent = await get(
      createMediaHandler({ db, imageKey: KEY, originals: broken, variants }),
      "/cms/media/P1/a.jpg",
    );
    expect(absent.status).toBe(503);
  });

  test("onError returns a promise that rejects: 503, and nothing is left unhandled", async () => {
    const broken: OriginalsStore = {
      put: originals.put.bind(originals),
      get: () => Promise.reject(failure()),
    };
    const unhandled: unknown[] = [];
    const listen = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", listen);
    try {
      let calls = 0;
      const response = await get(
        handler({
          originals: broken,
          onError: async () => {
            calls++;
            await Promise.resolve();
            throw new Error("log down");
          },
        }),
        "/cms/media/P1/a.jpg",
      );
      expect(response.status).toBe(503);
      expect(calls).toBe(1);
      // Node reports an unhandled rejection after the microtasks are done.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toStrictEqual([]);
    } finally {
      process.off("unhandledRejection", listen);
    }
  });

  test("a row whose file is gone, and variants.put rejects: 200, the row is as it was", async () => {
    await db.kysely
      .insertInto("asset_variants")
      .values({
        asset_id: "P1",
        variant: "width=64&height=32&fm=webp&q=75",
        signed: 0,
        store_key: "variants/old",
        created_at: "2020-01-01T00:00:00.000Z",
      })
      .execute();
    const before = await variantRows();
    const error = failure();
    const broken = { get: variants.get.bind(variants), put: () => Promise.reject(error) };
    const response = await get(handler({ variants: broken }), "/cms/media/P1/a.jpg?width=64", {
      headers: { Accept: "image/webp" },
    });
    expect(response.status).toBe(200);
    expect(before).toHaveLength(1);
    expect(await variantRows()).toStrictEqual(before);
    expect(errors).toStrictEqual([error]);
  });

  test.each([
    [0, 500],
    [1000, 0],
  ])("a row that says %i by %i is sent as its original", async (width, height) => {
    await addAsset("M-none", { mime: "image/jpeg", width, height, bytes: jpeg });
    const response = await get(handler(), "/cms/media/M-none/a.jpg?width=64");
    expect(response.status).toBe(200);
    expect(await bytesOf(response)).toStrictEqual(jpeg);
    expect(errors).toStrictEqual([]);
  });
});

describe("HEAD (H8)", () => {
  test.each([
    "/cms/media/P1/a.jpg",
    "/cms/media/P1/a.jpg?width=64",
    "/cms/media/P1/a.jpg?w=64",
    "/cms/media/P2/a.jpg",
    "/nope",
  ])("HEAD %s has the status and headers of GET, and no body", async (path) => {
    await addAsset("P2", { mime: "image/jpeg", width: 1000, height: 500, bytes: jpeg });
    const answer = handler();
    const get1 = await get(answer, path);
    const head = await get(answer, path, { method: "HEAD" });
    expect(head.status).toBe(get1.status);
    expect(headersOf(head)).toStrictEqual(headersOf(get1));
    expect(await bytesOf(head)).toStrictEqual(new Uint8Array(0));
  });
});

describe("the key and the exports (H9)", () => {
  test.each<unknown>(["", "x".repeat(31), undefined, null, 7])("the key %j is refused", (key) => {
    expect(() => createMediaHandler({ db, imageKey: key as string, originals, variants })).toThrow(
      new Error("imageKey must be a string of at least 32 characters."),
    );
  });

  test("a key of 32 characters is accepted", () => {
    expect(() =>
      createMediaHandler({ db, imageKey: "x".repeat(32), originals, variants }),
    ).not.toThrow();
  });

  test("the package exports createMediaHandler, and none of the helpers", () => {
    expect(typeof core.createMediaHandler).toBe("function");
    for (const name of ["snapParams", "planPicture", "makePicture", "WIDTHS"]) {
      expect(name in core).toBe(false);
    }
  });
});

describe("the headers of a request are ignored (H10)", () => {
  test("another host, X-Forwarded-Host and a cookie do not change the redirect's headers", async () => {
    const bare = createMediaHandler({
      db: undefined as unknown as Db,
      imageKey: KEY,
      originals: undefined as unknown as OriginalsStore,
    });
    const plain = await get(bare, "/cms/media/P1/a.jpg?w=600");
    const other = await get(bare, "/cms/media/P1/a.jpg?w=600", {
      headers: { "X-Forwarded-Host": "evil.example", Cookie: "a=b" },
    });
    const elsewhere = await new Promise<Response>((resolve) => {
      bare(
        new Request("https://other.example/cms/media/P1/a.jpg?w=600", {
          headers: { Cookie: "a=b" },
        }),
      ).then(resolve);
    });
    expect(headersOf(other)).toStrictEqual(headersOf(plain));
    expect(headersOf(elsewhere)).toStrictEqual(headersOf(plain));
    expect(plain.status).toBe(302);
  });

  test("Range and If-None-Match on an original still give 200", async () => {
    const response = await get(handler(), "/cms/media/P1/a.jpg", {
      headers: { Range: "bytes=0-10", "If-None-Match": '"x"' },
    });
    expect(response.status).toBe(200);
    expect(await bytesOf(response)).toStrictEqual(jpeg);
  });
});
