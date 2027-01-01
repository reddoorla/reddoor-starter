// Prismic's rich text to a Tiptap document, and back. The numbers are the rules of
// docs/tasks/26-rich-text-converter.md. A browser loads this file: it may import nothing of Node.
import { isRecord, isString, own, type Dict } from "../schema/guards.ts";
import { messageOf } from "../schema/messages.ts";
import type { Schema, TypeField } from "../schema/types.ts";
import { MAX_SPANS, validateDocument } from "../schema/validate.ts";

export interface EditorMark {
  type: string;
  attrs?: Dict;
}

/** A node as ProseMirror writes it. Tiptap's `JSONContent` is the same shape. */
export interface EditorNode {
  type: string;
  attrs?: Dict;
  content?: EditorNode[];
  marks?: EditorMark[];
  text?: string;
}

/** `path` is where in the text it is, as the validator writes it: "2/spans/0/data". */
export class RichTextError extends Error {
  readonly code: string;
  readonly path: string;

  constructor(code: string, path: string, message: string) {
    super(message);
    this.name = "RichTextError";
    this.code = code;
    this.path = path;
  }
}

interface Span {
  type: string;
  start: number;
  end: number;
  data?: unknown;
}

interface TextBlock extends Dict {
  type: string;
  text: string;
  spans: Span[];
}
const HEADING = /^heading([1-6])$/;
const NODE_OF: Readonly<Record<string, string>> = {
  paragraph: "paragraph",
  "list-item": "bulletItem",
  "o-list-item": "numberItem",
};
const BLOCK_OF: Readonly<Record<string, string>> = {
  paragraph: "paragraph",
  bulletItem: "list-item",
  numberItem: "o-list-item",
};
const SPAN_OF: Readonly<Record<string, string>> = {
  bold: "strong",
  italic: "em",
  link: "hyperlink",
  label: "label",
};
// Rule 5: spans with the same start and end, in the order most of the fleet has them.
const RANK = ["em", "strong", "hyperlink", "label"];
// Rule 4: the hidden characters.
const HIDDEN = /[\u200B\u200C\u2063\u2064]/g;
// A kept block is checked as an empty paragraph: what it is was checked when it was stored.
const KEPT = { type: "paragraph", text: "", spans: [] };
const text: TypeField = { type: "StructuredText", tab: "" };
const ONE: Schema = {
  types: { page: { id: "page", label: "", repeatable: false, tabs: [], fields: { text } } },
  slices: {},
};
// The text of a value with its keys sorted at every depth, written once per object of a call.
type Keys = Map<object, string>;
function keyOf(value: unknown, keys: Keys): string {
  if (typeof value !== "object" || value === null) return JSON.stringify(value) ?? "null";
  const known = keys.get(value);
  if (known !== undefined) return known;
  const parts = Array.isArray(value)
    ? value.map((one) => keyOf(one, keys))
    : Object.keys(value)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${keyOf((value as Dict)[key], keys)}`);
  const text = Array.isArray(value) ? `[${parts}]` : `{${parts}}`;
  keys.set(value, text);
  return text;
}
// The validator lets data be 64 deep; a link's data lies a little deeper in a document.
const isDeep = (value: unknown, left = 100): boolean =>
  typeof value === "object" &&
  value !== null &&
  (left === 0 || Object.values(value).some((child) => isDeep(child, left - 1)));
const listOfBlocks = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value;
  throw new RichTextError("not_rich_text", "", "Rich text must be an array of blocks.");
};
const fault = (code: string, path: string, say: string): RichTextError =>
  new RichTextError(code, path, say);
const checkDepth = (value: unknown): void => {
  if (isDeep(value)) throw new RichTextError("too_deep", "", "This text is nested too deep.");
};
// Rule 3: a block the editor can hold in full. Any other is locked.
function isText(block: unknown): block is TextBlock {
  if (!isRecord(block)) return false;
  const { type, text, spans } = block;
  if (!isString(type) || !(HEADING.test(type) || Object.hasOwn(NODE_OF, type))) return false;
  if (!isString(text) || !Array.isArray(spans) || spans.length > MAX_SPANS) return false;
  return spans.every(
    (span: unknown) =>
      isRecord(span) &&
      Number.isInteger(span.start) &&
      Number.isInteger(span.end) &&
      0 <= (span.start as number) &&
      (span.start as number) < (span.end as number) &&
      (span.end as number) <= text.length &&
      (span.type === "strong" ||
        span.type === "em" ||
        ((span.type === "hyperlink" || span.type === "label") && isRecord(span.data))),
  );
}
// The marks of the text between two neighbouring ends of spans. Of two links on one letter the inner
// one counts: a page cannot draw a link in a link (rule 6).
function marksAt(spans: readonly Span[], start: number, keys: Keys): EditorMark[] {
  const here = spans.filter((span) => span.start <= start && start < span.end);
  const marks: EditorMark[] = [];
  const link = here
    .filter(({ type }) => type === "hyperlink")
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .at(-1);
  if (link) marks.push({ type: "link", attrs: { data: link.data } });
  if (here.some(({ type }) => type === "strong")) marks.push({ type: "bold" });
  if (here.some(({ type }) => type === "em")) marks.push({ type: "italic" });
  const labels = here.filter(({ type }) => type === "label").map(({ data }) => data);
  const each = new Map(labels.map((data) => [keyOf(data, keys), data]));
  for (const data of each.values()) marks.push({ type: "label", attrs: { data } });
  return marks;
}

const sameMarks = (a: EditorMark[], b: EditorMark[], keys: Keys): boolean =>
  a.length === b.length &&
  a.every(
    (mark, at) =>
      mark.type === b[at]?.type &&
      keyOf(mark.attrs?.data, keys) === keyOf(b[at]?.attrs?.data, keys),
  );

function inlineOf({ text, spans }: TextBlock, keys: Keys): EditorNode[] {
  const cuts = spans.flatMap(({ start, end }) => [start, end]);
  const ends = [...new Set([0, text.length, ...cuts])].sort((a, b) => a - b);
  const nodes: EditorNode[] = [];
  let before: EditorMark[] = [];
  ends.slice(0, -1).forEach((start, index) => {
    const marks = marksAt(spans, start, keys);
    const marked = marks.length > 0 ? { marks } : {};
    const same = sameMarks(marks, before, keys);
    before = marks;
    const pieces = text.slice(start, ends[index + 1]).split("\n");
    pieces.forEach((piece, part) => {
      if (part > 0) nodes.push({ type: "hardBreak", ...marked });
      const last = nodes.at(-1);
      // ProseMirror has no two texts side by side with the same marks, and no empty one.
      if (same && last?.text !== undefined) last.text += piece;
      else if (piece !== "") nodes.push({ type: "text", ...marked, text: piece });
    });
  });
  return nodes;
}

function nodeOf(block: unknown, keys: Keys): EditorNode {
  if (!isText(block)) return { type: "locked", attrs: { block } };
  const direction = isString(block.direction) ? block.direction : null;
  const level = HEADING.exec(block.type)?.[1];
  const node: EditorNode =
    level === undefined
      ? { type: NODE_OF[block.type] ?? "", attrs: { direction } }
      : { type: "heading", attrs: { direction, level: Number(level) } };
  const content = inlineOf(block, keys);
  return content.length > 0 ? { ...node, content } : node;
}

function typeOf(node: Dict, attrs: Dict, path: string): string {
  if (node.type === "heading" && typeof attrs.level === "number") {
    const type = `heading${attrs.level}`;
    if (HEADING.test(type)) return type;
  }
  const type = own(BLOCK_OF, node.type);
  if (type === undefined) {
    throw fault("unknown_node", path, "The editor holds a block that can't be saved.");
  }
  return type;
}

const listOf = (value: unknown, path: string): unknown[] => {
  if (value === undefined) return [];
  if (Array.isArray(value)) return value;
  throw fault("not_a_document", path, "This is not the editor's document.");
};

// Rules 4 to 6, as the editor reads them. Hidden characters stay in: `clean` takes them out of what is written.
function blockOf(node: unknown, path: string, keys: Keys): unknown {
  const block: Dict = isRecord(node) ? node : {};
  const attrs = isRecord(block.attrs) ? block.attrs : {};
  if (block.type === "locked") return attrs.block;
  const type = typeOf(block, attrs, path);
  let text = "";
  const spans: Span[] = [];
  const latest = new Map<string, Map<string, Span>>();
  for (const inline of listOf(block.content, path)) {
    const one = isRecord(inline) ? inline : {};
    const start = text.length;
    if (one.type === "hardBreak") text += "\n";
    else if (one.type === "text" && isString(one.text)) text += one.text;
    else throw fault("unknown_node", path, "This text holds something that can't be saved.");
    const end = text.length;
    const marks = listOf(one.marks, path);
    if (start === end) continue;
    for (const mark of marks) {
      const spanType = isRecord(mark) ? own(SPAN_OF, mark.type) : undefined;
      if (!isRecord(mark) || spanType === undefined) {
        throw fault("unknown_mark", path, "This text has a format that can't be saved.");
      }
      const hasData = spanType === "hyperlink" || spanType === "label";
      const data = hasData && isRecord(mark.attrs) ? mark.attrs.data : undefined;
      const ofType = latest.get(spanType) ?? new Map<string, Span>();
      latest.set(spanType, ofType);
      const dataKey = keyOf(data, keys);
      const open = ofType.get(dataKey);
      if (open?.end === end) continue;
      if (open?.end === start) open.end = end;
      else {
        const span = { start, end, type: spanType, ...(hasData ? { data } : {}) };
        ofType.set(dataKey, span);
        spans.push(span);
      }
    }
  }
  spans.sort(
    (a, b) => a.start - b.start || a.end - b.end || RANK.indexOf(a.type) - RANK.indexOf(b.type),
  );
  const { direction } = attrs;
  return { type, text, spans, ...(isString(direction) ? { direction } : {}) };
}

// Rule 4: hidden characters go out of the text before it is written. Blocks are then read again, so
// that spans which touch once one is gone are one span.
const isLocked = (node: unknown): boolean => isRecord(node) && node.type === "locked";
function cleanOf(node: unknown): unknown {
  if (!isRecord(node) || !Array.isArray(node.content)) return node;
  const content = node.content.map((one: unknown) =>
    isRecord(one) && isString(one.text) ? { ...one, text: one.text.replace(HIDDEN, "") } : one,
  );
  return { ...node, content };
}

/** A stored rich text as the editor's document. It is made of the value's own objects: change none. */
export function toEditor(value: unknown): EditorNode {
  const blocks = listOfBlocks(value);
  checkDepth(blocks);
  const keys: Keys = new Map();
  return { type: "doc", content: blocks.map((block) => nodeOf(block, keys)) };
}

/**
 * The editor's document as rich text. `was` is the stored value, or a later one: a block that says the
 * same as one of its blocks comes back as that block, untouched. Every other passes the validator.
 */
export function fromEditor(doc: unknown, was: unknown): unknown[] {
  if (!isRecord(doc) || doc.type !== "doc")
    throw fault("not_a_document", "", "This is not the editor's document.");
  checkDepth(doc);
  checkDepth(was);
  const keys: Keys = new Map();
  const originals = listOfBlocks(was);
  const nodes = listOf(doc.content, "");
  // Compared as they are, with hidden characters in.
  const wanted = originals.map((block) => keyOf(blockOf(nodeOf(block, keys), "", keys), keys));
  const found = nodes.map((node, index) => blockOf(node, String(index), keys));
  const got = found.map((block) => keyOf(block, keys));
  // Rule 7: from the start while they agree, then from the end, then the rest in their order.
  const pick = new Map<number, number>();
  let low = 0;
  let highGot = got.length - 1;
  let highWanted = wanted.length - 1;
  while (low <= highGot && low <= highWanted && got[low] === wanted[low]) {
    pick.set(low, low);
    low += 1;
  }
  while (highGot >= low && highWanted >= low && got[highGot] === wanted[highWanted]) {
    pick.set(highGot, highWanted);
    highGot -= 1;
    highWanted -= 1;
  }
  const rest = new Map<string, number[]>();
  for (let at = low; at <= highWanted; at += 1) {
    const key = wanted[at] ?? "";
    const same = rest.get(key);
    if (same) same.push(at);
    else rest.set(key, [at]);
  }
  for (let at = low; at <= highGot; at += 1) {
    const original = rest.get(got[at] ?? "")?.shift();
    if (original !== undefined) pick.set(at, original);
  }
  const blocks = found.map((block, index) => {
    const original = pick.get(index);
    if (original !== undefined) return originals[original];
    return isLocked(nodes[index]) ? block : blockOf(cleanOf(nodes[index]), String(index), keys);
  });
  // Rule 9: a text with nothing in it is [].
  const [only] = blocks;
  if (blocks.length === 1 && pick.size === 0 && isText(only) && only.text === "") return [];
  const made = blocks.map((block, index) => (pick.has(index) ? KEPT : block));
  const [wrong] = validateDocument(
    ONE,
    { type: "page", data: { text: made } },
    { root: "" },
  ).errors;
  if (wrong) throw fault(wrong.code, wrong.path.replace(/^text\/?/, ""), messageOf(wrong));
  return blocks;
}
