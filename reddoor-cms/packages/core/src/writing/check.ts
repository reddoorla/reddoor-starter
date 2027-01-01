// What a page may hold when it is written: the validator's rules, and those that need more than
// the schema. Rules 13 to 19 of docs/tasks/14-writing.md.
import { sql, type Kysely } from "kysely";
import { idsIn } from "../client/client.ts";
import { completeAddress } from "../client/images.ts";
import type { Database } from "../db/schema.ts";
import type { DocumentDetail } from "../reading/documents.ts";
import { isRecord, isString, type Dict } from "../schema/guards.ts";
import { messageOf } from "../schema/messages.ts";
import type { Schema } from "../schema/types.ts";
import { HIDDEN_CHARACTER, validateDocument } from "../schema/validate.ts";
import { storedForm, type Making } from "./stored.ts";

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

// The field may be made of the sender's own keys, which can be as long as the body.
export const bad = (field: string, message: string, code = "bad_body"): Refused =>
  new Refused({ status: 400, code, message, field: field.slice(0, 200) });

export interface PictureUse {
  field: string;
  url: string;
}

export interface CheckedData {
  json: string;
  pictures: PictureUse[];
  /** The paths of what the page keeps though a new one could not have it. */
  unknown: string[];
}

// Filled in, a page must still fit in the body that saves it back, with a version and a release.
const DATA_MAX = 999_900;
const NOT_OURS = "This picture or file is not one of this site's.";
const PICTURE = /^\/cms\/media\/([\w-]+)\/([\w.-]+)(?:\?.*)?$/;
const SIGNATURE = /&sig=[\w-]+$/;

/**
 * Checks a page's data. What is checked is the text that is stored, and nothing is changed after.
 * `held` gives what the page holds already, some of which it may keep. A new page has none.
 */
export function checkData(
  { schema, publicOrigin }: { schema: Schema; publicOrigin: string },
  type: string,
  data: Dict,
  held?: () => unknown[],
): CheckedData {
  const making: Making = { publicOrigin, isNew: held === undefined };
  const { data: stored, pictures, wrong, odd } = storedForm(schema, type, data, making);
  const json = JSON.stringify(stored);
  // The validator wants a picture's address whole, and ours are stored without their domain.
  const whole = JSON.parse(json, (key, value: unknown) =>
    key === "url" && isString(value) && value.startsWith("/cms/media/")
      ? `https://cms.invalid${value}`
      : value,
  ) as Dict;
  const at = (path: string) => (path === "" ? "data" : `data/${path}`);
  const [first] = validateDocument(schema, { type, data: whole }, { root: "" }).errors;
  if (first !== undefined) {
    const { path, code } = first;
    throw bad(at(path), code === "bad_image_url" ? NOT_OURS : messageOf(first), code);
  }
  if (Buffer.byteLength(json) > DATA_MAX) {
    throw bad("data", "With its empty fields filled in, this page is too large.", "too_large");
  }
  const [worst] = wrong;
  if (worst !== undefined) throw bad(at(worst.field()), worst.message, worst.code);
  if (odd.length > 0) {
    const known = new Set(
      (held?.() ?? []).flatMap((old) =>
        storedForm(schema, type, old as Dict, making).odd.map(({ place }) => place()),
      ),
    );
    const added = odd.find(({ place }) => !known.has(place()));
    if (added !== undefined) throw bad(at(added.field()), added.message, added.code);
  }
  const uses = pictures.map(({ field, url }) => ({ field: at(field()), url }));
  return { json, pictures: uses, unknown: odd.map(({ path }) => path()) };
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
    if (HIDDEN_CHARACTER.test(path + String(note.sample))) {
      const message = "a zero-width or invisible character is in this note";
      throw bad(`meta/${path}`, message, "hidden_character");
    }
  }
  return JSON.stringify(meta);
}
