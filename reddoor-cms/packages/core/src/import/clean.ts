import { checkLimits, HIDDEN_CHARACTER } from "../schema/validate.ts";

type Obj = Record<string, unknown>;

// Their values are left as they are: an address or an id changed would be another one.
const KEPT = new Set(["url", "id", "uid"]);
const HIDDEN = new RegExp(HIDDEN_CHARACTER.source, "gu");

const isObject = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Rules 4 and 5: each span less the hidden characters before it in the old text.
// A span that held only hidden characters goes.
function spansOf(text: string, spans: unknown[]): unknown[] {
  // Counted once: a text may be a megabyte long, with more spans than the validator will take.
  // An index counts UTF-16 units, and a hidden character can be two.
  const before = [0];
  for (const char of text) {
    const hidden = HIDDEN_CHARACTER.test(char) ? 1 : 0;
    for (let unit = 0; unit < char.length; unit++) before.push((before.at(-1) ?? 0) + hidden);
  }
  const moved = (index: number): number =>
    index - (before[Math.min(Math.max(index, 0), text.length)] ?? 0);
  const out = spans.flatMap((span) => {
    if (!isObject(span) || !Number.isInteger(span.start) || !Number.isInteger(span.end)) {
      return [span];
    }
    const start = moved(span.start as number);
    const end = moved(span.end as number);
    if (start === span.start && end === span.end) return [span];
    return start === end && (span.start as number) < (span.end as number)
      ? []
      : [{ ...span, start, end }];
  });
  return out.length === spans.length && out.every((span, i) => span === spans[i]) ? spans : out;
}

// Rules 1 to 7.
function clean(value: unknown, path: string, cleaned: string[]): unknown {
  if (typeof value === "string") {
    const text = value.replace(HIDDEN, "");
    if (text !== value) cleaned.push(path);
    return text;
  }
  if (Array.isArray(value)) {
    const out = value.map((item, i) => clean(item, `${path}/${i}`, cleaned));
    return out.some((item, index) => item !== value[index]) ? out : value;
  }
  if (!isObject(value)) return value;
  const out = Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      KEPT.has(key) ? child : clean(child, `${path}/${key}`, cleaned),
    ]),
  );
  // A block is a string text with a list of spans; the spans move with the text.
  if (typeof value.text === "string" && Array.isArray(out.spans) && out.text !== value.text) {
    out.spans = spansOf(value.text, out.spans);
  }
  return Object.keys(out).some((key) => out[key] !== value[key]) ? out : value;
}

// Rules 1 to 8: a copy without hidden characters, each string that lost one listed in cleaned by
// its path. Nothing given is changed; what needs no change is given back as the same object. A tree
// past the validator's limits is not walked: it is given back as it is, and the validator refuses it.
export function withoutHidden(value: unknown, path: string, cleaned: string[]): unknown {
  return checkLimits(value, path) ? value : clean(value, path, cleaned);
}
