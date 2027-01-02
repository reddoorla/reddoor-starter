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
  /** What a report calls the data itself. "data" when left out, as a field may be called too. */
  root?: string;
}

interface Ctx {
  schema: Schema;
  isOwnAsset: ((url: string) => boolean) | undefined;
  root: string;
  errors: Issue[];
  // Set when a fail arrives with the error list already full.
  overflow: boolean;
  unknown: string[];
  // Each code and path already recorded, so one bad value reached by two passes is one error.
  seen: Set<string>;
  // Spans met so far in the document, refused blocks included.
  spanTotal: number;
}

// The limits checkLimits enforces before any other pass reads data. After it, every walk reads
// a tree of at most MAX_VALUES values, MAX_DEPTH deep, with keys of at most MAX_KEY_LENGTH.
const MAX_DEPTH = 64;
export const MAX_VALUES = 200_000;
const MAX_KEY_LENGTH = 256;
const MAX_ERRORS = 100;
const MAX_SPANS = 100;
const MAX_DOCUMENT_SPANS = 5_000;
const MAX_SLICE_KEY_PATH = 60;
const LINK_TYPES = ["Any", "Web", "Document", "Media"];
// embed is not here: Prismic's renderer writes an embed's html unescaped, and no fleet model uses one.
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
];
const SPAN_TYPES = ["strong", "em", "hyperlink", "label"];
// The keys a slice may have: the ones Prismic serves. A nested key would replace the validated slice
// when a renderer spreads it as props (the __mapped case), so any other key is an error.
const SLICE_KEYS = new Set([
  "id",
  "slice_type",
  "slice_label",
  "variation",
  "version",
  "primary",
  "items",
]);
// An image's own keys. Every other key of an Image value is a responsive view.
const IMAGE_KEYS = new Set(["id", "url", "alt", "copyright", "dimensions", "edit"]);
const SAFE_SCHEMES = new Set(["http", "https", "mailto", "tel"]);
// What no text and no key may hold, and the importer takes out: the signs that an editor's marks
// have been made of. The first two are the tags' of today (docs/tasks/22-tags.md, rule 9).
export const HIDDEN_CHARACTER = /[\u034F\u{E0120}-\u{E017E}\u200B\u200C\u2063\u2064]/u;

function at(prefix: string, key: string | number): string {
  return prefix === "" ? String(key) : `${prefix}/${String(key)}`;
}

// The data root has path "" while walking; a report gives it its name.
function reportPath(path: string, root: string): string {
  return path === "" ? root : path;
}

// Records one error. A code already recorded at a path is dropped, so the cap counts distinct errors
// only. The 101st distinct error sets overflow, and validateDocument adds too_many_errors once.
function fail(ctx: Ctx, path: string, code: string, message: string): void {
  if (ctx.overflow) return;
  const reported = reportPath(path, ctx.root);
  const key = `${code}\u0000${reported}`;
  if (ctx.seen.has(key)) return;
  ctx.seen.add(key);
  if (ctx.errors.length >= MAX_ERRORS) {
    ctx.overflow = true;
    return;
  }
  ctx.errors.push({ path: reported, code, message });
}

function shape(ctx: Ctx, path: string, message: string): void {
  fail(ctx, path, "bad_shape", message);
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isInteger(value: unknown): value is number {
  return Number.isInteger(value);
}

// Rule 0: one walk of data, before any other pass. It stops at the first limit broken and reports
// only that, so nothing after it runs on a tree that is too deep, too large or has a long key.
// A cycle meets the depth limit; an object referenced many times over meets the size limit.
export function checkLimits(data: unknown, root: string): Issue | undefined {
  let count = 0;
  const walk = (value: unknown, path: string, depth: number): Issue | undefined => {
    if (depth > MAX_DEPTH) {
      return {
        path: reportPath(path, root),
        code: "too_deep",
        message: `nesting is deeper than ${MAX_DEPTH}; not read past this point`,
      };
    }
    count += 1;
    if (count > MAX_VALUES) {
      return {
        path: root,
        code: "too_large",
        message: `data holds more than ${MAX_VALUES} values`,
      };
    }
    if (typeof value !== "object" || value === null) return undefined;
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index++) {
        const found = walk(value[index], at(path, index), depth + 1);
        if (found) return found;
      }
      return undefined;
    }
    for (const [key, child] of Object.entries(value as Dict)) {
      if (key.length > MAX_KEY_LENGTH) {
        // The key itself is never put in a path or a message.
        return {
          path: reportPath(path, root),
          code: "bad_key",
          message: `a key is longer than ${MAX_KEY_LENGTH} characters`,
        };
      }
      const found = walk(child, at(path, key), depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  return walk(data, "", 0);
}

// Removes C0 controls and DEL anywhere in the value, as a browser does before it reads an address.
function stripControls(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code > 0x1f && code !== 0x7f) out += char;
  }
  return out;
}

// Rule 5's scheme test: a relative path (/ or #), an empty address, or an address with one of the
// four schemes that also parses as a URL.
function isSafeHref(raw: string): boolean {
  const cleaned = stripControls(raw).trim();
  if (cleaned === "" || cleaned.startsWith("/") || cleaned.startsWith("#")) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(cleaned)?.[1];
  return scheme !== undefined && SAFE_SCHEMES.has(scheme.toLowerCase()) && URL.canParse(cleaned);
}

// An image's address must be an absolute http or https address: nothing relative, nothing else.
function isAbsoluteWebUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const protocol = new URL(url).protocol;
  return protocol === "http:" || protocol === "https:";
}

// Rules G1 to G4, over every value in doc.data at any depth, whatever the schema says.
function scanGeneric(value: unknown, path: string, ctx: Ctx): void {
  if (typeof value === "string") {
    if (HIDDEN_CHARACTER.test(value)) {
      fail(ctx, path, "hidden_character", "a zero-width or invisible character is in this text");
    }
    return;
  }
  if (typeof value !== "object" || value === null) return;
  if (Array.isArray(value)) {
    value.forEach((item: unknown, index) => scanGeneric(item, at(path, index), ctx));
    return;
  }
  for (const [key, child] of Object.entries(value as Dict)) {
    const childPath = at(path, key);
    if (HIDDEN_CHARACTER.test(key)) {
      fail(
        ctx,
        childPath,
        "hidden_character",
        "a zero-width or invisible character is in this key",
      );
    }
    // G4: linkTo, when present and not empty, is an object; its url is then checked by G2.
    if (key === "linkTo" && child !== undefined && child !== null && !isRecord(child)) {
      shape(ctx, childPath, "a linkTo must be an object");
    }
    // G2: every url, wherever it is. A bad address is reported at the object that holds it.
    if (key === "url") checkUrl(child, path, childPath, ctx);
    scanGeneric(child, childPath, ctx);
  }
}

// G2, everywhere in data: a null or absent url is an empty link, a string must have a safe scheme,
// and any other value that is not an object is bad_shape. An object is not reported here: the walk
// reads it like any other object, and a typed place checks its own url (checkTypedUrl).
function checkUrl(url: unknown, objectPath: string, urlPath: string, ctx: Ctx): void {
  if (url === undefined || url === null || isRecord(url)) return;
  if (typeof url !== "string") return shape(ctx, urlPath, "a url must be a string");
  if (!isSafeHref(url)) {
    fail(
      ctx,
      objectPath,
      "bad_link_scheme",
      "this link address is not a relative path, http, https, mailto or tel",
    );
  }
}

// Rule 6 on one url: an absolute http(s) address must be one of the site's assets. isOwnAsset is
// asked about nothing else, and a callback that throws counts as "not our asset".
function checkAssetUrl(url: unknown, path: string, ctx: Ctx): void {
  if (typeof url !== "string" || !ctx.isOwnAsset || !isAbsoluteWebUrl(url)) return;
  if (!ownAsset(ctx.isOwnAsset, url)) {
    fail(ctx, at(path, "url"), "foreign_asset", "this image is not one of the site's own assets");
  }
}

function ownAsset(isOwnAsset: (url: string) => boolean, url: string): boolean {
  try {
    return isOwnAsset(url);
  } catch {
    return false;
  }
}

// A url in a typed place (a Link, a hyperlink span's data, an image block's linkTo) is a string, or
// null or absent for an empty link. Any other value is bad_shape at <place>/url.
function checkTypedUrl(url: unknown, placePath: string, ctx: Ctx): void {
  if (url === undefined || url === null || isString(url)) return;
  shape(ctx, at(placePath, "url"), "a url must be a string");
}

// Rule 6 on every nested object of an Image value that has a string url (its own url and each view's).
function checkNestedAssets(value: unknown, path: string, ctx: Ctx): void {
  if (typeof value !== "object" || value === null) return;
  if (Array.isArray(value)) {
    value.forEach((item: unknown, index) => checkNestedAssets(item, at(path, index), ctx));
    return;
  }
  for (const [key, child] of Object.entries(value as Dict)) {
    if (key === "url") checkAssetUrl(child, path, ctx);
    checkNestedAssets(child, at(path, key), ctx);
  }
}

function validateLink(value: unknown, path: string, ctx: Ctx): void {
  if (!isRecord(value)) return shape(ctx, path, "a link must be an object");
  checkTypedUrl(value.url, path, ctx);
  const linkType = value.link_type;
  if (!isString(linkType) || !LINK_TYPES.includes(linkType)) {
    return shape(
      ctx,
      at(path, "link_type"),
      "a link's link_type must be Any, Web, Document or Media",
    );
  }
  if (value.id !== undefined && !isString(value.id)) {
    shape(ctx, at(path, "id"), "a link's id must be a string");
  }
}

// An image's own fields, shared by an Image field, an image block and each responsive view. A missing
// or null url is "an image needs a string url" at this path; any other non-string url is bad_shape at
// its own url; a string that is not an absolute http or https address is bad_image_url here.
function validateImageFields(value: Dict, path: string, ctx: Ctx): void {
  const { url, dimensions, alt } = value;
  if (url === undefined || url === null) {
    shape(ctx, path, "an image needs a string url");
  } else if (!isString(url)) {
    shape(ctx, at(path, "url"), "a url must be a string");
  } else if (!isAbsoluteWebUrl(url)) {
    fail(ctx, path, "bad_image_url", "an image's url must be an absolute http or https address");
  }
  if (!isRecord(dimensions) || !isNumber(dimensions.width) || !isNumber(dimensions.height)) {
    shape(ctx, path, "an image needs dimensions with numeric width and height");
  }
  if (alt !== undefined && alt !== null && !isString(alt)) {
    shape(ctx, at(path, "alt"), "image alt must be a string or null");
  }
}

// An Image field: its own fields, then each responsive view (every key that is not its own), then
// the foreign-asset check on every url beneath it. An empty object is an empty image.
function validateImage(value: unknown, path: string, ctx: Ctx): void {
  if (!isRecord(value)) return shape(ctx, path, "an image must be an object");
  if (Object.keys(value).length === 0) return;
  validateImageFields(value, path, ctx);
  for (const [key, view] of Object.entries(value)) {
    if (IMAGE_KEYS.has(key)) continue;
    const viewPath = at(path, key);
    if (view === null) continue;
    if (!isRecord(view)) {
      shape(ctx, viewPath, "a responsive view of an image must be an object");
      continue;
    }
    if (Object.keys(view).length === 0) continue;
    validateImageFields(view, viewPath, ctx);
  }
  if (ctx.isOwnAsset) checkNestedAssets(value, path, ctx);
}

// Adds one block's spans to the document total, refused blocks included. The limit is reported once,
// at data, when the total first passes it.
function countSpans(ctx: Ctx, count: number): void {
  ctx.spanTotal += count;
  if (ctx.spanTotal > MAX_DOCUMENT_SPANS) {
    fail(ctx, "", "too_many_spans", `a document holds at most ${MAX_DOCUMENT_SPANS} spans`);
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
  if (!isInteger(start) || !isInteger(end)) {
    return shape(ctx, path, "a span's start and end must be integers");
  }
  if (!(0 <= start && start < end && end <= text.length)) {
    fail(
      ctx,
      path,
      "span_range",
      `span ${start}..${end} is outside the text (length ${text.length})`,
    );
  }
  if (type === "hyperlink") validateLink(span.data, at(path, "data"), ctx);
  if (type === "label" && (!isRecord(span.data) || !isString(span.data.label))) {
    shape(ctx, at(path, "data"), "a label span's data must be an object with a string label");
  }
}

function validateBlock(block: unknown, path: string, ctx: Ctx): void {
  if (!isRecord(block)) return shape(ctx, path, "a block must be an object");
  const type = block.type;
  if (!isString(type)) return shape(ctx, at(path, "type"), "a block needs a string type");
  if (!BLOCK_TYPES.includes(type)) {
    return fail(
      ctx,
      at(path, "type"),
      "unknown_block",
      `block type "${type}" is not one Prismic serves`,
    );
  }
  if (type === "image") {
    validateImageFields(block, path, ctx);
    if (isRecord(block.linkTo)) checkTypedUrl(block.linkTo.url, at(path, "linkTo"), ctx);
    if (ctx.isOwnAsset) checkAssetUrl(block.url, path, ctx);
    return;
  }
  const text = block.text;
  if (!isString(text)) return shape(ctx, at(path, "text"), "a text block needs a string text");
  const spans = block.spans;
  const spansPath = at(path, "spans");
  if (!Array.isArray(spans)) return shape(ctx, spansPath, "a text block's spans must be an array");
  countSpans(ctx, spans.length);
  if (spans.length > MAX_SPANS) {
    return fail(ctx, spansPath, "too_many_spans", `a text block holds at most ${MAX_SPANS} spans`);
  }
  spans.forEach((span: unknown, index) => validateSpan(span, text, at(spansPath, index), ctx));
}

function validateRichText(value: unknown, path: string, ctx: Ctx): void {
  if (!Array.isArray(value)) return shape(ctx, path, "rich text must be an array of blocks");
  value.forEach((block: unknown, index) => validateBlock(block, at(path, index), ctx));
}

function validateGroup(
  fields: Readonly<Record<string, FieldDef>>,
  value: unknown,
  path: string,
  ctx: Ctx,
): void {
  if (!Array.isArray(value)) return shape(ctx, path, "a group must be an array of rows");
  value.forEach((row: unknown, index) => {
    const rowPath = at(path, index);
    if (!isRecord(row)) return shape(ctx, rowPath, "a group row must be an object");
    validateFields(fields, row, rowPath, ctx);
  });
}

function validateSlice(choices: readonly string[], raw: unknown, path: string, ctx: Ctx): void {
  if (!isRecord(raw)) return shape(ctx, path, "a slice must be an object");
  for (const key of Object.keys(raw)) {
    if (SLICE_KEYS.has(key)) continue;
    const keyPath = key.length > MAX_SLICE_KEY_PATH ? key.slice(0, MAX_SLICE_KEY_PATH) : key;
    fail(
      ctx,
      at(path, keyPath),
      "unknown_slice_key",
      "a slice has only id, slice_type, slice_label, variation, version, primary and items",
    );
  }
  if (!isString(raw.id)) shape(ctx, at(path, "id"), "a slice needs a string id");
  const sliceType = raw.slice_type;
  if (!isString(sliceType)) {
    return shape(ctx, at(path, "slice_type"), "a slice needs a string slice_type");
  }
  const variationId = raw.variation;
  if (!isString(variationId)) {
    return shape(ctx, at(path, "variation"), "a slice needs a string variation");
  }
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
    shape(ctx, primaryPath, "a slice's primary must be an object");
  }
  const itemsPath = at(path, "items");
  if (raw.items !== undefined) {
    if (!Array.isArray(raw.items)) return shape(ctx, itemsPath, "a slice's items must be an array");
    raw.items.forEach((item: unknown, index) => {
      const itemPath = at(itemsPath, index);
      if (!isRecord(item)) return shape(ctx, itemPath, "a slice item must be an object");
      validateFields(variation.items, item, itemPath, ctx);
    });
  }
}

function validateSlices(choices: readonly string[], value: unknown, path: string, ctx: Ctx): void {
  if (!Array.isArray(value)) return shape(ctx, path, "a slice zone must be an array of slices");
  // SliceZone keys its list on each slice's id, so two slices in one zone may not share one.
  const ids = new Set<string>();
  value.forEach((slice: unknown, index) => {
    const slicePath = at(path, index);
    validateSlice(choices, slice, slicePath, ctx);
    if (isRecord(slice) && isString(slice.id)) {
      if (ids.has(slice.id)) {
        fail(
          ctx,
          at(slicePath, "id"),
          "duplicate_slice_id",
          "a slice id is used twice in this zone",
        );
      }
      ids.add(slice.id);
    }
  });
}

function validateLeaf(def: FieldDef, value: unknown, path: string, ctx: Ctx): void {
  switch (def.type) {
    case "Text":
    case "Color":
    case "UID":
    case "Date":
    case "Timestamp":
      if (value !== null && !isString(value)) {
        shape(ctx, path, `${def.type} must be a string or null`);
      }
      return;
    case "Select":
      if (value === null) return;
      if (!isString(value)) return shape(ctx, path, "a Select must be a string or null");
      if (!def.config.options.includes(value)) {
        fail(ctx, path, "bad_option", `"${value}" is not one of this Select's options`);
      }
      return;
    case "Number":
      if (value !== null && !isNumber(value)) {
        shape(ctx, path, "a Number must be a finite number or null");
      }
      return;
    case "Boolean":
      if (typeof value !== "boolean") shape(ctx, path, "a Boolean must be true or false");
      return;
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
    case "Image":
      return validateImage(value, path, ctx);
    case "Link":
      return validateLink(value, path, ctx);
    default:
      return validateLeaf(def, value, path, ctx);
  }
}

// Each key of `obj` is either described by `fields` (validated) or unknown (listed, not an error).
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
    }
  }
}

// Checks a document against the schema. Never throws on bad data and never changes the document.
// The limits pass runs first; if a limit is broken, that one error is the whole result. Otherwise
// two passes run: the generic pass reads all of data whatever the schema says; the schema pass
// checks each field the schema describes. Their issues are merged.
export function validateDocument(
  schema: Schema,
  doc: { type: string; data: Record<string, unknown> },
  options: ValidateOptions = {},
): ValidationResult {
  const data: unknown = isRecord(doc) ? doc.data : undefined;
  const root = options.root ?? "data";
  const limit = checkLimits(data, root);
  if (limit) return { ok: false, errors: [limit], unknown: [] };

  const ctx: Ctx = {
    schema,
    isOwnAsset: options.isOwnAsset,
    root,
    errors: [],
    overflow: false,
    unknown: [],
    seen: new Set<string>(),
    spanTotal: 0,
  };
  const docType: unknown = isRecord(doc) ? doc.type : undefined;
  const typeDef =
    isString(docType) && Object.hasOwn(schema.types, docType) ? schema.types[docType] : undefined;
  if (!typeDef) {
    fail(
      ctx,
      "type",
      "unknown_type",
      isString(docType)
        ? `document type "${docType}" is not in the schema`
        : `document type is not a string (${typeof docType})`,
    );
  }
  if (isRecord(data)) scanGeneric(data, "", ctx);
  if (typeDef) {
    if (!isRecord(data)) {
      shape(ctx, "", "document data must be an object");
    } else {
      validateFields(typeDef.fields, data, "", ctx);
    }
  }
  const errors = ctx.errors;
  if (ctx.overflow) {
    errors.push({
      path: ctx.root,
      code: "too_many_errors",
      message: `more than ${MAX_ERRORS} errors; the rest are not listed`,
    });
  }
  return { ok: errors.length === 0, errors, unknown: ctx.unknown };
}
