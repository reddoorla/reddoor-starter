import { createHash } from "node:crypto";
import type { Sharp } from "sharp";

export const MAX_ORIGINAL_BYTES = 20_000_000;
export const MAX_ORIGINAL_PIXELS = 50_000_000;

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

const PLAIN_NUMBER = /^(\d+(\.\d+)?|\.\d+)(px)?$/;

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
      pos = end + 2;
    } else if (text.startsWith("<!--", pos)) {
      const end = text.indexOf("-->", pos + 4);
      if (end < 0) return undefined;
      pos = end + 3;
    } else if (text.startsWith("<!DOCTYPE", pos)) {
      const end = text.indexOf(">", pos);
      if (end < 0 || text.slice(pos, end).includes("[")) return undefined;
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

function plainNumber(value: string | undefined): number | undefined {
  const match = value === undefined ? null : PLAIN_NUMBER.exec(value.trim());
  return match ? Number(match[1]) : undefined;
}

function svgSize(bytes: Uint8Array): { width: number | null; height: number | null } {
  const root = svgRoot(bytes);
  if (!root) return { width: null, height: null };
  const end = root.text.indexOf(">", root.start);
  const tag = root.text.slice(root.start, end < 0 ? undefined : end);
  const attribute = (name: string): string | undefined =>
    new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)
      .exec(tag)
      ?.slice(1)
      .find((v) => v !== undefined);
  const width = plainNumber(attribute("width"));
  const height = plainNumber(attribute("height"));
  if (width !== undefined && height !== undefined && width >= 1 && height >= 1) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const view = (attribute("viewBox") ?? "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  const [viewWidth, viewHeight] = view.slice(-2);
  if (
    view.length >= 2 &&
    viewWidth !== undefined &&
    viewHeight !== undefined &&
    viewWidth >= 1 &&
    viewHeight >= 1
  ) {
    return { width: Math.round(viewWidth), height: Math.round(viewHeight) };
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
  if (pixels > MAX_ORIGINAL_PIXELS) {
    return refuse("asset_pixels", "The image has more pixels than the limit.");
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
