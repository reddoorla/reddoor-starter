import sharp from "sharp";
import { describe, expect, test } from "vitest";
import type { PictureRequest, Rect } from "./params.ts";
import { makePicture, type PictureFormat, type PicturePlan, planPicture } from "./picture.ts";
import { WIDTHS } from "./params.ts";

const rectOf = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});

function request(overrides: Partial<PictureRequest>): PictureRequest {
  return {
    width: 640,
    height: undefined,
    quality: 75,
    rect: undefined,
    focal: undefined,
    ...overrides,
  };
}

describe("planPicture (G1)", () => {
  const rows: [
    [number, number],
    number | undefined,
    Rect | undefined,
    [number, number] | undefined,
    [number, number],
    [number, number, number, number],
    string,
  ][] = [
    [[1600, 1200], undefined, undefined, undefined, [640, 480], [0, 0, 1600, 1200], ""],
    [[300, 200], undefined, undefined, undefined, [300, 200], [0, 0, 300, 200], ""],
    [[1, 1], 360, undefined, undefined, [1, 1], [0, 0, 1, 1], ""],
    [[2000, 1000], 640, undefined, undefined, [640, 640], [500, 0, 1000, 1000], "&fit=crop"],
    [[1000, 2000], 640, undefined, undefined, [640, 640], [0, 500, 1000, 1000], "&fit=crop"],
    [[300, 200], 640, undefined, undefined, [200, 200], [50, 0, 200, 200], "&fit=crop"],
    [[2000, 600], 1138, undefined, undefined, [337, 600], [832, 0, 337, 600], "&fit=crop"],
    [[1600, 900], 360, undefined, [0, 0], [640, 360], [0, 0, 1600, 900], ""],
    [
      [1200, 728],
      undefined,
      rectOf(0, 49, 1200, 630),
      undefined,
      [640, 336],
      [0, 49, 1200, 630],
      "&rect=0,49,1200,630",
    ],
    [
      [1200, 728],
      undefined,
      rectOf(10, 20, 100, 50),
      undefined,
      [100, 50],
      [10, 20, 100, 50],
      "&rect=10,20,100,50",
    ],
    [
      [1000, 800],
      undefined,
      rectOf(900, 700, 500, 400),
      undefined,
      [100, 100],
      [900, 700, 100, 100],
      "&rect=900,700,500,400",
    ],
    [
      [1000, 800],
      undefined,
      rectOf(999, 799, 5, 5),
      undefined,
      [1, 1],
      [999, 799, 1, 1],
      "&rect=999,799,5,5",
    ],
    [[1000, 800], undefined, rectOf(1000, 0, 5, 5), undefined, [640, 512], [0, 0, 1000, 800], ""],
    [[1000, 800], undefined, rectOf(0, 800, 5, 5), undefined, [640, 512], [0, 0, 1000, 800], ""],
    [
      [2000, 1000],
      640,
      rectOf(100, 200, 800, 400),
      undefined,
      [400, 400],
      [300, 200, 400, 400],
      "&fit=crop&rect=100,200,800,400",
    ],
    [
      [2000, 1000],
      640,
      undefined,
      [0.4, 0.9],
      [640, 640],
      [300, 0, 1000, 1000],
      "&fit=crop&fp-x=0.4&fp-y=0.9",
    ],
    [
      [1000, 2000],
      640,
      undefined,
      [0.9, 0.6],
      [640, 640],
      [0, 700, 1000, 1000],
      "&fit=crop&fp-x=0.9&fp-y=0.6",
    ],
    [
      [2000, 1000],
      640,
      undefined,
      [0, 0],
      [640, 640],
      [0, 0, 1000, 1000],
      "&fit=crop&fp-x=0&fp-y=0",
    ],
    [
      [2000, 1000],
      640,
      undefined,
      [1, 1],
      [640, 640],
      [1000, 0, 1000, 1000],
      "&fit=crop&fp-x=1&fp-y=1",
    ],
    [
      [2000, 1000],
      640,
      rectOf(100, 200, 800, 400),
      [0.75, 0],
      [400, 400],
      [500, 200, 400, 400],
      "&fit=crop&rect=100,200,800,400&fp-x=0.75&fp-y=0",
    ],
    [[2000, 1000], undefined, undefined, [0, 0], [640, 320], [0, 0, 2000, 1000], ""],
  ];

  test.each(rows)(
    "source %j, height %s, rect %j, focal %j gives size %j and cut %j",
    (source, height, rect, focal, size, cut, tail) => {
      const plan = planPicture(
        { width: source[0], height: source[1] },
        request({
          height,
          rect,
          focal: focal === undefined ? undefined : { x: focal[0], y: focal[1] },
        }),
        "webp",
      );
      expect([plan.width, plan.height]).toStrictEqual(size);
      expect([plan.cut.left, plan.cut.top, plan.cut.width, plan.cut.height]).toStrictEqual(cut);
      expect(plan.variant).toBe(`width=${size[0]}&height=${size[1]}&fm=webp&q=75${tail}`);
      expect(plan.signed).toBe(/&(rect|fp-x)=/.test(tail));
      expect(plan.format).toBe("webp");
    },
  );
});

describe("the limits (G2)", () => {
  const rows: [PictureFormat, [number, number], [number, number], PictureFormat][] = [
    ["avif", [3840, 2160], [3840, 2160], "avif"],
    ["avif", [3840, 2161], [3840, 2161], "webp"],
    ["avif", [100, 16383], [100, 16383], "avif"],
    ["avif", [100, 32766], [50, 16383], "avif"],
    ["webp", [5000, 7000], [3840, 5376], "webp"],
    ["webp", [4000, 10000], [3098, 7746], "webp"],
    ["jpeg", [4000, 10000], [3098, 7746], "jpeg"],
    ["webp", [1, 50_000_000], [1, 16383], "webp"],
    ["png", [3840, 2160], [2951, 1660], "png"],
    ["png", [2000, 2450], [2000, 2450], "png"],
    ["png", [2000, 2451], [2000, 2450], "png"],
  ];

  test.each(rows)("asked %s for a %j source gives %j as %s", (asked, source, size, format) => {
    const plan = planPicture(
      { width: source[0], height: source[1] },
      request({ width: 3840 }),
      asked,
    );
    expect([plan.width, plan.height]).toStrictEqual(size);
    expect(plan.format).toBe(format);
    expect([plan.cut.left, plan.cut.top, plan.cut.width, plan.cut.height]).toStrictEqual([
      0,
      0,
      source[0],
      source[1],
    ]);
    expect(plan.variant.startsWith(`width=${size[0]}&height=${size[1]}&fm=${format}&q=75`)).toBe(
      true,
    );
  });

  test("20,000 random sources, requests and formats keep every rule", () => {
    let seed = 7_123_456;
    const random = (): number => {
      seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
      return seed / 0x1_0000_0000;
    };
    const between = (low: number, high: number): number =>
      low + Math.floor(random() * (high - low + 1));
    const formats: PictureFormat[] = ["avif", "webp", "jpeg", "png"];
    const limits: Record<PictureFormat, number> = {
      avif: 8_294_400,
      webp: 24_000_000,
      jpeg: 24_000_000,
      png: 4_900_000,
    };
    let bySide = 0;
    let byPixels = 0;
    for (let index = 0; index < 20_000; index++) {
      // One in ten is a strip taller than the longest side a format takes.
      const strip = random() < 0.1;
      const sourceWidth = random() < 0.3 ? between(1, 20) : between(1, strip ? 1200 : 9000);
      const sourceHeight = strip
        ? between(16_384, 40_000)
        : random() < 0.3
          ? between(1, 20)
          : between(1, 9000);
      const rect =
        random() < 0.5
          ? undefined
          : rectOf(
              between(0, Math.round(sourceWidth * 1.1)),
              between(0, Math.round(sourceHeight * 1.1)),
              between(1, 9000),
              between(1, 40_000),
            );
      const focal = random() < 0.5 ? undefined : { x: between(0, 10) / 10, y: between(0, 10) / 10 };
      const inside = rect !== undefined && rect.x < sourceWidth && rect.y < sourceHeight;
      const area = inside
        ? rectOf(
            rect.x,
            rect.y,
            Math.min(rect.width, sourceWidth - rect.x),
            Math.min(rect.height, sourceHeight - rect.y),
          )
        : rectOf(0, 0, sourceWidth, sourceHeight);
      const asked =
        random() < 0.5 ? (WIDTHS[between(0, WIDTHS.length - 1)] ?? 3840) : between(1, 4000);
      const height = random() < 0.5 ? undefined : between(1, 9000);
      const format = formats[between(0, 3)] ?? "webp";
      const quality = random() < 0.5 ? 60 : 75;
      const plan = planPicture(
        { width: sourceWidth, height: sourceHeight },
        request({ width: asked, height, quality, rect, focal }),
        format,
      );
      const { width, height: planHeight, cut } = plan;
      for (const value of [width, planHeight, cut.left, cut.top, cut.width, cut.height]) {
        expect(Number.isInteger(value)).toBe(true);
      }
      expect(width).toBeGreaterThanOrEqual(1);
      expect(planHeight).toBeGreaterThanOrEqual(1);
      expect(width).toBeLessThanOrEqual(Math.min(area.width, asked));
      expect(planHeight).toBeLessThanOrEqual(area.height);
      expect(Math.max(width, planHeight)).toBeLessThanOrEqual(16_383);
      expect(cut.left).toBeGreaterThanOrEqual(area.x);
      expect(cut.top).toBeGreaterThanOrEqual(area.y);
      expect(cut.left + cut.width).toBeLessThanOrEqual(area.x + area.width);
      expect(cut.top + cut.height).toBeLessThanOrEqual(area.y + area.height);
      expect(cut.width).toBeGreaterThanOrEqual(1);
      expect(cut.height).toBeGreaterThanOrEqual(1);

      // The largest part of the final shape: it reaches both edges of the area on one side.
      expect(cut.width === area.width || cut.height === area.height).toBe(true);
      // And it has the shape of the size, to the nearest pixel (each side as large as it can be).
      const wide = Math.min(area.width, (area.height * width) / planHeight);
      const high = Math.min(area.height, (area.width * planHeight) / width);
      const uncut = cut.width === area.width && cut.height === area.height;
      if (!uncut) {
        expect(Math.abs(cut.width - wide)).toBeLessThanOrEqual(0.5 + 1e-6);
        expect(Math.abs(cut.height - high)).toBeLessThanOrEqual(0.5 + 1e-6);
      }
      if (height === undefined) {
        expect([cut.width, cut.height]).toStrictEqual([area.width, area.height]);
      } else if (focal) {
        const [x, y] = [area.x + focal.x * area.width, area.y + focal.y * area.height];
        expect(x).toBeGreaterThanOrEqual(cut.left - 1);
        expect(x).toBeLessThanOrEqual(cut.left + cut.width + 1);
        expect(y).toBeGreaterThanOrEqual(cut.top - 1);
        expect(y).toBeLessThanOrEqual(cut.top + cut.height + 1);
      }
      if (inside) expect(plan.signed).toBe(true);
      if (!inside && !focal) expect(plan.signed).toBe(false);

      // Within 1% of the limit when the limit was the thing that made it smaller.
      const ratio = height === undefined ? area.width / area.height : asked / height;
      const wanted = Math.min(asked, area.width, area.height * ratio);
      const wantedHeight = wanted / ratio;
      const sidesFit = wanted <= 16_383 && wantedHeight <= 16_383;
      const pixelsWanted = wanted * wantedHeight;
      const afterConversion = format === "avif" && pixelsWanted > limits.avif ? "webp" : format;
      if (!sidesFit) {
        bySide++;
        if (width * planHeight < limits[plan.format] * 0.98) {
          expect(Math.max(width, planHeight)).toBe(16_383);
        }
      }
      if (sidesFit && pixelsWanted > limits[afterConversion]) {
        byPixels++;
        expect(width * planHeight).toBeGreaterThanOrEqual(limits[plan.format] * 0.99);
      }
      // The limit holds before both sides are rounded.
      expect((width - 0.5) * (planHeight - 0.5)).toBeLessThanOrEqual(limits[plan.format]);
    }
    expect(bySide).toBeGreaterThan(100);
    expect(byPixels).toBeGreaterThan(100);
  }, 120_000);
});

describe("one variant is one picture", () => {
  test.each(
    (["avif", "webp", "jpeg", "png"] as const).flatMap((format) =>
      ([75, 60] as const).map((quality) => [format, quality] as const),
    ),
  )("a 2000 by 30 strip at 640 by 10, %s at %i, whole and cropped, is two", (format, quality) => {
    const strip = { width: 2000, height: 30 };
    const rect = rectOf(0, 0, 2000, 30);
    const base = { format, quality, width: 640, height: 10, signed: true };
    const size = `width=640&height=10&fm=${format}&q=${quality}`;
    expect(planPicture(strip, request({ rect, quality }), format)).toStrictEqual({
      ...base,
      cut: { left: 0, top: 0, width: 2000, height: 30 },
      variant: `${size}&rect=0,0,2000,30`,
    });
    expect(planPicture(strip, request({ rect, quality, height: 10 }), format)).toStrictEqual({
      ...base,
      cut: { left: 40, top: 0, width: 1920, height: 30 },
      variant: `${size}&fit=crop&rect=0,0,2000,30`,
    });
  });

  test("over 3,000 random areas, every width, shape and focal point: equal variants, equal cuts", () => {
    let seed = 20_261_226;
    const random = (): number => {
      seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
      return seed / 0x1_0000_0000;
    };
    const shapes = [undefined, 9 / 16, 2 / 3, 3 / 4, 1, 4 / 3, 16 / 9, 1 / 60, 60];
    let collisions = 0;
    for (let index = 0; index < 3000; index++) {
      const long = 1 + Math.floor(random() * 4000);
      const thin = 1 + Math.floor(random() * 40);
      const source = random() < 0.5 ? { width: long, height: thin } : { width: thin, height: long };
      const area = rectOf(0, 0, source.width, source.height);
      const seen = new Map<string, string>();
      const sizes = new Map<string, string>();
      for (const width of [64, 128, 640, 3840]) {
        for (const shape of [...shapes, source.height / source.width]) {
          const height = shape === undefined ? undefined : Math.max(1, Math.round(width * shape));
          for (const focal of [undefined, { x: 0, y: 1 }]) {
            const plan = planPicture(source, request({ width, height, rect: area, focal }), "png");
            const cut = JSON.stringify(plan.cut);
            const before = seen.get(plan.variant);
            if (before !== undefined && before !== cut) {
              expect({ source, width, height, focal, variant: plan.variant, cut }).toBe(before);
            }
            // The case this is for: one size, and another cut under the name without its crop.
            const size = plan.variant.replace("&fit=crop", "");
            if ((sizes.get(size) ?? cut) !== cut) collisions++;
            sizes.set(size, cut);
            seen.set(plan.variant, cut);
          }
        }
      }
    }
    expect(collisions).toBeGreaterThan(1000);
  }, 60_000);
});

describe("making a picture (G3)", () => {
  // A 1000 by 800 gradient: red follows x, green follows y.
  async function gradient(): Promise<Uint8Array> {
    const raw = Buffer.alloc(1000 * 800 * 3);
    for (let y = 0; y < 800; y++) {
      for (let x = 0; x < 1000; x++) {
        const offset = (y * 1000 + x) * 3;
        raw[offset] = Math.round((x * 255) / 999);
        raw[offset + 1] = Math.round((y * 255) / 799);
      }
    }
    return new Uint8Array(
      await sharp(raw, { raw: { width: 1000, height: 800, channels: 3 } })
        .png()
        .toBuffer(),
    );
  }

  async function pixel(bytes: Uint8Array, x: number, y: number): Promise<[number, number, number]> {
    const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    const offset = (y * info.width + x) * info.channels;
    return [data[offset] ?? 0, data[offset + 1] ?? 0, data[offset + 2] ?? 0];
  }

  test.each<PictureFormat>(["avif", "webp", "jpeg", "png"])(
    "a %s picture of a crop with a focal point has the right size and pixels",
    async (format) => {
      const source = await gradient();
      const plan = planPicture(
        { width: 1000, height: 800 },
        request({
          width: 128,
          height: 128,
          rect: rectOf(200, 100, 600, 400),
          focal: { x: 1, y: 0.5 },
        }),
        format,
      );
      const made = await makePicture(source, plan);
      expect(made).toBeDefined();
      const bytes = made as Uint8Array;
      const meta = await sharp(bytes).metadata();
      expect([meta.width, meta.height]).toStrictEqual([128, 128]);
      if (format === "avif") expect(meta.compression).toBe("av1");
      else expect(meta.format).toBe(format === "jpeg" ? "jpeg" : format);
      const checks: [[number, number], [number, number]][] = [
        [
          [2, 2],
          [408, 108],
        ],
        [
          [125, 2],
          [792, 108],
        ],
        [
          [2, 125],
          [408, 492],
        ],
        [
          [125, 125],
          [792, 492],
        ],
      ];
      for (const [[x, y], [sx, sy]] of checks) {
        const [r, g] = await pixel(bytes, x, y);
        const [er, eg] = await pixel(source, sx, sy);
        expect(Math.abs(r - er)).toBeLessThanOrEqual(8);
        expect(Math.abs(g - eg)).toBeLessThanOrEqual(8);
      }
    },
    60_000,
  );

  test("on 200 by 200 Gaussian noise, quality 60 is under 0.9 of quality 75 in AVIF, WebP and JPEG", async () => {
    // Seeded Gaussian noise (mean 128, sigma 60), so that the sizes do not change between runs.
    let seed = 42;
    const uniform = (): number => {
      seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
      return (seed + 1) / 0x1_0000_0001;
    };
    const raw = Buffer.alloc(200 * 200 * 3);
    for (let index = 0; index < raw.length; index++) {
      const gauss = Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
      raw[index] = Math.min(255, Math.max(0, Math.round(128 + 60 * gauss)));
    }
    const source = new Uint8Array(
      await sharp(raw, { raw: { width: 200, height: 200, channels: 3 } })
        .png()
        .toBuffer(),
    );
    for (const format of ["avif", "webp", "jpeg"] as const) {
      const high = await makePicture(
        source,
        planPicture({ width: 200, height: 200 }, request({ width: 200, quality: 75 }), format),
      );
      const low = await makePicture(
        source,
        planPicture({ width: 200, height: 200 }, request({ width: 200, quality: 60 }), format),
      );
      expect((low as Uint8Array).byteLength).toBeLessThan(0.9 * (high as Uint8Array).byteLength);
    }
  }, 60_000);

  test("a clear 20 by 20 PNG stays clear in AVIF, WebP and PNG", async () => {
    // Clear is transparent: these three formats carry an alpha channel, and JPEG does not.
    const source = new Uint8Array(
      await sharp({
        create: {
          width: 20,
          height: 20,
          channels: 4,
          background: { r: 255, g: 0, b: 0, alpha: 0 },
        },
      })
        .png()
        .toBuffer(),
    );
    for (const format of ["avif", "webp", "png"] as const) {
      const made = await makePicture(
        source,
        planPicture({ width: 20, height: 20 }, request({ width: 20 }), format),
      );
      const { data, info } = await sharp(made as Uint8Array)
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect(info.channels).toBe(4);
      for (let index = 3; index < data.length; index += 4) expect(data[index]).toBe(0);
    }
  });

  test("a WebP of two frames gives undefined", async () => {
    const first = await sharp({
      create: { width: 4, height: 3, channels: 3, background: "#ff0000" },
    })
      .png()
      .toBuffer();
    const second = await sharp({
      create: { width: 4, height: 3, channels: 3, background: "#0000ff" },
    })
      .png()
      .toBuffer();
    const animated = await sharp([first, second], { join: { animated: true } })
      .webp()
      .toBuffer();
    expect((await sharp(animated, { animated: true }).metadata()).pages).toBe(2);
    const plan = planPicture({ width: 4, height: 3 }, request({ width: 4 }), "webp");
    expect(await makePicture(new Uint8Array(animated), plan)).toBeUndefined();
  });

  test("the rejections: no bytes, text, a cut outside, and a picture over the pixel limit", async () => {
    const plan: PicturePlan = {
      format: "jpeg",
      quality: 75,
      width: 64,
      height: 64,
      cut: { left: 0, top: 0, width: 1000, height: 800 },
      signed: false,
      variant: "x",
    };
    const source = await gradient();
    await expect(makePicture(new Uint8Array(0), plan)).rejects.toThrow();
    await expect(makePicture(new TextEncoder().encode("hello"), plan)).rejects.toThrow();
    await expect(
      makePicture(source, { ...plan, cut: { left: 0, top: 0, width: 2000, height: 2000 } }),
    ).rejects.toThrow(/extract/);
    const flat = new Uint8Array(
      await sharp({ create: { width: 10_001, height: 5000, channels: 3, background: "#000000" } })
        .png()
        .toBuffer(),
    );
    await expect(
      makePicture(flat, {
        ...plan,
        width: 10,
        height: 5,
        cut: { left: 0, top: 0, width: 10_001, height: 5000 },
      }),
    ).rejects.toThrow(/pixel limit/);
  }, 60_000);

  test("an AVIF of 3840 by 2160 from noise is made in under 30 seconds", async () => {
    const noise = new Uint8Array(
      await sharp({
        create: {
          width: 3840,
          height: 2160,
          channels: 3,
          background: "#808080",
          noise: { type: "gaussian", mean: 128, sigma: 60 },
        },
      })
        .jpeg()
        .toBuffer(),
    );
    const plan = planPicture({ width: 3840, height: 2160 }, request({ width: 3840 }), "avif");
    const started = Date.now();
    const made = await makePicture(noise, plan);
    expect(made).toBeDefined();
    expect(Date.now() - started).toBeLessThan(30_000);
  }, 60_000);
});
