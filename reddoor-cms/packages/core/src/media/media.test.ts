import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import type * as FsPromises from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp, { type Sharp } from "sharp";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  type CleanErrorCode,
  type CleanResult,
  cleanOriginal,
  MAX_ORIGINAL_BYTES,
  MAX_ORIGINAL_PIXELS,
  sniffMime,
} from "./clean.ts";
import { directoryStore } from "./store.ts";

// link() fails on demand, so a test can show what put leaves behind.
const failLink = vi.hoisted(() => ({ on: false }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>();
  return {
    ...actual,
    link: (from: string, to: string) =>
      failLink.on ? Promise.reject(new Error("disk")) : actual.link(from, to),
  };
});

const enc = new TextEncoder();
const bytesOf = (text: string): Uint8Array => enc.encode(text);

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "media-04a-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function block(width: number, height: number, background: string): Sharp {
  return sharp({ create: { width, height, channels: 3, background } });
}

async function twoFrames(format: "gif" | "webp"): Promise<Uint8Array> {
  const first = await block(4, 3, "#ff0000").png().toBuffer();
  const second = await block(4, 3, "#0000ff").png().toBuffer();
  const frames = [first, second] as unknown as Buffer;
  const made = sharp(frames, { join: { animated: true } });
  return format === "gif" ? made.gif().toBuffer() : made.webp().toBuffer();
}

function codeOf(result: CleanResult): CleanErrorCode | undefined {
  return result.ok ? undefined : result.code;
}

async function messageOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the call to be refused");
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function svg(text: string): Uint8Array {
  return bytesOf(text);
}

describe("store keys", () => {
  const refused = [
    "../outside",
    "/outside",
    "a/../../outside",
    "a//b",
    "",
    "a/",
    "A",
    "a.b",
    "a\\b",
    "a\u0000",
    "a\n",
    "a".repeat(201),
  ];
  const accepted = [
    "a",
    "a-b/c/0",
    `originals/${"0123456789abcdef".repeat(4)}`,
    `${"a".repeat(100)}/${"b".repeat(99)}`,
  ];

  test("refuses unsafe keys in put and get, and never throws before returning", async () => {
    const root = join(dir, "originals");
    await mkdir(root);
    await writeFile(join(dir, "outside"), "kept");
    const store = directoryStore(root);
    for (const key of refused) {
      const putting = store.put(key, bytesOf("x"));
      const getting = store.get(key);
      expect(putting).toBeInstanceOf(Promise);
      expect(getting).toBeInstanceOf(Promise);
      expect(await messageOf(putting)).toBe("Not a store key.");
      expect(await messageOf(getting)).toBe("Not a store key.");
    }
    expect(await readFile(join(dir, "outside"), "utf8")).toBe("kept");
    expect((await readdir(dir)).sort()).toEqual(["originals", "outside"]);
  });

  test.each(accepted)("accepts key %s: put, then get gives the same bytes", async (key) => {
    const store = directoryStore(join(dir, "originals"));
    await store.put(key, bytesOf("same"));
    expect(await store.get(key)).toEqual(bytesOf("same"));
  });
});

describe("store content", () => {
  test("keeps one content per key and leaves no temporary file", async () => {
    const root = join(dir, "originals");
    const store = directoryStore(root);
    await store.put("k", bytesOf("first"));
    await store.put("k", bytesOf("first"));
    const other = await messageOf(store.put("k", bytesOf("second")));
    expect(other).toContain("already holds other bytes");
    expect(await store.get("k")).toEqual(bytesOf("first"));
    expect(await store.get("missing")).toBeUndefined();
    expect(await readdir(root)).toEqual(["k"]);
  });
});

describe("each type accepted", () => {
  type Row = {
    name: string;
    input: () => Promise<Uint8Array>;
    mime: string;
    width: number | null;
    height: number | null;
    byteForByte?: boolean;
    format?: string;
    pages?: number;
  };
  const rows: Row[] = [
    {
      name: "JPEG",
      input: () => block(6, 4, "#ff0000").jpeg().toBuffer(),
      mime: "image/jpeg",
      width: 6,
      height: 4,
      format: "jpeg",
    },
    {
      name: "PNG",
      input: () => block(5, 3, "#00ff00").png().toBuffer(),
      mime: "image/png",
      width: 5,
      height: 3,
      format: "png",
    },
    {
      name: "WebP",
      input: () => block(7, 2, "#0000ff").webp().toBuffer(),
      mime: "image/webp",
      width: 7,
      height: 2,
      format: "webp",
    },
    {
      name: "AVIF",
      input: () => block(8, 8, "#00ff00").avif().toBuffer(),
      mime: "image/avif",
      width: 8,
      height: 8,
      format: "heif",
    },
    {
      name: "two-frame GIF",
      input: () => twoFrames("gif"),
      mime: "image/gif",
      width: 4,
      height: 3,
      format: "gif",
      pages: 2,
    },
    {
      name: "two-frame WebP",
      input: () => twoFrames("webp"),
      mime: "image/webp",
      width: 4,
      height: 3,
      format: "webp",
      pages: 2,
    },
    {
      name: "PDF",
      input: async () => bytesOf("%PDF-1.7\n%%EOF"),
      mime: "application/pdf",
      width: null,
      height: null,
      byteForByte: true,
    },
    {
      name: "bare PDF prefix",
      input: async () => bytesOf("%PDF-"),
      mime: "application/pdf",
      width: null,
      height: null,
      byteForByte: true,
    },
    {
      name: "SVG with px width",
      input: async () => svg('<svg width="12px" height="7"/>'),
      mime: "image/svg+xml",
      width: 12,
      height: 7,
      byteForByte: true,
    },
    {
      name: "SVG viewBox rounded",
      input: async () => svg('<svg viewBox="0 0 384.83 63.71"/>'),
      mime: "image/svg+xml",
      width: 385,
      height: 64,
      byteForByte: true,
    },
    {
      name: "SVG viewBox when width is a percentage",
      input: async () => svg('<svg width="10" height="100%" viewBox="0 0 30 20"/>'),
      mime: "image/svg+xml",
      width: 30,
      height: 20,
      byteForByte: true,
    },
    {
      name: "SVG viewBox when width is in em",
      input: async () => svg('<svg width="2em" height="1em" viewBox="0 0 24 24"/>'),
      mime: "image/svg+xml",
      width: 24,
      height: 24,
      byteForByte: true,
    },
    {
      name: "SVG with stroke-width and percentages",
      input: async () => svg('<svg stroke-width="3" width="100%" height="100%"/>'),
      mime: "image/svg+xml",
      width: null,
      height: null,
      byteForByte: true,
    },
    {
      name: "SVG with no size",
      input: async () => svg("<svg/>"),
      mime: "image/svg+xml",
      width: null,
      height: null,
      byteForByte: true,
    },
    {
      name: "SVG with width only",
      input: async () => svg('<svg width="10"/>'),
      mime: "image/svg+xml",
      width: null,
      height: null,
      byteForByte: true,
    },
    {
      name: "SVG with attributes on new lines",
      input: async () => svg('<svg\nwidth="3"\nheight="4"/>'),
      mime: "image/svg+xml",
      width: 3,
      height: 4,
      byteForByte: true,
    },
    {
      name: "SVG after BOM, prolog, comment and plain doctype",
      input: async () =>
        new Uint8Array([
          0xef,
          0xbb,
          0xbf,
          ...bytesOf(
            '<?xml version="1.0"?>\n<!-- a -->\n<!DOCTYPE svg>\n<svg width="4" height="5"/>',
          ),
        ]),
      mime: "image/svg+xml",
      width: 4,
      height: 5,
      byteForByte: true,
    },
  ];

  test.each(rows)("$name is accepted with the right type, size and hash", async (row) => {
    const input = await row.input();
    expect(sniffMime(input)).toBe(row.mime);
    const result = await cleanOriginal(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { original } = result;
    expect(sniffMime(original.bytes)).toBe(row.mime);
    expect(original.mime).toBe(row.mime);
    expect(original.width).toBe(row.width);
    expect(original.height).toBe(row.height);
    expect(original.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(original.sha256).toBe(sha256Hex(original.bytes));
    if (row.byteForByte) {
      expect(original.bytes).toEqual(input);
    } else {
      const meta = await sharp(original.bytes, { animated: true }).metadata();
      expect(meta.format).toBe(row.format);
      if (row.pages !== undefined) expect(meta.pages).toBe(row.pages);
    }
  });
});

describe("refused", () => {
  const signatureMinusLast: [string, Uint8Array][] = [
    ["JPEG", new Uint8Array([0xff, 0xd8])],
    ["PNG", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a])],
    ["GIF", bytesOf("GIF87")],
    ["WebP", bytesOf("RIFF\0\0\0\0WEB")],
    ["AVIF", bytesOf("\0\0\0\0ftypavi")],
    ["PDF", bytesOf("%PDF")],
  ];
  const signatureWhole: [string, Uint8Array][] = [
    ["JPEG", new Uint8Array([0xff, 0xd8, 0xff])],
    ["PNG", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    ["GIF87a", bytesOf("GIF87a")],
    ["GIF89a", bytesOf("GIF89a")],
    ["WebP", bytesOf("RIFF\0\0\0\0WEBP")],
    ["AVIF", bytesOf("\0\0\0\0ftypavif")],
  ];
  const typeRows: [string, () => Uint8Array][] = [
    ["no bytes", () => new Uint8Array(0)],
    ["one space", () => bytesOf(" ")],
    ["a byte-order mark alone", () => new Uint8Array([0xef, 0xbb, 0xbf])],
    ["MZ", () => bytesOf("MZ")],
    ["bytes that are not UTF-8", () => new Uint8Array([0xc3, 0x28])],
    ["html wrapping svg", () => bytesOf("<html><svg/></html>")],
    ["svgx", () => bytesOf("<svgx/>")],
    ["sv", () => bytesOf("<sv")],
    ["comments without an end", () => bytesOf("<!--".repeat(1000))],
    ["processing instruction without end", () => bytesOf("<?xml <svg/>")],
    ["doctype without its end", () => bytesOf("<!DOCTYPE svg")],
    ["doctype with an internal subset", () => bytesOf('<!DOCTYPE svg [<!ENTITY a "b">]><svg/>')],
    ["HEIC brand", () => bytesOf("\0\0\0\x18ftypheic")],
    ["MP4 brand isom", () => bytesOf("\0\0\0\x18ftypisom")],
    ["MP4 brand mp42", () => bytesOf("\0\0\0\x18ftypmp42")],
    ["WebM", () => new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])],
    ["Rive", () => bytesOf("RIVE")],
    ["WebVTT", () => bytesOf("WEBVTT\n")],
    ["PPTX", () => new Uint8Array([0x50, 0x4b, 0x03, 0x04])],
  ];

  test.each(typeRows)("asset_type: %s", async (_name, make) => {
    const input = make();
    expect(sniffMime(input)).toBeUndefined();
    expect(codeOf(await cleanOriginal(input))).toBe("asset_type");
  });

  test.each(signatureMinusLast)(
    "asset_type: %s signature without its last byte",
    async (_n, input) => {
      expect(sniffMime(input)).toBeUndefined();
      expect(codeOf(await cleanOriginal(input))).toBe("asset_type");
    },
  );

  test.each(signatureWhole)("asset_unreadable: %s signature whole and alone", async (_n, input) => {
    expect(sniffMime(input)).toBeDefined();
    expect(codeOf(await cleanOriginal(input))).toBe("asset_unreadable");
  });

  test("asset_unreadable: a JPEG's first four bytes alone", async () => {
    expect(codeOf(await cleanOriginal(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])))).toBe(
      "asset_unreadable",
    );
  });

  test("asset_unreadable: half of a noisy JPEG", async () => {
    const whole = await sharp({
      create: {
        width: 200,
        height: 200,
        channels: 3,
        background: "#808080",
        noise: { type: "gaussian", mean: 128, sigma: 60 },
      },
    })
      .jpeg()
      .toBuffer();
    const half = whole.subarray(0, Math.floor(whole.length / 2));
    expect(codeOf(await cleanOriginal(half))).toBe("asset_unreadable");
  });

  test("asset_pixels: a flat PNG of 10001 by 5000", async () => {
    const big = await block(10001, 5000, "#000000").png().toBuffer();
    expect(codeOf(await cleanOriginal(big))).toBe("asset_pixels");
  });

  test("asset_size: PDF prefix padded past the limit, and zeros past the limit", async () => {
    const pdf = new Uint8Array(MAX_ORIGINAL_BYTES + 1);
    pdf.set(bytesOf("%PDF-"));
    expect(codeOf(await cleanOriginal(pdf))).toBe("asset_size");
    expect(codeOf(await cleanOriginal(new Uint8Array(MAX_ORIGINAL_BYTES + 1)))).toBe("asset_size");
  });

  test("accepted at the limits: a PDF of exactly the byte limit, and a flat PNG of 10000 by 5000", async () => {
    const pdf = new Uint8Array(MAX_ORIGINAL_BYTES);
    pdf.set(bytesOf("%PDF-"));
    const pdfResult = await cleanOriginal(pdf);
    expect(pdfResult.ok).toBe(true);
    const png = await block(10000, 5000, "#000000").png().toBuffer();
    const pngResult = await cleanOriginal(png);
    expect(pngResult.ok && pngResult.original.width).toBe(10000);
    expect(pngResult.ok && pngResult.original.height).toBe(5000);
  });

  test("an SVG marker found in the middle of text is not an SVG", async () => {
    expect(sniffMime(bytesOf("<html><svg/></html>"))).toBeUndefined();
  });
});

describe("upright and stripped", () => {
  test("auto-orients, drops EXIF and orientation, and hashes the output", async () => {
    const right = await block(20, 20, "#0000ff").png().toBuffer();
    const input = await sharp({
      create: { width: 40, height: 20, channels: 3, background: "#ff0000" },
    })
      .composite([{ input: right, left: 20, top: 0 }])
      .withExif({ IFD0: { Copyright: "SECRET-PLACE" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect(Buffer.from(input).includes("SECRET-PLACE")).toBe(true);
    expect((await sharp(input).metadata()).orientation).toBe(6);

    const result = await cleanOriginal(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { original } = result;
    expect(original.width).toBe(20);
    expect(original.height).toBe(40);
    expect(Buffer.from(original.bytes).includes("SECRET-PLACE")).toBe(false);
    expect((await sharp(original.bytes).metadata()).orientation).toBeUndefined();
    expect(original.sha256).toBe(sha256Hex(original.bytes));
    expect(original.sha256).not.toBe(sha256Hex(input));

    const pixel = async (x: number, y: number): Promise<number[]> => {
      const { data, info } = await sharp(original.bytes)
        .extract({ left: x, top: y, width: 1, height: 1 })
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect(info.channels).toBe(3);
      return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0];
    };
    const [topR, , topB] = await pixel(10, 5);
    const [bottomR, , bottomB] = await pixel(10, 35);
    expect(topR).toBeGreaterThan(200);
    expect(topB).toBeLessThan(60);
    expect(bottomB).toBeGreaterThan(200);
    expect(bottomR).toBeLessThan(60);
  });
});

describe("PNG is lossless", () => {
  test("four pixels of four colours come back unchanged", async () => {
    const raw = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 128, 128, 128]);
    const input = await sharp(raw, { raw: { width: 2, height: 2, channels: 3 } })
      .png()
      .toBuffer();
    const result = await cleanOriginal(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const back = await sharp(result.original.bytes).raw().toBuffer();
    expect(new Uint8Array(back)).toEqual(raw);
  });
});

async function errorOf(work: Promise<unknown>): Promise<Error> {
  try {
    await work;
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("expected the call to be refused");
}

function noisy(size: number): Sharp {
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 3,
      background: "#888888",
      noise: { type: "gaussian", mean: 128, sigma: 20 },
    },
  });
}

async function animatedGif(width: number, height: number, count: number): Promise<Uint8Array> {
  const frames = await Promise.all(
    Array.from({ length: count }, (_, index) =>
      block(width, height, index % 2 ? "#0000ff" : "#ff0000")
        .png()
        .toBuffer(),
    ),
  );
  const made = sharp(frames as unknown as Buffer, { join: { animated: true } });
  return new Uint8Array(await made.gif().toBuffer());
}

describe("limits and signatures in full", () => {
  test("the limits are 20 million bytes and 50 million pixels", () => {
    expect(MAX_ORIGINAL_BYTES).toBe(20_000_000);
    expect(MAX_ORIGINAL_PIXELS).toBe(50_000_000);
  });

  const signatures: [string, number[]][] = [
    ["JPEG", [0xff, 0xd8, 0xff]],
    ["PNG", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ["GIF87a", [...bytesOf("GIF87a")]],
    ["GIF89a", [...bytesOf("GIF89a")]],
    ["PDF", [...bytesOf("%PDF-")]],
  ];
  test.each(signatures)("%s is sniffed only when every byte of it is right", (_name, signature) => {
    expect(sniffMime(new Uint8Array(signature))).toBeDefined();
    signature.forEach((_value, index) => {
      const changed = [...signature];
      changed[index] = 0x01;
      expect(sniffMime(new Uint8Array(changed))).toBeUndefined();
    });
  });

  test("RIFF, the WEBP brand, the AVIF brands and the PDF prefix are each read where they sit", () => {
    expect(sniffMime(bytesOf("XXXX\0\0\0\0WEBP"))).toBeUndefined();
    expect(sniffMime(bytesOf("\0\0\0\0ftypavis"))).toBe("image/avif");
    expect(sniffMime(bytesOf("ftypavif\0\0\0\0"))).toBeUndefined();
    expect(sniffMime(bytesOf("<b>%PDF-1.7"))).toBeUndefined();
  });

  test("a GIF87a signature alone is unreadable, not a type failure", async () => {
    expect(codeOf(await cleanOriginal(bytesOf("GIF87a")))).toBe("asset_unreadable");
  });

  test.each([
    "<!DOCTYPE svg []><svg/>",
    "<!--<svg/>",
    "<!--><svg/>",
    "<?><svg/>",
    "<SVG/>",
    "abcd/",
  ])("%s is an asset_type", async (text) => {
    expect(codeOf(await cleanOriginal(bytesOf(text)))).toBe("asset_type");
  });

  test("an SVG whose bytes are not UTF-8 is an asset_type", async () => {
    const input = new Uint8Array([...bytesOf("<svg>"), 0xc3, 0x28, ...bytesOf("</svg>")]);
    expect(codeOf(await cleanOriginal(input))).toBe("asset_type");
  });

  test("a PNG with a bad checksum in its last chunk is unreadable; a stray JPEG byte is a type failure", async () => {
    const png = await block(50, 50, "#123456").png().toBuffer();
    const at = png.length - 13;
    png[at] = (png[at] ?? 0) ^ 0xff;
    expect(codeOf(await cleanOriginal(new Uint8Array(png)))).toBe("asset_unreadable");

    const jpeg = await block(50, 50, "#123456").jpeg().toBuffer();
    const stray = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0, 0, 0]), jpeg.subarray(2)]);
    expect(codeOf(await cleanOriginal(new Uint8Array(stray)))).toBe("asset_type");
  });

  test("a JPEG with extra bytes after its first segment is still accepted", async () => {
    const jpeg = await block(50, 50, "#123456").jpeg().toBuffer();
    const end = 4 + jpeg.readUInt16BE(4);
    const warned = Buffer.concat([
      jpeg.subarray(0, end),
      Buffer.from([0, 0, 0]),
      jpeg.subarray(end),
    ]);
    expect((await cleanOriginal(new Uint8Array(warned))).ok).toBe(true);
  });

  test("an animation whose frames are over the pixel limit is refused as asset_pixels", async () => {
    const input = await animatedGif(5000, 5001, 2);
    expect(codeOf(await cleanOriginal(input))).toBe("asset_pixels");
  }, 60_000);

  test("an animation under the pixel limit is accepted", async () => {
    const input = await animatedGif(4000, 2600, 4);
    expect((await cleanOriginal(input)).ok).toBe(true);
  }, 30_000);

  test("a cleaned image bigger than the byte limit is refused as asset_size", async () => {
    const tile = await sharp({
      create: {
        width: 1000,
        height: 1000,
        channels: 3,
        background: "#888888",
        noise: { type: "gaussian", mean: 128, sigma: 60 },
      },
    })
      .png()
      .toBuffer();
    const input = new Uint8Array(
      await block(7000, 7000, "#888888")
        .composite([{ input: tile, tile: true }])
        .jpeg({ quality: 50 })
        .toBuffer(),
    );
    expect(input.length).toBeLessThan(MAX_ORIGINAL_BYTES);
    expect(codeOf(await cleanOriginal(input))).toBe("asset_size");
  }, 120_000);
});

describe("SVG sizes", () => {
  type Outcome = [number | null, number | null] | CleanErrorCode;

  async function outcomeOf(text: string): Promise<Outcome> {
    const result = await cleanOriginal(bytesOf(text));
    return result.ok ? [result.original.width, result.original.height] : result.code;
  }

  const rows: [string, string, Outcome][] = [
    ["a > inside a quoted value", '<svg aria-label="a > b" width="5" height="6"/>', [5, 6]],
    [
      "width='99' inside a quoted value",
      `<svg aria-label="set width='99' height='98' now" width="5" height="6"/>`,
      [5, 6],
    ],
    ["a repeated width: the first wins", '<svg width="5" width="7" height="6"/>', [5, 6]],
    ["an attribute with no value", '<svg data-x width="5" height="6"/>', [null, null]],
    ["viewBox Infinity", '<svg viewBox="0 0 Infinity Infinity"/>', [null, null]],
    ["viewBox 1e400", '<svg viewBox="0 0 1e400 6"/>', [null, null]],
    ["viewBox hexadecimal", '<svg viewBox="0 0 0x10 0x10"/>', [null, null]],
    ["viewBox with negative origin", '<svg viewBox="-5 -5 10 20"/>', [10, 20]],
    ["viewBox with negative width", '<svg viewBox="0 0 -10 20"/>', [null, null]],
    ["width of 400 nines", `<svg width="${"9".repeat(400)}" height="5"/>`, [null, null]],
    ["width of 150 nines", `<svg width="${"9".repeat(150)}" height="5"/>`, [null, null]],
    [
      "width of 1. and 200 zeros (202 characters)",
      `<svg width="1.${"0".repeat(200)}" height="5"/>`,
      [null, null],
    ],
    ["viewBox of 200 ones", `<svg viewBox="${"1 ".repeat(200)}"/>`, [null, null]],
    ["viewBox of 99 ones (198 characters)", `<svg viewBox="${"1 ".repeat(99)}"/>`, [1, 1]],
    ["an empty svg", "<svg></svg>", [null, null]],
    ["a processing instruction with > inside", '<?x > ?><svg width="1" height="1"/>', [1, 1]],
    ["a comment with > inside", '<!-- > --><svg width="1" height="1"/>', [1, 1]],
    [
      "five comments before the root",
      "<!--a--><!--b--><!--c--><!--d--><!--e--><svg/>",
      [null, null],
    ],
    ["a root with text in a doctype", "<!DOCTYPE svg><svg>[</svg>", [null, null]],
    ["a negative width and height", '<svg width="-5" height="-6"/>', [null, null]],
    ["decimals round", '<svg width="1.6" height="2.7"/>', [2, 3]],
    ["spaces round a number", '<svg width=" 3 " height=" 4 "/>', [3, 4]],
    ["stroke-width is not width", '<svg stroke-width="3" width="8" height="9"/>', [8, 9]],
    ["spaces around =", "<svg width = '3' height = '4'/>", [3, 4]],
    ["a width in a child element", '<svg><rect width="5" height="6"/></svg>', [null, null]],
    [
      "a commented root before the real one",
      '<!-- <svg width="9" height="9" --><svg width="4" height="5"/>',
      [4, 5],
    ],
    ["an unterminated root tag", '<svg width="3" height="4"', [3, 4]],
    ["height only", '<svg height="10"/>', [null, null]],
    ["a width of 0", '<svg width="0" height="5"/>', [null, null]],
    ["a height of 0", '<svg width="5" height="0"/>', [null, null]],
    ["a width under 1", '<svg width="0.7" height="5"/>', [null, null]],
    ["a viewBox with decimals", '<svg viewBox="0 0 30.2 20.2"/>', [30, 20]],
    ["a viewBox with zero width", '<svg viewBox="0 0 0 5"/>', [null, null]],
    ["a viewBox with zero height", '<svg viewBox="0 0 5 0"/>', [null, null]],
    ["a viewBox of 1 by 1", '<svg viewBox="0 0 1 1"/>', [1, 1]],
    ["a viewBox with commas", '<svg viewBox="0,0,30,20"/>', [30, 20]],
    ["a viewBox with spaces round it", '<svg viewBox=" 0 0 30 20 "/>', [30, 20]],
    ["a viewBox with newlines", '<svg viewBox="0\n0\n30\n20"/>', [30, 20]],
    ["a viewBox of two numbers", '<svg viewBox="30 20"/>', [30, 20]],
    ["width and height beat viewBox", '<svg width="8" height="9" viewBox="0 0 30 20"/>', [8, 9]],
    ["a width of .5 is not read", '<svg width=".5" height="3" viewBox="0 0 7 8"/>', [7, 8]],
  ];

  test.each(rows)("%s", async (_label, text, expected) => {
    const outcome = await outcomeOf(text);
    expect(outcome).toEqual(expected);
    if (Array.isArray(outcome)) {
      for (const side of outcome) {
        if (side !== null) expect(Number.isSafeInteger(side)).toBe(true);
      }
    }
  });
});

describe("doctypes", () => {
  test.each([
    [
      "an internal subset with an entity",
      `<!DOCTYPE svg SYSTEM "><svg " [<!ENTITY a "<rect/>">]><svg width="1" height="1">&a;</svg>`,
    ],
    [
      "a quoted string that is never closed",
      `<!DOCTYPE svg PUBLIC "unterminated><svg width="4" height="5"/>`,
    ],
  ])("%s is an asset_type and sniffs as nothing", async (_label, text) => {
    const input = bytesOf(text);
    expect(sniffMime(input)).toBeUndefined();
    expect(codeOf(await cleanOriginal(input))).toBe("asset_type");
  });

  test.each([
    [
      "a PUBLIC identifier with a URL",
      `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg width="4" height="5"/>`,
    ],
    [
      "brackets and > inside quoted strings",
      `<!DOCTYPE svg PUBLIC "a[b" 'c>d'><svg width="4" height="5"/>`,
    ],
  ])("%s is read as an SVG of 4 by 5", async (_label, text) => {
    const result = await cleanOriginal(bytesOf(text));
    expect(result.ok && [result.original.width, result.original.height]).toEqual([4, 5]);
  });
});

describe("animations with a stored rotation", () => {
  async function threeFrameWebp(orientation: number): Promise<Uint8Array> {
    const frames = await Promise.all(
      ["red", "green", "blue"].map((background) => block(8, 4, background).png().toBuffer()),
    );
    const made = sharp(frames as unknown as Buffer, { join: { animated: true } });
    const webp = await made.withMetadata({ orientation }).webp({ lossless: true }).toBuffer();
    return new Uint8Array(webp);
  }

  test("the test input has three frames and the stored orientation", async () => {
    for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const meta = await sharp(await threeFrameWebp(orientation), { animated: true }).metadata();
      expect(meta.pages).toBe(3);
      expect(meta.orientation ?? 1).toBe(orientation);
    }
  });

  test("orientation 1 is accepted with three frames, and the first is still red", async () => {
    const result = await cleanOriginal(await threeFrameWebp(1));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const meta = await sharp(result.original.bytes, { animated: true }).metadata();
    expect(meta.pages).toBe(3);
    const { data } = await sharp(result.original.bytes)
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data[0] ?? 0).toBeGreaterThan(200);
    expect(data[1] ?? 0).toBeLessThan(60);
    expect(data[2] ?? 0).toBeLessThan(60);
  });

  test.each([2, 3, 4, 5, 6, 7, 8])(
    "orientation %i is refused as asset_unreadable",
    async (orientation) => {
      expect(codeOf(await cleanOriginal(await threeFrameWebp(orientation)))).toBe(
        "asset_unreadable",
      );
    },
  );

  test("a still WebP with orientation 6 is accepted and turned to 4 by 8", async () => {
    const still = await block(8, 4, "red").withMetadata({ orientation: 6 }).webp().toBuffer();
    const result = await cleanOriginal(new Uint8Array(still));
    expect(result.ok && [result.original.width, result.original.height]).toEqual([4, 8]);
  });
});

describe("encoder and metadata details", () => {
  test.each([
    ["jpeg", (s: Sharp) => s.jpeg(), (s: Sharp) => s.jpeg({ quality: 90 })],
    [
      "png",
      (s: Sharp) => s.png(),
      (s: Sharp) => s.png({ compressionLevel: 9, adaptiveFiltering: true }),
    ],
    ["webp", (s: Sharp) => s.webp(), (s: Sharp) => s.webp({ quality: 90 })],
    ["avif", (s: Sharp) => s.avif(), (s: Sharp) => s.avif({ quality: 80 })],
  ])("%s is written with the encoder settings the brief names", async (_name, source, encode) => {
    const input = await source(noisy(64)).toBuffer();
    const result = await cleanOriginal(new Uint8Array(input));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const expected = await encode(sharp(input)).toBuffer();
    expect(Buffer.from(result.original.bytes).equals(expected)).toBe(true);
  });

  test("XMP and an ICC profile are dropped", async () => {
    const input = await noisy(64)
      .withXmp(
        '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"/><?xpacket end="w"?>',
      )
      .withIccProfile("p3")
      .jpeg()
      .toBuffer();
    const before = await sharp(input).metadata();
    expect(before.xmp).toBeDefined();
    expect(before.icc).toBeDefined();
    const result = await cleanOriginal(new Uint8Array(input));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const after = await sharp(result.original.bytes).metadata();
    expect(after.xmp).toBeUndefined();
    expect(after.icc).toBeUndefined();
  });
});

describe("store, the rest", () => {
  test("an underscore is not a key character", async () => {
    const store = directoryStore(join(dir, "originals"));
    expect(await messageOf(store.get("a_b"))).toBe("Not a store key.");
  });

  test("same bytes leave the file alone: its change time does not move", async () => {
    const root = join(dir, "originals");
    const store = directoryStore(root);
    await store.put("k", bytesOf("a"));
    const before = (await stat(join(root, "k"), { bigint: true })).ctimeNs;
    await store.put("k", bytesOf("a"));
    expect((await stat(join(root, "k"), { bigint: true })).ctimeNs).toBe(before);
  });

  test("a key with a file where its directory would be is absent, and cannot be put", async () => {
    const root = join(dir, "originals");
    const store = directoryStore(root);
    await store.put("a", bytesOf("A"));
    expect(await store.get("a/b")).toBeUndefined();
    expect(await messageOf(store.put("a/b", bytesOf("x")))).toBe("a/b could not be stored.");
    expect(await messageOf(store.put("a/b", bytesOf("x")))).not.toContain(dir);
  });

  test("a key that holds only a directory is absent, and cannot be put", async () => {
    const root = join(dir, "originals");
    const store = directoryStore(root);
    await store.put("d/e", bytesOf("E"));
    expect(await store.get("d")).toBeUndefined();
    expect(await messageOf(store.put("d", bytesOf("x")))).toBe("d could not be stored.");
    await store.put("a/b", bytesOf("B"));
    expect(await store.get("a")).toBeUndefined();
  });

  test("a failed link leaves nothing, and put rejects with the key's own message", async () => {
    const root = join(dir, "originals");
    await mkdir(root);
    failLink.on = true;
    let failure: Error;
    try {
      failure = await errorOf(directoryStore(root).put("k", bytesOf("a")));
    } finally {
      failLink.on = false;
    }
    expect(failure.message).toBe("k could not be stored.");
    expect(failure.cause).toBeInstanceOf(Error);
    expect((failure.cause as Error).message).toBe("disk");
    expect(await readdir(root)).toEqual([]);
  });

  test("twenty parallel puts of one key and one content leave one file", async () => {
    const root = join(dir, "originals");
    const store = directoryStore(root);
    const settled = await Promise.allSettled(
      Array.from({ length: 20 }, () => store.put("k", bytesOf("a"))),
    );
    expect(settled.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await readdir(root)).toEqual(["k"]);
  });

  test("two writers of different bytes to one key: one is stored and the other refused, 100 keys", async () => {
    const root = join(dir, "originals");
    const store = directoryStore(root);
    for (let i = 0; i < 100; i++) {
      const key = `race/k${i}`;
      const settled = await Promise.allSettled([
        store.put(key, bytesOf("AAAA")),
        store.put(key, bytesOf("BBBB")),
      ]);
      expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const refused = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
      expect(String(refused?.reason)).toContain("already holds other bytes");
      const winner = settled[0].status === "fulfilled" ? "AAAA" : "BBBB";
      expect(await store.get(key)).toEqual(bytesOf(winner));
    }
    const leftovers = (await readdir(join(root, "race"))).filter((f) => f.endsWith(".tmp"));
    expect(leftovers).toEqual([]);
  });

  test("three concurrent puts of the same bytes all fulfil, 100 keys", async () => {
    const store = directoryStore(join(dir, "originals"));
    for (let i = 0; i < 100; i++) {
      const key = `same/k${i}`;
      const settled = await Promise.allSettled([
        store.put(key, bytesOf("S")),
        store.put(key, bytesOf("S")),
        store.put(key, bytesOf("S")),
      ]);
      expect(settled.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
    }
  });
});
