import type { Sharp } from "sharp";
import type { PictureRequest, Quality, Rect } from "./params.ts";
import { MAX_ORIGINAL_PIXELS } from "./clean.ts";

// What to cut, how large and in which format (rules 15 to 20).

export type PictureFormat = "avif" | "webp" | "jpeg" | "png";

export interface Cut {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PicturePlan {
  format: PictureFormat;
  quality: Quality;
  width: number;
  height: number;
  cut: Cut;
  signed: boolean;
  variant: string;
}

const MAX_SIDE = 16_383;
const AVIF_PIXELS = 8_294_400;
const WEBP_JPEG_PIXELS = 24_000_000;
const PNG_PIXELS = 4_900_000;

// Rule 15.1: the rect, cut back to the picture's edges; a rect that starts past them is none.
function areaOf(
  source: { width: number; height: number },
  rect: Rect | undefined,
): { left: number; top: number; width: number; height: number; fromRect: boolean } {
  if (!rect || rect.x >= source.width || rect.y >= source.height) {
    return { left: 0, top: 0, width: source.width, height: source.height, fromRect: false };
  }
  return {
    left: rect.x,
    top: rect.y,
    width: Math.min(rect.width, source.width - rect.x),
    height: Math.min(rect.height, source.height - rect.y),
    fromRect: true,
  };
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

export function planPicture(
  source: { width: number; height: number },
  request: PictureRequest,
  asked: PictureFormat,
): PicturePlan {
  const area = areaOf(source, request.rect);
  // Rule 15.2 and 15.3: the shape, then the largest of it that is no wider than asked and fits.
  const ratio =
    request.height === undefined ? area.width / area.height : request.width / request.height;
  let width = Math.min(request.width, area.width, area.height * ratio);
  let height = width / ratio;

  // Rule 16: sides first, then the format's pixel limit, then the rounding.
  const sideScale = Math.min(1, MAX_SIDE / width, MAX_SIDE / height);
  width *= sideScale;
  height *= sideScale;
  let format = asked;
  if (format === "avif" && width * height > AVIF_PIXELS) format = "webp";
  const limit = format === "avif" ? AVIF_PIXELS : format === "png" ? PNG_PIXELS : WEBP_JPEG_PIXELS;
  if (width * height > limit) {
    const scale = Math.sqrt(limit / (width * height));
    width *= scale;
    height *= scale;
  }
  const finalWidth = Math.max(1, Math.round(width));
  const finalHeight = Math.max(1, Math.round(height));

  // Rule 15.5: the cut has the final size's shape and lies inside the area, around the focal point.
  let cut: Cut = { left: area.left, top: area.top, width: area.width, height: area.height };
  let focalMoved = false;
  if (request.height !== undefined) {
    const finalShape = finalWidth / finalHeight;
    const cutWidth = clamp(
      Math.round(Math.min(area.width, area.height * finalShape)),
      1,
      area.width,
    );
    const cutHeight = clamp(
      Math.round(Math.min(area.height, area.width / finalShape)),
      1,
      area.height,
    );
    const centredLeft = Math.round(area.left + area.width / 2 - cutWidth / 2);
    const centredTop = Math.round(area.top + area.height / 2 - cutHeight / 2);
    const place = (low: number, span: number, cutSpan: number, centre: number) =>
      clamp(Math.round(centre - cutSpan / 2), low, low + span - cutSpan);
    const focal = request.focal;
    const left = focal
      ? place(area.left, area.width, cutWidth, area.left + focal.x * area.width)
      : centredLeft;
    const top = focal
      ? place(area.top, area.height, cutHeight, area.top + focal.y * area.height)
      : centredTop;
    focalMoved = focal !== undefined && (left !== centredLeft || top !== centredTop);
    cut = { left, top, width: cutWidth, height: cutHeight };
  }

  // Rule 17. A crop says so: on a thin area it can round to the size of the whole.
  let variant = `width=${finalWidth}&height=${finalHeight}&fm=${format}&q=${request.quality}`;
  if (cut.width !== area.width || cut.height !== area.height) variant += "&fit=crop";
  const rectUsed = area.fromRect;
  if (rectUsed && request.rect) {
    const { x, y, width: rw, height: rh } = request.rect;
    variant += `&rect=${x},${y},${rw},${rh}`;
  }
  if (focalMoved && request.focal) {
    variant += `&fp-x=${request.focal.x}&fp-y=${request.focal.y}`;
  }

  return {
    format,
    quality: request.quality,
    width: finalWidth,
    height: finalHeight,
    cut,
    signed: rectUsed || focalMoved,
    variant,
  };
}

// Rule 20.
function encode(image: Sharp, plan: PicturePlan): Sharp {
  const high = plan.quality === 75;
  switch (plan.format) {
    case "avif":
      return image.avif({ quality: high ? 50 : 40, effort: 2 });
    case "webp":
      return image.webp({ quality: high ? 75 : 60 });
    case "jpeg":
      return image.jpeg({ quality: high ? 75 : 60 });
    case "png":
      return image.png();
  }
}

// Rule 18: an animation gives undefined, and is sent as it is.
export async function makePicture(
  original: Uint8Array,
  plan: PicturePlan,
): Promise<Uint8Array | undefined> {
  const { default: sharp } = await import("sharp");
  const probe = await sharp(original, { animated: true, limitInputPixels: false }).metadata();
  if ((probe.pages ?? 1) > 1) return undefined;
  const cut = sharp(original, { limitInputPixels: MAX_ORIGINAL_PIXELS })
    .extract(plan.cut)
    .resize(plan.width, plan.height, { fit: "fill" });
  return new Uint8Array(await encode(cut, plan).toBuffer());
}
