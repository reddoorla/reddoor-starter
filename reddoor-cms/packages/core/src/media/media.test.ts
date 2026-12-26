import { createCipheriv, createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import type * as FsPromises from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { crc32 } from "node:zlib";
import sharp, { type Sharp } from "sharp";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  type CleanErrorCode,
  type CleanResult,
  cleanOriginal,
  MAX_AVIF_PIXELS,
  MAX_ORIGINAL_BYTES,
  MAX_ORIGINAL_PIXELS,
  sniffMime,
} from "./clean.ts";
import { directoryStore } from "./store.ts";

// link() fails on demand, so a test can show what put leaves behind. It also
// records each call, and can run something in its place.
const failLink = vi.hoisted(() => ({ on: false }));
const linked = vi.hoisted(() => ({
  calls: [] as [string, string][],
  instead: undefined as ((to: string) => Promise<void>) | undefined,
}));
// readFile() fails on demand with the error a test names.
const failRead = vi.hoisted(() => ({ with: undefined as Error | undefined }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>();
  return {
    ...actual,
    readFile: (...args: Parameters<typeof actual.readFile>) =>
      failRead.with ? Promise.reject(failRead.with) : actual.readFile(...args),
    link: (from: string, to: string) => {
      linked.calls.push([from, to]);
      if (linked.instead) return linked.instead(to);
      return failLink.on ? Promise.reject(new Error("disk")) : actual.link(from, to);
    },
  };
});

const enc = new TextEncoder();
const bytesOf = (text: string): Uint8Array => enc.encode(text);

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "media-04a-"));
  linked.calls = [];
  linked.instead = undefined;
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

  test("an AVIF stops at 24 megapixels, and the other types do not (#276)", async () => {
    const flat = (width: number, height: number) => block(width, height, "#000000");
    const cheapest = { quality: 1, effort: 0 };
    const over = await flat(6001, 4000).avif(cheapest).toBuffer();
    const refused = await cleanOriginal(over);
    expect(refused.ok ? refused : [refused.code, refused.message]).toEqual([
      "asset_pixels",
      "An AVIF can have at most 24 megapixels. Save it smaller, or as a JPEG.",
    ]);
    const at = await cleanOriginal(await flat(6000, 4000).avif(cheapest).toBuffer());
    expect(at.ok && at.original.width).toBe(6000);
    const jpeg = await cleanOriginal(await flat(6001, 4000).jpeg().toBuffer());
    expect(jpeg.ok && jpeg.original.width).toBe(6001);
  }, 60_000);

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
  test("the limits are 20 million bytes, 50 million pixels, and 24 million for an AVIF", () => {
    expect(MAX_ORIGINAL_BYTES).toBe(20_000_000);
    expect(MAX_ORIGINAL_PIXELS).toBe(50_000_000);
    expect(MAX_AVIF_PIXELS).toBe(24_000_000);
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

  test.each([2, 3, 4, 5, 6, 7, 8])(
    "orientation %i on three frames gets the rotation refusal, not another failure",
    async (orientation) => {
      const result = await cleanOriginal(await threeFrameWebp(orientation));
      expect(result.ok ? undefined : result.message).toBe(
        "An animation with a stored rotation is not accepted.",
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

async function outcomeOf(input: string | Uint8Array): Promise<unknown> {
  const result = await cleanOriginal(typeof input === "string" ? bytesOf(input) : input);
  return result.ok ? [result.original.width, result.original.height] : result.code;
}

async function animation(colours: string[]): Promise<Sharp> {
  const frames = await Promise.all(colours.map((c) => block(8, 4, c).png().toBuffer()));
  return sharp(frames as unknown as Buffer, { join: { animated: true } });
}

describe("every signature byte of WebP and AVIF", () => {
  test.each([
    ["RIFF\0\0\0\0WEBP", [0, 1, 2, 3, 8, 9, 10, 11]],
    ["\0\0\0\x18ftypavif", [4, 5, 6, 7, 8, 9, 10, 11]],
    ["\0\0\0\x18ftypavis", [4, 5, 6, 7, 8, 9, 10, 11]],
  ])("%j", (signature, positions) => {
    expect(sniffMime(bytesOf(signature))).toBeDefined();
    for (const at of positions) {
      const changed = bytesOf(signature);
      changed[at] = 0x01;
      expect(sniffMime(changed), `byte ${at}`).toBeUndefined();
    }
  });

  test("the general HEIF brand mif1 is not AVIF", () => {
    expect(sniffMime(bytesOf("\0\0\0\x18ftypmif1"))).toBeUndefined();
  });
});

describe("the number rule", () => {
  test.each(["1e2", "1x2", "5.", "+5", "5PX", "5 px", "5pt", "5mm", "0.95", "9007199254740992"])(
    "width %s is no size",
    async (value) => {
      expect(await outcomeOf(`<svg width="${value}" height="6"/>`)).toEqual([null, null]);
    },
  );
  test.each(["1e2", "5.", "5px", "0.95", "9007199254740992"])(
    "viewBox width %s is no size",
    async (value) => {
      expect(await outcomeOf(`<svg viewBox="0 0 ${value} 6"/>`)).toEqual([null, null]);
    },
  );
  test("two decimals, and the largest safe integer, are sizes", async () => {
    expect(await outcomeOf('<svg width="12.25" height="9007199254740991"/>')).toEqual([
      12, 9007199254740991,
    ]);
  });
  test("an attribute of 200 characters is read and one of 201 is not", async () => {
    const width = (length: number) => `<svg width="1.${"0".repeat(length - 2)}" height="6"/>`;
    const view = (length: number) => `<svg viewBox="${"0 0 5 6".padEnd(length)}"/>`;
    expect(await outcomeOf(width(200))).toEqual([1, 6]);
    expect(await outcomeOf(width(201))).toEqual([null, null]);
    expect(await outcomeOf(view(200))).toEqual([5, 6]);
    expect(await outcomeOf(view(201))).toEqual([null, null]);
  });
  test("a width that is no size falls back to the viewBox, whose last two numbers count", async () => {
    const nines = "9".repeat(150);
    expect(await outcomeOf(`<svg width="${nines}" height="5" viewBox="0 0 7 8"/>`)).toEqual([7, 8]);
    expect(await outcomeOf('<svg viewBox="1 2 3 4 5 6"/>')).toEqual([5, 6]);
  });
});

describe("the attribute reader", () => {
  test.each([
    ['two spaces: <svg  a="1"  width="5"  height="6"/>'],
    [`an empty value: <svg a="" b='' width="5" height="6"/>`],
    [`a value over two lines: <svg a='1\n2' b="1\n2" width="5" height="6"/>`],
    [`> in a single-quoted value: <svg a='1>2' width="5" height="6"/>`],
    [`the other quote in a value: <svg a='"' b="'" width="5" height="6"/>`],
    ['any name: <svg xmlns:x="u" _a.1="2" width="5" height="6"/>'],
  ])("reads past %j", async (row) => {
    expect(await outcomeOf(row.slice(row.indexOf("<")))).toEqual([5, 6]);
  });
  test.each([
    ['no white space between: <svg width="5"height="6"/>'],
    ['a = in a name: <svg a=b="1" width="5" height="6"/>'],
    ['a / in a name: <svg /a="1" width="5" height="6"/>'],
    ['text after the tag: <svg >a="1" width="5" height="6"</svg>'],
    ['a " in a name: <svg "a="1" width="5" height="6"/>'],
    [`a ' in a name: <svg 'a="1" width="5" height="6"/>`],
    ['upper-case names: <svg WIDTH="5" HEIGHT="6"/>'],
  ])("finds no size with %j", async (row) => {
    expect(await outcomeOf(row.slice(row.indexOf("<")))).toEqual([null, null]);
  });
});

describe("before the root", () => {
  test.each([
    ['<!DOCTYPE"><svg " [<!ENTITY a "x">]><svg/>'],
    [`<!DOCTYPE svg SYSTEM "it's><svg " [<!ENTITY a "x">]><svg/>`],
    ["<!doctype svg><svg/>"],
    ["<!ELEMENT svg><svg/>"],
    ["<!---><svg/>"],
    ["<svg"],
    ["<svg:svg/>"],
  ])("%j is an asset_type", async (text) => {
    expect(await outcomeOf(text)).toBe("asset_type");
  });
  test.each([
    ['<!DOCTYPE svg SYSTEM ""><svg width="4" height="5"/>'],
    ['<!DOCTYPE><svg width="4" height="5"/>'],
    ['<!----><svg width="4" height="5"/>'],
    ['<??><svg width="4" height="5"/>'],
  ])("%j is an SVG", async (text) => {
    expect(await outcomeOf(text)).toEqual([4, 5]);
  });
});

describe("raster refusals and stripping", () => {
  test("a two-frame WebP with a stored rotation is refused", async () => {
    const made = await animation(["red", "green"]);
    const input = await made.withMetadata({ orientation: 3 }).webp().toBuffer();
    expect((await sharp(input).metadata()).pages).toBe(2);
    expect(await outcomeOf(new Uint8Array(input))).toBe("asset_unreadable");
  });

  test("a header that claims 300 megapixels is asset_pixels, not asset_unreadable", async () => {
    const png = await block(4, 4, "red").png().toBuffer();
    png.writeUInt32BE(20_000, 16);
    png.writeUInt32BE(15_000, 20);
    png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
    expect(await outcomeOf(new Uint8Array(png))).toBe("asset_pixels");
  });

  test.each(["png", "webp", "avif"] as const)("%s loses its EXIF and XMP", async (format) => {
    const input = await block(8, 8, "red")
      .withExif({ IFD0: { Copyright: "SECRET-PLACE" } })
      .withXmp("<x>SECRET-XMP</x>")
      [format]()
      .toBuffer();
    expect(input.includes("SECRET-PLACE")).toBe(true);
    const result = await cleanOriginal(new Uint8Array(input));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const meta = await sharp(result.original.bytes).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(Buffer.from(result.original.bytes).includes("SECRET")).toBe(false);
  });

  test.each(["gif", "webp"] as const)("an animated %s keeps its loop count", async (format) => {
    const input = await (await animation(["red", "blue"]))[format]({ loop: 3 }).toBuffer();
    const result = await cleanOriginal(new Uint8Array(input));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((await sharp(result.original.bytes).metadata()).loop).toBe(3);
  });

  test("a PNG is written at compression level 9, which this drawing tells from 8", async () => {
    const circles = Array.from({ length: 60 }, (_, i) => {
      const at = `cx="${(i * 37) % 400}" cy="${(i * 53) % 300}" r="${5 + (i % 20)}"`;
      return `<circle ${at} fill="hsl(${(i * 31) % 360} 60% 50%)"/>`;
    });
    const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">${circles.join("")}</svg>`;
    const input = await sharp(Buffer.from(drawing)).png().toBuffer();
    const at = (compressionLevel: number): Promise<Buffer> =>
      sharp(input).png({ compressionLevel, adaptiveFiltering: true }).toBuffer();
    const [eight, nine] = [await at(8), await at(9)];
    expect(eight.equals(nine)).toBe(false);
    const result = await cleanOriginal(new Uint8Array(input));
    expect(result.ok && nine.equals(Buffer.from(result.original.bytes))).toBe(true);
  });

  test("a GIF of four colours keeps them all", async () => {
    const raw = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
    const made = sharp(raw, { raw: { width: 2, height: 2, channels: 3 } });
    const result = await cleanOriginal(new Uint8Array(await made.gif().toBuffer()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const back = await sharp(result.original.bytes).removeAlpha().raw().toBuffer();
    expect(new Set(back.toString("hex").match(/.{6}/g)).size).toBe(4);
  });

  // A still AVIF may hold several pictures; only its main one is the original.
  test("an AVIF that holds two pictures comes out as its main one", async () => {
    const input = twoPictures(await block(16, 8, "red").avif().toBuffer());
    expect((await sharp(input).metadata()).pages).toBe(2);
    const result = await cleanOriginal(new Uint8Array(input));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const meta = await sharp(result.original.bytes).metadata();
    expect([meta.width, meta.height]).toEqual([16, 8]);
  });
});

type Box = { type: string; whole: Buffer };
function boxes(buffer: Buffer): Box[] {
  const found: Box[] = [];
  for (let at = 0; at < buffer.length; at += buffer.readUInt32BE(at)) {
    const whole = buffer.subarray(at, at + buffer.readUInt32BE(at));
    found.push({ type: whole.toString("latin1", 4, 8), whole });
  }
  return found;
}
function box(type: string, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
}
// Lists the one picture of an AVIF written by sharp a second time, as item 2.
function twoPictures(one: Buffer): Buffer {
  const again = (entry: Buffer, idAt: number): Buffer => {
    const copy = Buffer.from(entry);
    copy.writeUInt16BE(2, idAt);
    return copy;
  };
  const build = (shift: number): Buffer =>
    Buffer.concat(
      boxes(one).map(({ type, whole }) => {
        if (type !== "meta") return whole;
        const inner = boxes(whole.subarray(12)).map(({ type: name, whole: part }) => {
          if (name === "iinf") {
            const entry = part.subarray(14);
            return box(name, part.subarray(8, 12), Buffer.from([0, 2]), entry, again(entry, 12));
          }
          if (name === "iloc") {
            const entry = Buffer.from(part.subarray(16));
            entry.writeUInt32BE(entry.readUInt32BE(4) + shift, 4);
            const count = Buffer.from([0, 2]);
            return box(name, part.subarray(8, 14), count, entry, again(entry, 0));
          }
          if (name !== "iprp") return part;
          const props = boxes(part.subarray(8)).map(({ type: prop, whole: list }) => {
            if (prop !== "ipma") return list;
            const entry = list.subarray(16);
            const count = Buffer.from([0, 0, 0, 2]);
            return box(prop, list.subarray(8, 12), count, entry, again(entry, 0));
          });
          return box(name, ...props);
        });
        return box("meta", whole.subarray(8, 12), ...inner);
      }),
    );
  return build(build(0).length - one.length);
}

describe("the size of the cleaned file", () => {
  const WIDTH = 2580;
  const HEIGHT = 2590;
  // Fixed noise that ends in `blank` zero bytes, as clean.ts writes a PNG: one
  // more zero byte is about one byte less of PNG.
  async function noisyPng(blank: number): Promise<Buffer> {
    const cipher = createCipheriv("aes-128-ctr", Buffer.alloc(16, 1), Buffer.alloc(16));
    const raw = cipher.update(Buffer.alloc(WIDTH * HEIGHT * 3));
    raw.fill(0, raw.length - blank);
    return sharp(raw, { raw: { width: WIDTH, height: HEIGHT, channels: 3 } })
      .png({ compressionLevel: 9, adaptiveFiltering: true })
      .toBuffer();
  }
  // 84,951 is right for the locked sharp; the loop finds the place for another.
  async function pngOf(size: number): Promise<Buffer> {
    let blank = 84_951 + MAX_ORIGINAL_BYTES - size;
    for (let tries = 0; tries < 40; tries++) {
      const png = await noisyPng(blank);
      if (png.length === size) return png;
      blank += png.length - size;
    }
    throw new Error(`no PNG of ${size} bytes was found`);
  }
  // The same picture with its data in one chunk: 12 bytes less for each other.
  function oneChunk(png: Buffer): Buffer {
    const parts: Buffer[] = [];
    const data: Buffer[] = [];
    for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
      const whole = png.subarray(at, at + 12 + png.readUInt32BE(at));
      if (whole.toString("latin1", 4, 8) === "IDAT") data.push(whole.subarray(8, -4));
      else parts.push(whole);
    }
    const body = Buffer.concat([Buffer.from("IDAT"), ...data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length - 4);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    const last = parts.pop() ?? Buffer.alloc(0);
    return Buffer.concat([png.subarray(0, 8), ...parts, length, body, crc, last]);
  }

  test("exactly the limit is accepted, and one byte more is asset_size", async () => {
    const atLimit = await cleanOriginal(new Uint8Array(await pngOf(MAX_ORIGINAL_BYTES)));
    expect(atLimit.ok && atLimit.original.bytes.length).toBe(MAX_ORIGINAL_BYTES);

    const over = oneChunk(await pngOf(MAX_ORIGINAL_BYTES + 1));
    expect(over.length).toBeLessThan(MAX_ORIGINAL_BYTES);
    expect(await cleanOriginal(new Uint8Array(over))).toEqual({
      ok: false,
      code: "asset_size",
      message: "The image is larger than the limit once cleaned.",
    });
  }, 120_000);
});

describe("refusal messages", () => {
  const said = async (input: Uint8Array): Promise<string | undefined> => {
    const result = await cleanOriginal(input);
    return result.ok ? undefined : result.message;
  };
  test("each says what is wrong", async () => {
    expect(await said(bytesOf("MZ"))).toBe("This file type is not accepted.");
    expect(await said(bytesOf("GIF89a"))).toBe("The file could not be read as an image.");
    expect(await said(new Uint8Array(MAX_ORIGINAL_BYTES + 1))).toBe(
      "The file is larger than the limit.",
    );
    expect(await said(await block(10001, 5000, "black").png().toBuffer())).toBe(
      "The image has more pixels than the limit.",
    );
    const turned = (await animation(["red", "blue"])).withMetadata({ orientation: 6 });
    expect(await said(await turned.webp().toBuffer())).toBe(
      "An animation with a stored rotation is not accepted.",
    );
  });
});

describe("the store, the reviewer rows", () => {
  test("every letter and digit is a key character, and - may come first", async () => {
    const store = directoryStore(dir);
    for (const key of ["abcdefghijklmnopqrstuvwxyz0123456789-", "-a/-b", "a/b/c/d/e"]) {
      await store.put(key, bytesOf(key));
      expect(await store.get(key)).toEqual(bytesOf(key));
    }
  });

  test.each(["a/b.c", "a/b_c", "a/B", "a/../b", "/a", "a//b"])("%s is not a key", async (key) => {
    expect(await messageOf(directoryStore(dir).get(key))).toBe("Not a store key.");
  });

  test("no bytes are a content like any other", async () => {
    const store = directoryStore(dir);
    await store.put("k", new Uint8Array(0));
    expect(await store.get("k")).toEqual(new Uint8Array(0));
    await store.put("k", new Uint8Array(0));
    expect(await messageOf(store.put("k", bytesOf("x")))).toBe("k already holds other bytes.");
    await store.put("j", bytesOf("abc"));
    for (const other of ["ab", "abcd", "abd", ""]) {
      expect(await messageOf(store.put("j", bytesOf(other)))).toBe("j already holds other bytes.");
    }
  });

  test("a new key is linked from a .tmp file beside it; a known key links nothing", async () => {
    const store = directoryStore(dir);
    await store.put("a/k", bytesOf("x"));
    await store.put("a/j", bytesOf("x"));
    expect(linked.calls).toHaveLength(2);
    for (const [from, to] of linked.calls) {
      expect(dirname(from)).toBe(dirname(to));
      expect(from.endsWith(".tmp")).toBe(true);
    }
    expect(new Set(linked.calls.map(([from]) => basename(from))).size).toBe(2);
    await store.put("a/k", bytesOf("x"));
    await messageOf(store.put("a/k", bytesOf("y")));
    expect(linked.calls).toHaveLength(2);
  });

  test("a disk error is not an absent key", async () => {
    await symlink("k", join(dir, "k"));
    const failure = await errorOf(directoryStore(dir).get("k"));
    expect(failure.message).toBe("k could not be read.");
    expect(failure.cause).toMatchObject({ code: "ELOOP" });
  });

  test("a failed link keeps its own cause when the re-read after it fails too", async () => {
    const root = join(dir, "originals");
    await mkdir(root);
    linked.instead = async (to) => {
      await symlink("k", to);
      throw new Error("disk");
    };
    const failure = await errorOf(directoryStore(root).put("k", bytesOf("x")));
    expect(failure.message).toBe("k could not be stored.");
    expect((failure.cause as Error).message).toBe("disk");
  });

  test("a second read that fails too still gives the key's own message", async () => {
    const root = join(dir, "originals");
    await mkdir(root);
    linked.instead = async (to) => {
      await symlink("k", to);
      throw new Error("disk");
    };
    expect(await messageOf(directoryStore(root).put("k", bytesOf("x")))).toBe(
      "k could not be stored.",
    );
    expect(await readdir(root)).toEqual(["k"]);
  });

  test("a writer that finds other bytes after a failed link is refused, and they stay", async () => {
    linked.instead = async (to) => {
      await writeFile(to, "theirs");
      throw new Error("EEXIST");
    };
    const store = directoryStore(dir);
    expect(await messageOf(store.put("k", bytesOf("mine")))).toBe("k already holds other bytes.");
    expect(await store.get("k")).toEqual(bytesOf("theirs"));
  });
});

// The XML declaration, read as the XML grammar gives it (clean.ts, fix 2).
describe("XML declarations", () => {
  const svgAfter = (prolog: string): string => `${prolog}<svg width="4" height="5"/>`;

  test.each([
    '<?xml version="1.0" encoding="ISO-8859-1"?>',
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<?xml version="1.0" encoding="UTF-7"?>',
    '<?xml version="1.0" encoding="utf-8x"?>',
    `<?xml version="1.0" encoding="utf-8'?>`,
    '<?xml version="1.0" encoding=utf-8?>',
    '<?xml version="1.0" encoding="utf-8" encoding="utf-8"?>',
    '<?xml version="1.0"?><!----><?xml version="1.0" encoding="ISO-8859-1"?>',
    "<?xml a?>",
    '<?xml version="1.0" junk?>',
    '<?xml a <?xml version="1.0"?>',
    '<?xml version="1.0" standalone="maybe"?>',
    '<?xml version="2.0"?>',
    '<?xml version="1.0000"?>',
    '<?XML version="1.0" encoding="ISO-8859-1"?>',
  ])("refused as asset_type: %j", async (prolog) => {
    expect(await outcomeOf(svgAfter(prolog))).toBe("asset_type");
  });

  test.each([
    "",
    '<?xml version="1.0"?>',
    '<?xml version="1.0" encoding="utf-8"?>',
    "<?xml version='1.0' encoding='UTF-8'?>",
    '<?xml version = "1.0"  encoding = "Utf-8" standalone="no"?>',
    `<?xml version="1.1" standalone='yes'?>`,
    '<?xml version="1.0"\nencoding="utf-8"?>',
    '<?xml version="1.0"\tencoding="utf-8"?>',
    '<?xml-stylesheet href="a.css" encoding="latin1"?>',
    '<?xml version="1.0"?><!----><?xml version="1.0" encoding="utf-8"?>',
  ])("accepted: %j", async (prolog) => {
    expect(await outcomeOf(svgAfter(prolog))).toEqual([4, 5]);
  });

  test("a 19 MB declaration is read within 5 s: refused with a stray x, accepted without", async () => {
    const spaces = " ".repeat(19_000_000);
    const withX = bytesOf(`<?xml version="1.0"${spaces}x?><svg width="4" height="5"/>`);
    const without = bytesOf(`<?xml version="1.0"${spaces}?><svg width="4" height="5"/>`);
    let started = performance.now();
    expect(await outcomeOf(withX)).toBe("asset_type");
    expect(performance.now() - started).toBeLessThan(5000);
    started = performance.now();
    expect(await outcomeOf(without)).toEqual([4, 5]);
    expect(performance.now() - started).toBeLessThan(5000);
  }, 60_000);
});

// The 200-character limit counts the attribute as written, before any trimming.
describe("width limit before trimming", () => {
  test("a width of 5 and 300 spaces is no size; one of 5 and 196 spaces is", async () => {
    expect(await outcomeOf(`<svg width="5${" ".repeat(300)}" height="6"/>`)).toEqual([null, null]);
    expect(await outcomeOf(`<svg width="5${" ".repeat(196)}" height="6"/>`)).toEqual([5, 6]);
  });
  test("surrounding spaces inside the limit are trimmed", async () => {
    expect(await outcomeOf('<svg width=" 5 " height="6"/>')).toEqual([5, 6]);
  });
});

describe("XML declarations, round 3", () => {
  test.each([
    // Another encoding, by each way past the check.
    `<?xml version='1.0' encoding='ISO-2022-JP'?>`,
    `<?xml version='1.0' encoding='utf-16'?>`,
    `<?xml version='1.0' encoding='utf-8x'?>`,
    '<?xml version="1.0"\nencoding="ISO-2022-JP"?>',
    '<?xml version="1.0"\tencoding="ISO-2022-JP"?>',
    '<?xml\nversion="1.0" encoding="ISO-2022-JP"?>',
    '<?xml\tversion="1.0" encoding="ISO-2022-JP"?>',
    '<?xml version="1.0" encoding="utf8"?>',
    `<?xml version="1.0" encoding='utf8'?>`,
    '<?xml version="1.0" encoding=" utf-8 "?>',
    `<?xml version="1.0" encoding=' utf-8 '?>`,
    // The version.
    '<?xml version="1x0"?>',
    `<?xml version='1x0'?>`,
    '<?xml version="1."?>',
    `<?xml version='1.'?>`,
    `<?xml version='2.0'?>`,
    `<?xml version='1.0000'?>`,
    `<?xml version='any'?>`,
    `<?xml version="1.0'?>`,
    // standalone.
    `<?xml version="1.0" standalone='maybe'?>`,
    `<?xml version="1.0" standalone="yes'?>`,
    '<?xml version="1.0" standalone="yes" standalone="yes"?>',
    '<?xml version="1.0" standalone="yes" encoding="utf-8"?>',
    '<?xml version="1.0" \u017ftandalone="yes"?>',
    // No white space between.
    '<?xml version="1.0"encoding="utf-8"?>',
    '<?xml version="1.0"standalone="yes"?>',
    // Finding 4: a declaration whose target is xml and nothing else.
    "<?xml?>",
    "<?XML?>",
    "<?xml ?>",
  ])("refused as asset_type: %j", async (prolog) => {
    expect(await outcomeOf(`${prolog}<svg width="4" height="5"/>`)).toBe("asset_type");
  });

  test.each([
    '<?xml  version="1.0"?>',
    '<?xml version="1.100"?>',
    `<?xml version='1.100'?>`,
    '<?xml version="1.0" standalone="yes"?>',
    `<?xml version="1.0" standalone='no'?>`,
    '<?xml version="1.0"  standalone = "no"?>',
    "<?a <?xml b?>",
    "<?a\n<?xml b?>",
    // Finding 4: other targets that start with xml are not declarations.
    "<?xmlfoo?>",
    '<?xml-stylesheet href="a"?>',
  ])("accepted: %j", async (prolog) => {
    expect(await outcomeOf(`${prolog}<svg width="4" height="5"/>`)).toEqual([4, 5]);
  });

  test.each(["<?xmlfoo?>", '<?xml-stylesheet href="a"?>'])(
    "accepted as image/svg+xml, 4 by 5: %j",
    async (prolog) => {
      const result = await cleanOriginal(bytesOf(`${prolog}<svg width="4" height="5"/>`));
      expect(
        result.ok && [result.original.mime, result.original.width, result.original.height],
      ).toEqual(["image/svg+xml", 4, 5]);
    },
  );
});

test("a height of 6 and 300 spaces is no size", async () => {
  expect(await outcomeOf(`<svg width="5" height="6${" ".repeat(300)}"/>`)).toEqual([null, null]);
});

test("a GIF of 56 megapixels cut 2 bytes short is asset_unreadable, not asset_pixels", async () => {
  const create = { width: 8000, height: 7000, channels: 3, background: "red" } as const;
  const gif = await sharp({ create }).gif().toBuffer();
  expect(await outcomeOf(new Uint8Array(gif))).toBe("asset_pixels");
  expect(await outcomeOf(new Uint8Array(gif.subarray(0, -2)))).toBe("asset_unreadable");
});

describe("a read that fails is never an absent key", () => {
  afterEach(() => {
    failRead.with = undefined;
  });
  test.each(["EMFILE", "EACCES", "EIO", "EPERM", "ENAMETOOLONG", undefined])(
    "%s rejects from get and put with the key's own message",
    async (code) => {
      const cause = Object.assign(new Error(`${dir}/k`), code === undefined ? {} : { code });
      failRead.with = cause;
      const store = directoryStore(dir);
      const got = await store.get("k").catch((error: unknown) => error);
      expect(got).toMatchObject({ message: "k could not be read.", cause });
      const put = await store.put("k", bytesOf("x")).catch((error: unknown) => error);
      expect(put).toMatchObject({ message: "k could not be stored.", cause });
    },
  );
});

// Each error the store throws names its key, never the path on disk.
describe("store errors on a self-linked key", () => {
  test("put and get reject with the key's own message, the file system error as cause, and no root", async () => {
    const root = join(dir, "originals");
    await mkdir(root);
    await symlink("loop", join(root, "loop"));
    const store = directoryStore(root);
    const cases: [() => Promise<unknown>, string][] = [
      [() => store.put("loop", bytesOf("x")), "loop could not be stored."],
      [() => store.put("loop/a", bytesOf("x")), "loop/a could not be stored."],
      [() => store.get("loop"), "loop could not be read."],
      [() => store.get("loop/a"), "loop/a could not be read."],
    ];
    for (const [work, message] of cases) {
      const failure = await errorOf(work());
      expect(failure.message).toBe(message);
      expect(failure.cause).toMatchObject({ code: "ELOOP" });
      expect(failure.message).not.toContain(root);
    }
  });
});

// Round 4: what may follow the target `xml`. A parser reads a carriage return
// as white space and obeys the encoding, so the guard must as well.
describe("an xml-target instruction, by what follows the target", () => {
  async function outcomeOf(input: string): Promise<unknown> {
    const result = await cleanOriginal(new TextEncoder().encode(input));
    return result.ok ? [result.original.width, result.original.height] : result.code;
  }

  test.each([
    '<?xml\rversion="1.0" encoding="ISO-2022-JP"?>',
    // White space to this code only, and a mixed-case target: refused too.
    '<?xml\u00a0version="1.0" encoding="ISO-2022-JP"?>',
    '<?xMl version="1.0" encoding="ISO-2022-JP"?>',
  ])("refused as asset_type: %j", async (prolog) => {
    expect(await outcomeOf(`${prolog}<svg width="4" height="5"/>`)).toBe("asset_type");
  });

  // Targets that are not `xml`.
  test.each(["<?xm a?>", "<?xml:a?>", "<?xml??>"])("accepted: %j", async (prolog) => {
    expect(await outcomeOf(`${prolog}<svg width="4" height="5"/>`)).toEqual([4, 5]);
  });
});

// Round 5: declarations that parsers obey, by spacing, length and encoding.
describe("XML declarations, round 5", () => {
  async function outcomeOf(input: string): Promise<unknown> {
    const result = await cleanOriginal(new TextEncoder().encode(input));
    return result.ok ? [result.original.width, result.original.height] : result.code;
  }

  test.each([
    '<?xml  version="1.0" encoding="ISO-2022-JP"?>',
    '<?xml\r\nversion="1.0" encoding="ISO-2022-JP"?>',
    `<?xml version="1.0"${" ".repeat(300)}encoding="ISO-2022-JP"?>`,
    ...["us-ascii", "windows-1252", "ebcdic-cp-us", "iso-8859-1", "utf-7", "utf_8", ""].flatMap(
      (name) => [
        `<?xml version="1.0" encoding="${name}"?>`,
        `<?xml version="1.0" encoding='${name}'?>`,
      ],
    ),
  ])("refused as asset_type: %j", async (prolog) => {
    expect(await outcomeOf(`${prolog}<svg width="4" height="5"/>`)).toBe("asset_type");
  });

  test.each(['<?xml version="1.0"\r\nencoding="utf-8"?>'])("accepted: %j", async (prolog) => {
    expect(await outcomeOf(`${prolog}<svg width="4" height="5"/>`)).toEqual([4, 5]);
  });
});
