import { describe, expect, test } from "vitest";
import { loadSchema, validateDocument, type Schema } from "./index.ts";
import {
  caltexDocument,
  caltexDocuments,
  caltexInput,
  type CaltexDocument,
} from "./caltex-fixtures.ts";
import type { Issue, ValidationResult } from "./validate.ts";

const schema: Schema = loadSchema(caltexInput());

// The contact page: its title is one heading block, "Contact Us", and it has one image_and_text slice.
const contact = (): CaltexDocument => structuredClone(caltexDocument("contact"));
const home = (): CaltexDocument => structuredClone(caltexDocument(null));

function withSlice(doc: CaltexDocument, slice: unknown): CaltexDocument {
  (doc.data.slices as unknown[]).push(slice);
  return doc;
}

function codesAndPaths(result: { errors: { code: string; path: string }[] }): [string, string][] {
  return result.errors.map((e) => [e.code, e.path]);
}

function has(result: ValidationResult, code: string, path?: string): boolean {
  return result.errors.some(
    (e: Issue) => e.code === code && (path === undefined || e.path === path),
  );
}

function codes(result: ValidationResult): string[] {
  return result.errors.map((e) => e.code).sort();
}

const titleBlock = (doc: CaltexDocument): Record<string, unknown> =>
  (doc.data.title as Record<string, unknown>[])[0]!;
const setSpans = (doc: CaltexDocument, spans: unknown): void => {
  titleBlock(doc).spans = spans;
};
const pushBlock = (doc: CaltexDocument, block: unknown): void => {
  (doc.data.title as unknown[]).push(block);
};
const slice0 = (doc: CaltexDocument): Record<string, unknown> =>
  (doc.data.slices as Record<string, unknown>[])[0]!;
const navLink = (doc: CaltexDocument): Record<string, unknown> =>
  (doc.data.navigation as Record<string, unknown>[])[0]!;

const image = {
  type: "image",
  url: "https://x.test/a.png",
  dimensions: { width: 1, height: 1 },
  alt: null,
};

// A document type with the given fields on one tab, and a slice zone that lists slice "s".
function docWith(fields: Record<string, unknown>): Schema {
  return loadSchema({
    customTypes: [
      {
        id: "pg",
        label: "pg",
        repeatable: false,
        json: {
          Main: {
            ...fields,
            zone: { type: "Slices", config: { choices: { s: { type: "SharedSlice" } } } },
          },
        },
      },
    ],
    slices: [
      {
        id: "s",
        type: "SharedSlice",
        name: "s",
        variations: [
          {
            id: "default",
            name: "default",
            primary: { heading: { type: "Text" } },
            items: { label: { type: "Text" } },
          },
        ],
      },
    ],
  });
}

// A document of a type with no fields, with the given data.
const pageDoc = (data: unknown): { type: string; data: Record<string, unknown> } => ({
  type: "page",
  data: data as Record<string, unknown>,
});

// An object nested `levels` deep: the leaf string sits at depth `levels`, below the data root.
function nest(levels: number): unknown {
  let value: unknown = "leaf";
  for (let i = 0; i < levels; i++) value = { n: value };
  return value;
}

describe("the five real CalTex documents", () => {
  test("all five validate with ok true and zero errors", () => {
    const docs = caltexDocuments();
    expect(docs).toHaveLength(5);
    for (const doc of docs) {
      const result = validateDocument(schema, doc);
      expect(result.errors, doc.type).toEqual([]);
      expect(result.ok, doc.type).toBe(true);
      expect(result.unknown, doc.type).toEqual([]);
    }
  });
});

describe("one error per code, each with its exact path", () => {
  test("unknown_type: the document type is not in the schema", () => {
    const result = validateDocument(schema, { type: "nope", data: {} });
    expect(codesAndPaths(result)).toEqual([["unknown_type", "type"]]);
    expect(result.ok).toBe(false);
  });

  test("bad_shape: a Text field given a number", () => {
    const doc = contact();
    doc.data.meta_title = 42;
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([["bad_shape", "meta_title"]]);
  });

  test("bad_shape: a slice with no id", () => {
    const doc = contact();
    const slice = doc.data.slices as { id?: string }[];
    delete slice[0]?.id;
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([["bad_shape", "slices/0/id"]]);
  });

  test("bad_option: a Select value that is not one of its options", () => {
    // The page zone does not list content_width_media, so the Select is tested on its own type.
    const own = loadSchema({
      customTypes: [
        {
          id: "post",
          json: { Main: { tone: { type: "Select", config: { options: ["calm", "loud"] } } } },
        },
      ],
      slices: [],
    });
    expect(
      codesAndPaths(validateDocument(own, { type: "post", data: { tone: "shouty" } })),
    ).toEqual([["bad_option", "tone"]]);
    expect(validateDocument(own, { type: "post", data: { tone: "calm" } }).errors).toEqual([]);
  });

  test("unknown_block: a rich text block whose type is not one Prismic serves", () => {
    const doc = contact();
    (doc.data.title as { type: string }[])[0]!.type = "heading9";
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["unknown_block", "title/0/type"],
    ]);
  });

  test("unknown_span: a span type that is not strong, em, hyperlink or label", () => {
    const doc = contact();
    (doc.data.title as { spans: unknown[] }[])[0]!.spans = [
      { type: "underline", start: 0, end: 3 },
    ];
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["unknown_span", "title/0/spans/0/type"],
    ]);
  });

  test("span_range: end past the text length is refused", () => {
    const doc = contact();
    const block = (doc.data.title as { text: string; spans: unknown[] }[])[0]!;
    block.spans = [{ type: "strong", start: 0, end: block.text.length + 1 }];
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["span_range", "title/0/spans/0"],
    ]);
  });

  test("span_range: start not before end is refused", () => {
    const doc = contact();
    (doc.data.title as { spans: unknown[] }[])[0]!.spans = [{ type: "em", start: 4, end: 4 }];
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["span_range", "title/0/spans/0"],
    ]);
  });

  test("bad_link_scheme: a Link field with a javascript: address", () => {
    const doc = home();
    (doc.data.navigation as { link: unknown }[])[0]!.link = {
      link_type: "Web",
      url: "javascript:alert(1)",
    };
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["bad_link_scheme", "navigation/0/link"],
    ]);
  });

  test("foreign_asset: an image not from the site's own assets", () => {
    const result = validateDocument(schema, contact(), { isOwnAsset: () => false });
    expect(codesAndPaths(result)).toEqual([["foreign_asset", "slices/0/primary/image/url"]]);
  });

  test("hidden_character: a zero-width space inside a text block", () => {
    const doc = contact();
    (doc.data.title as { text: string }[])[0]!.text = "Contact\u200BUs";
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["hidden_character", "title/0/text"],
    ]);
  });

  test("slice_not_allowed: a slice the page's zone does not list", () => {
    const doc = withSlice(contact(), {
      id: "hh1",
      slice_type: "home_hero",
      variation: "default",
      primary: {},
      items: [],
    });
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["slice_not_allowed", "slices/1/slice_type"],
    ]);
  });

  test("unknown_variation: a variation the slice's model does not have", () => {
    const doc = contact();
    (doc.data.slices as { variation: string }[])[0]!.variation = "nope";
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["unknown_variation", "slices/0/variation"],
    ]);
  });
});

describe("unknown keys", () => {
  test("an unknown key in data is listed in unknown, not an error", () => {
    const doc = contact();
    doc.data.ghost = "boo";
    const result = validateDocument(schema, doc);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.unknown).toEqual(["ghost"]);
  });

  test("unknown keys in a slice's primary and items are listed by path", () => {
    const doc = contact();
    const slice = (doc.data.slices as { primary: Record<string, unknown>; items: unknown[] }[])[0]!;
    slice.primary.extra = 1;
    slice.items = [{ mystery: true }];
    const result = validateDocument(schema, doc);
    expect(result.errors).toEqual([]);
    expect(result.unknown).toEqual(["slices/0/primary/extra", "slices/0/items/0/mystery"]);
  });

  test("a key named like an Object.prototype member is unknown, not a field", () => {
    const doc = contact();
    Object.assign(doc.data, { constructor: 1 });
    const result = validateDocument(schema, doc);
    expect(result.errors).toEqual([]);
    expect(result.unknown).toContain("constructor");
  });
});

describe("link schemes", () => {
  const refused = [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " javascript:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,x",
    "vbscript:x",
    "ftp://x",
  ];
  const allowed = [
    "https://x.test/",
    "http://x.test/",
    "HTTPS://x.test/",
    "mailto:a@b.test",
    "tel:+15551234",
    "/contact",
    "#top",
    "",
    " https://x.test/",
    "\u0001https://x.test/",
    "https://x\u007f.test/",
  ];

  test.each(refused)("refuses %j in a Link field", (url) => {
    const doc = home();
    (doc.data.navigation as { link: unknown }[])[0]!.link = { link_type: "Web", url };
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["bad_link_scheme", "navigation/0/link"],
    ]);
  });

  test.each(refused)("refuses %j in a hyperlink span", (url) => {
    const doc = contact();
    (doc.data.title as { spans: unknown[] }[])[0]!.spans = [
      { type: "hyperlink", start: 0, end: 3, data: { link_type: "Web", url } },
    ];
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["bad_link_scheme", "title/0/spans/0/data"],
    ]);
  });

  test.each(refused)("refuses %j in a field the schema does not know", (url) => {
    const doc = contact();
    doc.data.promo = { link_type: "Web", url };
    const result = validateDocument(schema, doc);
    expect(codesAndPaths(result)).toEqual([["bad_link_scheme", "promo"]]);
    expect(result.unknown).toEqual(["promo"]);
  });

  test.each(allowed)("allows %j in a Link field", (url) => {
    const doc = home();
    (doc.data.navigation as { link: unknown }[])[0]!.link = { link_type: "Web", url };
    expect(validateDocument(schema, doc).errors).toEqual([]);
  });

  test.each(allowed)("allows %j in a hyperlink span", (url) => {
    const doc = contact();
    (doc.data.title as { spans: unknown[] }[])[0]!.spans = [
      { type: "hyperlink", start: 0, end: 3, data: { link_type: "Web", url } },
    ];
    expect(validateDocument(schema, doc).errors).toEqual([]);
  });

  test.each(allowed)("allows %j in a field the schema does not know", (url) => {
    const doc = contact();
    doc.data.promo = { link_type: "Web", url };
    expect(validateDocument(schema, doc).errors).toEqual([]);
  });

  test.each(["https://", "http://[", "https:", "https://a b.test/"])(
    "Link url %j is bad_link_scheme in a Link field, a span, and an unknown field",
    (url) => {
      const doc = home();
      (doc.data.navigation as { link: unknown }[])[0]!.link = { link_type: "Web", url };
      expect(has(validateDocument(schema, doc), "bad_link_scheme", "navigation/0/link")).toBe(true);

      const span = contact();
      (span.data.title as { spans: unknown[] }[])[0]!.spans = [
        { type: "hyperlink", start: 0, end: 3, data: { link_type: "Web", url } },
      ];
      expect(has(validateDocument(schema, span), "bad_link_scheme", "title/0/spans/0/data")).toBe(
        true,
      );

      const unknownField = contact();
      unknownField.data.q = { link_type: "Web", url };
      expect(has(validateDocument(schema, unknownField), "bad_link_scheme", "q")).toBe(true);
    },
  );

  test("a url that is an array is bad_shape at its url, in a Link field and a span", () => {
    const doc = home();
    (doc.data.navigation as { link: unknown }[])[0]!.link = {
      link_type: "Document",
      id: "x",
      url: ["javascript:alert(1)"],
    };
    expect(has(validateDocument(schema, doc), "bad_shape", "navigation/0/link/url")).toBe(true);

    const span = contact();
    (span.data.title as { spans: unknown[] }[])[0]!.spans = [
      {
        type: "hyperlink",
        start: 0,
        end: 3,
        data: { link_type: "Document", id: "x", url: ["javascript:alert(1)"] },
      },
    ];
    expect(has(validateDocument(schema, span), "bad_shape", "title/0/spans/0/data/url")).toBe(true);
  });

  test("a bad link anywhere in data: the root, a slice's primary, an item, a group row and the slice", () => {
    const root = contact();
    root.data = { link_type: "Web", url: "javascript:alert(1)" };
    expect(has(validateDocument(schema, root), "bad_link_scheme", "data")).toBe(true);

    const primary = contact();
    Object.assign((primary.data.slices as { primary: object }[])[0]!.primary, {
      link_type: "Web",
      url: "javascript:alert(1)",
    });
    expect(has(validateDocument(schema, primary), "bad_link_scheme", "slices/0/primary")).toBe(
      true,
    );

    const item = contact();
    (item.data.slices as { items: unknown[] }[])[0]!.items = [
      { link_type: "Web", url: "javascript:alert(1)" },
    ];
    expect(has(validateDocument(schema, item), "bad_link_scheme", "slices/0/items/0")).toBe(true);

    const row = home();
    Object.assign(navLink(row), { link_type: "Web", url: "javascript:alert(1)" });
    expect(has(validateDocument(schema, row), "bad_link_scheme", "navigation/0")).toBe(true);

    const slice = contact();
    Object.assign(slice0(slice), { link_type: "Web", url: "javascript:alert(1)" });
    expect(has(validateDocument(schema, slice), "bad_link_scheme", "slices/0")).toBe(true);
  });

  test("an unknown type whose data has a bad link and a hidden character reports both", () => {
    const doc = {
      type: "nope",
      data: { x: { link_type: "Web", url: "javascript:alert(1)" }, t: "\u200b" },
    };
    const result = validateDocument(schema, doc);
    expect(has(result, "unknown_type", "type")).toBe(true);
    expect(has(result, "bad_link_scheme", "x")).toBe(true);
    expect(has(result, "hidden_character", "t")).toBe(true);
  });
});

describe("hidden characters", () => {
  // The last four are the first and last of a tag's signs (docs/tasks/22-tags.md, rule 9).
  const SIGNS = [
    "\u200B",
    "\u200C",
    "\u2063",
    "\u2064",
    "\u034F",
    "\u{E0120}",
    "\u{E0150}",
    "\u{E017E}",
  ];

  // What stands beside them in Unicode and is in real text: emoji, flags of a state, rare forms of
  // Japanese letters (the last one registered is U+E011F), and marks put on letters.
  test.each([
    ...["\u034E", "\u0350", "\u0301", "\u200D", "\uFE00", "\uFE0E", "\uFE0F", "\u{E0020}"],
    ...["\u{E0067}", "\u{E007F}", "\u{E0100}", "\u{E011F}", "\u{E017F}", "\u{E01EF}", "\u00AD"],
  ])("%j is taken", (ch) => {
    const doc = contact();
    (doc.data.title as { text: string }[])[0]!.text = `Con${ch}tact`;
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([]);
  });

  test("a zero-width-style character in an unknown field is refused", () => {
    const doc = contact();
    doc.data.unknown_text = "a\u2063b";
    const result = validateDocument(schema, doc);
    expect(codesAndPaths(result)).toEqual([["hidden_character", "unknown_text"]]);
    expect(result.unknown).toEqual(["unknown_text"]);
  });

  test.each(SIGNS)("%j in a text block is hidden_character", (ch) => {
    const doc = contact();
    (doc.data.title as { text: string }[])[0]!.text = `Con${ch}tact`;
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["hidden_character", "title/0/text"],
    ]);
  });

  test.each(SIGNS)("%j in an unknown key's value is hidden_character", (ch) => {
    const doc = contact();
    doc.data.unknown_text = `a${ch}b`;
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["hidden_character", "unknown_text"],
    ]);
  });

  test("a key with a hidden character is hidden_character", () => {
    const doc = contact();
    doc.data["a\u200b"] = 1;
    expect(has(validateDocument(schema, doc), "hidden_character", "a\u200b")).toBe(true);
  });
});

describe("validateDocument does not mutate its input", () => {
  test.each(caltexDocuments().map((d) => [d.type, d] as const))("%s", (_type, doc) => {
    const before = structuredClone(doc);
    validateDocument(schema, doc, { isOwnAsset: () => false });
    expect(doc).toEqual(before);
  });

  test("a broken document is left as it was too", () => {
    const doc = contact();
    doc.data.ghost = "x";
    (doc.data.title as { text: string }[])[0]!.text = "a\u200Bb";
    const before = structuredClone(doc);
    validateDocument(schema, doc);
    expect(doc).toEqual(before);
  });
});

describe("limits: depth, size, key length and error count", () => {
  test("a value 64 levels below the data root is not too_deep", () => {
    const result = validateDocument(schema, pageDoc(nest(64)));
    expect(has(result, "too_deep")).toBe(false);
  });

  test("a value 65 levels below the data root is one too_deep, at its path, and nothing else", () => {
    const result = validateDocument(schema, pageDoc(nest(65)));
    expect(codesAndPaths(result)).toEqual([["too_deep", Array(65).fill("n").join("/")]]);
    expect(result.unknown).toEqual([]);
  });

  test("a broken limit ends the call: an unknown type with too deep data gives only too_deep", () => {
    const result = validateDocument(schema, {
      type: "nope",
      data: nest(65) as Record<string, unknown>,
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.code).toBe("too_deep");
    expect(result.unknown).toEqual([]);
  });

  test("a cyclic object under two keys returns within the timeout as one too_deep, along the first key", () => {
    const a: Record<string, unknown> = {};
    a.x = a;
    a.y = a;
    const result = validateDocument(schema, pageDoc(a));
    expect(codesAndPaths(result)).toEqual([["too_deep", Array(65).fill("x").join("/")]]);
    expect(result.unknown).toEqual([]);
  }, 2000);

  test("an object referenced twice at each of 24 levels returns within the timeout as too_large", () => {
    let v: Record<string, unknown> = {};
    for (let i = 0; i < 24; i++) v = { a: v, b: v };
    const result = validateDocument(schema, pageDoc(v));
    expect(result.errors).toEqual([
      { path: "data", code: "too_large", message: expect.any(String) },
    ]);
    expect(result.unknown).toEqual([]);
  }, 2000);

  test("a key of 17,000 characters over 10,000 values: one bad_key, and a short result", () => {
    const data = { ["k".repeat(17000)]: Array(10000).fill("\u200b") };
    const result = validateDocument(schema, pageDoc(data));
    expect(codesAndPaths(result)).toEqual([["bad_key", "data"]]);
    expect(result.unknown).toEqual([]);
    expect(JSON.stringify(result).length).toBeLessThan(1000);
  }, 2000);

  test.each([
    [256, []],
    [257, [["bad_key", "data"]]],
  ])("a key of %i characters: bad_key expected is %j", (length, expected) => {
    const doc = contact();
    doc.data["k".repeat(length)] = "x";
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual(expected);
  });

  test("300 bad values: exactly 101 errors, and the last is too_many_errors", () => {
    const doc = contact();
    for (let i = 0; i < 300; i++) doc.data[`f${i}`] = "\u200b";
    const result = validateDocument(schema, doc);
    expect(result.errors).toHaveLength(101);
    expect(result.errors.slice(0, 100).every((e) => e.code === "hidden_character")).toBe(true);
    expect(result.errors[100]).toEqual({
      path: "data",
      code: "too_many_errors",
      message: expect.any(String),
    });
  });

  test("three different bad fields give exactly three errors", () => {
    const three = loadSchema({
      customTypes: [
        {
          id: "pg",
          label: "pg",
          repeatable: false,
          json: {
            Main: {
              title: { type: "Text" },
              nav: { type: "Group", config: { fields: { label: { type: "Text" } } } },
              link: { type: "Link" },
            },
          },
        },
      ],
      slices: [],
    });
    const result = validateDocument(three, {
      type: "pg",
      data: { title: 42, nav: [{ label: 5 }], link: { link_type: "Web", url: "javascript:x" } },
    });
    const pairs = codesAndPaths(result).sort();
    expect(pairs).toEqual([
      ["bad_link_scheme", "link"],
      ["bad_shape", "nav/0/label"],
      ["bad_shape", "title"],
    ]);
  });

  test("two different codes at one path are both kept", () => {
    const doc = contact();
    pushBlock(doc, { ...image, url: "/x.png", dimensions: { width: "1", height: 1 } });
    const result = validateDocument(schema, doc);
    expect(codesAndPaths(result).sort()).toEqual([
      ["bad_image_url", "title/1"],
      ["bad_shape", "title/1"],
    ]);
  });

  test("an image block with neither url nor dimensions is reported once, at its path", () => {
    const doc = contact();
    pushBlock(doc, { type: "image" });
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([["bad_shape", "title/1"]]);
  });
});

describe("the checks never throw outside the generic pass", () => {
  test.each([[null], [undefined], ["x"], [42]])(
    "a document that is %j is unknown_type and does not throw",
    (doc) => {
      expect(() => validateDocument(schema, doc as never)).not.toThrow();
      expect(codesAndPaths(validateDocument(schema, doc as never))).toEqual([
        ["unknown_type", "type"],
      ]);
    },
  );

  test.each(["constructor", "toString", "__proto__"])(
    "document type %j is unknown_type",
    (type) => {
      expect(codesAndPaths(validateDocument(schema, { type, data: {} }))).toEqual([
        ["unknown_type", "type"],
      ]);
    },
  );

  test.each([[null], [[]], ["x"]])("data %j on a known type is bad_shape at data", (data) => {
    expect(codesAndPaths(validateDocument(schema, pageDoc(data)))).toEqual([["bad_shape", "data"]]);
  });

  test.each(["toString", "constructor"])("variation %j is unknown_variation", (variation) => {
    const doc = contact();
    (doc.data.slices as { variation: string }[])[0]!.variation = variation;
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["unknown_variation", "slices/0/variation"],
    ]);
  });

  test("a 20,000-deep Image value with isOwnAsset set is too_deep and does not throw", () => {
    const imageSchema = loadSchema({
      customTypes: [
        { id: "pic", label: "pic", repeatable: false, json: { Main: { img: { type: "Image" } } } },
      ],
      slices: [],
    });
    let deep: Record<string, unknown> = {
      url: "https://own/a",
      dimensions: { width: 1, height: 1 },
    };
    for (let i = 0; i < 20000; i++) deep = { n: deep };
    const doc = { type: "pic", data: { img: deep } };
    expect(() => validateDocument(imageSchema, doc, { isOwnAsset: () => true })).not.toThrow();
    expect(codes(validateDocument(imageSchema, doc, { isOwnAsset: () => true }))).toEqual([
      "too_deep",
    ]);
  }, 10000);
});

describe("shapes: one row each, bad_shape unless stated", () => {
  const rows: [string, (doc: CaltexDocument) => void, string][] = [
    ["a span that is null", (d) => setSpans(d, [null]), "title/0/spans/0"],
    ["a span that is a string", (d) => setSpans(d, ["x"]), "title/0/spans/0"],
    ["a span that is an array", (d) => setSpans(d, [[]]), "title/0/spans/0"],
    ["a block that is null", (d) => ((d.data.title as unknown[])[0] = null), "title/0"],
    ["a block that is a string", (d) => ((d.data.title as unknown[])[0] = "x"), "title/0"],
    ["a slice that is null", (d) => (d.data.slices = [null]), "slices/0"],
    ["a slice that is a string", (d) => (d.data.slices = ["x"]), "slices/0"],
    ["a slice item that is null", (d) => (slice0(d).items = [null]), "slices/0/items/0"],
    ["a slice item that is a string", (d) => (slice0(d).items = ["x"]), "slices/0/items/0"],
    [
      "a span type of 5",
      (d) => setSpans(d, [{ type: 5, start: 0, end: 1 }]),
      "title/0/spans/0/type",
    ],
    ["a block type of 5", (d) => (titleBlock(d).type = 5), "title/0/type"],
    ["a slice_type of 5", (d) => (slice0(d).slice_type = 5), "slices/0/slice_type"],
    ["a slice id of 5", (d) => (slice0(d).id = 5), "slices/0/id"],
    [
      "a span end of 1.5",
      (d) => setSpans(d, [{ type: "strong", start: 0, end: 1.5 }]),
      "title/0/spans/0",
    ],
    [
      "a label span with empty data",
      (d) => setSpans(d, [{ type: "label", start: 0, end: 1, data: {} }]),
      "title/0/spans/0/data",
    ],
    [
      "a label span with a number label",
      (d) => setSpans(d, [{ type: "label", start: 0, end: 1, data: { label: 5 } }]),
      "title/0/spans/0/data",
    ],
    [
      "an image block with a non-string alt",
      (d) => pushBlock(d, { ...image, alt: 5 }),
      "title/1/alt",
    ],
  ];
  test.each(rows)("%s", (_name, edit, path) => {
    const doc = contact();
    edit(doc);
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([["bad_shape", path]]);
  });

  test("a group row that is a string", () => {
    const doc = home();
    doc.data.navigation = ["x"];
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([["bad_shape", "navigation/0"]]);
  });

  test.each([
    ["an image block with url null", { ...image, url: null }],
    ["an image block with dimensions missing height", { ...image, dimensions: { width: 1 } }],
    ["an image block with string dimensions", { ...image, dimensions: { width: "1", height: 1 } }],
  ])("%s", (_name, block) => {
    const doc = contact();
    pushBlock(doc, block);
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([["bad_shape", "title/1"]]);
  });

  describe("Text, UID, Date, Timestamp and Color", () => {
    test.each(["Text", "UID", "Date", "Timestamp", "Color"] as const)(
      "%s given 5 is bad_shape, and accepts a string and null",
      (type) => {
        const leaf = loadSchema({
          customTypes: [
            { id: "leaf", label: "leaf", repeatable: false, json: { Main: { f: { type } } } },
          ],
          slices: [],
        });
        expect(codesAndPaths(validateDocument(leaf, { type: "leaf", data: { f: 5 } }))).toEqual([
          ["bad_shape", "f"],
        ]);
        expect(validateDocument(leaf, { type: "leaf", data: { f: "x" } }).errors).toEqual([]);
        expect(validateDocument(leaf, { type: "leaf", data: { f: null } }).errors).toEqual([]);
      },
    );
  });

  test.each([["an Image field given a string", "x"]])("%s", (_name, value) => {
    const imageSchema = docWith({ img: { type: "Image" } });
    expect(
      codesAndPaths(validateDocument(imageSchema, { type: "pg", data: { img: value } })),
    ).toEqual([["bad_shape", "img"]]);
  });
});

describe("image urls and views", () => {
  test.each(["/x.png", "#", "//evil/x", "mailto:x", "tel:1", ""])(
    "an Image field whose url is %j is bad_image_url at the image",
    (url) => {
      const doc = contact();
      (slice0(doc).primary as { image: Record<string, unknown> }).image.url = url;
      expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
        ["bad_image_url", "slices/0/primary/image"],
      ]);
    },
  );

  test.each(["/x.png", "#", "//evil/x", "mailto:x", "tel:1", ""])(
    "an image block whose url is %j is bad_image_url at the block",
    (url) => {
      const doc = contact();
      pushBlock(doc, { ...image, url });
      expect(codesAndPaths(validateDocument(schema, doc))).toEqual([["bad_image_url", "title/1"]]);
    },
  );

  test("a view whose width is a string with an injected address is bad_shape at the view", () => {
    const doc = contact();
    (slice0(doc).primary as { image: unknown }).image = {
      url: "https://own/a",
      dimensions: { width: 1, height: 1 },
      sq: {
        url: "https://own/b",
        dimensions: { width: "1w, https://evil.test/t.gif 9999", height: 1 },
      },
    };
    expect(codesAndPaths(validateDocument(schema, doc, { isOwnAsset: () => true }))).toEqual([
      ["bad_shape", "slices/0/primary/image/sq"],
    ]);
  });

  test("a view that is not an object is bad_shape at the view; null is skipped", () => {
    const doc = contact();
    (slice0(doc).primary as { image: unknown }).image = {
      url: "https://own/a",
      dimensions: { width: 1, height: 1 },
      sq: "x",
      sm: null,
    };
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["bad_shape", "slices/0/primary/image/sq"],
    ]);
  });

  test("a view with a url that is not one of the site's own assets is foreign_asset", () => {
    const doc = contact();
    (slice0(doc).primary as { image: unknown }).image = {
      url: "https://own/a",
      dimensions: { width: 1, height: 1 },
      sq: { url: "https://evil.test/x", dimensions: { width: 1, height: 1 } },
    };
    const result = validateDocument(schema, doc, { isOwnAsset: (u) => !u.includes("evil") });
    expect(codesAndPaths(result)).toEqual([["foreign_asset", "slices/0/primary/image/sq/url"]]);
  });

  test("an Image field's extra view with a foreign url is foreign_asset", () => {
    const doc = contact();
    const img = (doc.data.slices as { primary: { image: object } }[])[0]!.primary.image;
    Object.assign(img, { sq: { url: "https://evil/x", dimensions: { width: 1, height: 1 } } });
    const result = validateDocument(schema, doc, { isOwnAsset: (u) => !u.includes("evil") });
    expect(has(result, "foreign_asset", "slices/0/primary/image/sq/url")).toBe(true);
    expect(has(result, "foreign_asset", "slices/0/primary/image/url")).toBe(false);
  });

  test("an Image with a foreign url and bad dimensions is bad_shape and foreign_asset", () => {
    const doc = contact();
    (doc.data.slices as { primary: { image: object } }[])[0]!.primary.image = {
      url: "https://evil/x",
      dimensions: { width: "1", height: 1 },
    };
    const result = validateDocument(schema, doc, { isOwnAsset: (u) => !u.includes("evil") });
    expect(has(result, "bad_shape", "slices/0/primary/image")).toBe(true);
    expect(has(result, "foreign_asset", "slices/0/primary/image/url")).toBe(true);
  });

  test("an image block with a foreign url is foreign_asset", () => {
    const doc = contact();
    pushBlock(doc, { ...image, url: "https://evil/x.png" });
    const result = validateDocument(schema, doc, { isOwnAsset: (u) => !u.includes("evil") });
    expect(codesAndPaths(result)).toEqual([["foreign_asset", "title/1/url"]]);
  });

  test.each(caltexDocuments().map((d) => [d.type, d] as const))(
    "isOwnAsset always true gives no errors on %s",
    (_type, doc) => {
      expect(validateDocument(schema, doc, { isOwnAsset: () => true }).errors).toEqual([]);
    },
  );
});

describe("slices: keys, ids and zones", () => {
  test("a slice with a __mapped key and a nested slice key: each is unknown_slice_key", () => {
    const doc = contact();
    Object.assign(slice0(doc), {
      __mapped: true,
      slice: { id: "e", slice_type: "embed", html: "<img src=x onerror=alert(1)>" },
    });
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["unknown_slice_key", "slices/0/__mapped"],
      ["unknown_slice_key", "slices/0/slice"],
    ]);
  });

  test("a slice with only an extra foo key is unknown_slice_key, not unknown", () => {
    const doc = contact();
    slice0(doc).foo = 1;
    const result = validateDocument(schema, doc);
    expect(codesAndPaths(result)).toEqual([["unknown_slice_key", "slices/0/foo"]]);
    expect(result.unknown).toEqual([]);
  });

  test("a slice key longer than 60 characters is cut to 60 in the path", () => {
    const doc = contact();
    const long = "k".repeat(100);
    slice0(doc)[long] = 1;
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["unknown_slice_key", `slices/0/${"k".repeat(60)}`],
    ]);
  });

  test("two slices with the same id in one zone: duplicate_slice_id at the second", () => {
    const doc = contact();
    const first = slice0(doc);
    withSlice(doc, {
      id: first.id,
      slice_type: first.slice_type,
      variation: first.variation,
      primary: {},
      items: [],
    });
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["duplicate_slice_id", "slices/1/id"],
    ]);
  });
});

describe("spans and blocks", () => {
  test("a paragraph with 101 spans is too_many_spans at its spans, and the spans are not read", () => {
    const doc = contact();
    titleBlock(doc).text = "x".repeat(101);
    setSpans(
      doc,
      Array.from({ length: 101 }, (_, i) => ({ type: "strong", start: i, end: i + 1 })),
    );
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["too_many_spans", "title/0/spans"],
    ]);
  });

  test("a paragraph with 100 valid spans has no error", () => {
    const doc = contact();
    titleBlock(doc).text = "x".repeat(100);
    setSpans(
      doc,
      Array.from({ length: 100 }, (_, i) => ({ type: "strong", start: i, end: i + 1 })),
    );
    expect(validateDocument(schema, doc).errors).toEqual([]);
  });

  test.each([[[]], [5], ["x"]])("linkTo %j is bad_shape at linkTo", (linkTo) => {
    const doc = contact();
    pushBlock(doc, { ...image, linkTo });
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([["bad_shape", "title/1/linkTo"]]);
  });

  test("linkTo with a javascript url is bad_link_scheme at linkTo", () => {
    const doc = contact();
    pushBlock(doc, { ...image, linkTo: { url: "javascript:x" } });
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["bad_link_scheme", "title/1/linkTo"],
    ]);
  });

  test("an image block linkTo with a url array is bad_shape at linkTo/url", () => {
    const doc = contact();
    pushBlock(doc, { ...image, linkTo: { link_type: "Web", url: ["javascript:alert(1)"] } });
    expect(has(validateDocument(schema, doc), "bad_shape", "title/1/linkTo/url")).toBe(true);
  });
});

describe("url keys", () => {
  test.each([[[]], [5], [true]])("a url of %j is bad_shape at its url", (url) => {
    const doc = home();
    navLink(doc).link = { link_type: "Web", url };
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["bad_shape", "navigation/0/link/url"],
    ]);
  });

  test("a url that is an object in a Link is bad_shape at its url; the walk still reads the inner url", () => {
    const doc = home();
    navLink(doc).link = { link_type: "Web", url: { link_type: "Web", url: "javascript:x" } };
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["bad_link_scheme", "navigation/0/link/url"],
      ["bad_shape", "navigation/0/link/url"],
    ]);
  });
});

describe("valid input stays valid", () => {
  const everything = loadSchema({
    customTypes: [
      {
        id: "everything",
        label: "everything",
        repeatable: false,
        json: {
          Main: {
            uid: { type: "UID" },
            title: { type: "Text" },
            color: { type: "Color" },
            date: { type: "Date" },
            ts: { type: "Timestamp" },
            flag: { type: "Boolean" },
            count: { type: "Number" },
            pick: { type: "Select", config: { options: ["a", "b"] } },
            photo: { type: "Image" },
            link: { type: "Link" },
            url: { type: "Link" },
            body: { type: "StructuredText" },
            nav: {
              type: "Group",
              config: { fields: { label: { type: "Text" }, link: { type: "Link" } } },
            },
            zone: { type: "Slices", config: { choices: { hero: { type: "SharedSlice" } } } },
          },
        },
      },
    ],
    slices: [
      {
        id: "hero",
        type: "SharedSlice",
        name: "hero",
        variations: [
          {
            id: "default",
            name: "default",
            primary: { heading: { type: "Text" }, photo: { type: "Image" } },
            items: { label: { type: "Text" } },
          },
        ],
      },
    ],
  });

  const emoji = "Hi 😀 there";
  const text = (type: string, body: string, spans: unknown[] = []): unknown => ({
    type,
    text: body,
    spans,
  });
  const sized = { width: 1, height: 1 };
  const photo = {
    url: "https://x.test/a.png",
    dimensions: sized,
    alt: "a",
    sq: { url: "https://x.test/sq.png", dimensions: sized, alt: null },
  };

  test("every field type, block type, span type and link type, with its edge cases", () => {
    const body = [
      ...[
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
      ].map((type) => text(type, "ab")),
      text("paragraph", emoji, [
        { type: "strong", start: 0, end: emoji.length },
        { type: "em", start: 3, end: emoji.length },
      ]),
      text("paragraph", "x", [
        { type: "hyperlink", start: 0, end: 1, data: { link_type: "Web", url: "http://x.test/" } },
      ]),
      text("paragraph", "y", [
        { type: "hyperlink", start: 0, end: 1, data: { link_type: "Web", url: "HTTPS://x.test/" } },
      ]),
      text("paragraph", "z", [
        { type: "hyperlink", start: 0, end: 1, data: { link_type: "Web", url: "mailto:a@b.test" } },
      ]),
      text("paragraph", "t", [
        { type: "hyperlink", start: 0, end: 1, data: { link_type: "Web", url: "tel:+15551234" } },
      ]),
      text("paragraph", "p", [
        { type: "hyperlink", start: 0, end: 1, data: { link_type: "Web", url: "/path" } },
      ]),
      text("paragraph", "h", [
        { type: "hyperlink", start: 0, end: 1, data: { link_type: "Web", url: "#anchor" } },
      ]),
      text("paragraph", "a", [{ type: "hyperlink", start: 0, end: 1, data: { link_type: "Any" } }]),
      text("paragraph", "d", [
        { type: "hyperlink", start: 0, end: 1, data: { link_type: "Document", id: "doc1" } },
      ]),
      text("paragraph", "m", [
        {
          type: "hyperlink",
          start: 0,
          end: 1,
          data: { link_type: "Media", url: "https://x.test/a.pdf" },
        },
      ]),
      text("paragraph", "l", [{ type: "label", start: 0, end: 1, data: { label: "tag" } }]),
      {
        type: "image",
        ...photo,
        url: "https://x.test/a.png",
        linkTo: { link_type: "Web", url: "https://x.test/" },
      },
      { type: "image", url: "https://x.test/b.png", dimensions: sized, alt: null, linkTo: null },
    ];
    const doc = {
      type: "everything",
      data: {
        uid: "home",
        title: "T",
        color: "#fff",
        date: "2026-01-01",
        ts: "2026-01-01T00:00:00Z",
        flag: true,
        count: null,
        pick: null,
        photo: {},
        link: { link_type: "Web", url: "https://x.test/" },
        url: { link_type: "Web", url: "https://x.test/" },
        body,
        nav: [
          { label: "Home", link: { link_type: "Web", url: "/" } },
          { label: null, link: { link_type: "Web", url: "" } },
          { label: null, link: { link_type: "Web", url: "https://x\u007f.test/" } },
          { label: null, link: { link_type: "Any" } },
        ],
        zone: [
          {
            id: "a",
            slice_type: "hero",
            slice_label: null,
            variation: "default",
            version: "sk",
            primary: { heading: "h", photo },
            items: [{ label: "x" }],
          },
          { id: "b", slice_type: "hero", variation: "default", primary: { photo: {} }, items: [] },
        ],
      },
    };
    const result = validateDocument(everything, doc);
    expect(result.errors).toEqual([]);
    expect(result.unknown).toEqual([]);
  });

  test("a Link field with an own url that is a Web link is accepted under the field named url", () => {
    expect(
      validateDocument(everything, {
        type: "everything",
        data: { url: { link_type: "Web", url: "https://x.test/" } },
      }).errors,
    ).toEqual([]);
  });

  test.each(["ftp://x", "javascript:x", "data:x", "vbscript:x"])(
    "the link %j is bad_link_scheme",
    (url) => {
      expect(
        codesAndPaths(
          validateDocument(everything, {
            type: "everything",
            data: { link: { link_type: "Web", url } },
          }),
        ),
      ).toEqual([["bad_link_scheme", "link"]]);
    },
  );
});

describe("rich text: an embed block and the image block's linkTo", () => {
  test("an embed block in rich text is unknown_block", () => {
    const doc = contact();
    doc.data.title = [
      {
        type: "embed",
        oembed: { type: "rich", embed_url: "https://x", html: "<img src=x onerror=alert(1)>" },
      },
    ];
    const result = validateDocument(schema, doc);
    expect(result.ok).toBe(false);
    expect(has(result, "unknown_block", "title/0/type")).toBe(true);
  });

  test("image block linkTo with a javascript url is bad_link_scheme at linkTo", () => {
    const doc = contact();
    pushBlock(doc, { ...image, linkTo: { id: "x", url: "javascript:alert(1)" } });
    expect(has(validateDocument(schema, doc), "bad_link_scheme", "title/1/linkTo")).toBe(true);
  });

  test("image block linkTo that is a string is bad_shape at linkTo", () => {
    const doc = contact();
    pushBlock(doc, { ...image, linkTo: "javascript:alert(1)" });
    expect(has(validateDocument(schema, doc), "bad_shape", "title/1/linkTo")).toBe(true);
  });

  test("image block with a url array is bad_shape", () => {
    const doc = contact();
    pushBlock(doc, {
      type: "image",
      url: ["https://evil/t.gif"],
      dimensions: { width: 1, height: 1 },
    });
    expect(has(validateDocument(schema, doc), "bad_shape", "title/1/url")).toBe(true);
  });

  test("label span with no data is bad_shape", () => {
    const doc = contact();
    (doc.data.title as { spans: unknown[] }[])[0]!.spans = [{ type: "label", start: 0, end: 3 }];
    expect(has(validateDocument(schema, doc), "bad_shape", "title/0/spans/0/data")).toBe(true);
  });

  test("unknown field with a javascript url is bad_link_scheme", () => {
    const doc = contact();
    doc.data.q = { url: "javascript:alert(1)" };
    expect(has(validateDocument(schema, doc), "bad_link_scheme", "q")).toBe(true);
  });
});

describe("a slice that is refused still has its data checked", () => {
  const bad = { l: { link_type: "Web", url: "javascript:alert(1)" }, t: "\u200b" };
  const cases: [string, Record<string, unknown>, string][] = [
    ["a disallowed type", { slice_type: "home_hero", variation: "default" }, "slice_not_allowed"],
    [
      "an unknown variation",
      { slice_type: "image_and_text", variation: "nope" },
      "unknown_variation",
    ],
    ["no variation", { slice_type: "s" }, "bad_shape"],
  ];
  test.each(cases)("%s", (_name, fields, code) => {
    const doc = contact();
    (doc.data.slices as unknown[]).push({ id: "x1", primary: bad, ...fields });
    const result = validateDocument(schema, doc);
    expect(has(result, code)).toBe(true);
    expect(has(result, "bad_link_scheme", "slices/1/primary/l")).toBe(true);
    expect(has(result, "hidden_character", "slices/1/primary/t")).toBe(true);
  });
});

describe("unknown_type with odd values does not throw", () => {
  test("a cyclic doc.type and a BigInt doc.type are unknown_type and do not throw", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() =>
      validateDocument(schema, { type: cyclic as unknown as string, data: {} }),
    ).not.toThrow();
    expect(
      codes(validateDocument(schema, { type: cyclic as unknown as string, data: {} })),
    ).toEqual(["unknown_type"]);
    const big = validateDocument(schema, { type: BigInt(1) as unknown as string, data: {} });
    expect(codes(big)).toEqual(["unknown_type"]);
    expect(big.errors[0]?.message).toContain("bigint");
    expect(big.errors[0]?.message).not.toContain("1n");
  });
});

describe("shape rules at exact paths", () => {
  const shapes = loadSchema({
    customTypes: [
      {
        id: "shapes",
        label: "shapes",
        repeatable: false,
        json: {
          Main: {
            img: { type: "Image" },
            lnk: { type: "Link" },
            num: { type: "Number" },
            flag: { type: "Boolean" },
            sel: { type: "Select", config: { options: ["a"] } },
            rich: { type: "StructuredText" },
            slc: { type: "Slices", config: { choices: { s: { type: "SharedSlice" } } } },
            txt: { type: "Text" },
            col: { type: "Color" },
          },
        },
      },
    ],
    slices: [
      {
        id: "s",
        type: "SharedSlice",
        name: "s",
        variations: [{ id: "default", name: "d", primary: {}, items: {} }],
      },
    ],
  });
  const ok = { url: "https://x.test/a.png", dimensions: { width: 1, height: 1 } };
  const rows: [string, unknown, string, string][] = [
    ["img", { ...ok, url: 5 }, "img/url", "bad_shape"],
    ["img", { url: ok.url }, "img", "bad_shape"],
    ["img", { ...ok, dimensions: { width: "1", height: 1 } }, "img", "bad_shape"],
    ["img", { ...ok, alt: 7 }, "img/alt", "bad_shape"],
    ["lnk", { url: "https://x.test/" }, "lnk/link_type", "bad_shape"],
    ["lnk", { link_type: "Nope" }, "lnk/link_type", "bad_shape"],
    ["lnk", { link_type: "Web", url: 5 }, "lnk/url", "bad_shape"],
    ["lnk", { link_type: "Document", id: 5 }, "lnk/id", "bad_shape"],
    ["num", "3", "num", "bad_shape"],
    ["num", Number.NaN, "num", "bad_shape"],
    ["num", Number.POSITIVE_INFINITY, "num", "bad_shape"],
    ["flag", null, "flag", "bad_shape"],
    ["flag", "true", "flag", "bad_shape"],
    ["sel", 1, "sel", "bad_shape"],
    ["rich", {}, "rich", "bad_shape"],
    ["slc", {}, "slc", "bad_shape"],
    ["txt", 1, "txt", "bad_shape"],
    ["col", 1, "col", "bad_shape"],
  ];
  test.each(rows)("%s = %j is %s at %s", (field, value, path, code) => {
    const result = validateDocument(shapes, { type: "shapes", data: { [field]: value } });
    expect(result.errors.map((e) => [e.code, e.path])).toEqual([[code, path]]);
  });
});

describe("groups", () => {
  test("a bad Text inside a real group row is reported at its exact path", () => {
    const doc = home();
    (doc.data.navigation as { label: unknown }[])[0]!.label = 5;
    expect(validateDocument(schema, doc).errors.map((e) => [e.code, e.path])).toEqual([
      ["bad_shape", "navigation/0/label"],
    ]);
  });

  test("a group that is an object is bad_shape", () => {
    const doc = home();
    doc.data.navigation = {};
    expect(validateDocument(schema, doc).errors.map((e) => [e.code, e.path])).toEqual([
      ["bad_shape", "navigation"],
    ]);
  });
});

describe("slices: primary and items", () => {
  const zoneSchema = docWith({ title: { type: "Text" } });
  const slice = (extra: Record<string, unknown>): unknown => ({
    id: "a",
    slice_type: "s",
    variation: "default",
    primary: { heading: "h" },
    ...extra,
  });
  const doc = (s: unknown): { type: string; data: Record<string, unknown> } => ({
    type: "pg",
    data: { zone: [s] },
  });

  test("a bad value in an item is reported at zone/0/items/0/<field>", () => {
    const result = validateDocument(zoneSchema, doc(slice({ items: [{ label: 5 }] })));
    expect(result.errors.map((e) => [e.code, e.path])).toEqual([
      ["bad_shape", "zone/0/items/0/label"],
    ]);
  });

  test("a field that exists only in primary is unknown when it appears in an item", () => {
    const result = validateDocument(zoneSchema, doc(slice({ items: [{ heading: "x" }] })));
    expect(result.errors).toEqual([]);
    expect(result.unknown).toEqual(["zone/0/items/0/heading"]);
  });

  test("primary that is a string is bad_shape", () => {
    const result = validateDocument(zoneSchema, doc(slice({ primary: "x" })));
    expect(result.errors.map((e) => [e.code, e.path])).toEqual([["bad_shape", "zone/0/primary"]]);
  });

  test("items that is an object is bad_shape", () => {
    const result = validateDocument(zoneSchema, doc(slice({ items: {} })));
    expect(result.errors.map((e) => [e.code, e.path])).toEqual([["bad_shape", "zone/0/items"]]);
  });

  test("a bad value in primary is reported at its path", () => {
    const result = validateDocument(zoneSchema, doc(slice({ primary: { heading: 5 } })));
    expect(result.errors.map((e) => [e.code, e.path])).toEqual([
      ["bad_shape", "zone/0/primary/heading"],
    ]);
  });
});

describe("rich text fields", () => {
  test.each([
    [
      "hyperlink data is a string",
      (s: Record<string, unknown>) => (s.data = "x"),
      "title/0/spans/0/data",
      "bad_shape",
    ],
    [
      "hyperlink data has no link_type",
      (s: Record<string, unknown>) => (s.data = { url: "https://x.test/" }),
      "title/0/spans/0/data/link_type",
      "bad_shape",
    ],
  ] as [string, (s: Record<string, unknown>) => void, string, string][])(
    "%s",
    (_name, edit, path, code) => {
      const doc = contact();
      const span: Record<string, unknown> = { type: "hyperlink", start: 0, end: 3 };
      edit(span);
      (doc.data.title as { spans: unknown[] }[])[0]!.spans = [span];
      expect(validateDocument(schema, doc).errors.map((e) => [e.code, e.path])).toEqual([
        [code, path],
      ]);
    },
  );

  test("span start negative is span_range", () => {
    const doc = contact();
    (doc.data.title as { spans: unknown[] }[])[0]!.spans = [{ type: "strong", start: -1, end: 3 }];
    expect(validateDocument(schema, doc).errors.map((e) => [e.code, e.path])).toEqual([
      ["span_range", "title/0/spans/0"],
    ]);
  });

  test("span start 1.5 is bad_shape", () => {
    const doc = contact();
    (doc.data.title as { spans: unknown[] }[])[0]!.spans = [{ type: "strong", start: 1.5, end: 3 }];
    expect(validateDocument(schema, doc).errors.map((e) => [e.code, e.path])).toEqual([
      ["bad_shape", "title/0/spans/0"],
    ]);
  });

  test("text that is a number is bad_shape", () => {
    const doc = contact();
    (doc.data.title as { text: unknown }[])[0]!.text = 5;
    expect(validateDocument(schema, doc).errors.map((e) => [e.code, e.path])).toEqual([
      ["bad_shape", "title/0/text"],
    ]);
  });

  test("spans that is an object is bad_shape", () => {
    const doc = contact();
    (doc.data.title as { spans: unknown }[])[0]!.spans = {};
    expect(validateDocument(schema, doc).errors.map((e) => [e.code, e.path])).toEqual([
      ["bad_shape", "title/0/spans"],
    ]);
  });
});

describe("depth: nothing throws, and a deep value is reported once", () => {
  test("a 5,000-deep array under an unknown key is too_deep once and does not throw", () => {
    let deep: unknown = "end";
    for (let i = 0; i < 5000; i++) deep = [deep];
    const doc = contact();
    doc.data.x = deep;
    const result = validateDocument(schema, doc);
    expect(result.errors.filter((e) => e.code === "too_deep")).toHaveLength(1);
  }, 10000);

  test("objects nested 20,000 deep do not throw", () => {
    let deep: Record<string, unknown> = { leaf: "end" };
    for (let i = 0; i < 20000; i++) deep = { n: deep };
    const doc = contact();
    doc.data.x = deep;
    expect(() => validateDocument(schema, doc)).not.toThrow();
    expect(has(validateDocument(schema, doc), "too_deep")).toBe(true);
  }, 10000);

  test("a cyclic object in data is one too_deep at the depth limit, and does not throw", () => {
    const cyc: Record<string, unknown> = { a: 1 };
    cyc.self = cyc;
    const doc = contact();
    doc.data.x = cyc;
    expect(() => validateDocument(schema, doc)).not.toThrow();
    expect(codesAndPaths(validateDocument(schema, doc))).toEqual([
      ["too_deep", ["x", ...Array(63).fill("self"), "a"].join("/")],
    ]);
  }, 10000);
});

// Round 3: a typed url is a string, spans are capped, and each error is counted once.
const D = { width: 1, height: 1 };
const GOOD = "https://own/a.png";
const EVIL = "https://evil/x.png";
const round3 = loadSchema({
  customTypes: [
    {
      id: "p",
      label: "p",
      repeatable: false,
      json: {
        Main: {
          img: { type: "Image" },
          link: { type: "Link" },
          rt: { type: "StructuredText" },
          z: { type: "Number" },
          zone: { type: "Slices", config: { choices: { s: { type: "SharedSlice" } } } },
          other: { type: "Slices", config: { choices: { s: { type: "SharedSlice" } } } },
        },
      },
    },
  ],
  slices: [
    {
      id: "s",
      type: "SharedSlice",
      name: "s",
      variations: [{ id: "default", name: "default", primary: {}, items: {} }],
    },
  ],
});
const runRound3 = (
  data: Record<string, unknown>,
  options: { isOwnAsset?: (url: string) => boolean } = {},
): ValidationResult => validateDocument(round3, { type: "p", data }, options);
const sliceOf = (id: string, extra: object = {}): unknown => ({
  id,
  slice_type: "s",
  variation: "default",
  primary: {},
  items: [],
  ...extra,
});
const para = (spans: unknown[], text = "x".repeat(100)): unknown => ({
  type: "paragraph",
  text,
  spans,
});
const validSpans = (count: number): unknown[] =>
  Array.from({ length: count }, () => ({ type: "strong", start: 0, end: 1 }));

// The six typed places a url can sit in, each built around one url value.
const asImage = (url: unknown): Record<string, unknown> => ({ img: { url, dimensions: D } });
const asView = (url: unknown): Record<string, unknown> => ({
  img: { url: GOOD, dimensions: D, sq: { url, dimensions: D } },
});
const asBlock = (url: unknown): Record<string, unknown> => ({
  rt: [{ type: "image", url, dimensions: D }],
});
const asLink = (url: unknown): Record<string, unknown> => ({ link: { link_type: "Web", url } });
const asSpan = (url: unknown): Record<string, unknown> => ({
  rt: [para([{ type: "hyperlink", start: 0, end: 1, data: { link_type: "Web", url } }], "abc")],
});
const asLinkTo = (url: unknown): Record<string, unknown> => ({
  rt: [{ type: "image", url: GOOD, dimensions: D, linkTo: { link_type: "Web", url } }],
});
const places: [string, (url: unknown) => Record<string, unknown>, string][] = [
  ["an Image field", asImage, "img"],
  ["a responsive view", asView, "img/sq"],
  ["an image block", asBlock, "rt/0"],
  ["a Link field", asLink, "link"],
  ["a hyperlink span's data", asSpan, "rt/0/spans/0/data"],
  ["an image block's linkTo", asLinkTo, "rt/0/linkTo"],
];

describe("a typed url is a string or it is refused", () => {
  const notStrings: unknown[] = [{}, { url: GOOD }, [], [GOOD], 5, true];
  const cases = places.flatMap(([name, build, place]) =>
    notStrings.map((url) => [name, url, place, build] as const),
  );

  test.each(cases)(
    "%s with url %j is one bad_shape at its url, ok false",
    (_n, url, place, build) => {
      const result = runRound3(build(url));
      expect(result.ok).toBe(false);
      expect(codesAndPaths(result)).toEqual([["bad_shape", `${place}/url`]]);
    },
  );

  test.each(places)("%s with a string url passes", (_n, build) => {
    expect(runRound3(build(GOOD)).errors).toEqual([]);
  });

  test("a null or absent url: an image needs a string url; a Link, a span and a linkTo are empty links", () => {
    expect(codesAndPaths(runRound3(asImage(null)))).toEqual([["bad_shape", "img"]]);
    expect(codesAndPaths(runRound3(asView(null)))).toEqual([["bad_shape", "img/sq"]]);
    expect(codesAndPaths(runRound3(asBlock(null)))).toEqual([["bad_shape", "rt/0"]]);
    expect(runRound3(asLink(null)).errors).toEqual([]);
    expect(runRound3(asSpan(null)).errors).toEqual([]);
    expect(runRound3(asLinkTo(null)).errors).toEqual([]);
    expect(runRound3(asLink(undefined)).errors).toEqual([]);
  });

  test("an object url in an unknown field is still walked: its inner javascript url is bad_link_scheme", () => {
    expect(codesAndPaths(runRound3({ extra: { url: { url: "javascript:x" } } }))).toEqual([
      ["bad_link_scheme", "extra/url"],
    ]);
  });
});

describe("spans: at most 100 in one text block, and 5,000 in one document", () => {
  test("100 spans in one block pass", () => {
    expect(runRound3({ rt: [para(validSpans(100))] }).errors).toEqual([]);
  });

  test("101 spans are too_many_spans at the block's spans, and the nulls are not read", () => {
    expect(codesAndPaths(runRound3({ rt: [para(Array(101).fill(null))] }))).toEqual([
      ["too_many_spans", "rt/0/spans"],
    ]);
  });

  test("50 blocks of 100 valid spans pass", () => {
    const rt = Array.from({ length: 50 }, () => para(validSpans(100)));
    expect(runRound3({ rt }).errors).toEqual([]);
  });

  test.each([51, 53])("%i blocks of 100 give exactly one too_many_spans at data", (blocks) => {
    const rt = Array.from({ length: blocks }, () => para(validSpans(100)));
    expect(codesAndPaths(runRound3({ rt }))).toEqual([["too_many_spans", "data"]]);
  });

  test("a block refused by the block limit still counts toward the document limit", () => {
    const rt = [para(validSpans(101)), ...Array.from({ length: 49 }, () => para(validSpans(100)))];
    expect(codesAndPaths(runRound3({ rt }))).toEqual([
      ["too_many_spans", "rt/0/spans"],
      ["too_many_spans", "data"],
    ]);
  });
});

describe("errors are counted once, each distinct code at one path", () => {
  const bareImages = (count: number): unknown[] =>
    Array.from({ length: count }, () => ({ type: "image" }));
  const hidden = (count: number): Record<string, unknown> =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${i}`, "\u200b"]));

  test("50 bare image blocks and a bad Number: the Number is listed, and there is no too_many_errors", () => {
    const result = runRound3({ rt: bareImages(50), z: "x" });
    expect(codesAndPaths(result)).toEqual([
      ...Array.from({ length: 50 }, (_, i) => ["bad_shape", `rt/${i}`]),
      ["bad_shape", "z"],
    ]);
  });

  test("exactly 100 distinct errors: 100 entries and no too_many_errors", () => {
    const result = runRound3(hidden(100));
    expect(result.errors).toHaveLength(100);
    expect(result.errors.every((e) => e.code === "hidden_character")).toBe(true);
  });

  test("101 distinct errors: 101 entries, the last is too_many_errors", () => {
    const result = runRound3(hidden(101));
    expect(result.errors).toHaveLength(101);
    expect(result.errors[100]).toEqual({
      path: "data",
      code: "too_many_errors",
      message: expect.any(String),
    });
  });

  test("150 harmless errors then a javascript: link is ok false, capped at 101 entries", () => {
    const result = runRound3({
      ...hidden(150),
      link: { link_type: "Web", url: "javascript:x" },
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(101);
    expect(result.errors[100]?.code).toBe("too_many_errors");
  });

  test("62 nested objects around 40,000 keys: returns within 2 s with at most 101 errors", () => {
    let data: Record<string, unknown> = {};
    for (let i = 0; i < 40_000; i++) data[`\u200b${i.toString(36)}`] = "\u200b";
    for (let i = 0; i < 62; i++) data = { ["k".repeat(256)]: data };
    const start = performance.now();
    const result = runRound3(data);
    const elapsed = performance.now() - start;
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeLessThanOrEqual(101);
    expect(result.errors.at(-1)?.code).toBe("too_many_errors");
    expect(elapsed).toBeLessThan(2000);
  });

  test("150 distinct errors then one of a new code: exactly 101 entries, none with that code", () => {
    const result = runRound3({
      ...hidden(150),
      link: { link_type: "Web", url: "javascript:x" },
    });
    expect(result.errors).toHaveLength(101);
    expect(has(result, "bad_link_scheme")).toBe(false);
  });
});

describe("isOwnAsset is asked only about absolute http(s) addresses, and never throws", () => {
  const isOwn = (url: string): boolean => new URL(url).hostname === "own";

  test.each(["/x.png", "#", "//evil/x", "not a url"])(
    "image url %j: bad_image_url at the image, no throw, no foreign_asset",
    (url) => {
      const result = runRound3({ img: { url, dimensions: D } }, { isOwnAsset: isOwn });
      expect(has(result, "bad_image_url", "img")).toBe(true);
      expect(has(result, "foreign_asset")).toBe(false);
    },
  );

  test("a callback that always throws counts as not our asset: foreign_asset, and no throw", () => {
    const boom = (): boolean => {
      throw new Error("boom");
    };
    let result: ValidationResult | undefined;
    expect(() => {
      result = runRound3({ img: { url: GOOD, dimensions: D } }, { isOwnAsset: boom });
    }).not.toThrow();
    expect(codesAndPaths(result!)).toEqual([["foreign_asset", "img/url"]]);
  });
});

describe("empty and nested views", () => {
  test.each([[{}], [null]])("a view of %j is skipped", (view) => {
    expect(runRound3({ img: { url: GOOD, dimensions: D, desktop: view } }).errors).toEqual([]);
  });

  test("a view whose url is an object is refused at the view's url, and nothing else", () => {
    const result = runRound3({
      img: { url: GOOD, dimensions: D, desktop: { url: {}, dimensions: D } },
    });
    expect(codesAndPaths(result)).toEqual([["bad_shape", "img/desktop/url"]]);
  });

  test.each([
    [
      "a view's url",
      { img: { url: GOOD, dimensions: D, sq: { url: EVIL, dimensions: D } } },
      "img/sq/url",
    ],
    [
      "a url in an object inside a view",
      { img: { url: GOOD, dimensions: D, sq: { url: GOOD, dimensions: D, inner: { url: EVIL } } } },
      "img/sq/inner/url",
    ],
    [
      "a url in an array inside a view",
      {
        img: { url: GOOD, dimensions: D, sq: { url: GOOD, dimensions: D, list: [{ url: EVIL }] } },
      },
      "img/sq/list/0/url",
    ],
  ])("a foreign url in %s is foreign_asset once, at its path", (_n, data, path) => {
    const result = runRound3(data, { isOwnAsset: (u) => !u.includes("evil") });
    expect(codesAndPaths(result)).toEqual([["foreign_asset", path]]);
  });

  test("a view after a null view and a view with a width that injects an address: the second is refused", () => {
    const data = {
      img: {
        url: GOOD,
        dimensions: D,
        a: null,
        b: { url: GOOD, dimensions: { width: "1 1x, https://evil/x 2x", height: 1 } },
      },
    };
    expect(codesAndPaths(runRound3(data))).toEqual([["bad_shape", "img/b"]]);
  });

  test("an image with dimensions and no url is exactly the needs-a-string-url error", () => {
    expect(codesAndPaths(runRound3({ img: { dimensions: D } }))).toEqual([["bad_shape", "img"]]);
  });
});

describe("image addresses", () => {
  test("ftp is refused as a link scheme and as an image address", () => {
    expect(codesAndPaths(runRound3({ img: { url: "ftp://x/y.png", dimensions: D } }))).toEqual([
      ["bad_link_scheme", "img"],
      ["bad_image_url", "img"],
    ]);
  });

  test.each(["http://x/y.png", "HTTP://X/y.png"])("%s is an accepted image address", (url) => {
    expect(runRound3({ img: { url, dimensions: D } }).errors).toEqual([]);
  });

  test("a string copyright is not read as a view", () => {
    expect(runRound3({ img: { url: GOOD, dimensions: D, copyright: "Reddoor" } }).errors).toEqual(
      [],
    );
  });
});

describe("slice keys and ids", () => {
  test.each([
    ["__mapped", false],
    ["slice", null],
    ["ID", "x"],
  ])("a slice with %s: %j is unknown_slice_key", (key, value) => {
    expect(codesAndPaths(runRound3({ zone: [sliceOf("a", { [key]: value })] }))).toEqual([
      ["unknown_slice_key", `zone/0/${key}`],
    ]);
  });

  test("a repeated slice id is found when not adjacent, when empty, and after a refused slice", () => {
    expect(codesAndPaths(runRound3({ zone: [sliceOf("a"), sliceOf("b"), sliceOf("a")] }))).toEqual([
      ["duplicate_slice_id", "zone/2/id"],
    ]);
    expect(codesAndPaths(runRound3({ zone: [sliceOf(""), sliceOf("")] }))).toEqual([
      ["duplicate_slice_id", "zone/1/id"],
    ]);
    expect(
      codesAndPaths(runRound3({ zone: [sliceOf("a", { slice_type: "no" }), sliceOf("a")] })),
    ).toEqual([
      ["slice_not_allowed", "zone/0/slice_type"],
      ["duplicate_slice_id", "zone/1/id"],
    ]);
  });

  test("the same slice id in two zones is not a duplicate", () => {
    expect(runRound3({ zone: [sliceOf("a")], other: [sliceOf("a")] }).errors).toEqual([]);
  });
});

describe("limits at their edges", () => {
  // The root object and the array count one each, so 199,998 strings make exactly 200,000 values.
  test.each([
    [199_998, true],
    [199_999, false],
  ])("%i strings in one array: ok is %j", (length, ok) => {
    const result = runRound3({ x: Array(length).fill("a") });
    expect(result.ok).toBe(ok);
    expect(codesAndPaths(result)).toEqual(ok ? [] : [["too_large", "data"]]);
  });

  test("a key of 256 characters passes; 257 is bad_key at its parent's path", () => {
    expect(runRound3({ a: [{ ["k".repeat(256)]: 1 }] }).errors).toEqual([]);
    expect(codesAndPaths(runRound3({ a: [{ ["k".repeat(257)]: 1 }] }))).toEqual([
      ["bad_key", "a/0"],
    ]);
  });
});

describe("the new places never throw", () => {
  test.each(places)("%s with odd url values does not throw", (_n, build) => {
    for (const url of [undefined, null, [], {}, 5, "x", true, GOOD]) {
      expect(() =>
        validateDocument(round3, { type: "p", data: build(url) }, { isOwnAsset: () => true }),
      ).not.toThrow();
    }
  });
});

describe("round 4: foreign addresses, typed urls, empty views, span totals and error counts", () => {
  // Kills: own-asset check only for "https:"; only for a lower-case /^https?:/ prefix.
  test.each(["http://evil/x.png", "HTTPS://evil/x.png", " https://evil/x.png"])(
    "a foreign address %j is foreign_asset",
    (url) => {
      const result = runRound3({ img: { url, dimensions: D } }, { isOwnAsset: () => false });
      expect(codesAndPaths(result)).toEqual([["foreign_asset", "img/url"]]);
    },
  );

  // Kills: isOwnAsset given a lower-cased or normalized url.
  test("isOwnAsset is given the url exactly as written", () => {
    const asked: string[] = [];
    const url = "https://OWN/A b.png";
    runRound3(asImage(url), { isOwnAsset: (u) => asked.push(u) > 0 });
    expect(asked).toEqual([url]);
  });

  // Kills: checkTypedUrl in validateLink, or on linkTo, only when link_type is "Web".
  test.each(["Any", "Document", "Media"])("an object url is refused when link_type is %s", (t) => {
    const link = { link_type: t, url: {} };
    expect(codesAndPaths(runRound3({ link }))).toEqual([["bad_shape", "link/url"]]);
    const rt = [{ type: "image", url: GOOD, dimensions: D, linkTo: link }];
    expect(codesAndPaths(runRound3({ rt }))).toEqual([["bad_shape", "rt/0/linkTo/url"]]);
  });

  // Kills: checkTypedUrl moved after validateLink's link_type return.
  test("a link with a bad link_type and an object url reports both", () => {
    expect(codesAndPaths(runRound3({ link: { link_type: "No", url: {} } }))).toEqual([
      ["bad_shape", "link/url"],
      ["bad_shape", "link/link_type"],
    ]);
  });

  // Kills: the empty-view `continue` changed to `break` or `return`.
  test("a view after an empty view is still checked", () => {
    const img = { url: GOOD, dimensions: D, a: {}, b: { url: {}, dimensions: D } };
    expect(codesAndPaths(runRound3({ img }))).toEqual([["bad_shape", "img/b/url"]]);
  });

  // Kills: the empty-view test widened to `<= 1` key, or to "has no url".
  test("only {} is an empty view: one key, or no url, is refused", () => {
    const view = (sq: object): ValidationResult =>
      runRound3({ img: { url: GOOD, dimensions: D, sq } });
    expect(codesAndPaths(view({ url: {} }))).toEqual([
      ["bad_shape", "img/sq/url"],
      ["bad_shape", "img/sq"],
    ]);
    expect(codesAndPaths(view({ dimensions: D }))).toEqual([["bad_shape", "img/sq"]]);
  });

  // Kills: spanTotal reset for each rich text field.
  test("the document span limit adds up across rich text fields", () => {
    const twoFields = loadSchema({
      customTypes: [
        {
          id: "p",
          json: { Main: { a: { type: "StructuredText" }, b: { type: "StructuredText" } } },
        },
      ],
      slices: [],
    });
    const blocks = (): unknown[] => Array.from({ length: 26 }, () => para(validSpans(100)));
    const result = validateDocument(twoFields, { type: "p", data: { a: blocks(), b: blocks() } });
    expect(codesAndPaths(result)).toEqual([["too_many_spans", "data"]]);
  });

  // Kills: the cap tested before the de-duplication (G15). Each bare image fails twice at one path.
  test("a duplicate arriving when 100 errors are listed is not a 101st", () => {
    const rt = Array.from({ length: 100 }, () => ({ type: "image" }));
    const result = runRound3({ rt });
    expect(result.errors).toHaveLength(100);
    expect(has(result, "too_many_errors")).toBe(false);
  });

  // Kills: the de-duplication key built from the raw path instead of the reported one.
  test("the data root and a field named data share one reported path, so one error", () => {
    const bad = "javascript:x";
    expect(codesAndPaths(runRound3({ url: bad, data: { url: bad } }))).toEqual([
      ["bad_link_scheme", "data"],
    ]);
  });
});
