import { createHash } from "node:crypto";
import type { Db } from "../db/open.ts";
import type { OriginalMime } from "./clean.ts";
import { snapParams } from "./params.ts";
import { makePicture, planPicture, type PictureFormat } from "./picture.ts";
import type { OriginalsStore } from "./store.ts";

// Answers /cms/media/<id>/<name> (rules 1 to 29).

export interface MediaHandlerOptions {
  db: Db;
  imageKey: string;
  originals: OriginalsStore;
  variants?: OriginalsStore; // absent: pictures are made and not kept
  onError?: (error: unknown) => void;
}

export type MediaHandler = (request: Request) => Promise<Response>;

const PATH = /^\/cms\/media\/([A-Za-z0-9_-]{1,64})\/([A-Za-z0-9._-]+)$/;
const SERVED: Record<OriginalMime, true> = {
  "image/jpeg": true,
  "image/png": true,
  "image/webp": true,
  "image/avif": true,
  "image/gif": true,
  "image/svg+xml": true,
  "application/pdf": true,
};
const PICTURE_TYPE: Record<PictureFormat, string> = {
  avif: "image/avif",
  webp: "image/webp",
  jpeg: "image/jpeg",
  png: "image/png",
};
// Rule 18: the types that are resized, and each one's own picture format.
const FORMAT_OF = new Map<string, PictureFormat>([
  ["image/jpeg", "jpeg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/avif", "avif"],
]);
const NO_STORE = "no-store";
const PICTURE_CACHE = "public, max-age=31536000, immutable";
const REDIRECT_CACHE = "public, max-age=3600";

// Rule 19: AVIF when Accept names it, else WebP, else the original's own type. A type with q=0
// does not count.
function chooseFormat(accept: string, own: PictureFormat): PictureFormat {
  const named = new Set<string>();
  for (const part of accept.split(",")) {
    const [type = "", ...params] = part.split(";");
    const refused = params.some((param) => {
      const match = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(param);
      return match !== null && Number(match[1]) === 0;
    });
    if (!refused) named.add(type.trim().toLowerCase());
  }
  if (named.has("image/avif")) return "avif";
  if (named.has("image/webp")) return "webp";
  return own;
}

function refusal(
  method: string,
  status: number,
  code: string,
  message: string,
  allow?: string,
): Response {
  const headers = new Headers({
    "Cache-Control": NO_STORE,
    "Content-Type": "application/json",
    "X-Content-Type-Options": "nosniff",
  });
  if (allow) headers.set("Allow", allow);
  const body = method === "HEAD" ? null : JSON.stringify({ error: { code, message } });
  return new Response(body, { status, headers });
}

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": REDIRECT_CACHE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function send(head: boolean, bytes: Uint8Array, headers: Record<string, string>): Response {
  return new Response(head ? null : (bytes as Uint8Array<ArrayBuffer>), {
    status: 200,
    headers,
  });
}

// Rule 21, for an original as stored.
function originalResponse(head: boolean, mime: string, bytes: Uint8Array): Response {
  const served = Object.hasOwn(SERVED, mime) ? (mime as OriginalMime) : undefined;
  const headers: Record<string, string> = {
    "Content-Type": served ?? "application/octet-stream",
    "Content-Length": String(bytes.byteLength),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": PICTURE_CACHE,
  };
  if (!served) headers["Content-Disposition"] = "attachment";
  if (served === "image/svg+xml") headers["Content-Security-Policy"] = "sandbox";
  if (served === "application/pdf") headers["Content-Disposition"] = "inline";
  return send(head, bytes, headers);
}

// Rule 21, for a picture: the type follows Accept, so Vary says so.
function pictureResponse(head: boolean, format: PictureFormat, bytes: Uint8Array): Response {
  return send(head, bytes, {
    "Content-Type": PICTURE_TYPE[format],
    "Content-Length": String(bytes.byteLength),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": PICTURE_CACHE,
    Vary: "Accept",
  });
}

interface AssetRow {
  filename: string;
  mime: string;
  width: number | null;
  height: number | null;
  store_key: string;
}

export function createMediaHandler(options: MediaHandlerOptions): MediaHandler {
  const { imageKey, onError } = options;
  if (typeof imageKey !== "string" || imageKey.length < 32) {
    throw new Error("imageKey must be a string of at least 32 characters.");
  }
  // Rule 28: an onError that throws, or whose promise rejects, is ignored.
  const report = (error: unknown): void => {
    try {
      const returned: unknown = onError?.(error);
      Promise.resolve(returned).catch(() => undefined);
    } catch {
      // ignored
    }
  };

  async function answer(request: Request): Promise<Response> {
    const head = request.method === "HEAD";
    if (request.method !== "GET" && !head) {
      return refusal(
        request.method,
        405,
        "method_not_allowed",
        "Only GET and HEAD are answered here.",
        "GET, HEAD",
      );
    }
    const url = new URL(request.url);
    const match = PATH.exec(url.pathname);
    if (!match)
      return refusal(request.method, 404, "not_found", "There is no file at this address.");
    const id = match[1] ?? "";
    const name = match[2] ?? "";
    const snapped = snapParams(id, url.searchParams, imageKey);
    if (!snapped.snapped) {
      return redirect(`/cms/media/${id}/${name}${snapped.query ? `?${snapped.query}` : ""}`);
    }

    const { db, originals, variants } = options;
    const row = (await db.kysely
      .selectFrom("assets")
      .select(["filename", "mime", "width", "height", "store_key"])
      .where("id", "=", id)
      .executeTakeFirst()) as AssetRow | undefined;
    if (!row || row.filename !== name) {
      return refusal(request.method, 404, "not_found", "There is no file at this address.");
    }

    const own = FORMAT_OF.get(row.mime);
    const picture = snapped.picture;
    const original = async (): Promise<Uint8Array> => {
      const bytes = await originals.get(row.store_key);
      if (!bytes) throw new Error(`${row.store_key} is not in the store.`);
      return bytes;
    };
    const { width, height } = row;
    const sized = width !== null && height !== null && width >= 1 && height >= 1;
    if (picture === undefined || own === undefined || !sized) {
      return originalResponse(head, row.mime, await original());
    }

    const asked = chooseFormat(request.headers.get("Accept") ?? "", own);
    const plan = planPicture({ width, height }, picture, asked);

    if (variants) {
      let stored: Uint8Array | undefined;
      try {
        const found = await db.kysely
          .selectFrom("asset_variants")
          .select("store_key")
          .where("asset_id", "=", id)
          .where("variant", "=", plan.variant)
          .executeTakeFirst();
        if (found) stored = await variants.get(found.store_key);
      } catch (error) {
        report(error);
      }
      if (stored) return pictureResponse(head, plan.format, stored);
    }

    const bytes = await original();
    let made: Uint8Array | undefined;
    try {
      made = await makePicture(bytes, plan);
    } catch (error) {
      report(error);
      return refusal(request.method, 500, "picture_failed", "The picture could not be made.");
    }
    if (!made) return originalResponse(head, row.mime, bytes);

    if (variants && !db.readOnly) {
      try {
        const key = `variants/${createHash("sha256").update(made).digest("hex")}`;
        await variants.put(key, made);
        await db.kysely
          .insertInto("asset_variants")
          .values({
            asset_id: id,
            variant: plan.variant,
            signed: plan.signed ? 1 : 0,
            store_key: key,
            created_at: new Date().toISOString(),
          })
          .onConflict((conflict) =>
            conflict.columns(["asset_id", "variant"]).doUpdateSet({
              store_key: (eb) => eb.ref("excluded.store_key"),
            }),
          )
          .execute();
      } catch (error) {
        report(error);
      }
    }
    return pictureResponse(head, plan.format, made);
  }

  return async (request) => {
    try {
      return await answer(request);
    } catch (error) {
      report(error);
      return refusal(request.method, 503, "unavailable", "The file could not be read.");
    }
  };
}
