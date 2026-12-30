import { HIDDEN_CHARACTER, MAX_DEPTH } from "../schema/validate.ts";

type Obj = Record<string, unknown>;

// Their values are left as they are: an address or an id changed would be another one.
const KEPT = new Set(["url", "id", "uid"]);
const HIDDEN = new RegExp(HIDDEN_CHARACTER.source, "g");

const isObject = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// How many hidden characters stand before an index of the text. An index past either end counts
// the ends, so a span outside the text still moves.
function hiddenBefore(text: string): (index: number) => number {
  const count = [0];
  for (let i = 0; i < text.length; i++) {
    count.push((count[i] ?? 0) + (HIDDEN_CHARACTER.test(text.charAt(i)) ? 1 : 0));
  }
  return (index) => count[Math.min(Math.max(index, 0), text.length)] ?? 0;
}

// Rules 4 and 5: each span of a block moves past the hidden characters before it in the old text.
// A span that held only hidden characters goes. Given back as it is when none moves.
function spansOf(text: string, spans: unknown[]): unknown[] {
  const before = hiddenBefore(text);
  const out: unknown[] = [];
  let changed = false;
  for (const span of spans) {
    if (!isObject(span) || !Number.isInteger(span.start) || !Number.isInteger(span.end)) {
      out.push(span);
      continue;
    }
    const start = span.start as number;
    const end = span.end as number;
    const from = before(start);
    const to = before(end);
    if (from === 0 && to === 0) {
      out.push(span);
      continue;
    }
    changed = true;
    if (start < end && start - from === end - to) continue;
    out.push({ ...span, start: start - from, end: end - to });
  }
  return changed ? out : spans;
}

// Rules 1 to 8: a copy without hidden characters, each string that lost one listed in cleaned by
// its path. Nothing given is changed; what needs no change is given back as the same object.
export function withoutHidden(value: unknown, path: string, cleaned: string[]): unknown {
  const walk = (value: unknown, path: string, depth: number): unknown => {
    if (depth > MAX_DEPTH) return value;
    if (typeof value === "string") {
      const text = value.replace(HIDDEN, "");
      if (text === value) return value;
      cleaned.push(path);
      return text;
    }
    if (Array.isArray(value)) {
      const out = value.map((item, index) => walk(item, `${path}/${index}`, depth + 1));
      return out.some((item, index) => item !== value[index]) ? out : value;
    }
    if (!isObject(value)) return value;
    // A block is a string text with a list of spans; the spans move with the text.
    const text = value.text;
    const block = typeof text === "string" && Array.isArray(value.spans);
    let changed = false;
    const out = Object.entries(value).map(([key, child]) => {
      let next: unknown = child;
      if (!KEPT.has(key)) {
        next = walk(child, `${path}/${key}`, depth + 1);
        if (block && key === "spans") next = spansOf(text as string, next as unknown[]);
      }
      if (next !== child) changed = true;
      return [key, next] as const;
    });
    return changed ? Object.fromEntries(out) : value;
  };
  return walk(value, path, 0);
}
