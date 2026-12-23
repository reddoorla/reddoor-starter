import { isRecord, isString, type Dict } from "./guards.ts";
import type { FieldDef, Schema } from "./types.ts";

export interface Issue {
  path: string;
  code: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: Issue[];
  // Paths of keys in the data that the schema does not describe. Not errors.
  unknown: string[];
}

export interface ValidateOptions {
  isOwnAsset?: (url: string) => boolean;
}

interface Ctx {
  schema: Schema;
  isOwnAsset: ((url: string) => boolean) | undefined;
  errors: Issue[];
  unknown: string[];
  // Objects on the current path, so a cyclic value cannot recurse forever.
  ancestors: Set<object>;
}

const LINK_TYPES = ["Any", "Web", "Document", "Media"];
const BLOCK_TYPES = [
  "paragraph",
  "heading1",
  "heading2",
  "heading3",
  "heading4",
  "heading5",
  "heading6",
  "preformatted",
  "list-item",
  "o-list-item",
  "image",
  "embed",
];
const TEXT_BLOCK_TYPES = new Set(BLOCK_TYPES.slice(0, 8).concat(["list-item", "o-list-item"]));
const SPAN_TYPES = ["strong", "em", "hyperlink", "label"];
const SAFE_SCHEMES = new Set(["http", "https", "mailto", "tel"]);
const HIDDEN_CHARACTER = /[\u200B\u200C\u2063\u2064]/;

function at(prefix: string, key: string | number): string {
  return prefix === "" ? String(key) : `${prefix}/${String(key)}`;
}

function fail(ctx: Ctx, path: string, code: string, message: string): void {
  ctx.errors.push({ path, code, message });
}

function shape(ctx: Ctx, path: string, message: string): void {
  fail(ctx, path, "bad_shape", message);
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

// Removes C0 control characters and DEL, as a browser does before it reads a URL's scheme.
function stripControls(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code > 0x1f && code !== 0x7f) out += char;
  }
  return out;
}

// True for a relative path (/ or #), an empty address, or a web, mail or phone address.
function isSafeHref(raw: string): boolean {
  const cleaned = stripControls(raw).trim();
  if (cleaned === "" || cleaned.startsWith("/") || cleaned.startsWith("#")) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(cleaned)?.[1];
  return scheme !== undefined && SAFE_SCHEMES.has(scheme.toLowerCase());
}

// Rules 5 and 7 over a whole value, at any depth. Rule 5 runs on every object with a
// string link_type and url; rule 7 on every string. `hidden` turns rule 7 off for a caller
// that asks for it.
function scanValue(value: unknown, path: string, ctx: Ctx, hidden: boolean): void {
  if (typeof value === "string") {
    if (hidden && HIDDEN_CHARACTER.test(value)) {
      fail(ctx, path, "hidden_character", "a zero-width or invisible character is in this text");
    }
    return;
  }
  if (typeof value !== "object" || value === null) return;
  if (ctx.ancestors.has(value)) return;
  ctx.ancestors.add(value);
  if (Array.isArray(value)) {
    value.forEach((item: unknown, index) => scanValue(item, at(path, index), ctx, hidden));
  } else {
    const record: Dict = value as Dict;
    if (
      typeof record.link_type === "string" &&
      typeof record.url === "string" &&
      !isSafeHref(record.url)
    ) {
      fail(
        ctx,
        path,
        "bad_link_scheme",
        "this link address is not a relative path, http, https, mailto or tel",
      );
    }
    for (const [key, child] of Object.entries(record)) scanValue(child, at(path, key), ctx, hidden);
  }
  ctx.ancestors.delete(value);
}

// A value under a key the schema does not describe. Its strings and links are still checked.
function scanUnknown(value: unknown, path: string, ctx: Ctx): void {
  scanValue(value, path, ctx, true);
}

function validateLink(value: unknown, path: string, ctx: Ctx): void {
  if (!isRecord(value)) return shape(ctx, path, "a link must be an object");
  const linkType = value.link_type;
  if (!isString(linkType) || !LINK_TYPES.includes(linkType)) {
    return shape(
      ctx,
      at(path, "link_type"),
      "a link's link_type must be Any, Web, Document or Media",
    );
  }
  if (linkType === "Web" || linkType === "Media") {
    if (value.url !== undefined && !isString(value.url))
      shape(ctx, at(path, "url"), "a link url must be a string");
  }
  if (linkType === "Document") {
    if (value.id !== undefined && !isString(value.id))
      shape(ctx, at(path, "id"), "a document link id must be a string");
  }
}

function validateImage(value: unknown, path: string, ctx: Ctx): void {
  if (!isRecord(value)) return shape(ctx, path, "an image must be an object");
  if (Object.keys(value).length === 0) return;
  const { url, dimensions, alt } = value;
  if (
    !isString(url) ||
    !isRecord(dimensions) ||
    !isNumber(dimensions.width) ||
    !isNumber(dimensions.height)
  ) {
    return shape(ctx, path, "an image needs a string url and numeric dimensions");
  }
  if (alt !== undefined && alt !== null && !isString(alt))
    shape(ctx, at(path, "alt"), "image alt must be a string or null");
  if (ctx.isOwnAsset && !ctx.isOwnAsset(url)) {
    fail(ctx, at(path, "url"), "foreign_asset", "this image is not one of the site's own assets");
  }
}

function validateSpan(span: unknown, text: string, path: string, ctx: Ctx): void {
  if (!isRecord(span)) return shape(ctx, path, "a span must be an object");
  const type = span.type;
  if (!isString(type)) return shape(ctx, at(path, "type"), "a span needs a string type");
  if (!SPAN_TYPES.includes(type)) {
    return fail(
      ctx,
      at(path, "type"),
      "unknown_span",
      `span type "${type}" is not strong, em, hyperlink or label`,
    );
  }
  const { start, end } = span;
  if (!isInteger(start) || !isInteger(end))
    return shape(ctx, path, "a span's start and end must be integers");
  if (!(0 <= start && start < end && end <= text.length)) {
    fail(
      ctx,
      path,
      "span_range",
      `span ${start}..${end} is outside the text (length ${text.length})`,
    );
  }
  if (type === "hyperlink") validateLink(span.data, at(path, "data"), ctx);
}

function validateBlock(block: unknown, path: string, ctx: Ctx): void {
  // Rules 5 and 7 across the whole block: its spans, its data and any key it has.
  scanValue(block, path, ctx, true);
  if (!isRecord(block)) return shape(ctx, path, "a block must be an object");
  const type = block.type;
  if (!isString(type)) return shape(ctx, at(path, "type"), "a block needs a string type");
  if (!BLOCK_TYPES.includes(type))
    return fail(
      ctx,
      at(path, "type"),
      "unknown_block",
      `block type "${type}" is not one Prismic serves`,
    );
  if (type === "embed") return;
  if (type === "image") {
    const url = block.url;
    if (isString(url) && ctx.isOwnAsset && !ctx.isOwnAsset(url)) {
      fail(ctx, at(path, "url"), "foreign_asset", "this image is not one of the site's own assets");
    }
    return;
  }
  if (!TEXT_BLOCK_TYPES.has(type)) return;
  const text = block.text;
  if (!isString(text)) return shape(ctx, at(path, "text"), "a text block needs a string text");
  const spans = block.spans;
  if (!Array.isArray(spans))
    return shape(ctx, at(path, "spans"), "a text block's spans must be an array");
  spans.forEach((span: unknown, index) =>
    validateSpan(span, text, at(at(path, "spans"), index), ctx),
  );
}

function validateRichText(value: unknown, path: string, ctx: Ctx): void {
  if (!Array.isArray(value)) {
    scanValue(value, path, ctx, true);
    return shape(ctx, path, "rich text must be an array of blocks");
  }
  value.forEach((block: unknown, index) => validateBlock(block, at(path, index), ctx));
}

function validateGroup(
  fields: Readonly<Record<string, FieldDef>>,
  value: unknown,
  path: string,
  ctx: Ctx,
): void {
  if (!Array.isArray(value)) {
    scanValue(value, path, ctx, true);
    return shape(ctx, path, "a group must be an array of rows");
  }
  value.forEach((row: unknown, index) => {
    const rowPath = at(path, index);
    if (!isRecord(row)) {
      scanValue(row, rowPath, ctx, true);
      return shape(ctx, rowPath, "a group row must be an object");
    }
    validateFields(fields, row, rowPath, ctx);
  });
}

function validateSlice(choices: readonly string[], raw: unknown, path: string, ctx: Ctx): void {
  if (!isRecord(raw)) {
    scanValue(raw, path, ctx, true);
    return shape(ctx, path, "a slice must be an object");
  }
  for (const [key, value] of Object.entries(raw)) {
    if (key !== "primary" && key !== "items") scanValue(value, at(path, key), ctx, true);
  }
  if (!isString(raw.id)) shape(ctx, at(path, "id"), "a slice needs a string id");
  const sliceType = raw.slice_type;
  if (!isString(sliceType))
    return shape(ctx, at(path, "slice_type"), "a slice needs a string slice_type");
  const variationId = raw.variation;
  if (!isString(variationId))
    return shape(ctx, at(path, "variation"), "a slice needs a string variation");
  if (!choices.includes(sliceType)) {
    return fail(
      ctx,
      at(path, "slice_type"),
      "slice_not_allowed",
      `slice type "${sliceType}" is not in this zone's choices`,
    );
  }
  const model = Object.hasOwn(ctx.schema.slices, sliceType)
    ? ctx.schema.slices[sliceType]
    : undefined;
  const variation =
    model && Object.hasOwn(model.variations, variationId)
      ? model.variations[variationId]
      : undefined;
  if (!variation) {
    return fail(
      ctx,
      at(path, "variation"),
      "unknown_variation",
      `variation "${variationId}" is not in slice "${sliceType}"`,
    );
  }
  const primaryPath = at(path, "primary");
  if (isRecord(raw.primary)) {
    validateFields(variation.primary, raw.primary, primaryPath, ctx);
  } else {
    scanValue(raw.primary, primaryPath, ctx, true);
    shape(ctx, primaryPath, "a slice's primary must be an object");
  }
  const itemsPath = at(path, "items");
  if (raw.items !== undefined) {
    if (!Array.isArray(raw.items)) {
      scanValue(raw.items, itemsPath, ctx, true);
      return shape(ctx, itemsPath, "a slice's items must be an array");
    }
    raw.items.forEach((item: unknown, index) => {
      const itemPath = at(itemsPath, index);
      if (!isRecord(item)) {
        scanValue(item, itemPath, ctx, true);
        return shape(ctx, itemPath, "a slice item must be an object");
      }
      validateFields(variation.items, item, itemPath, ctx);
    });
  }
}

function validateSlices(choices: readonly string[], value: unknown, path: string, ctx: Ctx): void {
  if (!Array.isArray(value)) {
    scanValue(value, path, ctx, true);
    return shape(ctx, path, "a slice zone must be an array of slices");
  }
  value.forEach((slice: unknown, index) => validateSlice(choices, slice, at(path, index), ctx));
}

function validateLeaf(def: FieldDef, value: unknown, path: string, ctx: Ctx): void {
  switch (def.type) {
    case "Text":
    case "Color":
    case "UID":
    case "Date":
    case "Timestamp":
      if (value !== null && !isString(value))
        shape(ctx, path, `${def.type} must be a string or null`);
      return;
    case "Select":
      if (value === null) return;
      if (!isString(value)) return shape(ctx, path, "a Select must be a string or null");
      if (!def.config.options.includes(value)) {
        fail(ctx, path, "bad_option", `"${value}" is not one of this Select's options`);
      }
      return;
    case "Number":
      if (value !== null && !isNumber(value))
        shape(ctx, path, "a Number must be a finite number or null");
      return;
    case "Boolean":
      if (typeof value !== "boolean") shape(ctx, path, "a Boolean must be true or false");
      return;
    case "Image":
      return validateImage(value, path, ctx);
    case "Link":
      return validateLink(value, path, ctx);
    default:
      return;
  }
}

function validateValue(def: FieldDef, value: unknown, path: string, ctx: Ctx): void {
  switch (def.type) {
    case "Group":
      return validateGroup(def.config.fields, value, path, ctx);
    case "Slices":
      return validateSlices(def.config.choices, value, path, ctx);
    case "StructuredText":
      return validateRichText(value, path, ctx);
    default:
      scanValue(value, path, ctx, true);
      return validateLeaf(def, value, path, ctx);
  }
}

// Each key of `obj` is either described by `fields` (validated) or unknown (listed, then scanned).
function validateFields(
  fields: Readonly<Record<string, FieldDef>>,
  obj: Dict,
  prefix: string,
  ctx: Ctx,
): void {
  for (const [key, value] of Object.entries(obj)) {
    const path = at(prefix, key);
    if (Object.hasOwn(fields, key)) {
      const def = fields[key];
      if (def) validateValue(def, value, path, ctx);
    } else {
      ctx.unknown.push(path);
      scanUnknown(value, path, ctx);
    }
  }
}

// Checks a document against the schema. Never throws on bad data and never changes the document.
export function validateDocument(
  schema: Schema,
  doc: { type: string; data: Record<string, unknown> },
  options: ValidateOptions = {},
): ValidationResult {
  const ctx: Ctx = {
    schema,
    isOwnAsset: options.isOwnAsset,
    errors: [],
    unknown: [],
    ancestors: new Set(),
  };
  const docType: unknown = isRecord(doc) ? doc.type : undefined;
  const typeDef =
    isString(docType) && Object.hasOwn(schema.types, docType) ? schema.types[docType] : undefined;
  if (!typeDef) {
    fail(
      ctx,
      "type",
      "unknown_type",
      `document type ${JSON.stringify(docType)} is not in the schema`,
    );
  } else {
    const data: unknown = isRecord(doc) ? doc.data : undefined;
    if (!isRecord(data)) {
      shape(ctx, "data", "document data must be an object");
    } else {
      validateFields(typeDef.fields, data, "", ctx);
    }
  }
  return { ok: ctx.errors.length === 0, errors: ctx.errors, unknown: ctx.unknown };
}
