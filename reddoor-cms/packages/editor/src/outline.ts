// What a page holds, as a list to read: its blocks, and the page's own fields. What is stored may be
// anything, so nothing here may throw, and one odd value hides nothing beside it. Rules 2 and 3 of
// docs/tasks/17-page-in-frame.md.
import type { FieldDef, Schema } from "@reddoorla/cms-core";
import { isRecord, isString, own } from "@reddoorla/cms-core/guards";

export interface Row {
  label: string;
  /** One line of what it holds. Undefined when it is empty. */
  text?: string;
  /** What the row opens to. */
  rows?: Row[];
}

export interface Outline {
  /** The blocks of each slice zone, in page order. */
  zones: { label: string; rows: Row[] }[];
  /** The fields outside the zones, by the model's tabs. */
  tabs: Row[];
}

type Fields = Readonly<Record<string, FieldDef>>;

const LINE = 200;
// Read before the spaces are taken out of it: a field may hold a megabyte.
const READ = 2000;
// Spaces, and characters that show nothing.
const BLANK = /^[\s\p{Cc}\p{Cf}]+/u;

/** One line of a text, or "" when there is nothing in it to see. */
function lineOf(value: unknown): string {
  if (!isString(value)) return "";
  const text = value.replace(BLANK, "").slice(0, READ).replace(/\s+/g, " ").trim();
  const letters = [...text];
  return letters.length > LINE ? `${letters.slice(0, LINE).join("").trimEnd()}…` : text;
}

// Between a small letter and a capital, and before the last capital of a run that starts a word:
// "FAQList" is two words, and so is "MP3Player". The "s" of "FAQs" belongs to its run.
const SEAM = /(?<=\p{Ll})(?=\p{Lu})|(?<=[\p{Lu}\p{N}])(?=\p{Lu}(?!s(?!\p{Ll}))\p{Ll})|[_-]+/u;
const CAPITALS = /^\p{Lu}[\p{Lu}\p{N}]+s?$/u;

/**
 * A name that a developer wrote, as words: "ImageAndText" is "Image and text". One with a space is a
 * person's, and stays. Never empty. Whatever names a block or a field to a person goes through this.
 */
export function wordsOf(name: string): string {
  const line = lineOf(name);
  if (line === "") return "No name";
  if (line.includes(" ")) return line;
  const words = line
    .split(SEAM)
    .filter((word) => word !== "")
    .map((word) => (CAPITALS.test(word) ? word : word.toLowerCase()))
    .join(" ");
  // One of dashes alone has no words.
  return words === "" ? line : words.replace(/^./u, (letter) => letter.toUpperCase());
}

function richLine(value: unknown): string {
  let text = "";
  for (const block of Array.isArray(value) ? value : []) {
    if (isRecord(block) && isString(block.text)) text = `${text} ${block.text}`.trimStart();
    if (text.length > READ) break;
  }
  return lineOf(text);
}

function pictureLine(value: unknown): string {
  if (!isRecord(value) || lineOf(value.url) === "") return "";
  const alt = lineOf(value.alt);
  return alt === "" ? "Picture, no alt text" : `Picture: ${alt}`;
}

function linkLine(value: unknown): string {
  if (!isRecord(value)) return "";
  const url = lineOf(value.url);
  let target = "";
  if (value.link_type === "Web") target = url;
  if (value.link_type === "Document" && lineOf(value.id) !== "") target = "a page of this site";
  if (value.link_type === "Media" && url !== "") target = `the file ${lineOf(value.name) || url}`;
  if (target === "") return "";
  const text = lineOf(value.text);
  return text === "" ? `Link to ${target}` : `${text}, a link to ${target}`;
}

const DAY = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const MOMENT = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

// Some browsers read February 30 as a day of March. What is no date is shown as it is written.
function isDay(text: string): boolean {
  const date = new Date(text);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

function dateLine(value: unknown): string {
  const text = lineOf(value);
  return /^\d{4}-\d\d-\d\d$/.test(text) && isDay(text) ? DAY.format(new Date(text)) : text;
}

function momentLine(value: unknown): string {
  const text = lineOf(value);
  const day = /^(\d{4}-\d\d-\d\d)T/.exec(text)?.[1];
  // Prismic writes +0000, which not every browser reads.
  const date = new Date(text.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  if (day === undefined || !isDay(day) || Number.isNaN(date.getTime())) return text;
  return MOMENT.format(date);
}

/** "" is empty, and so is what the field's type cannot hold. */
function valueLine(field: FieldDef, value: unknown): string {
  switch (field.type) {
    case "StructuredText":
      // A picture is all there is to tell of a text that holds nothing else.
      return richLine(value) || pictureLine(Array.isArray(value) ? value.find(pictureLine) : "");
    case "Image":
      return pictureLine(value);
    case "Link":
      return linkLine(value);
    case "Number":
      return Number.isFinite(value) ? String(value) : "";
    case "Boolean":
      return value === true ? "Yes" : value === false ? "No" : "";
    case "Date":
      return dateLine(value);
    case "Timestamp":
      return momentLine(value);
    default:
      return lineOf(value);
  }
}

/** The first line of text in these fields, in the model's order, rows of a group included. */
function firstLine(fields: Fields, values: unknown): string {
  if (!isRecord(values)) return "";
  for (const [id, field] of Object.entries(fields)) {
    const value = own(values, id);
    let text = "";
    if (field.type === "Text") text = lineOf(value);
    if (field.type === "StructuredText") text = richLine(value);
    if (field.type === "Group") text = firstOf(field.config.fields, value);
    if (text !== "") return text;
  }
  return "";
}
function firstOf(fields: Fields, rows: unknown): string {
  for (const row of Array.isArray(rows) ? rows : []) {
    const text = firstLine(fields, row);
    if (text !== "") return text;
  }
  return "";
}

const labelOf = (id: string, field: FieldDef): string => lineOf(field.label) || wordsOf(id);

function group(schema: Schema, label: string, fields: Fields, value: unknown): Row {
  if (!Array.isArray(value) || value.length === 0) return { label };
  const rows = value.map((row: unknown, index): Row => {
    const name = `Row ${index + 1}`;
    if (!isRecord(row)) return { label: name, text: "This row can't be read." };
    return { label: name, text: firstLine(fields, row), rows: fieldRows(schema, fields, row) };
  });
  return { label, text: rows.length === 1 ? "1 row" : `${rows.length} rows`, rows };
}

function fieldRow(schema: Schema, id: string, field: FieldDef, value: unknown): Row {
  const label = labelOf(id, field);
  if (field.type === "Group") return group(schema, label, field.config.fields, value);
  if (field.type === "Slices") {
    const rows = blocks(schema, value);
    return rows.length === 0 ? { label } : { label, text: "", rows };
  }
  const text = valueLine(field, value);
  return text === "" ? { label } : { label, text };
}

function fieldRows(schema: Schema, fields: Fields, values: unknown): Row[] {
  const from = isRecord(values) ? values : undefined;
  return Object.entries(fields).map(([id, field]) => fieldRow(schema, id, field, own(from, id)));
}

function block(schema: Schema, value: unknown, index: number): Row {
  const place = `Block ${index + 1}`;
  if (!isRecord(value)) return { label: place, text: "This block can't be read." };
  const slice = own(schema.slices, value.slice_type);
  if (slice === undefined) {
    const kind = lineOf(value.slice_type);
    return {
      label: kind === "" ? place : wordsOf(kind),
      text: "The site has no block of this kind.",
    };
  }
  const name = wordsOf(slice.name);
  const variation = own(slice.variations, value.variation);
  if (variation === undefined) {
    return { label: name, text: "The site doesn't have this block's layout." };
  }
  const { primary, items } = variation;
  const rows = fieldRows(schema, primary, value.primary);
  if (Object.keys(items).length > 0) rows.push(group(schema, "Items", items, value.items));
  return {
    label: Object.keys(slice.variations).length > 1 ? `${name}, ${wordsOf(variation.name)}` : name,
    text: firstLine(primary, value.primary) || firstOf(items, value.items),
    rows,
  };
}

const blocks = (schema: Schema, value: unknown): Row[] =>
  Array.isArray(value) ? value.map((one: unknown, index) => block(schema, one, index)) : [];

/** Undefined when the schema has no such type. A page's `uid` is stored beside its data. */
export function outlineOf(
  schema: Schema,
  type: string,
  { data, uid }: { data: unknown; uid: string | null },
): Outline | undefined {
  const model = own(schema.types, type);
  if (model === undefined) return undefined;
  const from = isRecord(data) ? data : undefined;
  const fields = Object.entries(model.fields);
  const zones = fields.filter(([, field]) => field.type === "Slices");
  return {
    zones: zones.map(([id, field]) => ({
      label: zones.length > 1 ? labelOf(id, field) : "Blocks",
      rows: blocks(schema, own(from, id)),
    })),
    tabs: model.tabs
      .map((tab) => {
        const here = fields.filter(([, field]) => field.tab === tab && field.type !== "Slices");
        const rows = here.map(([id, field]) =>
          fieldRow(schema, id, field, field.type === "UID" ? uid : own(from, id)),
        );
        return { label: tab, text: "", rows };
      })
      .filter(({ rows }) => rows.length > 0),
  };
}
