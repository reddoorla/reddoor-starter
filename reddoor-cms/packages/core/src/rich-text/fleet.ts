// Runs the converter over the published rich text of Prismic repositories, and prints counts alone:
// no name, no text. Rule 12 of docs/tasks/26-rich-text-converter.md.
//   node packages/core/src/rich-text/fleet.ts <repository> <repository> …
// It reads Prismic's public API without a token, and writes nothing anywhere.
import { pathToFileURL } from "node:url";
import { isRecord, isString } from "../schema/guards.ts";
import { fromEditor, RichTextError, toEditor, type EditorNode } from "./convert.ts";

export type Counts = Map<string, number>;

const add = (counts: Counts, key: string, by = 1): void => {
  counts.set(key, (counts.get(key) ?? 0) + by);
};
const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// Kinds and spans this run knows. Any other is counted as "another kind", and its name is never printed.
const KINDS = new Set([
  "paragraph",
  ...[1, 2, 3, 4, 5, 6].map((n) => `heading${n}`),
  "list-item",
  "o-list-item",
  "image",
  "embed",
  "preformatted",
]);
const SPANS = new Set(["strong", "em", "hyperlink", "label"]);
const known = (name: unknown, kinds: Set<string>): string =>
  typeof name === "string" && kinds.has(name) ? name : "another kind";

// Rich text has no name of its own in what Prismic serves, so it is told by its shape.
const isRichText = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(
    (block) =>
      isRecord(block) &&
      isString(block.type) &&
      ("spans" in block || block.type === "image" || block.type === "embed"),
  );

// A value as JSON, with its keys sorted at every depth, so that two equal data give one text.
const canon = (value: unknown): string =>
  JSON.stringify(value, (_, one) =>
    isRecord(one)
      ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1)))
      : one,
  );

// Each letter's look, worked out here and not by the converter: its block's kind and direction, the
// letter, whether it is strong and
// whether it is em, its inner link's data (the later start, then the nearer end), and its labels.
// Hidden characters are not letters.
const HIDDEN_CHAR = /[\u200B\u200C\u2063\u2064]/;
function lettersOf(block: Record<string, unknown>): string[] {
  const text = isString(block.text) ? block.text : "";
  const spans = (Array.isArray(block.spans) ? block.spans : []).filter(isRecord);
  const letters: string[] = [];
  const kind = [block.type, block.direction ?? null];
  for (let at = 0; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (HIDDEN_CHAR.test(char)) continue;
    const here = spans.filter((span) => Number(span.start) <= at && at < Number(span.end));
    const inner = here
      .filter(({ type }) => type === "hyperlink")
      .reduce<Record<string, unknown> | undefined>(
        (best, span) =>
          best === undefined ||
          Number(span.start) > Number(best.start) ||
          (Number(span.start) === Number(best.start) && Number(span.end) <= Number(best.end))
            ? span
            : best,
        undefined,
      );
    const labels = [
      ...new Set(here.filter(({ type }) => type === "label").map(({ data }) => canon(data))),
    ];
    const strong = here.some(({ type }) => type === "strong");
    const em = here.some(({ type }) => type === "em");
    letters.push(canon([kind, char, strong, em, inner?.data, labels.sort()]));
  }
  return letters;
}
const lettersIn = (blocks: readonly unknown[]): string[] =>
  blocks.flatMap((block) => (isRecord(block) && isString(block.text) ? lettersOf(block) : []));

const typed = (doc: EditorNode, at: number): EditorNode => ({
  ...doc,
  content: (doc.content ?? []).map((node, index) =>
    index === at
      ? { ...node, content: [...(node.content ?? []), { type: "text", text: "x" }] }
      : node,
  ),
});

function attempt(counts: Counts, what: string, run: () => void): void {
  try {
    run();
  } catch (error) {
    // A code of ours says nothing of the text. Any other failure is a fault in the converter.
    if (!(error instanceof RichTextError)) throw error;
    add(counts, `${what}: refused, ${error.code}`);
  }
}

/** Counts one value: its kinds, and what comes back unedited, without its original, and typed in. */
export function countValue(counts: Counts, value: readonly Record<string, unknown>[]): void {
  add(counts, "values");
  for (const block of value) {
    add(counts, `block ${known(block.type, KINDS)}`);
    for (const span of Array.isArray(block.spans) ? (block.spans as unknown[]) : []) {
      add(counts, `span ${known(isRecord(span) ? span.type : undefined, SPANS)}`);
    }
  }
  const doc = toEditor(value);
  attempt(counts, "unedited", () => {
    if (!isSame(fromEditor(doc, value), value)) add(counts, "DIFFERENT unedited");
  });
  attempt(counts, "without its original", () => {
    const back = fromEditor(doc, []);
    back.forEach((block, index) => {
      if (!isSame(block, value[index])) add(counts, "blocks that need their original");
    });
    // The letters, with hidden characters out and each letter's look worked out here, must be the same.
    if (!isSame(lettersIn(back), lettersIn(value))) {
      add(counts, "DIFFERENT without its original, in letters");
    }
  });
  value.forEach((block, at) => {
    if (doc.content?.[at]?.type === "locked") return add(counts, "locked blocks");
    attempt(counts, "typed in", () => {
      const back = fromEditor(typed(doc, at), value) as Record<string, unknown>[];
      add(counts, "blocks typed in");
      const others = back.every((one, index) => index === at || isSame(one, value[index]));
      if (!others || back.length !== value.length) add(counts, "DIFFERENT beside the typing");
      if (!isSame({ ...back[at], text: "" }, { ...block, text: "" })) {
        add(counts, "typed in, spans put in order or joined");
      }
    });
  });
}

export function countAll(counts: Counts, data: unknown): void {
  if (isRichText(data)) countValue(counts, data);
  else if (typeof data === "object" && data !== null) {
    for (const child of Object.values(data)) countAll(counts, child);
  }
}

async function ask(url: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const answer = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  const body: unknown = answer.ok
    ? await answer.json().catch(() => {
        throw new Error("an answer that is not JSON");
      })
    : undefined;
  return { status: answer.status, body: isRecord(body) ? body : {} };
}

async function countRepository(counts: Counts, name: string): Promise<void> {
  if (!/^[a-z0-9-]+$/i.test(name)) throw new Error("not a repository's name");
  const api = `https://${name}.cdn.prismic.io/api/v2`;
  const root = await ask(api);
  if (root.status === 401 || root.status === 403)
    return add(counts, "repositories that ask a token");
  const refs = Array.isArray(root.body.refs) ? (root.body.refs as Record<string, unknown>[]) : [];
  const ref = refs.find(({ isMasterRef }) => isMasterRef === true)?.ref;
  if (!isString(ref)) throw new Error(`no published ref, status ${root.status}`);
  for (let page = 1, pages = 1; page <= pages; page += 1) {
    const query = new URLSearchParams({ ref, lang: "*", pageSize: "100", page: String(page) });
    const { status, body } = await ask(`${api}/documents/search?${query}`);
    if (!Array.isArray(body.results)) throw new Error(`no documents, status ${status}`);
    // A repository with nothing published has 0 pages.
    if (!Number.isInteger(body.total_pages) || Number(body.total_pages) < 0) {
      throw new Error("total_pages is not a whole number");
    }
    pages = Number(body.total_pages);
    for (const document of body.results as Record<string, unknown>[]) {
      add(counts, "documents");
      countAll(counts, document.data);
    }
  }
  add(counts, "repositories read");
}

async function main(names: string[]): Promise<void> {
  const counts: Counts = new Map([["values", 0]]);
  const left = [...names.entries()];
  const work = async (): Promise<void> => {
    for (let next = left.shift(); next; next = left.shift()) {
      const [index, name] = next;
      try {
        await countRepository(counts, name);
      } catch (error) {
        add(counts, "repositories that FAILED");
        console.error(`argument ${index + 1}: ${error instanceof Error ? error.message : "?"}`);
      }
    }
  };
  await Promise.all([work(), work(), work()]);
  for (const [what, count] of [...counts].sort(([a], [b]) => (a < b ? -1 : 1))) {
    console.log(`${String(count).padStart(6)}  ${what}`);
  }
  const isBad = [...counts.keys()].some((key) => /DIFFERENT|FAILED|refused/.test(key));
  if (isBad || counts.get("values") === 0) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  await main(process.argv.slice(2));
