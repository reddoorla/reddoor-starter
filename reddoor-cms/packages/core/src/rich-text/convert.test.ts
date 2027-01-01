// The rows of docs/tasks/26-rich-text-converter.md.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Fragment, Schema as EditorSchema, Slice, type Node } from "prosemirror-model";
import { Transform } from "prosemirror-transform";
import { describe, expect, test } from "vitest";
import { fileURLToPath } from "node:url";
import type { Dict } from "../schema/guards.ts";
import type { Schema } from "../schema/types.ts";
import { validateDocument } from "../schema/validate.ts";
import { fromEditor, RichTextError, toEditor, type EditorNode } from "./convert.ts";
import { countAll, countValue, type Counts } from "./fleet.ts";

type Block = Dict & { type: string; text: string; spans: Dict[] };

const span = (type: string, start: number, end: number, data?: Dict): Dict =>
  data === undefined ? { start, end, type } : { start, end, type, data };
const web = (url: string, more: Dict = {}): Dict => ({ link_type: "Web", url, ...more });
const block = (text: string, spans: Dict[] = [], type = "paragraph", more: Dict = {}): Block => ({
  type,
  text,
  spans,
  ...more,
});
const picture = {
  type: "image",
  id: "a1",
  url: "https://site.example/cms/media/a1/x.jpg?rect=0,0,10,10",
  alt: null,
  copyright: null,
  dimensions: { width: 10, height: 10 },
  linkTo: web("https://a.example", { target: "_blank" }),
};

// What Tiptap makes of the nodes and marks the converter names: task 27's schema, without a screen.
const editor = new EditorSchema({
  nodes: {
    doc: { content: "block*" },
    paragraph: { group: "block", content: "inline*", attrs: { direction: { default: null } } },
    heading: {
      group: "block",
      content: "inline*",
      attrs: { direction: { default: null }, level: { default: 1 } },
    },
    bulletItem: { group: "block", content: "inline*", attrs: { direction: { default: null } } },
    numberItem: { group: "block", content: "inline*", attrs: { direction: { default: null } } },
    locked: { group: "block", atom: true, attrs: { block: {} } },
    hardBreak: { group: "inline", inline: true },
    text: { group: "inline" },
  },
  marks: {
    link: { attrs: { data: {} } },
    bold: {},
    italic: {},
    label: { attrs: { data: {} }, excludes: "" },
  },
});

const FIELD: Schema = {
  types: {
    page: {
      id: "page",
      label: "Page",
      repeatable: true,
      tabs: ["Main"],
      fields: { body: { type: "StructuredText", tab: "Main" } },
    },
  },
  slices: {},
};
const errorsOf = (body: unknown) =>
  validateDocument(FIELD, { type: "page", data: { body } }).errors;

/** The value is given back whole, to the order of its keys, by itself and through ProseMirror. */
function comesBack(value: unknown[]): void {
  const before = JSON.stringify(value);
  const doc = toEditor(value);
  const node = editor.nodeFromJSON(doc);
  node.check();
  expect(node.toJSON()).toEqual(value.length === 0 ? { type: "doc" } : doc);
  expect(JSON.stringify(fromEditor(doc, value))).toBe(before);
  expect(JSON.stringify(fromEditor(node.toJSON(), value))).toBe(before);
  expect(JSON.stringify(value)).toBe(before);
}

const refusal = (run: () => unknown): { code: string; path: string } => {
  try {
    run();
  } catch (error) {
    if (!(error instanceof RichTextError)) throw error;
    return { code: error.code, path: error.path };
  }
  return { code: "none", path: "" };
};

// What each letter of a text looks like, worked out letter by letter and not as the converter does.
function lettersOf({ text = "", spans = [] }: Partial<Block>): string[] {
  return Array.from({ length: text.length }, (_, at) => {
    const here = spans.filter((one) => Number(one.start) <= at && at < Number(one.end));
    const links = here.filter(({ type }) => type === "hyperlink");
    const inner = links.reduce<Dict | undefined>((best, one) => {
      if (best === undefined || Number(one.start) > Number(best.start)) return one;
      return one.start === best.start && Number(one.end) <= Number(best.end) ? one : best;
    }, undefined);
    const looks = here
      .filter(({ type }) => type !== "hyperlink")
      .map(({ type, data }) => JSON.stringify([type, type === "label" ? data : undefined]));
    if (inner) looks.push(JSON.stringify(["hyperlink", inner.data]));
    return `${text.charCodeAt(at)} ${[...new Set(looks)].sort().join()}`;
  });
}

const SPAN_OF: Record<string, string> = {
  bold: "strong",
  italic: "em",
  link: "hyperlink",
  label: "label",
};
function lettersOfNode(node: Node): string[] {
  const letters: string[] = [];
  node.forEach((inline) => {
    const looks = inline.marks.map(({ type, attrs }) =>
      JSON.stringify([SPAN_OF[type.name], attrs.data as unknown]),
    );
    const look = [...new Set(looks)].sort().join();
    const text = inline.isText ? (inline.text ?? "") : "\n";
    for (let at = 0; at < text.length; at += 1) letters.push(`${text.charCodeAt(at)} ${look}`);
  });
  return letters.filter((letter) => !/^(8203|8204|8291|8292) /.test(letter));
}

// A run can be done again from its number: mulberry32.
function dice(seed: number) {
  let state = seed;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const upTo = (n: number): number => Math.floor(next() * n);
  const pick = <T>(list: readonly T[]): T => list[upTo(list.length)] as T;
  return { upTo, pick };
}
type Dice = ReturnType<typeof dice>;

const KINDS = [
  "paragraph",
  "list-item",
  "o-list-item",
  ...[1, 2, 3, 4, 5, 6].map((n) => `heading${n}`),
];
const PIECES = [
  "a",
  "Word ",
  "  ",
  "\n",
  "👩‍🚀",
  "é",
  "\u00a0",
  "\u2028",
  "\t",
  "שלום",
  "\r",
  "\ud83d",
];
const LINKS: Dict[] = [
  web("https://a.example"),
  web("https://a.example", { target: "_blank" }),
  web("mailto:a@b.example"),
  web("tel:+1555"),
  web("/about#top"),
  { link_type: "Document", id: "d1", type: "page", tags: [], lang: "en-us", isBroken: false },
  { link_type: "Media", id: "m1", url: "https://a.example/x.pdf", name: "x.pdf", size: "12" },
  { link_type: "Any" },
];
const LABELS: Dict[] = [{ label: "codespan" }, { label: "small" }, { label: "" }];

function anySpan(roll: Dice, length: number): Dict {
  const start = roll.upTo(length);
  const end = start + 1 + roll.upTo(length - start);
  const type = roll.pick(["strong", "em", "hyperlink", "label"]);
  if (type === "hyperlink") return span(type, start, end, roll.pick(LINKS));
  return type === "label" ? span(type, start, end, roll.pick(LABELS)) : span(type, start, end);
}

function anyBlock(roll: Dice): Dict {
  if (roll.upTo(12) === 0)
    return roll.pick([picture, block("a\nb", [span("em", 0, 2)], "preformatted")]);
  const text = Array.from({ length: roll.upTo(7) }, () => roll.pick(PIECES)).join("");
  const spans =
    text === "" ? [] : Array.from({ length: roll.upTo(7) }, () => anySpan(roll, text.length));
  const more = roll.pick([
    {},
    {},
    { direction: "ltr" },
    { direction: "rtl" },
    { direction: null },
    { label: "x" },
  ]);
  return block(text, spans, roll.pick(KINDS), more);
}
const anyValue = (roll: Dice): Dict[] => Array.from({ length: roll.upTo(5) }, () => anyBlock(roll));

const SEEDS = Array.from({ length: 10 }, (_, part) => part);
const EACH = 200;
const eachValue = (part: number, run: (roll: Dice, value: Dict[], seed: number) => void): void => {
  for (let seed = part * EACH; seed < (part + 1) * EACH; seed += 1) {
    const roll = dice(seed);
    try {
      run(roll, JSON.parse(JSON.stringify(anyValue(roll))) as Dict[], seed);
    } catch (error) {
      throw new Error(`seed ${seed}`, { cause: error });
    }
  }
};

describe("A. to the editor", () => {
  test("A1 each kind of block has its node, and direction is null when it is left out", () => {
    const value = [
      block("p"),
      ...[1, 2, 3, 4, 5, 6].map((level) => block("h", [], `heading${level}`, { direction: "ltr" })),
      block("b", [], "list-item", { direction: "rtl" }),
      block("n", [], "o-list-item"),
      block(""),
    ];
    const text = (letter: string) => ({ content: [{ type: "text", text: letter }] });
    expect(toEditor(value)).toEqual({
      type: "doc",
      content: [
        { type: "paragraph", attrs: { direction: null }, ...text("p") },
        ...[1, 2, 3, 4, 5, 6].map((level) => ({
          type: "heading",
          attrs: { direction: "ltr", level },
          ...text("h"),
        })),
        { type: "bulletItem", attrs: { direction: "rtl" }, ...text("b") },
        { type: "numberItem", attrs: { direction: null }, ...text("n") },
        { type: "paragraph", attrs: { direction: null } },
      ],
    });
  });

  test("A2 marks, a link with its target, a label, and a line break inside bold", () => {
    const data = web("https://a.example", { target: "_blank" });
    const value = [
      block("ab\ncd", [
        span("strong", 0, 4),
        span("em", 1, 2),
        span("hyperlink", 3, 5, data),
        span("label", 4, 5, { label: "small" }),
      ]),
    ];
    const bold = { type: "bold" };
    const link = { type: "link", attrs: { data } };
    expect(toEditor(value).content?.[0]?.content).toEqual([
      { type: "text", text: "a", marks: [bold] },
      { type: "text", text: "b", marks: [bold, { type: "italic" }] },
      { type: "hardBreak", marks: [bold] },
      { type: "text", text: "c", marks: [link, bold] },
      {
        type: "text",
        text: "d",
        marks: [link, { type: "label", attrs: { data: { label: "small" } } }],
      },
    ]);
  });

  const locked: [string, unknown][] = [
    ["a picture", picture],
    ["preformatted text", block("x", [span("strong", 0, 1)], "preformatted")],
    ["an embed", { type: "embed", oembed: { html: "<b>" } }],
    ["a kind nobody knows", { type: "table-of-contents", rows: [1, { a: null }] }],
    ["a kind called constructor", block("x", [], "constructor")],
    ["heading7", block("x", [], "heading7")],
    ["a span nobody knows", block("x", [span("underline", 0, 1)])],
    ["a span nobody knows, with data", block("x", [span("underline", 0, 1, {})])],
    ["a span past the end", block("x", [span("em", 0, 2)])],
    ["an empty span", block("x", [span("em", 1, 1)])],
    ["a span that starts before the text", block("x", [span("em", -1, 1)])],
    ["a span at half a letter", block("x", [span("em", 0, 0.5)])],
    ["a span at half a letter's start", block("xy", [span("em", 0.5, 1)])],
    ["a link without data", block("x", [span("hyperlink", 0, 1)])],
    ["a label without data", block("x", [span("label", 0, 1)])],
    ["a span that is null", { ...block("x"), spans: [null] }],
    ["no text", { type: "paragraph", spans: [] }],
    ["no spans", { type: "paragraph", text: "x" }],
    [
      "101 spans",
      block(
        "x",
        Array.from({ length: 101 }, () => span("em", 0, 1)),
      ),
    ],
    ["null", null],
    ["a number", 7],
    ["a list", [block("x")]],
  ];
  test.each(locked)("A3 %s is locked, and comes back as it was", (_, value) => {
    expect(toEditor([value]).content).toEqual([{ type: "locked", attrs: { block: value } }]);
    comesBack([block("before"), value, block("after")]);
  });

  test("A4 100 spans are not locked", () => {
    const value = [
      block(
        "x",
        Array.from({ length: 100 }, () => span("em", 0, 1)),
      ),
    ];
    expect(toEditor(value).content?.[0]?.type).toBe("paragraph");
    comesBack(value);
  });

  test("A5 of two links on one letter, the inner one", () => {
    const [a, b] = [web("https://a.example"), web("https://b.example")];
    const urls = (spans: Dict[]) =>
      toEditor([block("abcdef", spans)]).content?.[0]?.content?.map(({ text, marks = [] }) => [
        text,
        ...marks.map(({ attrs }) => (attrs?.data as Dict).url),
      ]);
    const nested = [
      ["ab", a.url],
      ["cd", b.url],
      ["ef", a.url],
    ];
    expect(urls([span("hyperlink", 0, 6, a), span("hyperlink", 2, 4, b)])).toEqual(nested);
    expect(urls([span("hyperlink", 2, 4, b), span("hyperlink", 0, 6, a)])).toEqual(nested);
    expect(urls([span("hyperlink", 0, 2, b), span("hyperlink", 0, 6, a)])).toEqual([
      ["ab", b.url],
      ["cdef", a.url],
    ]);
  });
  test.each([
    ["a kind that ends in heading1", block("x", [], "subheading1")],
    ["heading12", block("x", [], "heading12")],
    ["heading0", block("x", [], "heading0")],
    ["spans that are no list", { ...block("x"), spans: {} }],
    ["a label whose data is null", block("x", [{ ...span("label", 0, 1), data: null }])],
    ["a link whose data is a list", block("x", [{ ...span("hyperlink", 0, 1), data: [] }])],
  ])("A6 %s is locked, and comes back as it was", (_, value) => {
    expect(toEditor([value]).content).toEqual([{ type: "locked", attrs: { block: value } }]);
    comesBack([block("before"), value, block("after")]);
  });

  test("A7 all four formats on the same letters keep rule 5's order", () => {
    const all = [
      span("em", 0, 2),
      span("strong", 0, 2),
      span("hyperlink", 0, 2, web("https://a.example")),
      span("label", 0, 2, { label: "a" }),
    ];
    expect(fromEditor(toEditor([block("ab", [...all].reverse())]), [])).toEqual([block("ab", all)]);
  });

  test("A8 two equal labels that are two objects, as JSON gives them, are one mark", () => {
    const value = [
      block("ab", [span("label", 0, 2, { label: "a" }), span("label", 0, 1, { label: "a" })]),
    ];
    comesBack(value);
    expect(toEditor(value).content?.[0]?.content?.[0]?.marks).toHaveLength(1);
  });

  test("A9 labels with one name and other data stay two", () => {
    const value = [
      block("ab", [span("label", 0, 2, { label: "a" }), span("label", 0, 2, { label: "a", x: 1 })]),
    ];
    expect(fromEditor(toEditor(value), [])).toEqual(value);
  });

  test("A11 two labels with the same data, its keys in another order, are one mark", () => {
    const value = [
      block("ab", [
        span("label", 0, 2, { label: "a", x: 1 }),
        span("label", 0, 1, { x: 1, label: "a" }),
      ]),
    ];
    expect(toEditor(value).content?.[0]?.content?.[0]?.marks).toHaveLength(1);
  });

  test("A12 a link on two touching texts, its data's keys in another order, is one span", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "a", marks: [{ type: "link", attrs: { data: web("/a") } }] },
            {
              type: "text",
              text: "b",
              marks: [{ type: "link", attrs: { data: { url: "/a", link_type: "Web" } } }],
            },
          ],
        },
      ],
    };
    expect(fromEditor(doc, [])).toEqual([block("ab", [span("hyperlink", 0, 2, web("/a"))])]);
  });

  test("A10 the marks of right-to-left text and a byte order mark are no hidden characters", () => {
    const value = [
      block("a\u200E\u200F\uFEFF\u2060b"),
      block("x", [], "paragraph", { direction: "" }),
    ];
    expect(errorsOf(value)).toEqual([]);
    expect(fromEditor(toEditor(value), [])).toEqual(value);
  });
});

describe("B. the round trip", () => {
  const [a, b] = [web("https://a.example"), web("https://b.example")];
  // The value, and what an edited block would hold of it; true when that is the same.
  const spans: [string, string, Dict[], Dict[] | true][] = [
    [
      "bold that touches bold",
      "abcd",
      [span("strong", 0, 2), span("strong", 2, 4)],
      [span("strong", 0, 4)],
    ],
    [
      "bold over bold",
      "abcd",
      [span("strong", 0, 3), span("strong", 1, 4)],
      [span("strong", 0, 4)],
    ],
    ["bold in bold", "abcd", [span("strong", 0, 4), span("strong", 1, 2)], [span("strong", 0, 4)]],
    ["bold twice", "abcd", [span("strong", 0, 4), span("strong", 0, 4)], [span("strong", 0, 4)]],
    ["bold that touches italic", "abcd", [span("strong", 0, 2), span("em", 2, 4)], true],
    ["bold across italic", "abcd", [span("strong", 0, 3), span("em", 1, 4)], true],
    ["italic before bold, same ends", "abcd", [span("em", 0, 4), span("strong", 0, 4)], true],
    [
      "bold before italic, same ends",
      "abcd",
      [span("strong", 0, 4), span("em", 0, 4)],
      [span("em", 0, 4), span("strong", 0, 4)],
    ],
    [
      "the shorter first, same start",
      "abcd",
      [span("hyperlink", 0, 2, a), span("strong", 0, 4)],
      true,
    ],
    [
      "the longer first, same start",
      "abcd",
      [span("strong", 0, 4), span("hyperlink", 0, 2, a)],
      [span("hyperlink", 0, 2, a), span("strong", 0, 4)],
    ],
    [
      "from the last to the first",
      "abcd",
      [span("em", 3, 4), span("strong", 0, 1)],
      [span("strong", 0, 1), span("em", 3, 4)],
    ],
    [
      "two links that touch",
      "abcd",
      [span("hyperlink", 0, 2, a), span("hyperlink", 2, 4, b)],
      true,
    ],
    [
      "one link in two halves",
      "abcd",
      [span("hyperlink", 0, 2, a), span("hyperlink", 2, 4, { ...a })],
      [span("hyperlink", 0, 4, a)],
    ],
    [
      "a link across a link",
      "abcd",
      [span("hyperlink", 0, 3, a), span("hyperlink", 1, 4, b)],
      [span("hyperlink", 0, 1, a), span("hyperlink", 1, 4, b)],
    ],
    [
      "two labels on one word",
      "abcd",
      [span("label", 0, 4, { label: "z" }), span("label", 0, 4, { label: "a" })],
      true,
    ],
    ["bold over a line break", "a\n\nb", [span("strong", 0, 4)], true],
    ["bold on a line break alone", "a\nb", [span("strong", 1, 2)], true],
    [
      "a link on an emoji, in UTF-16",
      "👩‍🚀 ok",
      [span("hyperlink", 0, 5, a), span("em", 6, 8)],
      true,
    ],
    ["bold on half an emoji", "👍", [span("strong", 0, 1)], true],
  ];
  test.each(spans)("B1 %s", (_, text, given, edited) => {
    const value = [block(text, given)];
    expect(errorsOf(value)).toEqual([]);
    comesBack(value);
    const alone = [block(text, edited === true ? given : edited)];
    expect(JSON.stringify(fromEditor(toEditor(value), []))).toBe(JSON.stringify(alone));
  });

  const texts = [
    "",
    " ",
    "  two  spaces  ",
    "\n",
    "\n\na\n",
    "\u2028",
    "a\u00a0b",
    "\t",
    "a\r\nb",
    "\ud83d",
    "é",
  ];
  test.each(texts)("B2 the text %j", (text) => {
    const value = [block(text), block("x", [], "heading2")];
    comesBack(value);
    expect(fromEditor(toEditor(value), [])).toEqual(value);
  });

  test.each(LINKS.map((data) => [JSON.stringify(data), data] as const))(
    "B3 the link %s",
    (_, data) => {
      const value = [block("go", [span("hyperlink", 0, 2, data)])];
      comesBack(value);
      expect(fromEditor(toEditor(value), [])).toEqual(value);
    },
  );

  test("B4 lists are flat: a list next to a list, numbers next to dots", () => {
    const value = ["list-item", "list-item", "o-list-item", "list-item"].map((type) =>
      block("x", [], type),
    );
    comesBack(value);
    expect(fromEditor(toEditor(value), [])).toEqual(value);
  });

  test("B5 nothing, and one empty block, stay two things", () => {
    comesBack([]);
    comesBack([block("")]);
    comesBack([block("", [], "heading1", { direction: "ltr" })]);
  });

  test("B6 what the converter does not read stays with a block that is not edited", () => {
    comesBack([
      block("x", [{ ...span("strong", 0, 1), data: {} }], "paragraph", {
        label: "old",
        direction: null,
      }),
      block("hid\u200Bden", [span("em", 0, 8)]),
      { spans: [], text: "keys in another order", type: "paragraph" },
      block("x", [span("hyperlink", 0, 1, web("javascript:alert(1)"))]),
      block("x", [], "paragraph", { direction: 5 }),
    ]);
  });

  test("B7 CalTex's 11 values", () => {
    const content = new URL("../../../../fixtures/caltex/content/", import.meta.url);
    const counts: Counts = new Map();
    countAll(counts, JSON.parse(readFileSync(new URL("documents.json", content), "utf8")));
    expect(counts.get("values")).toBe(11);
    expect([...counts.keys()].filter((key) => /DIFFERENT|refused|original/.test(key))).toEqual([]);
  });

  test.each(SEEDS)("B8 200 made values, part %i", (part) => {
    eachValue(part, (_roll, value) => {
      expect(errorsOf(value)).toEqual([]);
      comesBack(value);
      const doc = toEditor(value);
      const alone = fromEditor(doc, []) as Block[];
      expect(errorsOf(alone)).toEqual([]);
      if (alone.length === 0) return;
      expect(alone.map(lettersOf)).toEqual((value as Block[]).map(lettersOf));
      expect(fromEditor(toEditor(alone), [])).toEqual(alone);
    });
  });
  test("B9 one link in two spans, its keys in another order, comes back untouched", () => {
    comesBack([
      block("ab", [
        span("hyperlink", 0, 1, { link_type: "Web", url: "/a" }),
        span("hyperlink", 1, 2, { url: "/a", link_type: "Web" }),
      ]),
    ]);
  });

  test("B10 a long address over many line breaks is written once, not once a break", () => {
    const text = "a\n".repeat(10_000);
    const was = [
      block(text, [
        span("hyperlink", 0, text.length, web(`https://a.example/${"a".repeat(100_000)}`)),
      ]),
    ];
    const document = toEditor(was);
    const start = performance.now();
    expect(fromEditor(document, was)[0]).toBe(was[0]);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("C. an edited document", () => {
  const paragraph = (text: string, more: Partial<EditorNode> = {}): EditorNode => ({
    type: "paragraph",
    content: [{ type: "text", text, ...more }],
  });
  const doc = (...content: unknown[]) => ({ type: "doc", content });

  test("C1 one block is edited, and the others are the very same objects", () => {
    const value = [
      block("ab", [span("strong", 0, 1), span("strong", 1, 2)], "paragraph", { label: "x" }),
      block("cd", [span("strong", 0, 1), span("strong", 1, 2)], "paragraph", { direction: "rtl" }),
      picture,
    ];
    const edited = toEditor(value);
    edited.content?.[1]?.content?.push({ type: "text", text: "!" });
    const back = fromEditor(edited, value);
    expect(back[0]).toBe(value[0]);
    expect(back[2]).toBe(picture);
    expect(back[1]).toEqual(
      block("cd!", [span("strong", 0, 2)], "paragraph", { direction: "rtl" }),
    );
  });

  test("C2 blocks that move, go or are copied", () => {
    const odd = block("ab", [span("strong", 0, 1), span("strong", 1, 2)]);
    const embed = { type: "embed", oembed: {} };
    const value = [odd, embed, picture];
    const [one, two, three] = toEditor(value).content ?? [];
    const back = fromEditor(doc(three, two, one), value);
    expect(back[0]).toBe(picture);
    expect(back[1]).toBe(embed);
    expect(back[2]).toBe(odd);
    expect(fromEditor(doc(three), value)).toEqual([picture]);
    expect(fromEditor(doc(one, one, three, three), value)).toEqual([
      odd,
      block("ab", [span("strong", 0, 2)]),
      picture,
      picture,
    ]);
  });

  test("C3 two blocks that say the same come back in their order", () => {
    const value = [
      block("a", [span("em", 0, 1), span("strong", 0, 1)]),
      block("a", [span("strong", 0, 1), span("em", 0, 1)]),
    ];
    const back = fromEditor(doc(paragraph("new"), ...(toEditor(value).content ?? [])), value);
    expect(back[1]).toBe(value[0]);
    expect(back[2]).toBe(value[1]);
  });

  test("C4 a text with nothing in it is []", () => {
    const value = [block("Hello", [], "heading1", { direction: "ltr" })];
    const empty = { type: "heading", attrs: { level: 1, direction: "ltr" } };
    expect(fromEditor(doc(empty), value)).toEqual([]);
    expect(fromEditor(doc({ type: "paragraph" }), [])).toEqual([]);
    expect(fromEditor(doc(paragraph("\u200B")), value)).toEqual([]);
    expect(fromEditor(doc(), value)).toEqual([]);
    expect(fromEditor({ type: "doc" }, value)).toEqual([]);
    expect(fromEditor(doc(empty, empty), value)).toHaveLength(2);
    expect(fromEditor(doc({ type: "locked", attrs: { block: picture } }), [])).toEqual([picture]);
    expect(fromEditor(doc({ type: "paragraph", content: [{ type: "hardBreak" }] }), [])).toEqual([
      block("\n"),
    ]);
  });

  test("C5 hidden characters go, and what was marked stays where it was", () => {
    const bold = { marks: [{ type: "bold" }] };
    const content = [
      { type: "text", text: "\u200Ba\u2063" },
      { type: "text", text: "b\u200C", ...bold },
      { type: "text", text: "\u2064", marks: [{ type: "italic" }] },
      { type: "text", text: "c", ...bold },
    ];
    expect(fromEditor(doc({ type: "paragraph", content }), [])).toEqual([
      block("abc", [span("strong", 1, 3)]),
    ]);
  });

  test("C6 a mark named twice is one span, and other attributes are nothing", () => {
    const node = {
      type: "paragraph",
      attrs: { direction: 5, textAlign: "left" },
      content: [
        { type: "text", text: "a", marks: [{ type: "bold", attrs: { x: 1 } }, { type: "bold" }] },
      ],
    };
    expect(fromEditor(doc(node), [])).toStrictEqual([block("a", [span("strong", 0, 1)])]);
  });

  const link = (data?: unknown) =>
    paragraph("a", { marks: [{ type: "link", attrs: { data } as Dict }] });
  const deep = (depth: number): unknown => (depth === 0 ? "x" : { a: deep(depth - 1) });
  const loop: Dict = {};
  loop.loop = loop;
  const striped = Array.from({ length: 202 }, (_, at) => ({
    type: "text",
    text: "a",
    ...(at % 2 === 0 ? { marks: [{ type: "bold" }] } : {}),
  }));
  const refused: [string, unknown, string, string][] = [
    ["null", null, "not_a_document", ""],
    ["a text", "doc", "not_a_document", ""],
    ["rich text itself", [block("a")], "not_a_document", ""],
    ["a node that is no document", paragraph("a"), "not_a_document", ""],
    ["content that is no list", { type: "doc", content: { length: 1 } }, "not_a_document", ""],
    ["a block that is null", doc(null), "unknown_node", "0"],
    ["Tiptap's own list", doc(paragraph("a"), { type: "bulletList" }), "unknown_node", "1"],
    ["a node called constructor", doc({ type: "constructor" }), "unknown_node", "0"],
    ["a node called __proto__", doc({ type: "__proto__" }), "unknown_node", "0"],
    ["a heading without a level", doc({ type: "heading" }), "unknown_node", "0"],
    ["heading 7", doc({ type: "heading", attrs: { level: 7 } }), "unknown_node", "0"],
    ["a level in a list", doc({ type: "heading", attrs: { level: [1] } }), "unknown_node", "0"],
    ["text that is no list", doc({ type: "paragraph", content: "a" }), "not_a_document", "0"],
    [
      "a node inside a text",
      doc({ type: "paragraph", content: [paragraph("a")] }),
      "unknown_node",
      "0",
    ],
    [
      "a text without its text",
      doc({ type: "paragraph", content: [{ type: "text" }] }),
      "unknown_node",
      "0",
    ],
    ["an inline null", doc({ type: "paragraph", content: [null] }), "unknown_node", "0"],
    ["underline", doc(paragraph("a", { marks: [{ type: "underline" }] })), "unknown_mark", "0"],
    [
      "a mark called constructor",
      doc(paragraph("a", { marks: [{ type: "constructor" }] })),
      "unknown_mark",
      "0",
    ],
    ["a mark that is null", doc(paragraph("a", { marks: [null as never] })), "unknown_mark", "0"],
    [
      "marks that are no list",
      doc(paragraph("a", { marks: "bold" as never })),
      "not_a_document",
      "0",
    ],
    ["a link without data", doc(paragraph("b"), link()), "bad_shape", "1/spans/0/data"],
    [
      "a link to a script",
      doc(link(web("javascript:alert(1)"))),
      "bad_link_scheme",
      "0/spans/0/data",
    ],
    [
      "a hidden character in a link",
      doc(link(web("/a\u200B"))),
      "hidden_character",
      "0/spans/0/data/url",
    ],
    [
      "a label without a name",
      doc(paragraph("a", { marks: [{ type: "label", attrs: { data: {} } }] })),
      "bad_shape",
      "0/spans/0/data",
    ],
    [
      "101 pieces of bold",
      doc({ type: "paragraph", content: striped }),
      "too_many_spans",
      "0/spans",
    ],
    ["a locked block with nothing in it", doc({ type: "locked" }), "bad_shape", "0"],
    [
      "an embed that was not there",
      doc({ type: "locked", attrs: { block: { type: "embed" } } }),
      "unknown_block",
      "0/type",
    ],
    ["a loop", doc(link(loop)), "too_deep", ""],
    ["100 deep", doc(link(deep(100))), "too_deep", ""],
    ["70 deep", doc(link(deep(70))), "too_deep", "0/spans/0/data" + "/a".repeat(60)],
  ];
  test.each(refused)("C7 %s is refused by name", (_, given, code, path) => {
    expect(refusal(() => fromEditor(given, []))).toEqual({ code, path });
  });

  test("C8 a value that is no list, or too deep, is refused by name; so is what it was", () => {
    for (const value of [null, undefined, {}, "x", 5]) {
      expect(refusal(() => toEditor(value)).code).toBe("not_rich_text");
      expect(refusal(() => fromEditor(doc(), value)).code).toBe("not_rich_text");
    }
    const deepest = JSON.parse(`${"[".repeat(20_000)}${"]".repeat(20_000)}`) as unknown[];
    expect(refusal(() => toEditor(deepest)).code).toBe("too_deep");
    expect(refusal(() => fromEditor(deepest, [])).code).toBe("not_a_document");
    expect(refusal(() => fromEditor(doc(deepest), [])).code).toBe("too_deep");
    expect(refusal(() => fromEditor(doc(), deepest)).code).toBe("too_deep");
  });

  test("C9 as deep as the validator takes, it comes back", () => {
    const at = (depth: number) => [
      block("a", [span("hyperlink", 0, 1, { link_type: "Any", x: deep(depth) } as Dict)]),
    ];
    const most = Array.from({ length: 64 }, (_, depth) => depth).filter(
      (depth) => errorsOf(at(depth)).length === 0,
    );
    expect(most.length).toBeGreaterThan(50);
    comesBack(at(Math.max(...most)));
    expect(fromEditor(toEditor(at(Math.max(...most))), [])).toEqual(at(Math.max(...most)));
  });

  test("C10 an error says nothing of the text", () => {
    const secret = { type: "locked", attrs: { block: { type: "Mrs Smith" } } };
    expect(() => fromEditor(doc(secret), [])).toThrow(
      "This block's type is not one Prismic serves.",
    );
  });

  test.each(SEEDS)("C11 200 made values, edited by ProseMirror, part %i", (part) => {
    eachValue(part, (roll, value) => {
      const change = new Transform(editor.nodeFromJSON(toEditor(value)));
      const opened = [...change.doc.children];
      for (let step = roll.upTo(6); step >= 0; step -= 1) edit(change, roll);
      change.doc.check();
      const back = fromEditor(change.doc.toJSON(), value) as Block[];
      expect(errorsOf(back)).toEqual([]);
      if (back.length === 0)
        return expect(
          change.doc.children.flatMap((node) =>
            node.type.name === "locked" ? ["locked"] : lettersOfNode(node),
          ),
        ).toEqual([]);
      expect(back).toHaveLength(change.doc.childCount);
      change.doc.forEach((node, _offset, index) => {
        const one = back[index] as Block;
        // ProseMirror keeps the very node of a block nobody touched.
        const from = opened.findIndex((old) => old === node);
        if (from >= 0 && isAlone(node, opened) && isAlone(node, change.doc.children)) {
          expect(one).toBe(value[from]);
        }
        if (node.type.name === "locked") return expect(one).toEqual(node.attrs.block);
        expect(lettersOf(one)).toEqual(lettersOfNode(node));
        expect(one.direction ?? null).toBe(node.attrs.direction);
        const { type, attrs } = toEditor([one]).content?.[0] ?? {};
        expect([type, attrs]).toEqual([node.type.name, node.attrs]);
      });
      // Saved and opened again, it is the same.
      comesBack(back);
    });
  });

  test.each(SEEDS)("C12 200 documents with something broken in them, part %i", (part) => {
    eachValue(part, (roll, value) => {
      const broken = JSON.parse(JSON.stringify(toEditor(value))) as EditorNode;
      for (let count = roll.upTo(3); count >= 0; count -= 1) breakOne(broken, roll);
      let back: unknown[];
      try {
        back = fromEditor(broken, []);
      } catch (error) {
        if (!(error instanceof RichTextError)) throw error;
        return;
      }
      expect(errorsOf(back)).toEqual([]);
    });
  });

  // Rule 9 of the fix brief: the hidden characters a person deletes leave, and the comparison is one.
  test("C13 the hidden character itself is deleted, and nothing else", () => {
    const value = [block("before"), block("a\u200Bb")];
    const change = new Transform(editor.nodeFromJSON(toEditor(value)));
    change.delete(10, 11); // 8 = after "before"; 9 = start of the text; 10 = before U+200B
    expect(change.doc.child(1).textContent).toBe("ab");
    const back = fromEditor(change.doc.toJSON(), value);
    expect(back).toEqual([block("before"), block("ab")]);
    expect(errorsOf(back)).toEqual([]);
  });

  test("C14 a text of one hidden character can be emptied", () => {
    const value = [block("\u200B")];
    const change = new Transform(editor.nodeFromJSON(toEditor(value)));
    change.delete(1, 2);
    expect(fromEditor(change.doc.toJSON(), value)).toEqual([]);
  });

  test("C15 the twin with the hidden character is deleted, and the clean one stays", () => {
    const value = [block("Read more\u200B"), block("Read more")];
    const change = new Transform(editor.nodeFromJSON(toEditor(value)));
    change.delete(0, change.doc.child(0).nodeSize);
    expect(fromEditor(change.doc.toJSON(), value)[0]).toBe(value[1]);
  });

  test("C16 of two blocks alike the first is edited, and the second stays itself", () => {
    const value = [block("Read more", [], "paragraph", { label: "button" }), block("Read more")];
    const change = new Transform(editor.nodeFromJSON(toEditor(value)));
    change.insert(1, editor.text("X"));
    expect(fromEditor(change.doc.toJSON(), value)[1]).toBe(value[1]);
  });

  test("C17 a block is typed until it says what a later one does, and the later one stays itself", () => {
    const value = [block("Read mor"), block("Read more", [], "paragraph", { label: "button" })];
    const change = new Transform(editor.nodeFromJSON(toEditor(value)));
    change.insert(9, editor.text("e"));
    const back = fromEditor(change.doc.toJSON(), value);
    expect(back[0]).toEqual(block("Read more"));
    expect(back[1]).toBe(value[1]);
  });

  // A generator of random steps, twins included: 2,000 seeds, each run again from its number.
  test("C31 25,000 blocks that say the same, the first and the last edited, take under a second", () => {
    const value = Array.from({ length: 25_000 }, () => block(""));
    const doc = toEditor(value);
    const [first, last] = [doc.content![0]!, doc.content!.at(-1)!];
    for (const node of [first, last]) node.content = [{ type: "text", text: "x" }];
    const start = performance.now();
    const back = fromEditor(doc, value);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(back.filter((one) => one === value[0] || one === value[1])).toHaveLength(2);
  });

  test("C18 random steps, twins included: 2,000 seeds, no fault", () => {
    const tally: Record<string, number> = {};
    const hit = (key: string) => {
      tally[key] = (tally[key] ?? 0) + 1;
    };
    const N = Number(process.env.N ?? 2000);
    const words = [
      "x",
      "ab",
      "a\nb",
      "\n",
      "e\u0301",
      "👍🏽",
      "\u2028q",
      "a\u200Bb",
      "\u200B",
      "\ud83d\u200B\ude00",
      "",
    ];
    const datas = [
      { link_type: "Web", url: "/a" },
      { link_type: "Web", url: "/b" },
    ];
    for (let seed = 1; seed <= N; seed += 1) {
      const r = dice(seed * 7919);
      const mk = () => {
        const text = r.pick(words) + (r.upTo(3) ? "" : r.pick(words));
        const spans = text
          ? Array.from({ length: r.upTo(5) }, () => {
              const s = r.upTo(text.length);
              const e = s + 1 + r.upTo(text.length - s);
              const t = r.pick(["strong", "em", "hyperlink", "label"]);
              return span(
                t,
                s,
                e,
                t === "hyperlink"
                  ? r.pick(datas)
                  : t === "label"
                    ? { label: r.pick(["p", "q"]) }
                    : undefined,
              );
            })
          : [];
        return block(
          text,
          spans,
          r.pick(["paragraph", "heading2", "list-item"]),
          r.pick([{}, {}, { direction: "rtl" }]),
        );
      };
      const value: unknown[] = Array.from({ length: 1 + r.upTo(4) }, () =>
        r.upTo(10) ? mk() : picture,
      );
      if (r.upTo(2)) value.push(JSON.parse(JSON.stringify(value[0])));
      const start = editor.nodeFromJSON(toEditor(value));
      const same = fromEditor(start.toJSON(), value) as unknown[];
      if (!same.every((b, i) => b === value[i])) hit("roundtrip");
      const change = new Transform(start);
      const kids = [...start.children];
      const steps = 1 + r.upTo(3);
      for (let k = 0; k < steps; k += 1) {
        const size = change.doc.content.size;
        const a = r.upTo(size + 1);
        const b = a + r.upTo(size - a + 1);
        const $a = change.doc.resolve(a);
        const m = r.pick([
          editor.marks.bold!.create(),
          editor.marks.italic!.create(),
          editor.marks.link!.create({ data: r.pick(datas) }),
          editor.marks.label!.create({ data: { label: r.pick(["p", "q"]) } }),
        ]);
        try {
          switch (r.upTo(8)) {
            case 0:
              if ($a.parent.isTextblock)
                change.insert(a, editor.text(r.pick(["y", "👍", "\u200Bz", "n\nm"]), $a.marks()));
              break;
            case 1:
              change.delete(a, Math.min(b, a + 3));
              break;
            case 2:
              if ($a.parent.isTextblock) change.split(a);
              break;
            case 3:
              change.addMark(a, b, m);
              break;
            case 4:
              change.removeMark(a, b, m);
              break;
            case 5:
              change.setBlockType(
                a,
                b,
                r.pick([editor.nodes.heading!, editor.nodes.bulletItem!]),
                (o) => ({ direction: o.attrs.direction as unknown, level: 3 }),
              );
              break;
            case 6:
              if (
                $a.depth === 0 &&
                a > 0 &&
                a < size &&
                $a.nodeBefore?.isTextblock &&
                $a.nodeAfter?.isTextblock
              )
                change.join(a);
              break;
            case 7:
              change.replace(a, b, start.slice(0, r.upTo(start.content.size + 1)));
              break;
          }
        } catch {
          // A step ProseMirror refuses changes nothing: it is not a fault of the converter.
        }
      }
      let back: Block[];
      try {
        back = fromEditor(change.doc.toJSON(), value) as Block[];
      } catch (error) {
        if (!(error instanceof RichTextError)) throw error;
        hit(`threw ${error.code}`);
        continue;
      }
      const now = [...change.doc.children];
      if (back.length !== now.length) {
        if (
          back.length ||
          now.length !== 1 ||
          now[0]!.textContent.replace(/\u200B/g, "") ||
          now[0]!.type.name === "locked"
        )
          hit("length");
        continue;
      }
      now.forEach((node, i) => {
        const one = back[i]!;
        if (node.type.name === "locked") {
          if (one !== node.attrs.block && JSON.stringify(one) !== JSON.stringify(node.attrs.block))
            hit("locked");
          return;
        }
        const drop = (l: string[]) => l.filter((x) => !x.startsWith("8203 ")).join("|");
        if (drop(lettersOf(one)) !== drop(lettersOfNode(node))) hit("letters");
        const was = value.includes(one);
        if (!was && errorsOf([one]).length) hit("invalid");
        if (was && JSON.stringify(one).includes("\u200B") && !node.textContent.includes("\u200B"))
          hit("hidden came back");
        const from = kids.indexOf(node);
        if (
          from >= 0 &&
          kids.lastIndexOf(node) === from &&
          now.indexOf(node) === now.lastIndexOf(node) &&
          JSON.stringify(one) !== JSON.stringify(value[from])
        )
          hit(
            now.length === kids.length && kids.filter((k, j) => now[j] !== k).length === 1
              ? "one block edited, another changed"
              : "untouched changed, several edits",
          );
      });
    }
    expect(tally).toEqual({});
  }, 100_000);

  // Rule 8: the first fault is named, at its own place, beside blocks that are kept.
  test("C19 the first fault is named, at its own place beside blocks that are kept", () => {
    const value = [block("kept"), block("kept too")];
    const bad = { type: "locked", attrs: { block: { type: "embed" } } };
    const [one, two] = toEditor(value).content ?? [];
    expect(refusal(() => fromEditor(doc(one, two, bad, { type: "locked" }), value))).toEqual({
      code: "unknown_block",
      path: "2/type",
    });
  });

  const made = (text: string, type = "paragraph"): EditorNode => ({
    type,
    content: [{ type: "text", text }],
  });
  test.each(["paragraph", "bulletItem", "numberItem"])("C20 an emptied %s is []", (type) => {
    const kind = { paragraph: "paragraph", bulletItem: "list-item" }[type] ?? "o-list-item";
    const value = [block("a", [], kind)];
    expect(fromEditor(doc({ type }), value)).toEqual([]);
  });

  test("C21 a deep value anywhere in a text is refused by name", () => {
    const deepest = JSON.parse(`${"[".repeat(20_000)}${"]".repeat(20_000)}`) as unknown;
    expect(refusal(() => toEditor([deepest, block("x")])).code).toBe("too_deep");
    expect(refusal(() => fromEditor(doc(), [deepest, block("x")])).code).toBe("too_deep");
  });

  test.each([
    ["no type", {}, "not_a_document"],
    ["a list item as the document", made("a", "bulletItem"), "not_a_document"],
    ["content that is null", { type: "doc", content: null }, "not_a_document"],
    ["a level that is text", doc({ type: "heading", attrs: { level: "1" } }), "unknown_node"],
  ])("C22 %s is refused by name", (_, given, code) => {
    expect(refusal(() => fromEditor(given, [])).code).toBe(code);
  });

  test("C23 an error has its name", () => {
    expect(() => toEditor(null)).toThrow(
      expect.objectContaining({ name: "RichTextError" }) as Error,
    );
  });

  test("C24 a stored block that is bad is given back once: a copy of it is refused", () => {
    const was = [block("a", [span("hyperlink", 0, 1, web("javascript:alert(1)"))])];
    const [node] = toEditor(was).content ?? [];
    expect(refusal(() => fromEditor(doc(node, node), was))).toEqual({
      code: "bad_link_scheme",
      path: "1/spans/0/data",
    });
    expect(refusal(() => fromEditor(doc(node), []))).toEqual({
      code: "bad_link_scheme",
      path: "0/spans/0/data",
    });
  });

  test("C26 a clean block into which a hidden character was pasted is written anew", () => {
    const value = [block("ab")];
    const change = new Transform(editor.nodeFromJSON(toEditor(value)));
    change.insert(3, editor.text("\u200B"));
    const back = fromEditor(change.doc.toJSON(), value);
    expect(back).toEqual([block("ab")]);
    expect(back[0]).not.toBe(value[0]);
  });

  test("C27 two blocks alike, between blocks that are edited, each get their own original", () => {
    const value = [block("X"), block("A"), block("A"), block("Y")];
    const edited = doc(
      paragraph("Q"),
      toEditor([value[1]]).content?.[0],
      toEditor([value[2]]).content?.[0],
      paragraph("R"),
    );
    const back = fromEditor(edited, value);
    expect(back[1]).toBe(value[1]);
    expect(back[2]).toBe(value[2]);
  });

  test("C28 a locked block nobody edited is the very object stored", () => {
    expect(fromEditor(toEditor([picture]), [picture])[0]).toBe(picture);
  });

  // Stored: the list is depth 0, a block 1, its spans 2, a span 3, its data 4. The editor's document
  // holds the same data at depth 8, so 91 nested objects are the most that come back; 96 is too deep.
  test("C29 data 91 deep comes back; 96 deep is too deep for the stored value", () => {
    const nest = (k: number): Dict => (k === 0 ? ({ leaf: "x" } as Dict) : { a: nest(k - 1) });
    const ok = [block("a", [span("hyperlink", 0, 1, nest(91))])];
    expect(fromEditor(toEditor(ok), ok)[0]).toBe(ok[0]);
    const deeper = [block("a", [span("hyperlink", 0, 1, nest(96))])];
    expect(refusal(() => toEditor(deeper)).code).toBe("too_deep");
  });

  test("C25 a script inside a locked block that is not from the stored value is refused", () => {
    const bad = block("a", [span("hyperlink", 0, 1, web("javascript:alert(1)"))]);
    const linked = { ...picture, linkTo: web("javascript:alert(1)") };
    for (const one of [bad, linked]) {
      const node = { type: "locked", attrs: { block: one } };
      expect(refusal(() => fromEditor(doc(node), [picture])).code).toBe("bad_link_scheme");
    }
  });
});

const looksOf = (node: Node): string =>
  JSON.stringify([node.type.name, node.attrs, lettersOfNode(node)]);
const isAlone = (node: Node, among: readonly Node[]): boolean =>
  among.filter((other) => looksOf(other) === looksOf(node)).length === 1;

/** One thing a person does, anywhere: types, pastes, deletes, splits, joins, marks or changes a kind. */
function edit(change: Transform, roll: Dice): void {
  const { doc } = change;
  const ends = [roll.upTo(doc.content.size + 1), roll.upTo(doc.content.size + 1)].sort(
    (a, b) => a - b,
  );
  const [from = 0, to = 0] = ends;
  const { marks, nodes } = editor;
  const at = doc.resolve(from);
  const isInText = at.parent.isTextblock;
  switch (roll.upTo(8)) {
    case 0:
      if (isInText)
        change.insert(from, editor.text(roll.pick([...PIECES, "\u200Bx", "\u2063"]), at.marks()));
      break;
    case 1:
      change.delete(from, to);
      break;
    case 2:
      if (isInText) change.split(from);
      break;
    case 3: {
      const mark = roll.pick([
        marks.bold?.create(),
        marks.italic?.create(),
        marks.link?.create({ data: roll.pick(LINKS) }),
        marks.label?.create({ data: roll.pick(LABELS) }),
      ]);
      if (mark) change.addMark(from, to, mark);
      break;
    }
    case 4:
      change.removeMark(from, to, roll.pick([marks.bold, marks.italic, marks.link, marks.label]));
      break;
    case 5: {
      const type = roll.pick([nodes.paragraph, nodes.heading, nodes.bulletItem, nodes.numberItem]);
      if (type)
        change.setBlockType(from, to, type, (old) => ({ ...old.attrs, level: 1 + roll.upTo(6) }));
      break;
    }
    case 6:
      if (isInText) change.insert(from, editor.node("hardBreak", null, undefined, at.marks()));
      break;
    default: {
      const pasted = editor.nodeFromJSON(toEditor(anyValue(roll)));
      change.replaceRange(from, to, new Slice(Fragment.from(pasted.content), 0, 0));
    }
  }
}

const JUNK: unknown[] = [
  null,
  0,
  -1,
  "",
  "javascript:x",
  [],
  {},
  true,
  "locked",
  "heading",
  "\u200B",
  [null],
  { a: { b: 1 } },
];
/** Puts junk in place of one value, or takes one away, anywhere. */
function breakOne(root: object, roll: Dice): void {
  const { content } = root as { content?: unknown };
  const blocks = (Array.isArray(content) ? content : []).filter(
    (one) => typeof one === "object" && one !== null,
  );
  let holder = (blocks.length > 0 && roll.upTo(8) > 0 ? roll.pick(blocks) : root) as Dict;
  for (;;) {
    const keys = Object.keys(holder);
    if (keys.length === 0) return;
    const key = roll.pick(keys);
    const child = holder[key];
    if (typeof child === "object" && child !== null && roll.upTo(5) > 0) holder = child as Dict;
    else if (roll.upTo(4) === 0) return void Reflect.deleteProperty(holder, key);
    else return void (holder[key] = structuredClone(roll.pick(JUNK)));
  }
}

describe("D. where it runs, and the fleet's run", () => {
  test("D1 the converter reaches no package and nothing of Node", () => {
    const seen = new Set<string>();
    const visit = (file: URL): void => {
      if (seen.has(file.href)) return;
      seen.add(file.href);
      const source = readFileSync(file, "utf8");
      for (const [, from = ""] of source.matchAll(
        /(?:^import |^(?:import|export|\}) .*?from |\bimport\()\s*"([^"]+)"/gm,
      )) {
        expect(from).toMatch(/^\.\.?\//);
        visit(new URL(from, file));
      }
    };
    visit(new URL("./convert.ts", import.meta.url));
    expect(seen.size).toBeGreaterThan(3);
  });

  test("D2 what the run counts", () => {
    const counts: Counts = new Map();
    const value = [
      block("a", [span("strong", 0, 1), span("em", 0, 1)]),
      block("a", [], "heading1"),
      picture,
    ];
    countAll(counts, { slices: [{ primary: { body: value, type: "x", empty: [] } }] });
    expect(Object.fromEntries(counts)).toEqual({
      values: 1,
      "block paragraph": 1,
      "block heading1": 1,
      "block image": 1,
      "span strong": 1,
      "span em": 1,
      "blocks that need their original": 1,
      "blocks typed in": 2,
      "typed in, spans put in order or joined": 1,
      "locked blocks": 1,
    });
  });

  test("D3 a value the converter would refuse or change is counted as that", () => {
    const counts: Counts = new Map();
    countValue(counts, [{ type: "embed", oembed: {} }]);
    expect(counts.get("without its original: refused, unknown_block")).toBe(1);
  });

  // Rule 12, with Prismic's API made of a few lines: no network.
  const run = (site: string, ...names: string[]) => {
    const stub = `globalThis.fetch = async (url) => {
      const { hostname, pathname, searchParams: q } = new URL(url);
      const name = hostname.split(".")[0];
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
      const site = ${site};
      if (name === "secret") return json({}, 401);
      if (name === "closed") return json({}, 403);
      if (name === "down") return json({}, 500);
      if (name === "junk") return new Response("<p>a text, not JSON</p>", { status: 200 });
      if (pathname.endsWith("/search") && name === "pages") return json({ total_pages: 2.5, results: [] });
      if (pathname.endsWith("/search") && name === "missing") return json({ results: [] });
      if (pathname.endsWith("/search") && name === "zero") return json({ total_pages: 0, results: [] });
      if (!pathname.endsWith("/search")) return json({ refs: [{ ref: "draft" }, { ref: "live", isMasterRef: true }] });
      if (q.get("ref") !== "live" || q.get("lang") !== "*") return json({}, 400);
      return json({ total_pages: site.length, results: [{ data: site[Number(q.get("page")) - 1] }] });
    };`;
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        "--import",
        `data:text/javascript,${encodeURIComponent(stub)}`,
        fileURLToPath(new URL("./fleet.ts", import.meta.url)),
        ...names,
      ],
      { encoding: "utf8" },
    );
    const counts = Object.fromEntries(
      stdout
        .split("\n")
        .filter(Boolean)
        .map((line) => [line.slice(8), Number(line.slice(0, 6))]),
    );
    return { status, stdout, stderr, counts };
  };
  const two = JSON.stringify([
    { a: [block("a")] },
    { a: [block("b")], b: [picture, block("c")], c: [{ type: "x" }, block("d")] },
  ]);

  test("D4 the run reads the published ref, every language and page, and passes over what asks a token", () => {
    const { status, stderr, counts } = run(two, "good", "secret", "closed");
    expect([status, stderr]).toEqual([0, ""]);
    expect(counts).toMatchObject({
      documents: 2,
      values: 3,
      "repositories read": 1,
      "repositories that ask a token": 2,
    });
  });

  test("D5 the run ends in 1 for a failure, a refusal, or nothing read, and names no repository", () => {
    const down = run(two, "good", "down", "no/name");
    expect(down.status).toBe(1);
    expect(down.counts["repositories that FAILED"]).toBe(2);
    expect(down.stderr).toMatch(/argument 2: .*\n/);
    expect(down.stderr).not.toMatch(/down|no\/name/);
    const embed = run(JSON.stringify([{ a: [{ type: "embed" }] }, { a: [block("a")] }]), "good");
    expect([embed.status, embed.counts["without its original: refused, unknown_block"]]).toEqual([
      1, 1,
    ]);
    expect(run("[{}]", "good").status).toBe(1);
  });

  // A converter that drops every mark, given to the run through a loader: its letters differ.
  test("D6 a converter that drops every mark is caught by the letters, and the run ends in 1", () => {
    const hook = `export async function load(url, context, next) {
      const result = await next(url, context);
      if (!url.endsWith("/rich-text/convert.ts")) return result;
      const source = String(result.source).replace("span.start <= start && start < span.end", "span.start < 0");
      return { ...result, source };
    }`;
    const site = JSON.stringify([{ a: [block("ab", [span("strong", 0, 1), span("em", 1, 2)])] }]);
    const stub = `globalThis.fetch = async (url) => {
      const { pathname, searchParams: q } = new URL(url);
      const json = (body) => new Response(JSON.stringify(body), { status: 200 });
      if (!pathname.endsWith("/search")) return json({ refs: [{ ref: "live", isMasterRef: true }] });
      return json({ total_pages: 1, results: [{ data: ${site}[Number(q.get("page")) - 1] }] });
    };`;
    const loader = `import { register } from "node:module"; register("data:text/javascript,${encodeURIComponent(hook)}");`;
    const { status, stdout } = spawnSync(
      process.execPath,
      [
        "--import",
        `data:text/javascript,${encodeURIComponent(stub)}`,
        "--import",
        `data:text/javascript,${encodeURIComponent(loader)}`,
        fileURLToPath(new URL("./fleet.ts", import.meta.url)),
        "good",
      ],
      { encoding: "utf8" },
    );
    const counts = Object.fromEntries(
      stdout
        .split("\n")
        .filter(Boolean)
        .map((line) => [line.slice(8), Number(line.slice(0, 6))]),
    );
    expect(status).toBe(1);
    expect(counts["DIFFERENT without its original, in letters"]).toBe(1);
  });

  test("D7 a kind or a span the run does not know is counted, never printed; an answer that is not JSON gets one sentence", () => {
    const odd = JSON.stringify([
      {
        a: [{ type: "weird-SECRET", text: "x", spans: [{ start: 0, end: 1, type: "zz-SECRET" }] }],
      },
    ]);
    const { stdout, counts } = run(odd, "good");
    expect(stdout).not.toMatch(/SECRET/);
    expect(counts).toMatchObject({ "block another kind": 1, "span another kind": 1 });
    const junk = run(two, "junk");
    expect([junk.status, junk.stderr]).toEqual([1, "argument 1: an answer that is not JSON\n"]);
  });

  // The run with its converter's source changed by a loader: a row's own converter, not the shipped one.
  const runWith = (from: string, to: string, site: string) => {
    const hook = `export async function load(url, context, next) {
      const result = await next(url, context);
      if (!url.endsWith("/rich-text/convert.ts")) return result;
      return { ...result, source: String(result.source).replace(${JSON.stringify(from)}, ${JSON.stringify(to)}) };
    }`;
    const stub = `globalThis.fetch = async (url) => {
      const { pathname, searchParams: q } = new URL(url);
      const json = (body) => new Response(JSON.stringify(body), { status: 200 });
      if (!pathname.endsWith("/search")) return json({ refs: [{ ref: "live", isMasterRef: true }] });
      return json({ total_pages: ${site}.length, results: [{ data: ${site}[Number(q.get("page")) - 1] }] });
    };`;
    const loader = `import { register } from "node:module"; register("data:text/javascript,${encodeURIComponent(hook)}");`;
    const { status, stdout } = spawnSync(
      process.execPath,
      [
        "--import",
        `data:text/javascript,${encodeURIComponent(stub)}`,
        "--import",
        `data:text/javascript,${encodeURIComponent(loader)}`,
        fileURLToPath(new URL("./fleet.ts", import.meta.url)),
        "good",
      ],
      { encoding: "utf8" },
    );
    const counts = Object.fromEntries(
      stdout
        .split("\n")
        .filter(Boolean)
        .map((line) => [line.slice(8), Number(line.slice(0, 6))]),
    );
    return { status, counts };
  };

  test("D9 a converter that fails with an error of its own ends the run in 1", () => {
    const { status, counts } = runWith(
      "  checkDepth(was);",
      '  checkDepth(was);\n  throw new TypeError("boom");',
      two,
    );
    expect([status, counts["repositories that FAILED"]]).toEqual([1, 1]);
  });

  test("D10 a converter that changes a block nobody edited is counted as a difference", () => {
    const { status, counts } = runWith(
      "if (original !== undefined) return originals[original];",
      "if (original !== undefined) return { ...originals[original], extra: 1 };",
      two,
    );
    expect(status).toBe(1);
    expect(counts["DIFFERENT unedited"]).toBeGreaterThan(0);
    expect(counts["DIFFERENT beside the typing"]).toBeGreaterThan(0);
  });

  // Each part of a letter's look is asked for by itself, and so are a block's kind and direction.
  test.each([
    ["strong", `if (here.some(({ type }) => type === "strong"))`, "if (false)"],
    ["em", `if (here.some(({ type }) => type === "em"))`, "if (false)"],
    ["links", "if (link) marks", "if (false) marks"],
    ["labels", "for (const data of each.values())", "for (const data of [])"],
    [
      "a letter",
      'else if (one.type === "text" && isString(one.text)) text += one.text;',
      'else if (one.type === "text" && isString(one.text)) text += one.text.toLowerCase();',
    ],
    [
      "the outer link",
      ".sort((a, b) => a.start - b.start || b.end - a.end)",
      ".sort((a, b) => b.start - a.start || a.end - b.end)",
    ],
    ["the level", "level: Number(level)", "level: 1"],
    ["the direction", "isString(block.direction) ? block.direction : null", "null"],
  ])("D11 a converter that loses %s ends the run in 1", (_, from, to) => {
    const link = (at: number, url: string, end = at + 1) => span("hyperlink", at, end, web(url));
    const spans = [
      span("strong", 0, 1),
      span("em", 1, 2),
      link(2, "/a"),
      span("label", 3, 4, { label: "p" }),
      link(4, "/o", 7),
      link(5, "/i"),
    ];
    const site = JSON.stringify([
      { a: [block("ABcdefg", spans, "heading2", { direction: "rtl" })] },
    ]);
    expect(runWith("", "", site).status).toBe(0);
    expect(runWith(from, to, site).status).toBe(1);
  });

  test("D12 a hidden character, and equal data with its keys in another order, are no difference", () => {
    const [one, two] = [
      { link_type: "Web", url: "/a" },
      { url: "/a", link_type: "Web" },
    ];
    const site = JSON.stringify([
      { a: [block("a\u200Bb", [span("hyperlink", 0, 1, one), span("hyperlink", 1, 3, two)])] },
    ]);
    expect(runWith("", "", site).status).toBe(0);
  });

  test("D8 a total of pages that is missing or not whole fails its repository, and 0 is an empty one", () => {
    for (const name of ["pages", "missing"]) {
      const failed = run(two, name);
      expect([failed.status, failed.counts["repositories that FAILED"]]).toEqual([1, 1]);
      expect(failed.stderr).toBe("argument 1: total_pages is not a whole number\n");
    }
    const empty = run(two, "good", "zero");
    expect([empty.status, empty.stderr, empty.counts["repositories read"]]).toEqual([0, "", 2]);
  });
});
