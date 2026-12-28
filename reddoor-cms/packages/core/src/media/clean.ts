import { createHash } from "node:crypto";
import type { Sharp } from "sharp";

export const MAX_ORIGINAL_BYTES = 20_000_000;
export const MAX_ORIGINAL_PIXELS = 50_000_000;
// Making one picture from an AVIF takes far more memory than from the other types: about 1,050 MB
// at 50 megapixels and 560 MB at 24. A Netlify function has 1,024 MB (reddoorla/reddoor-starter#276).
export const MAX_AVIF_PIXELS = 24_000_000;

export type OriginalMime =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/avif"
  | "image/gif"
  | "image/svg+xml"
  | "application/pdf";

type RasterMime = "image/jpeg" | "image/png" | "image/webp" | "image/avif" | "image/gif";

export interface CleanOriginal {
  bytes: Uint8Array;
  mime: OriginalMime;
  width: number | null;
  height: number | null;
  sha256: string; // of `bytes`, lower-case hex
}

export type CleanErrorCode = "asset_type" | "asset_size" | "asset_pixels" | "asset_unreadable";

export type CleanResult =
  { ok: true; original: CleanOriginal } | { ok: false; code: CleanErrorCode; message: string };

const ascii = (bytes: Uint8Array, from: number, to: number): string =>
  Buffer.from(bytes.subarray(from, to)).toString("latin1");

const startsWithBytes = (bytes: Uint8Array, signature: number[]): boolean =>
  signature.every((value, index) => bytes[index] === value);

const PLAIN_NUMBER = /^(\d+(?:\.\d+)?)(?:px)?$/;

// The XML declaration as the XML grammar gives it, naming UTF-8 or no encoding.
const XML_DECLARATION =
  /^<\?xml\s+version\s*=\s*(?:"1\.\d{1,3}"|'1\.\d{1,3}')(?:\s+encoding\s*=\s*(?:"utf-8"|'utf-8'))?(?:\s+standalone\s*=\s*(?:"yes"|"no"|'yes'|'no'))?\s*$/i;

// Where a plain doctype's closing `>` is, or -1 when it has none or has an
// internal subset. A `>` or `[` inside a quoted string is not either.
function doctypeEnd(text: string, from: number): number {
  for (let pos = from; pos < text.length; pos++) {
    const char = text.charAt(pos);
    if (char === ">") return pos;
    if (char === "[") return -1;
    if (char === '"' || char === "'") {
      pos = text.indexOf(char, pos + 1);
      if (pos < 0) return -1;
    }
  }
  return -1;
}

// The root <svg> tag, after any prolog that a plain SVG may carry. Undefined
// when the bytes are not valid UTF-8 or do not begin with an SVG root.
function svgRoot(bytes: Uint8Array): { text: string; start: number } | undefined {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
  let pos = 0;
  for (;;) {
    while (pos < text.length && /\s/.test(text.charAt(pos))) pos++;
    if (text.startsWith("<?", pos)) {
      const end = text.indexOf("?>", pos + 2);
      if (end < 0) return undefined;
      // An XML declaration may name another encoding, and a parser that obeys
      // it reads different text from these bytes than this code does.
      const instruction = text.slice(pos, end);
      if (/^<\?xml(?:\s|$)/i.test(instruction) && !XML_DECLARATION.test(instruction))
        return undefined;
      pos = end + 2;
    } else if (text.startsWith("<!--", pos)) {
      const end = text.indexOf("-->", pos + 4);
      if (end < 0) return undefined;
      pos = end + 3;
    } else if (text.startsWith("<!DOCTYPE", pos)) {
      const end = doctypeEnd(text, pos + 9);
      if (end < 0) return undefined;
      pos = end + 1;
    } else {
      break;
    }
  }
  const after = text.charAt(pos + 4);
  if (!text.startsWith("<svg", pos) || !(after === "/" || after === ">" || /\s/.test(after))) {
    return undefined;
  }
  return { text, start: pos };
}

export function sniffMime(bytes: Uint8Array): OriginalMime | undefined {
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  const head = ascii(bytes, 0, 12);
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
  if (head.slice(4, 12) === "ftypavif" || head.slice(4, 12) === "ftypavis") return "image/avif";
  if (head.startsWith("%PDF-")) return "application/pdf";
  return svgRoot(bytes) ? "image/svg+xml" : undefined;
}

const VIEW_NUMBER = /^(\d+(?:\.\d+)?)$/;
const MAX_ATTRIBUTE = 200;

// A size counts when it is at least 1 and rounds to a number a column can hold.
function sizeOf(text: string | undefined, pattern: RegExp): number | undefined {
  const match =
    text === undefined || text.length > MAX_ATTRIBUTE ? null : pattern.exec(text.trim());
  const value = match ? Math.round(Number(match[1])) : Number.NaN;
  return Number(match?.[1]) >= 1 && Number.isSafeInteger(value) ? value : undefined;
}

// The root tag's attributes, read one at a time so that text inside a quoted
// value is never taken for an attribute or for the end of the tag. The first
// of a repeated name wins. Reading stops at anything that is not `name="value"`.
function rootAttributes(text: string, start: number): Map<string, string> {
  const found = new Map<string, string>();
  const shape = /\s+([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  shape.lastIndex = start + 4;
  for (let match = shape.exec(text); match; match = shape.exec(text)) {
    const name = match[1] ?? "";
    if (!found.has(name)) found.set(name, match[2] ?? match[3] ?? "");
  }
  return found;
}

function svgSize(bytes: Uint8Array): { width: number | null; height: number | null } {
  const root = svgRoot(bytes);
  if (!root) return { width: null, height: null };
  const attributes = rootAttributes(root.text, root.start);
  const width = sizeOf(attributes.get("width"), PLAIN_NUMBER);
  const height = sizeOf(attributes.get("height"), PLAIN_NUMBER);
  if (width !== undefined && height !== undefined) return { width, height };
  const viewBox = attributes.get("viewBox") ?? "";
  const view = viewBox.length > MAX_ATTRIBUTE ? [] : viewBox.split(/[\s,]+/).filter(Boolean);
  const viewWidth = sizeOf(view.at(-2), VIEW_NUMBER);
  const viewHeight = sizeOf(view.at(-1), VIEW_NUMBER);
  if (viewWidth !== undefined && viewHeight !== undefined) {
    return { width: viewWidth, height: viewHeight };
  }
  return { width: null, height: null };
}

function refuse(code: CleanErrorCode, message: string): CleanResult {
  return { ok: false, code, message };
}

function keep(
  bytes: Uint8Array,
  mime: OriginalMime,
  width: number | null,
  height: number | null,
): CleanResult {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { ok: true, original: { bytes, mime, width, height, sha256 } };
}

function encode(image: Sharp, mime: RasterMime): Sharp {
  switch (mime) {
    case "image/jpeg":
      return image.jpeg({ quality: 90 });
    case "image/png":
      return image.png({ compressionLevel: 9, adaptiveFiltering: true });
    case "image/webp":
      return image.webp({ quality: 90 });
    case "image/avif":
      return image.avif({ quality: 80 });
    case "image/gif":
      return image.gif();
  }
}

async function cleanRaster(bytes: Uint8Array, mime: RasterMime): Promise<CleanResult> {
  const { default: sharp } = await import("sharp");
  const options = {
    animated: mime === "image/gif" || mime === "image/webp",
    failOn: "error",
  } as const;
  const meta = await sharp(bytes, { ...options, limitInputPixels: false }).metadata();
  if (!meta.width || !meta.height) {
    return refuse("asset_unreadable", "The image has no readable size.");
  }
  const pixels = meta.width * (meta.pageHeight ?? meta.height) * (meta.pages ?? 1);
  if (mime === "image/avif" && pixels > MAX_AVIF_PIXELS) {
    return refuse(
      "asset_pixels",
      "An AVIF can have at most 24 megapixels. Save it smaller, or as a JPEG.",
    );
  }
  if (pixels > MAX_ORIGINAL_PIXELS) {
    return refuse("asset_pixels", "The image has more pixels than the limit.");
  }
  // sharp cannot turn an animation: it reverses the frames or refuses.
  if ((meta.pages ?? 1) > 1 && (meta.orientation ?? 1) !== 1) {
    return refuse("asset_unreadable", "An animation with a stored rotation is not accepted.");
  }
  const upright = sharp(bytes, { ...options, limitInputPixels: MAX_ORIGINAL_PIXELS }).autoOrient();
  const { data, info } = await encode(upright, mime).toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(data);
  if (out.byteLength > MAX_ORIGINAL_BYTES) {
    return refuse("asset_size", "The image is larger than the limit once cleaned.");
  }
  return keep(out, mime, info.width, info.pageHeight ?? info.height);
}

async function clean(bytes: Uint8Array): Promise<CleanResult> {
  if (bytes.byteLength > MAX_ORIGINAL_BYTES) {
    return refuse("asset_size", "The file is larger than the limit.");
  }
  const mime = sniffMime(bytes);
  if (!mime) return refuse("asset_type", "This file type is not accepted.");
  if (mime === "image/svg+xml") {
    const { width, height } = svgSize(bytes);
    return keep(bytes, mime, width, height);
  }
  if (mime === "application/pdf") return keep(bytes, mime, null, null);
  return cleanRaster(bytes, mime);
}

export async function cleanOriginal(bytes: Uint8Array): Promise<CleanResult> {
  try {
    return await clean(bytes);
  } catch {
    return refuse("asset_unreadable", "The file could not be read as an image.");
  }
}
