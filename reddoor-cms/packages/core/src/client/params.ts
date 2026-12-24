import type { Schema } from "../schema/types.ts";
import { QueryError } from "./errors.ts";

// The options a caller may pass. Anything else is refused, because ignoring a filter would show
// the wrong pages. fetchOptions, signal and pageSize are accepted and do nothing.
export interface Ordering {
  field: string;
  direction?: "asc" | "desc";
}
export interface QueryParams {
  lang?: string;
  fetchLinks?: string | readonly string[];
}
export interface ListParams extends QueryParams {
  orderings?: string | Ordering | readonly (string | Ordering)[];
}

// Where an ordering reads its value: a publication date, or one field of a type.
export type SortSource =
  | { kind: "published"; which: "first" | "last" }
  | { kind: "field"; type: string; field: string; fieldType: string };
export interface SortSpec {
  source: SortSource;
  direction: "asc" | "desc";
}

export interface ReadOptions {
  lang: string | undefined;
  // Type id to the names of its fields that fetchLinks asks for.
  fetch: Map<string, string[]>;
  orderings: SortSpec[];
}

const OPTION_KEYS = new Set(["lang", "fetchLinks", "fetchOptions", "signal", "pageSize"]);
// Field types that have an order. Anything else (Image, Group, Link, Slices) is refused.
const SORTABLE = new Set([
  "UID",
  "Text",
  "StructuredText",
  "Select",
  "Boolean",
  "Number",
  "Color",
  "Date",
  "Timestamp",
]);

export function requireString(name: string, value: unknown): string {
  if (typeof value !== "string") throw new QueryError(`${name} must be a string.`);
  return value;
}

// Reads one ordering: an object, or Prismic's text form "my.type.field desc".
function readOrdering(entry: unknown, schema: Schema): SortSpec {
  let field: string;
  let direction: unknown;
  if (typeof entry === "object" && entry !== null) {
    const object = entry as Record<string, unknown>;
    for (const key of Object.keys(object)) {
      if (object[key] === undefined || key === "field" || key === "direction") continue;
      throw new QueryError(`orderings: the key "${key}" is not supported.`);
    }
    const named = object.field ?? "";
    if (typeof named !== "string") throw new QueryError("orderings: field must be a string.");
    field = named;
    direction = object.direction === undefined ? "asc" : object.direction;
  } else {
    const text = entry ?? "";
    if (typeof text !== "string") {
      throw new QueryError("orderings: an entry must be a string or an object.");
    }
    const words = text.trim().split(/\s+/);
    field = words[0] ?? "";
    direction = words.length > 2 ? "" : (words[1] ?? "asc");
  }
  if (direction !== "asc" && direction !== "desc") {
    throw new QueryError(`orderings: the direction of "${field}" must be asc or desc.`);
  }
  if (field === "document.first_publication_date") {
    return { source: { kind: "published", which: "first" }, direction };
  }
  if (field === "document.last_publication_date") {
    return { source: { kind: "published", which: "last" }, direction };
  }
  const parts = field.split(".");
  const type = parts.length === 3 && parts[0] === "my" ? parts[1] : undefined;
  const typeDef =
    type !== undefined && Object.hasOwn(schema.types, type) ? schema.types[type] : undefined;
  const fieldId = parts[2];
  const def =
    typeDef && fieldId !== undefined && Object.hasOwn(typeDef.fields, fieldId)
      ? typeDef.fields[fieldId]
      : undefined;
  if (type === undefined || fieldId === undefined || !def) {
    throw new QueryError(
      `orderings: "${field}" is not a publication date or a my.type.field of this site's models.`,
    );
  }
  if (!SORTABLE.has(def.type)) {
    throw new QueryError(`orderings: "${field}" is a ${def.type} field, which has no order.`);
  }
  return {
    source: { kind: "field", type, field: fieldId, fieldType: def.type },
    direction,
  };
}

// Checks and reads the options of one call. `listing` is true for the two methods that return
// lists, the only ones that take orderings. Throws QueryError; the caller turns it into a rejection.
export function readOptions(raw: unknown, schema: Schema, listing: boolean): ReadOptions {
  const out: ReadOptions = { lang: undefined, fetch: new Map(), orderings: [] };
  if (raw === undefined) return out;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new QueryError("The options must be an object.");
  }
  const options = raw as Record<string, unknown>;
  for (const key of Object.keys(options)) {
    if (options[key] === undefined || OPTION_KEYS.has(key)) continue;
    if (key === "orderings" && listing) continue;
    throw new QueryError(`The option "${key}" is not supported.`);
  }
  if (options.lang !== undefined) out.lang = requireString("lang", options.lang);

  if (options.fetchLinks !== undefined) {
    const items: unknown[] = Array.isArray(options.fetchLinks)
      ? options.fetchLinks
      : [options.fetchLinks];
    for (const item of items) {
      if (typeof item !== "string") throw new QueryError("fetchLinks must be a string.");
      for (const piece of item.split(",")) {
        const name = piece.trim();
        const [typeId, fieldId, ...rest] = name.split(".");
        const typeDef =
          typeId !== undefined && Object.hasOwn(schema.types, typeId)
            ? schema.types[typeId]
            : undefined;
        if (
          !typeDef ||
          typeId === undefined ||
          fieldId === undefined ||
          rest.length > 0 ||
          !Object.hasOwn(typeDef.fields, fieldId)
        ) {
          throw new QueryError(`fetchLinks: "${name}" is not a type.field of this site's models.`);
        }
        const names = out.fetch.get(typeId) ?? [];
        if (!names.includes(fieldId)) names.push(fieldId);
        out.fetch.set(typeId, names);
      }
    }
  }

  if (listing && options.orderings !== undefined) {
    const entries: unknown[] = Array.isArray(options.orderings)
      ? options.orderings
      : [options.orderings];
    // An entry whose field is already listed is skipped: the first decides the order.
    const listed = new Set<string>();
    for (const entry of entries) {
      const spec = readOrdering(entry, schema);
      const source = spec.source;
      const name =
        source.kind === "published"
          ? `document.${source.which}`
          : `my.${source.type}.${source.field}`;
      if (listed.has(name)) continue;
      listed.add(name);
      out.orderings.push(spec);
    }
  }
  return out;
}
