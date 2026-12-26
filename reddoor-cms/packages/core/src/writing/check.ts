// What a page may hold when it is written: the validator's rules, and those that need more than
// the schema. Rules 13 to 20 of docs/tasks/14-writing.md.
import { sql, type Kysely } from "kysely";
import { idsIn } from "../client/client.ts";
import { completeAddress } from "../client/images.ts";
import type { Database } from "../db/schema.ts";
import type { DocumentDetail } from "../reading/documents.ts";
import { isRecord, isString, type Dict } from "../schema/guards.ts";
import { messageOf } from "../schema/messages.ts";
import type { Schema } from "../schema/types.ts";
import { validateDocument } from "../schema/validate.ts";

export interface Refusal {
  status: 400 | 404 | 409;
  code: string;
  message: string;
  field?: string;
  /** With `address_taken` and `only_one`, the page that is in the way; else the page as it is. */
  document?: DocumentDetail | { id: string; title: string };
  /** The release that is in the way. Null: the page has no draft, so it is in none. */
  release?: { id: string; name: string } | null;
}

/** Ends a write. Thrown inside its transaction, so nothing of it stays. */
export class Refused extends Error {
  readonly refusal: Refusal;

  constructor(refusal: Refusal) {
    super(refusal.message);
    this.refusal = refusal;
  }
}

export const bad = (field: string, message: string, code = "bad_body"): Refused =>
  new Refused({ status: 400, code, message, field });

export interface PictureUse {
  field: string;
  url: string;
}

export interface CheckedData {
  json: string;
  pictures: PictureUse[];
  unknown: string[];
}

const DOCUMENT_LINK_KEYS = new Set(["link_type", "id", "key", "text", "variant", "target"]);
const NOT_OURS = "This picture or file is not one of this site's.";
const PICTURE = /^\/cms\/media\/([\w-]{1,64})\/([\w.-]+)(?:\?.*)?$/;
const SIGNATURE = /&sig=[\w-]+$/;

const isFile = (value: Dict): boolean =>
  isString(value.url) && (value.link_type === "Media" || isRecord(value.dimensions));

// The data as it is stored: a link to a document keeps its id and what is its own, and the rest is
// filled in when it is read. On the way, notes every address inside a picture or a file.
function tidy(value: unknown, field: string, pictures: PictureUse[], inFile = false): unknown {
  if (Array.isArray(value)) {
    return value.map((item, index) => tidy(item, `${field}/${index}`, pictures, inFile));
  }
  if (!isRecord(value)) return value;
  const file = isFile(value);
  const markup = file || Object.hasOwn(value, "link_type") || Array.isArray(value.spans);
  for (const [key, child] of Object.entries(value)) {
    // The validator joins a field's path with "/", and the unknown ones are looked up by it.
    if (key.includes("/")) throw bad(field, "A key can't have a slash in it.", "bad_key");
    // Spread onto an element by a component, `onclick` would run. A picture's views are objects.
    if (markup && /^on/i.test(key) && !isRecord(child)) {
      throw bad(`${field}/${key}`, "A link, a picture or a text can't have this.", "bad_key");
    }
  }
  const link = value.link_type === "Document";
  const inside = inFile || file;
  if (inside && !link && isString(value.url)) {
    pictures.push({ field: `${field}/url`, url: value.url });
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !link || DOCUMENT_LINK_KEYS.has(key))
      .map(([key, child]) => [
        key,
        // A picture's linkTo is a link, and may go where a link may.
        tidy(child, `${field}/${key}`, pictures, inside && key !== "linkTo"),
      ]),
  );
}

// An unknown field as one text: where it is, and what it holds whatever the order of its keys. A
// row's number is left out and a block is told by its layout, so a field keeps its place when its
// row or block is moved or duplicated.
function placed(data: unknown, path: string): string {
  let value = data;
  const place = path.split("/").map((part) => {
    if (!Array.isArray(value)) {
      value = isRecord(value) ? value[part] : undefined;
      return part;
    }
    value = value[Number(part)];
    return isRecord(value) && isString(value.slice_type) ? [value.slice_type, value.variation] : 0;
  });
  return JSON.stringify([place, value], (_key, part: unknown) =>
    isRecord(part)
      ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)))
      : part,
  );
}

/** Checks a page's data. `held` gives what the page holds already: its unknown fields may stay. */
export function checkData(
  schema: Schema,
  type: string,
  data: Dict,
  held: () => unknown[],
): CheckedData {
  // The validator wants a picture's address whole, and ours are stored without their domain.
  const whole = JSON.parse(JSON.stringify(data), (key, value: unknown) =>
    key === "url" && isString(value) && value.startsWith("/cms/media/")
      ? `https://cms.invalid${value}`
      : value,
  ) as Dict;
  const { errors, unknown } = validateDocument(schema, { type, data: whole });
  const [first] = errors;
  if (first !== undefined) {
    const { path, code } = first;
    const message = code === "bad_image_url" ? NOT_OURS : messageOf(first);
    throw bad(path === "data" ? path : `data/${path}`, message, code);
  }
  for (const [id, field] of Object.entries(schema.types[type]?.fields ?? {})) {
    if (field.type === "UID" && Object.hasOwn(data, id) && data[id] !== null) {
      throw bad(`data/${id}`, "Give the address as uid, beside data.");
    }
  }
  const pictures: PictureUse[] = [];
  const stored = tidy(data, "data", pictures);
  if (unknown.length > 0) {
    const known = new Set(
      held().flatMap((old) =>
        validateDocument(schema, { type, data: old as Dict }).unknown.map((path) =>
          placed(old, path),
        ),
      ),
    );
    const added = unknown.find((path) => !known.has(placed(data, path)));
    if (added !== undefined) {
      throw bad(`data/${added}`, "This kind of page has no such field.", "unknown_field");
    }
  }
  return { json: JSON.stringify(stored), pictures, unknown };
}

/** Every address inside a picture or a file is of an asset we hold, as the client writes it. */
export async function checkPictures(
  tx: Kysely<Database>,
  imageKey: string,
  pictures: readonly PictureUse[],
): Promise<void> {
  if (pictures.length === 0) return;
  const uses = pictures.map(({ field, url }) => {
    const [, id = "", name = ""] = PICTURE.exec(url) ?? [];
    // Written afresh, an address with anything but a crop and a focal point comes out different.
    const plain = completeAddress("", imageKey, url).replace(SIGNATURE, "") === url;
    if (id === "" || !plain) throw bad(field, NOT_OURS, "foreign_asset");
    return { field, url, id, name };
  });
  const { rows } = await sql<{
    id: string;
    filename: string;
    width: number | null;
    height: number | null;
  }>`select id, filename, width, height from assets
    where ${idsIn("id", new Set(uses.map(({ id }) => id)))}`.execute(tx);
  const assets = new Map(rows.map((row) => [row.id, row]));
  for (const { field, url, id, name } of uses) {
    const asset = assets.get(id);
    if (asset?.filename !== name) throw bad(field, NOT_OURS, "foreign_asset");
    const rect = new URL(url, "https://cms.invalid").searchParams.get("rect");
    if (rect === null) continue;
    const [x = 0, y = 0, width = 0, height = 0] = rect.split(",").map(Number);
    if (x + width > (asset.width ?? 0) || y + height > (asset.height ?? 0)) {
      throw bad(field, "The crop does not lie inside the picture.", "bad_rect");
    }
  }
}

/** A page's notes, by field: the sample text put there, and a picture marked decorative. */
export function checkMeta(meta: unknown): string {
  if (!isRecord(meta)) throw bad("meta", "Send the page's notes as an object.");
  for (const [path, note] of Object.entries(meta)) {
    const ok =
      isRecord(note) &&
      Object.keys(note).length > 0 &&
      Object.entries(note).every(([key, value]) =>
        key === "sample" ? isString(value) : key === "decorative" && value === true,
      );
    if (!ok) throw bad(`meta/${path}`, "A note is a sample text, or decorative: true, or both.");
  }
  return JSON.stringify(meta);
}
