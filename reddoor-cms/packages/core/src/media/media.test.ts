import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp, { type Sharp } from "sharp";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  type CleanErrorCode,
  type CleanResult,
  cleanOriginal,
  MAX_ORIGINAL_BYTES,
  sniffMime,
} from "./clean.ts";
import { directoryStore } from "./store.ts";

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
