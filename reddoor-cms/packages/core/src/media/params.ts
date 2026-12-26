import { verifyImageSignature } from "./sign.ts";

// Reads an image address's parameters and works out the snapped address (rules 5 to 13).

export const WIDTHS: readonly number[] = [
  64, 128, 160, 320, 480, 640, 768, 828, 1024, 1200, 1440, 1920, 2048, 2560, 3840,
];
const MAX_WIDTH = 3840;
const MAX_DPR = 5;
const KNOWN = new Set([
  "width",
  "height",
  "w",
  "h",
  "rect",
  "fit",
  "q",
  "dpr",
  "auto",
  "fm",
  "fp-x",
  "fp-y",
  "sig",
]);
const NUMBER = /^\d{1,9}(?:\.\d{1,9})?$/;
const RECT = /^\d{1,5},\d{1,5},(?!0+,)\d{1,5},(?!0+$)\d{1,5}$/;
const FOCAL = /^(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)$/;
// Rule 9: 16:9, 3:2, 4:3, 1:1, 3:4 and 9:16, as width and height.
const SHAPES: readonly (readonly [number, number])[] = [
  [16, 9],
  [3, 2],
  [4, 3],
  [1, 1],
  [3, 4],
  [9, 16],
];

export type Quality = 60 | 75;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PictureRequest {
  width: number;
  height: number | undefined; // undefined: no shape was asked for
  quality: Quality;
  rect: Rect | undefined;
  focal: { x: number; y: number } | undefined;
}

export interface SnappedParams {
  query: string; // the snapped query, without "?"
  snapped: boolean; // true when the request already says exactly that
  picture: PictureRequest | undefined; // undefined: the original is wanted
}

// A number is a plain decimal above 0 of at most nine digits; anything else is absent. The first
// value of a name counts.
function numberOf(params: URLSearchParams, name: string): number | undefined {
  const text = params.get(name);
  if (text === null || !NUMBER.test(text)) return undefined;
  const value = Number(text);
  return value > 0 ? value : undefined;
}

interface HonouredSignature {
  rectText: string | undefined;
  rect: Rect | undefined;
  focalText: { x: string; y: string } | undefined;
  focal: { x: number; y: number } | undefined;
  sig: string;
}

// Rule 12: rect, fp-x, fp-y and sig are honoured together or not at all.
function honouredSignature(
  id: string,
  params: URLSearchParams,
  key: string,
): HonouredSignature | undefined {
  const four = ["rect", "fp-x", "fp-y", "sig"];
  if (four.some((name) => params.getAll(name).length > 1)) return undefined;
  const rectText = params.get("rect") ?? "";
  const xText = params.get("fp-x") ?? "";
  const yText = params.get("fp-y") ?? "";
  const sig = params.get("sig") ?? "";
  // Checked on the decoded texts before anything is parsed; an absent one is "".
  if (!verifyImageSignature(key, { id, rect: rectText, fpX: xText, fpY: yText }, sig)) {
    return undefined;
  }
  const hasRect = params.has("rect");
  const hasFocal = params.has("fp-x") || params.has("fp-y");
  if (hasRect && !RECT.test(rectText)) return undefined;
  if (hasFocal && !(params.has("fp-x") && params.has("fp-y"))) return undefined;
  if (hasFocal && !(FOCAL.test(xText) && FOCAL.test(yText))) return undefined;
  if (!hasRect && !hasFocal) return undefined;
  const rect = hasRect ? parseRect(rectText) : undefined;
  const focal = hasFocal ? { x: Number(xText), y: Number(yText) } : undefined;
  return {
    rectText: hasRect ? rectText : undefined,
    rect,
    focalText: hasFocal ? { x: xText, y: yText } : undefined,
    focal,
    sig,
  };
}

function parseRect(text: string): Rect {
  const [x = 0, y = 0, width = 0, height = 0] = text.split(",").map(Number);
  return { x, y, width, height };
}

// Rule 9. The shape's height, at the snapped width, nearest to the wanted one by ratio.
function heightFor(
  width: number,
  asked: { height: number; width: number },
  extra: Rect | undefined,
): number {
  const wanted = (width * asked.height) / asked.width;
  const shapes: (readonly [number, number])[] = extra
    ? [...SHAPES, [extra.width, extra.height]]
    : [...SHAPES];
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [shapeWidth, shapeHeight] of shapes) {
    const height = Math.max(1, Math.round((width * shapeHeight) / shapeWidth));
    const distance = Math.abs(Math.log(height / wanted));
    if (distance < bestDistance) {
      best = height;
      bestDistance = distance;
    }
  }
  return best;
}

// Rule 6 order: rect, fp-x, fp-y, sig, width, height, q.
function snappedQuery(
  signature: HonouredSignature | undefined,
  width: number | undefined,
  height: number | undefined,
  quality: Quality,
  hasRequestedWidth: boolean,
): string {
  const parts: string[] = [];
  if (signature) {
    if (signature.rectText !== undefined) parts.push(`rect=${signature.rectText}`);
    if (signature.focalText)
      parts.push(`fp-x=${signature.focalText.x}`, `fp-y=${signature.focalText.y}`);
    parts.push(`sig=${signature.sig}`);
  }
  if (width !== undefined) parts.push(`width=${width}`);
  if (height !== undefined) parts.push(`height=${height}`);
  if (quality === 60 && (hasRequestedWidth || signature?.rect !== undefined)) parts.push("q=60");
  return parts.join("&");
}

// The known names and values of a query, sorted, for comparing two of them.
function knownEntries(params: URLSearchParams): string[] {
  return [...params.entries()]
    .filter(([name]) => KNOWN.has(name))
    .map(([name, value]) => `${name}\u0000${value}`)
    .sort();
}

export function snapParams(id: string, params: URLSearchParams, key: string): SnappedParams {
  const signature = honouredSignature(id, params, key);
  const asked = numberOf(params, "width") ?? numberOf(params, "w");
  const dpr = Math.min(numberOf(params, "dpr") ?? 1, MAX_DPR);
  // Rule 8: the first step that holds the width, or 3840.
  const width =
    asked === undefined
      ? undefined
      : (WIDTHS.find((step) => step >= Math.round(asked * dpr)) ?? MAX_WIDTH);
  // Rule 9: a height needs a width, and fit=max or fit=clip drops it.
  const fit = params.get("fit");
  const askedHeight = numberOf(params, "height") ?? numberOf(params, "h");
  const height =
    width !== undefined &&
    asked !== undefined &&
    askedHeight !== undefined &&
    fit !== "max" &&
    fit !== "clip"
      ? heightFor(width, { height: askedHeight, width: asked }, signature?.rect)
      : undefined;
  // Rule 10: only 60 is written, and only when there is a width or a signed rect.
  const q = numberOf(params, "q");
  const quality: Quality = q !== undefined && q < 67.5 ? 60 : 75;
  // Rule 13: a rect with no width is served at 3840.
  const pictureWidth = width ?? (signature?.rect ? MAX_WIDTH : undefined);

  const query = snappedQuery(signature, width, height, quality, asked !== undefined);
  const snapped =
    knownEntries(params).join("\u0001") === knownEntries(new URLSearchParams(query)).join("\u0001");
  const picture: PictureRequest | undefined =
    pictureWidth === undefined
      ? undefined
      : {
          width: pictureWidth,
          height,
          quality,
          rect: signature?.rect,
          focal: signature?.focal,
        };
  return { query, snapped, picture };
}
