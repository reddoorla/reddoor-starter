// Prismic's rich text to the JSON of a Tiptap document, and back. The numbers are the rules of
// docs/tasks/26-rich-text-converter.md. A browser loads this file: it may import nothing of Node.
import { isRecord, isString, own, type Dict } from "../schema/guards.ts";
import { messageOf } from "../schema/messages.ts";
import type { Schema } from "../schema/types.ts";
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
const HIDDEN = /[\u200B\u200C\u2063\u2064]/g;
// The validator lets data be 64 deep, and a link's data lies a little deeper in a document.
const DEEPEST = 100;
const ONE_FIELD: Schema = {
  types: {
    page: {
      id: "page",
      label: "",
      repeatable: false,
      tabs: [],
      fields: { text: { type: "StructuredText", tab: "" } },
    },
  },
  slices: {},
};

const isDeep = (value: unknown, left = DEEPEST): boolean =>
  typeof value === "object" &&
  value !== null &&
  (left === 0 || Object.values(value).some((child) => isDeep(child, left - 1)));

const listOfBlocks = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value;
  throw new RichTextError("not_rich_text", "", "Rich text must be an array of blocks.");
};

function checkDepth(value: unknown): void {
  if (isDeep(value)) throw new RichTextError("too_deep", "", "This text is nested too deep.");
}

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

// The marks of the text between two neighbouring ends of spans. Of two links on one letter the
// inner one counts, as a page can't draw a link in a link (rule 6).
function marksAt(spans: readonly Span[], start: number): EditorMark[] {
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
  const each = new Map(labels.map((data) => [JSON.stringify(data), data]));
  for (const data of each.values()) marks.push({ type: "label", attrs: { data } });
  return marks;
}

function inlineOf({ text, spans }: TextBlock): EditorNode[] {
  const ends = [...new Set([0, text.length, ...spans.flatMap(({ start, end }) => [start, end])])];
  ends.sort((a, b) => a - b);
  const nodes: EditorNode[] = [];
  let before = "";
  ends.slice(0, -1).forEach((start, index) => {
    const marks = marksAt(spans, start);
    const marked = marks.length > 0 ? { marks } : {};
    const same = JSON.stringify(marks) === before;
    before = JSON.stringify(marks);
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

function nodeOf(block: unknown): EditorNode {
  if (!isText(block)) return { type: "locked", attrs: { block } };
  const direction = isString(block.direction) ? block.direction : null;
  const level = HEADING.exec(block.type)?.[1];
  const node: EditorNode =
    level === undefined
      ? { type: NODE_OF[block.type] ?? "", attrs: { direction } }
      : { type: "heading", attrs: { direction, level: Number(level) } };
  const content = inlineOf(block);
  return content.length > 0 ? { ...node, content } : node;
}

function typeOf(node: Dict, attrs: Dict, path: string): string {
  if (node.type === "heading" && typeof attrs.level === "number") {
    const type = `heading${attrs.level}`;
    if (HEADING.test(type)) return type;
  }
  const type = own(BLOCK_OF, node.type);
  if (type === undefined) {
    throw new RichTextError("unknown_node", path, "The editor holds a block that can't be saved.");
  }
  return type;
}

const listOf = (value: unknown, path: string): unknown[] => {
  if (value === undefined) return [];
  if (Array.isArray(value)) return value;
  throw new RichTextError("not_a_document", path, "This is not the editor's document.");
};

// Rules 4 to 8. The keys are in the order Prismic serves them.
function blockOf(node: unknown, path: string): unknown {
  if (!isRecord(node)) {
    throw new RichTextError("unknown_node", path, "The editor holds a block that can't be saved.");
  }
  const attrs = isRecord(node.attrs) ? node.attrs : {};
  if (node.type === "locked") return attrs.block;
  const type = typeOf(node, attrs, path);
  let text = "";
  const spans: Span[] = [];
  const latest = new Map<string, Span>();
  for (const inline of listOf(node.content, path)) {
    const one = isRecord(inline) ? inline : {};
    const start = text.length;
    if (one.type === "hardBreak") text += "\n";
    else if (one.type === "text" && isString(one.text)) text += one.text.replace(HIDDEN, "");
    else {
      throw new RichTextError(
        "unknown_node",
        path,
        "This text holds something that can't be saved.",
      );
    }
    const end = text.length;
    const marks = listOf(one.marks, path);
    if (start === end) continue;
    for (const mark of marks) {
      const spanType = isRecord(mark) ? own(SPAN_OF, mark.type) : undefined;
      if (!isRecord(mark) || spanType === undefined) {
        throw new RichTextError(
          "unknown_mark",
          path,
          "This text has a format that can't be saved.",
        );
      }
      const hasData = spanType === "hyperlink" || spanType === "label";
      const data = hasData && isRecord(mark.attrs) ? mark.attrs.data : undefined;
      const key = JSON.stringify([spanType, data]);
      const open = latest.get(key);
      if (open?.end === end) continue;
      if (open?.end === start) open.end = end;
      else {
        const span = { start, end, type: spanType, ...(hasData ? { data } : {}) };
        latest.set(key, span);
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

/** A stored rich text as the editor's document. It is made of the value's own objects: change none. */
export function toEditor(value: unknown): EditorNode {
  const blocks = listOfBlocks(value);
  checkDepth(blocks);
  return { type: "doc", content: blocks.map(nodeOf) };
}

/**
 * The editor's document as rich text. `was` is the stored value the document was made from, or any
 * later one: a block that says the same as one of its blocks comes back as that block, untouched.
 * Every other block passes the validator, or this throws a RichTextError.
 */
export function fromEditor(doc: unknown, was: unknown): unknown[] {
  if (!isRecord(doc) || doc.type !== "doc") {
    throw new RichTextError("not_a_document", "", "This is not the editor's document.");
  }
  checkDepth(doc);
  checkDepth(was);
  // Two blocks that say the same are given back in their order.
  const kept = new Map<string, unknown[]>();
  for (const block of listOfBlocks(was)) {
    const key = JSON.stringify(blockOf(nodeOf(block), ""));
    const same = kept.get(key);
    if (same) same.push(block);
    else kept.set(key, [block]);
  }
  for (const same of kept.values()) same.reverse();
  const isKept = new Set<number>();
  const blocks = listOf(doc.content, "").map((node, index) => {
    const block = blockOf(node, String(index));
    const same = kept.get(JSON.stringify(block));
    if (same === undefined || same.length === 0) return block;
    isKept.add(index);
    return same.pop();
  });
  // Rule 9: a text with nothing in it is stored in its empty form.
  const [only] = blocks;
  if (blocks.length === 1 && isKept.size === 0 && isText(only) && only.text === "") return [];
  const made = blocks.map((block, index) =>
    isKept.has(index) ? { type: "paragraph", text: "", spans: [] } : block,
  );
  const [wrong] = validateDocument(
    ONE_FIELD,
    { type: "page", data: { text: made } },
    { root: "" },
  ).errors;
  if (wrong) {
    throw new RichTextError(wrong.code, wrong.path.replace(/^text\/?/, ""), messageOf(wrong));
  }
  return blocks;
}
