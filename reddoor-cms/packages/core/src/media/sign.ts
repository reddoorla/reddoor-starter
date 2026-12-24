import { createHmac, timingSafeEqual } from "node:crypto";

// The part of an image address a signature covers. rect, fpX and fpY are "" when there is none.
export interface SignedImage {
  id: string;
  rect: string;
  fpX: string;
  fpY: string;
}

// Rule 28: the five parts, joined with a newline, so no value can move into its neighbour.
function signedMessage(image: SignedImage): string {
  return ["cms-image-v1", image.id, image.rect, image.fpX, image.fpY].join("\n");
}

// HMAC-SHA256 in base64url, cut to its first 22 characters (132 bits).
export function imageSignature(key: string, image: SignedImage): string {
  return createHmac("sha256", key)
    .update(signedMessage(image), "utf8")
    .digest("base64url")
    .slice(0, 22);
}

// Compares byte lengths before timingSafeEqual, which throws on unequal lengths. An absent query
// parameter arrives as null, whatever the type says.
export function verifyImageSignature(key: string, image: SignedImage, signature: string): boolean {
  if (typeof signature !== "string") return false;
  const expected = Buffer.from(imageSignature(key, image), "utf8");
  const given = Buffer.from(signature, "utf8");
  if (given.length !== expected.length) return false;
  return timingSafeEqual(expected, given);
}
