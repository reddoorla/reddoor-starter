import { imageSignature } from "../media/sign.ts";

// A stored address: /cms/media/<id>/<name>, with an optional query of the crop and focal point.
const STORED = /^(\/cms\/media\/([A-Za-z0-9_-]{1,64})\/[A-Za-z0-9._-]+)(?:\?(.*))?$/;
const RECT = /^\d{1,5},\d{1,5},(?!0+,)\d{1,5},(?!0+$)\d{1,5}$/;
const FOCAL = /^(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)$/;

// Completes one stored address with the public origin. A query is written afresh from the three
// known parameters and signed; anything else in it is dropped. With nothing to sign, the address
// has no query at all.
export function completeAddress(origin: string, imageKey: string, stored: string): string {
  const match = STORED.exec(stored);
  if (!match) return origin + stored;
  const path = match[1] ?? "";
  const id = match[2] ?? "";
  const params = new URLSearchParams(match[3] ?? "");
  const rectRead = params.get("rect");
  const rect = rectRead !== null && RECT.test(rectRead) ? rectRead : "";
  const xRead = params.get("fp-x");
  const yRead = params.get("fp-y");
  const hasFocal = xRead !== null && yRead !== null && FOCAL.test(xRead) && FOCAL.test(yRead);
  const fpX = hasFocal ? xRead : "";
  const fpY = hasFocal ? yRead : "";
  if (rect === "" && fpX === "") return origin + path;
  const parts: string[] = [];
  if (rect !== "") parts.push(`rect=${rect}`);
  if (fpX !== "") parts.push(`fp-x=${fpX}`, `fp-y=${fpY}`);
  parts.push(`sig=${imageSignature(imageKey, { id, rect, fpX, fpY })}`);
  return `${origin}${path}?${parts.join("&")}`;
}
