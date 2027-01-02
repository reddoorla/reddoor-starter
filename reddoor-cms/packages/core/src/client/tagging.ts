// Puts each text's own place into it, for the editor to read from the page. Only a preview's client
// calls this. Rules 4 to 8 of docs/tasks/22-tags.md. What is stored may be anything, so nothing here
// may throw, and a value that is not of its field's shape stays as it is.
import { isRecord, isString, own, type Dict } from "../schema/guards.ts";
import type { FieldDef, Schema } from "../schema/types.ts";
import { HIDDEN_CHARACTER } from "../schema/validate.ts";
import { encode } from "../tags.ts";

// Rule 6. What a component may use as something else than words: whatever the text is,
const NO_WORDS = [
  // with no letter in it: a number, a price, a date, a phone number, "24/7";
  /^\P{L}*$/u,
  // a colour, as CSS writes one in brackets;
  /^(?:rgb|hsl|hwb|(?:ok)?l(?:ab|ch)|color|var)a?\(.*\)$/is,
  // HTML, which a component may draw as it is;
  /^</,
  // A moment, as a computer writes one: "2027-01-01T10:00:00Z", "2027-01-01T10:00".
  /^\d{4}-\d\d-\d\d[T ][\d:.]+(?:Z| ?[-+][\d:]+)?$/i,
  // An address with white space in it, which begins the text: "tel:+1 830 555 0100",
  // "https://x.co/Price List.pdf", "/2026/Price List.pdf", "../files/Price List.pdf". Rule 6: when in
  // doubt, no tag. "/ per month" is words: a slash and a space are not an address.
  /^(?:[a-z][a-z\d+.-]*:\/\/|(?:mailto|tel|sms|data|geo):\S|\.{0,2}\/{1,2}[\p{L}\d._~%-])/iu,
  // JSON, a value a page's data may hold: "{"a": 1}", "[{", "[1, 2]". A text in brackets that is
  // words, "[Your name here]", keeps its tag.
  /^(?:\{\s*(?:"|\})[\s\S]*\}|\[\s*(?:["{[\]\d-])[\s\S]*\])$/,
];
// and these when it is one word. With white space in the text they would take long to say no.
const NO_WORD = [
  // A number with its unit: "24px", "1.5rem".
  /^[-+]?[\d.,]+[a-z]{1,4}$/i,
  // An address: with a scheme; from a slash, a hash (or a colour's) or a query; an email, a domain
  // or a file.
  /^[a-z][a-z\d+.-]*:./i,
  /^[/#?]/,
  /.\.[a-z]{2,}(?:[/?#:].*)?$/i,
  // Small letters alone, as an option, a class, an anchor and a colour's name have.
  /^[a-z\d-]+$/,
  // With an underscore, or a digit and ten letters or more: a name in code, a video's id. And
  // eleven of them with a capital after a small letter: one in eight of YouTube's ids has no digit.
  /^(?=.*_|(?=.*\d).{10})[\w-]+$/,
  /^(?=.*[a-z][A-Z])[\w-]{11}$/,
];
const isWords = (text: string): boolean =>
  !NO_WORDS.some((looks) => looks.test(text)) &&
  (/\s/.test(text) || !NO_WORD.some((looks) => looks.test(text)));

/** The text with its tag, before the white space it ends with; or as it is, when it gets none. */
export function tagText(text: string, path: string): string {
  const words = text.trimEnd();
  // A sign that is there already could be taken for part of the tag.
  if (HIDDEN_CHARACTER.test(text) || !isWords(words.trimStart())) return text;
  return words + encode(path) + text.slice(words.length);
}

function tagAlt(picture: Dict, path: string): void {
  if (isString(picture.alt)) picture.alt = tagText(picture.alt, `${path}/alt`);
}

// The tag belongs to the last word, so what is bold, or a link, to the end holds the tag too.
function tagBlock(block: Dict, path: string, linked: (link: unknown) => void): void {
  if (block.type === "image") {
    linked(block.linkTo);
    return tagAlt(block, path);
  }
  const { text, spans } = block;
  if (!isString(text)) return;
  const end = text.trimEnd().length;
  block.text = tagText(text, path);
  const added = String(block.text).length - text.length;
  for (const span of Array.isArray(spans) ? spans : []) {
    if (!isRecord(span)) continue;
    if (span.type === "hyperlink") linked(span.data);
    if (typeof span.start === "number" && span.start >= end) span.start += added;
    if (typeof span.end === "number" && span.end >= end) span.end += added;
  }
}

interface Document {
  id?: unknown;
  type?: unknown;
  data?: unknown;
}
/** Tags a document that was read for this call alone: its data is changed in place. */
export function tagDocument(schema: Schema, document: Document): void {
  // Each object of a list, with its path.
  function each(list: unknown, path: string, run: (one: Dict, path: string) => void): void {
    if (!Array.isArray(list)) return;
    list.forEach((one: unknown, n) => isRecord(one) && run(one, `${path}/${n}`));
  }

  function fields(defs: Readonly<Record<string, FieldDef>>, values: unknown, base: string): void {
    if (!isRecord(values)) return;
    for (const [id, field] of Object.entries(defs)) {
      const value = own(values, id);
      const path = `${base}/${id}`;
      switch (field.type) {
        case "Text":
          if (isString(value)) values[id] = tagText(value, path);
          break;
        case "StructuredText":
          each(value, path, (block, at) => tagBlock(block, at, linked));
          break;
        case "Image":
          if (!isRecord(value)) break;
          tagAlt(value, path);
          // Its views, each with a name of its own.
          for (const [key, view] of Object.entries(value)) {
            if (isRecord(view)) tagAlt(view, `${path}/${key}`);
          }
          break;
        case "Group":
          each(value, path, (row, at) => fields(field.config.fields, row, at));
          break;
        case "Slices":
          each(value, path, (slice, at) => {
            const model = own(own(schema.slices, slice.slice_type)?.variations, slice.variation);
            if (model === undefined) return;
            fields(model.primary, slice.primary, `${at}/primary`);
            each(slice.items, `${at}/items`, (item, to) => fields(model.items, item, to));
          });
          break;
        case "Link":
          linked(value);
      }
    }
  }

  function whole({ id, type, data }: Document): void {
    fields(own(schema.types, type)?.fields ?? {}, data, String(id));
  }

  // What fetchLinks brought along is the document it names, and its fields are that document's.
  // A link to anything else, with data of its own, is not (rule 8).
  function linked(link: unknown): void {
    if (isRecord(link) && link.link_type === "Document" && isString(link.id)) whole(link);
  }
  whole(document);
}
