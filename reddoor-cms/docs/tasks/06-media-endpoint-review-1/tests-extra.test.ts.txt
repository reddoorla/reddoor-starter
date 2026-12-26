import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { type Db, openDb } from "../db/open.ts";
import { createMediaHandler, type MediaHandler, type MediaHandlerOptions } from "./handler.ts";
import { type PictureRequest, snapParams, WIDTHS } from "./params.ts";
import { makePicture, type PictureFormat, planPicture } from "./picture.ts";
import { imageSignature } from "./sign.ts";
import { directoryStore, type OriginalsStore } from "./store.ts";

const KEY = "test-image-key-0123456789abcdefghij";
const CHROME = "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8";
const RECT = "0,49,1200,630";
const sig = (id: string, rect = "", fpX = "", fpY = ""): string =>
  imageSignature(KEY, { id, rect, fpX, fpY });
const snap = (query: string) => snapParams("P1", new URLSearchParams(query), KEY);

describe("params: rows the first tests leave open", () => {
  test("the fifteen widths are the ones the sites send", () => {
    expect(WIDTHS).toStrictEqual([
      64, 128, 160, 320, 480, 640, 768, 828, 1024, 1200, 1440, 1920, 2048, 2560, 3840,
    ]);
  });

  test("dpr counts up to 5", () => {
    expect(snap("width=160&dpr=5").query).toBe("width=828");
    expect(snap("width=160&dpr=9").query).toBe("width=828");
  });

  test("a rect and a focal point together are both in the picture", () => {
    const both = `rect=${RECT}&fp-x=0.4&fp-y=0.25&sig=${sig("P1", RECT, "0.4", "0.25")}`;
    expect(snap(`${both}&width=640&height=336&q=60`)).toStrictEqual({
      query: `${both}&width=640&height=336&q=60`,
      snapped: true,
      picture: {
        width: 640,
        height: 336,
        quality: 60,
        rect: { x: 0, y: 49, width: 1200, height: 630 },
        focal: { x: 0.4, y: 0.25 },
      },
    });
  });

  test.each(["h", "height", "w", "rect", "fit", "q", "dpr", "auto", "fm", "fp-x", "fp-y", "sig"])(
    "%s with a value that is dropped is never snapped",
    (name) => {
      expect(snap(`${name}=x`)).toStrictEqual({ query: "", snapped: false, picture: undefined });
      const withWidth = snap(`width=640&${name}=x`);
      expect([withWidth.query, withWidth.snapped]).toStrictEqual(["width=640", false]);
    },
  );

  test.each([
    ["0", "0"],
    ["1", "1"],
    ["1.0", "0.0"],
    ["0.1234", "1.0000"],
  ])("a signed focal point of %s and %s is honoured", (x, y) => {
    const query = `fp-x=${x}&fp-y=${y}&sig=${sig("P1", "", x, y)}&width=640&height=640`;
    const result = snap(query);
    expect([result.query, result.snapped]).toStrictEqual([query, true]);
    expect(result.picture?.focal).toStrictEqual({ x: Number(x), y: Number(y) });
  });

  const good = sig("P1", RECT);
  test.each([
    ["the signature with an A added", `rect=${RECT}&sig=${good}A`],
    ["the signature cut by one", `rect=${RECT}&sig=${good.slice(0, 21)}`],
    ["the signature in lower case", `rect=${RECT}&sig=${good.toLowerCase()}`],
    ["a space after the signature", `rect=${RECT}&sig=${good}%20`],
    ["a space after the rect", `rect=${RECT}%20&sig=${good}`],
    ["a width of 00", `rect=1,2,00,4&sig=${sig("P1", "1,2,00,4")}`],
    ["a top of six digits", `rect=1,100000,3,4&sig=${sig("P1", "1,100000,3,4")}`],
    ["a width of six digits", `rect=1,2,100000,4&sig=${sig("P1", "1,2,100000,4")}`],
    ["five decimals", `fp-x=0.12345&fp-y=0.5&sig=${sig("P1", "", "0.12345", "0.5")}`],
    ["a rect with fp-x alone", `rect=${RECT}&fp-x=0.4&sig=${sig("P1", RECT, "0.4")}`],
    ["a rect with fp-y alone", `rect=${RECT}&fp-y=0.4&sig=${sig("P1", RECT, "", "0.4")}`],
  ])("%s is not honoured", (_label, input) => {
    expect(snap(input)).toStrictEqual({ query: "", snapped: false, picture: undefined });
  });

  test("height is read before h, and a number has at most nine decimals", () => {
    expect(snap("width=640&height=360&h=640").query).toBe("width=640&height=360");
    expect(snap("width=640.0000000001").query).toBe("");
  });
});

describe("planPicture: a focal point is a share of the rect", () => {
  const wide = { x: 1000, y: 100, width: 800, height: 400 };
  const tall = { x: 100, y: 1000, width: 400, height: 800 };
  test.each([
    [{ width: 2000, height: 1000 }, wide, { x: 0.4, y: 0.5 }, [1120, 100, 400, 400]],
    [{ width: 2000, height: 1000 }, wide, { x: 0, y: 0 }, [1000, 100, 400, 400]],
    [{ width: 1000, height: 2000 }, tall, { x: 0.5, y: 0.4 }, [100, 1120, 400, 400]],
    [{ width: 1000, height: 2000 }, tall, { x: 0, y: 0 }, [100, 1000, 400, 400]],
  ])("source %j, rect %j, focal %j cuts %j", (source, rect, focal, cut) => {
    const request: PictureRequest = { width: 640, height: 640, quality: 75, rect, focal };
    const plan = planPicture(source, request, "webp");
    expect([plan.width, plan.height]).toStrictEqual([400, 400]);
    expect([plan.cut.left, plan.cut.top, plan.cut.width, plan.cut.height]).toStrictEqual(cut);
  });
});

describe("makePicture: the encoder settings of rule 20", () => {
  test.each<[PictureFormat, 60 | 75]>([
    ["avif", 75],
    ["avif", 60],
    ["webp", 75],
    ["webp", 60],
    ["jpeg", 75],
    ["jpeg", 60],
    ["png", 75],
  ])("%s at quality %i is what sharp makes with those settings", async (format, quality) => {
    const raw = Buffer.alloc(96 * 64 * 3);
    let seed = 42;
    for (let index = 0; index < raw.length; index++) {
      seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
      raw[index] = seed >>> 24;
    }
    const source = await sharp(raw, { raw: { width: 96, height: 64, channels: 3 } })
      .png()
      .toBuffer();
    const request = { width: 48, height: undefined, quality, rect: undefined, focal: undefined };
    const plan = planPicture({ width: 96, height: 64 }, request, format);
    const made = await makePicture(new Uint8Array(source), plan);
    const resized = sharp(source).resize(48, 32, { fit: "fill" });
    const expected = {
      avif: () => resized.avif({ quality: quality === 75 ? 50 : 40, effort: 2 }),
      webp: () => resized.webp({ quality }),
      jpeg: () => resized.jpeg({ quality }),
      png: () => resized.png(),
    }[format]();
    expect(Buffer.from(made ?? []).equals(await expected.toBuffer())).toBe(true);
  });
});

describe("makePicture: the size is exact and the picture fills it", () => {
  test("a white 242 by 392 source at 160 by 48 is white to every edge", async () => {
    const source = await sharp({
      create: { width: 242, height: 392, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer();
    const request: PictureRequest = {
      width: 160,
      height: 48,
      quality: 75,
      rect: undefined,
      focal: undefined,
    };
    const plan = planPicture({ width: 242, height: 392 }, request, "png");
    const made = await makePicture(new Uint8Array(source), plan);
    const { data, info } = await sharp(made).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toStrictEqual([160, 48]);
    expect(data.every((value) => value === 255)).toBe(true);
  });
});

describe("the handler: rows the first tests leave open", () => {
  let jpeg: Uint8Array;
  let dir: string;
  let db: Db;
  let originals: OriginalsStore;
  let variants: OriginalsStore;
  let errors: unknown[];

  beforeAll(async () => {
    jpeg = new Uint8Array(
      await sharp({ create: { width: 1000, height: 500, channels: 3, background: "#ff0000" } })
        .jpeg()
        .toBuffer(),
    );
  });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "media-06x-"));
    db = openDb({ url: `file:${join(dir, "cms.db")}` });
    await migrate(db, migrations);
    originals = directoryStore(join(dir, "originals-store"));
    variants = directoryStore(join(dir, "variants-store"));
    errors = [];
    await addAsset("P1", { mime: "image/jpeg", width: 1000, height: 500, bytes: jpeg });
  });

  afterEach(async () => {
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
        sha256: "0".repeat(64),
        alt: null,
        credit: null,
        store_key: storeKey,
        replaced_by: null,
        created_by: "tester",
        created_at: "2026-12-24T00:00:00.000Z",
        hidden_at: null,
      })
      .execute();
  }

  const handler = (overrides: Partial<MediaHandlerOptions> = {}): MediaHandler =>
    createMediaHandler({
      db,
      imageKey: KEY,
      originals,
      variants,
      onError: (error) => {
        errors.push(error);
      },
      ...overrides,
    });
  const ask = (answer: MediaHandler, path: string, init?: RequestInit): Promise<Response> =>
    answer(new Request(`https://media.example/cms/media/${path}`, init));
  const bytesOf = async (response: Response): Promise<Uint8Array> =>
    new Uint8Array(await response.arrayBuffer());

  test("a file name with a dash, an underscore and two dots is served", async () => {
    const filename = "Hero_photo-1.v2.jpg";
    const row = { mime: "image/jpeg", width: 1000, height: 500, bytes: jpeg };
    await addAsset("N1", { ...row, filename });
    expect((await ask(handler(), `N1/${filename}`)).status).toBe(200);
  });

  test("a PNG, a WebP and an AVIF original are resized for a crawler too", async () => {
    const made = {
      png: await sharp(jpeg).png().toBuffer(),
      webp: await sharp(jpeg).webp().toBuffer(),
      avif: await sharp(jpeg).avif({ effort: 0 }).toBuffer(),
    };
    for (const [type, bytes] of Object.entries(made)) {
      const row = { mime: `image/${type}`, width: 1000, height: 500, bytes: new Uint8Array(bytes) };
      await addAsset(`F-${type}`, row);
      const response = await ask(handler(), `F-${type}/a.jpg?width=64`, {
        headers: { Accept: "*/*" },
      });
      const meta = await sharp(await bytesOf(response)).metadata();
      expect([type, meta.width, meta.height]).toStrictEqual([type, 64, 32]);
    }
  });

  test("an AVIF over its limit is sent as a WebP, made and then stored", async () => {
    const flat = await sharp({
      create: { width: 3840, height: 2161, channels: 3, background: "#336699" },
    })
      .jpeg()
      .toBuffer();
    const row = { mime: "image/jpeg", width: 3840, height: 2161, bytes: new Uint8Array(flat) };
    await addAsset("Big", row);
    for (const from of ["made", "stored"]) {
      const response = await ask(handler(), "Big/a.jpg?width=3840", {
        headers: { Accept: CHROME },
      });
      expect([from, response.headers.get("content-type")]).toStrictEqual([from, "image/webp"]);
      expect((await sharp(await bytesOf(response)).metadata()).format).toBe("webp");
    }
    expect(errors).toStrictEqual([]);
  }, 60_000);

  test.each(["image/avif;v=1;q=0", "image/avif;Q=0"])("Accept %s names no AVIF", async (Accept) => {
    const response = await ask(handler(), "P1/a.jpg?width=64", { headers: { Accept } });
    expect(response.headers.get("content-type")).toBe("image/jpeg");
  });

  test("a row with only a width, or only a height, is sent as its original", async () => {
    await addAsset("W", { mime: "image/jpeg", width: 1000, height: null, bytes: jpeg });
    await addAsset("H", { mime: "image/jpeg", width: null, height: 500, bytes: jpeg });
    for (const id of ["W", "H"]) {
      const response = await ask(handler(), `${id}/a.jpg?width=64`);
      expect(response.status).toBe(200);
      expect(await bytesOf(response)).toStrictEqual(jpeg);
    }
    expect(errors).toStrictEqual([]);
  });

  test("HEAD has no body and GET's headers where GET makes, refuses or fails", async () => {
    const text = new TextEncoder().encode("hello");
    await addAsset("Text", { mime: "image/jpeg", width: 1000, height: 500, bytes: text });
    const frames = await Promise.all(
      ["#ff0000", "#00ff00"].map((background) =>
        sharp({ create: { width: 4, height: 3, channels: 3, background } })
          .png()
          .toBuffer(),
      ),
    );
    const animated = await sharp(frames, { join: { animated: true } })
      .webp()
      .toBuffer();
    const row = { mime: "image/webp", width: 4, height: 3, bytes: new Uint8Array(animated) };
    await addAsset("Frames", row);
    const gone: OriginalsStore = {
      put: () => Promise.resolve(),
      get: () => Promise.resolve(undefined),
    };
    // With no variants store, HEAD makes the picture itself.
    const making = createMediaHandler({ db, imageKey: KEY, originals });
    const missing = createMediaHandler({ db, imageKey: KEY, originals: gone });
    const cases: [MediaHandler, string, number, string | null][] = [
      [making, "P1/a.jpg?width=64", 200, null],
      [handler(), "Frames/a.jpg?width=64", 200, null],
      [handler(), "None/a.jpg", 404, "application/json"],
      [handler(), "Text/a.jpg?width=64", 500, "application/json"],
      [missing, "P1/a.jpg", 503, "application/json"],
    ];
    for (const [answer, path, status, refused] of cases) {
      const whole = await ask(answer, path);
      const head = await ask(answer, path, { method: "HEAD" });
      expect([path, whole.status, head.status]).toStrictEqual([path, status, status]);
      expect(Object.fromEntries(head.headers)).toStrictEqual(Object.fromEntries(whole.headers));
      expect([path, (await bytesOf(head)).byteLength]).toStrictEqual([path, 0]);
      if (refused) {
        expect(Object.fromEntries(whole.headers)).toStrictEqual({
          "cache-control": "no-store",
          "content-type": refused,
          "x-content-type-options": "nosniff",
        });
      }
    }
  });
});
