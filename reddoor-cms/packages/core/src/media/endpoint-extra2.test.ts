import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, expect, test } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { type Db, openDb } from "../db/open.ts";
import { createMediaHandler, type MediaHandlerOptions } from "./handler.ts";
import { planPicture } from "./picture.ts";
import { directoryStore, type OriginalsStore } from "./store.ts";

test("both sides of a shaped cut are the rounded sides of the largest part of that shape", () => {
  let checked = 0;
  for (let width = 1; width <= 1500; width += 7) {
    for (let height = 1; height <= 1500; height += 41) {
      for (const [askedWidth, askedHeight] of [
        [640, 360],
        [640, 640],
        [64, 114],
        [1920, 48],
      ] as const) {
        const { cut, ...size } = planPicture(
          { width, height },
          {
            width: askedWidth,
            height: askedHeight,
            quality: 75,
            rect: undefined,
            focal: undefined,
          },
          "webp",
        );
        // Cross-multiplied: a cut side is within half a pixel of the exact one, or is the whole side.
        const wide = width * size.height >= height * size.width;
        const off = wide
          ? cut.width * size.height - height * size.width
          : cut.height * size.width - width * size.height;
        expect(wide ? cut.height : cut.width).toBe(wide ? height : width);
        expect(Math.abs(off) * 2).toBeLessThanOrEqual(wide ? size.height : size.width);
        checked++;
      }
    }
  }
  expect(checked).toBeGreaterThan(30_000);
});

let dir: string;
let db: Db;
let originals: OriginalsStore;
let errors: unknown[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "media-06y-"));
  db = openDb({ url: `file:${join(dir, "cms.db")}` });
  await migrate(db, migrations);
  originals = directoryStore(join(dir, "originals-store"));
  errors = [];
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

const ask = (path: string, overrides: Partial<MediaHandlerOptions> = {}): Promise<Response> =>
  createMediaHandler({
    db,
    imageKey: "test-image-key-0123456789abcdefghij",
    originals,
    onError: (error) => {
      errors.push(error);
    },
    ...overrides,
  })(new Request(`https://media.example/cms/media/${path}`));

async function picture(width: number, height: number): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp({ create: { width, height, channels: 3, background: "#ff0000" } })
      .png()
      .toBuffer(),
  );
}

async function addAsset(id: string, width: number, height: number, bytes: Uint8Array) {
  const key = `originals/${id.toLowerCase()}`;
  await originals.put(key, bytes);
  await db.kysely
    .insertInto("assets")
    .values({
      id,
      filename: "a.png",
      mime: "image/png",
      size: bytes.byteLength,
      width,
      height,
      sha256: "0".repeat(64),
      alt: null,
      credit: null,
      store_key: key,
      replaced_by: null,
      created_by: "tester",
      created_at: "2026-12-24T00:00:00.000Z",
      hidden_at: null,
    })
    .execute();
}

test.each([
  [-1, 50],
  [100, -1],
  [-1, -1],
  [0.5, 50],
  [100, 0.5],
])("a row that says %d by %d is sent as its original", async (width, height) => {
  const bytes = await picture(100, 50);
  await addAsset("Odd", width, height, bytes);
  const response = await ask("Odd/a.png?width=64");
  expect(response.status).toBe(200);
  expect(new Uint8Array(await response.arrayBuffer())).toStrictEqual(bytes);
  expect(errors).toStrictEqual([]);
});

test.each([
  [1000, 1, 64, 1],
  [1, 500, 1, 500],
])(
  "a picture of %d by %d is still made, %d by %d",
  async (width, height, madeWidth, madeHeight) => {
    await addAsset("Line", width, height, await picture(width, height));
    const response = await ask("Line/a.png?width=64");
    expect([response.status, response.headers.get("vary")]).toStrictEqual([200, "Accept"]);
    const meta = await sharp(await response.arrayBuffer()).metadata();
    expect([meta.width, meta.height]).toStrictEqual([madeWidth, madeHeight]);
  },
);

test("onError gives a thenable that is no Promise and rejects: 503, nothing left unhandled", async () => {
  const unhandled: unknown[] = [];
  const listen = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", listen);
  try {
    const response = await ask("None/a.png", {
      db: { ...db, kysely: undefined as unknown as Db["kysely"] },
      onError: () => {
        const down = Promise.reject(new Error("log down"));
        return { then: down.then.bind(down) };
      },
    });
    expect(response.status).toBe(503);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(unhandled).toStrictEqual([]);
  } finally {
    process.off("unhandledRejection", listen);
  }
});

test("a tall signed crop asked with its own height keeps to the longest side", () => {
  const plan = planPicture(
    { width: 1200, height: 40_000 },
    {
      width: 640,
      height: 21_333,
      quality: 75,
      rect: { x: 0, y: 0, width: 1200, height: 40_000 },
      focal: undefined,
    },
    "webp",
  );
  expect([plan.width, plan.height]).toStrictEqual([491, 16_383]);
  // 40,000 by 491 / 16,383 is 1,198.8.
  expect(plan.cut).toStrictEqual({ left: 1, top: 0, width: 1199, height: 40_000 });
});
