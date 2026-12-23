// PROOF OF CONCEPT (branch claude/cms-own-poc, never merged).
//
// "Stega" tagging: hide a field's path inside the text itself, as zero-width
// characters appended to the string. The slice components render the string
// untouched, so an overlay can read the path back out of the DOM and knows
// which field a visitor-visible element came from, with no change to any
// slice component.
const START = "\u2063";
const END = "\u2064";
const ZERO = "\u200B";
const ONE = "\u200C";
const TAG = new RegExp(`${START}([${ZERO}${ONE}]+)${END}`);
const TAG_ALL = new RegExp(`${START}[${ZERO}${ONE}]+${END}`, "g");

export function encode(path: string): string {
  let bits = "";
  for (const byte of new TextEncoder().encode(path)) {
    bits += byte.toString(2).padStart(8, "0");
  }
  return START + bits.replaceAll("0", ZERO).replaceAll("1", ONE) + END;
}

export function decode(text: string | null | undefined): string | null {
  const m = text ? TAG.exec(text) : null;
  if (!m) return null;
  const bits = m[1].replaceAll(ZERO, "0").replaceAll(ONE, "1");
  const bytes = new Uint8Array(bits.length / 8);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  return new TextDecoder().decode(bytes);
}

export function strip(text: string): string {
  return text.replace(TAG_ALL, "");
}

type Field = { type: string; config?: Record<string, unknown> };
type Model = {
  id: string;
  variations: { id: string; primary?: Record<string, Field>; items?: Record<string, Field> }[];
};
type Slice = {
  slice_type: string;
  variation: string;
  primary: Record<string, unknown>;
  items?: Record<string, unknown>[];
};

// Tag a copy of the slices. Only the field types the MODEL says are prose or
// images are tagged: a Select, Boolean, Number or Link value is compared or
// used as a URL by the component, so hidden characters would break it.
export function tagSlices(slices: Slice[], models: Model[]): Slice[] {
  const copy: Slice[] = JSON.parse(JSON.stringify(slices));
  copy.forEach((slice, i) => {
    const variation = models
      .find((m) => m.id === slice.slice_type)
      ?.variations.find((v) => v.id === slice.variation);
    if (!variation) return;
    tagRecord(slice.primary, variation.primary ?? {}, `${i}/primary`);
    (slice.items ?? []).forEach((item, j) =>
      tagRecord(item, variation.items ?? {}, `${i}/items/${j}`),
    );
  });
  return copy;
}

function tagRecord(record: Record<string, unknown>, fields: Record<string, Field>, base: string) {
  for (const [key, field] of Object.entries(fields)) {
    const value = record[key];
    const path = `${base}/${key}`;
    if (field.type === "Text" && typeof value === "string" && value) {
      record[key] = value + encode(path);
    } else if (field.type === "StructuredText" && Array.isArray(value)) {
      value.forEach((block: { text?: string }, n: number) => {
        if (typeof block.text === "string" && block.text) block.text += encode(`${path}/${n}/text`);
      });
    } else if (field.type === "Image" && value && typeof value === "object") {
      const image = value as { alt?: string | null };
      image.alt = (image.alt ?? "") + encode(`${path}/alt`);
    } else if (field.type === "Group" && Array.isArray(value)) {
      value.forEach((row: Record<string, unknown>, n: number) =>
        tagRecord(row, (field.config?.fields ?? {}) as Record<string, Field>, `${path}/${n}`),
      );
    }
  }
}

export function getAt(root: unknown, path: string): unknown {
  return path
    .split("/")
    .reduce<unknown>((node, key) => (node as Record<string, unknown>)?.[key], root);
}

export function setAt(root: unknown, path: string, value: unknown): void {
  const keys = path.split("/");
  const last = keys.pop() as string;
  const parent = keys.reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], root);
  (parent as Record<string, unknown>)[last] = value;
}
