import { describe, expect, test } from "vitest";
import { emptyValue, loadSchema, SchemaError, validateDocument, type Schema } from "./index.ts";
import {
  caltexDocument,
  caltexDocuments,
  caltexInput,
  readFixture,
  readSliceModels,
  type CaltexDocument,
} from "./caltex-fixtures.ts";
import type { Issue, ValidationResult } from "./validate.ts";

// Review round 1 of task 01: the generic pass, the refused embed, links and images checked everywhere,
// the shape rules, the loader's id and duplicate rules, and the loader's output.

const schema: Schema = loadSchema(caltexInput());
const contact = (): CaltexDocument => structuredClone(caltexDocument("contact"));
const home = (): CaltexDocument => structuredClone(caltexDocument(null));

// A document type with the given fields on one tab, and a slice zone that lists slice "s".
function docWith(fields: Record<string, unknown>, slices: unknown[] = []): Schema {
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
      ...slices,
    ],
  });
}

function has(result: ValidationResult, code: string, path?: string): boolean {
  return result.errors.some(
    (e: Issue) => e.code === code && (path === undefined || e.path === path),
  );
}

function codes(result: ValidationResult): string[] {
  return result.errors.map((e) => e.code).sort();
}

const pushBlock = (doc: CaltexDocument, block: unknown): void => {
  (doc.data.title as unknown[]).push(block);
};

const image = {
  type: "image",
  url: "https://x.test/a.png",
  dimensions: { width: 1, height: 1 },
  alt: null,
};

describe("D: regression inputs, each with its exact code", () => {
  test("embed block in rich text is unknown_block", () => {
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

  test("image block linkTo with a javascript url is bad_link_scheme at linkTo", () => {
    const doc = contact();
    pushBlock(doc, { ...image, linkTo: { id: "x", url: "javascript:alert(1)" } });
    expect(has(validateDocument(schema, doc), "bad_link_scheme", "title/1/linkTo")).toBe(true);
  });

  test("image block linkTo with a url array is bad_shape at linkTo/url", () => {
    const doc = contact();
    pushBlock(doc, { ...image, linkTo: { link_type: "Web", url: ["javascript:alert(1)"] } });
    expect(has(validateDocument(schema, doc), "bad_shape", "title/1/linkTo/url")).toBe(true);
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

  test("the same keys on the data root, a slice's primary, an item, a group row and the slice are bad_link_scheme", () => {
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
    Object.assign((row.data.navigation as object[])[0]!, {
      link_type: "Web",
      url: "javascript:alert(1)",
    });
    expect(has(validateDocument(schema, row), "bad_link_scheme", "navigation/0")).toBe(true);

    const slice = contact();
    Object.assign((slice.data.slices as object[])[0]!, {
      link_type: "Web",
      url: "javascript:alert(1)",
    });
    expect(has(validateDocument(schema, slice), "bad_link_scheme", "slices/0")).toBe(true);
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

  test.each([
    "https://x.test/",
    "http://[",
    "https:",
    "https://a b.test/",
    "https://",
    "javascript:alert(1)",
  ])("the link %j is refused or allowed by the scheme test in a Link field", (url) => {
    const doc = home();
    (doc.data.navigation as { link: unknown }[])[0]!.link = { link_type: "Web", url };
    const bad = validateDocument(schema, doc).errors.some((e) => e.code === "bad_link_scheme");
    expect(bad).toBe(url !== "https://x.test/");
  });

  test("a key with a hidden character is hidden_character", () => {
    const doc = contact();
    doc.data["a\u200b"] = 1;
    const result = validateDocument(schema, doc);
    expect(has(result, "hidden_character", "a\u200b")).toBe(true);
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
});

describe("E1: rule 2 shapes, exact path and code", () => {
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

describe("E2: groups", () => {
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

  test("a group row that is a string is bad_shape", () => {
    const doc = home();
    doc.data.navigation = ["x"];
    expect(validateDocument(schema, doc).errors.map((e) => [e.code, e.path])).toEqual([
      ["bad_shape", "navigation/0"],
    ]);
  });
});

describe("E3: slices, primary and items", () => {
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

  test("a bad value in an item is reported at slices/0/items/0/<field>", () => {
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

describe("E4: rich text", () => {
  const cases: [string, (span: Record<string, unknown>) => void, string, string][] = [
    ["hyperlink data is a string", (s) => (s.data = "x"), "title/0/spans/0/data", "bad_shape"],
    [
      "hyperlink data has no link_type",
      (s) => (s.data = { url: "https://x.test/" }),
      "title/0/spans/0/data/link_type",
      "bad_shape",
    ],
  ];
  test.each(cases)("%s", (_name, edit, path, code) => {
    const doc = contact();
    const span: Record<string, unknown> = { type: "hyperlink", start: 0, end: 3 };
    edit(span);
    (doc.data.title as { spans: unknown[] }[])[0]!.spans = [span];
    expect(validateDocument(schema, doc).errors.map((e) => [e.code, e.path])).toEqual([
      [code, path],
    ]);
  });

  test("start negative is span_range", () => {
    const doc = contact();
    (doc.data.title as { spans: unknown[] }[])[0]!.spans = [{ type: "strong", start: -1, end: 3 }];
    expect(validateDocument(schema, doc).errors.map((e) => [e.code, e.path])).toEqual([
      ["span_range", "title/0/spans/0"],
    ]);
  });

  test("start 1.5 is bad_shape", () => {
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

describe("E5: foreign_asset on image blocks, and no false positives on real documents", () => {
  test("an image block with a foreign url is foreign_asset", () => {
    const doc = contact();
    pushBlock(doc, { ...image, url: "https://evil/x.png" });
    const result = validateDocument(schema, doc, { isOwnAsset: (u) => !u.includes("evil") });
    expect(result.errors.map((e) => [e.code, e.path])).toEqual([["foreign_asset", "title/1/url"]]);
  });

  test.each(caltexDocuments().map((d) => [d.type, d] as const))(
    "isOwnAsset always true gives no errors on %s",
    (_type, doc) => {
      const result = validateDocument(schema, doc, { isOwnAsset: () => true });
      expect(result.errors).toEqual([]);
    },
  );
});

describe("E6: hidden characters, each one", () => {
  test.each(["\u200B", "\u200C", "\u2063", "\u2064"])(
    "%j in a text block is hidden_character",
    (ch) => {
      const doc = contact();
      (doc.data.title as { text: string }[])[0]!.text = `Con${ch}tact`;
      expect(validateDocument(schema, doc).errors.map((e) => [e.code, e.path])).toEqual([
        ["hidden_character", "title/0/text"],
      ]);
    },
  );

  test.each(["\u200B", "\u200C", "\u2063", "\u2064"])(
    "%j in an unknown key's value is hidden_character",
    (ch) => {
      const doc = contact();
      doc.data.unknown_text = `a${ch}b`;
      expect(validateDocument(schema, doc).errors.map((e) => [e.code, e.path])).toEqual([
        ["hidden_character", "unknown_text"],
      ]);
    },
  );
});

describe("E9: the whitespace cases go through the scheme test", () => {
  test.each([" javascript:alert(1)", "java\tscript:alert(1)"])(
    "%j is refused in a Link field",
    (url) => {
      const doc = home();
      (doc.data.navigation as { link: unknown }[])[0]!.link = { link_type: "Web", url };
      expect(has(validateDocument(schema, doc), "bad_link_scheme", "navigation/0/link")).toBe(true);
    },
  );

  test.each([" https://x.test/", "\u0001https://x.test/"])(
    "%j is allowed in a Link field",
    (url) => {
      const doc = home();
      (doc.data.navigation as { link: unknown }[])[0]!.link = { link_type: "Web", url };
      expect(validateDocument(schema, doc).errors).toEqual([]);
    },
  );
});

describe("G1: depth, and no input throws", () => {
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

  test("a cyclic object in data does not throw", () => {
    const cyc: Record<string, unknown> = { a: 1 };
    cyc.self = cyc;
    const doc = contact();
    doc.data.x = cyc;
    expect(() => validateDocument(schema, doc)).not.toThrow();
  }, 10000);
});

describe("E7: loadSchema output matches the raw models", () => {
  test("page: repeatable, tab order, each field's tab", () => {
    const raw = readFixture("customtypes/page/index.json") as {
      repeatable: boolean;
      json: Record<string, Record<string, unknown>>;
    };
    const page = schema.types.page!;
    expect(page.repeatable).toBe(raw.repeatable);
    expect(page.tabs).toEqual(Object.keys(raw.json));
    for (const [tab, fields] of Object.entries(raw.json)) {
      for (const id of Object.keys(fields)) expect(page.fields[id]?.tab, id).toBe(tab);
    }
    expect(Object.keys(page.fields).sort()).toEqual(
      Object.values(raw.json)
        .flatMap((f) => Object.keys(f))
        .sort(),
    );
  });

  test("home is not repeatable", () => {
    expect(schema.types.home?.repeatable).toBe(false);
  });

  test("a Group's inner field ids", () => {
    const nav = schema.types.home?.fields.navigation;
    if (nav?.type !== "Group") throw new Error("navigation is not a Group");
    expect(Object.keys(nav.config.fields).sort()).toEqual(["label", "link"]);
  });

  test("a variation's items field ids, for a slice with items", () => {
    const models = readSliceModels() as {
      id: string;
      variations: { id: string; items: Record<string, unknown> }[];
    }[];
    const model = models.find((m) => m.variations.some((v) => Object.keys(v.items).length > 0));
    expect(model).toBeDefined();
    for (const v of model!.variations) {
      expect(
        Object.keys(schema.slices[model!.id]!.variations[v.id]!.items).sort(),
        `${model!.id}/${v.id}`,
      ).toEqual(Object.keys(v.items).sort());
    }
  });
});

describe("B: loadSchema refuses bad ids and duplicates", () => {
  const badIds = ["", "__proto__", "constructor", "prototype"];
  const type = (id: string, json: unknown): unknown => ({
    id,
    label: id,
    repeatable: false,
    json: { Main: json },
  });

  test.each(badIds)("a custom type with id %j", (id) => {
    expect(() => loadSchema({ customTypes: [type(id, {})], slices: [] })).toThrow(SchemaError);
  });

  test.each(badIds)("a slice model with id %j", (id) => {
    expect(() =>
      loadSchema({
        customTypes: [],
        slices: [{ id, type: "SharedSlice", name: "x", variations: [] }],
      }),
    ).toThrow(SchemaError);
  });

  test.each(badIds)("a variation with id %j", (id) => {
    const slice = {
      id: "hero",
      type: "SharedSlice",
      name: "x",
      variations: [{ id, name: "x", primary: {}, items: {} }],
    };
    expect(() => loadSchema({ customTypes: [], slices: [slice] })).toThrow(SchemaError);
  });

  test.each(badIds)("a tab-less field (slice primary) with id %j", (id) => {
    const slice = {
      id: "hero",
      type: "SharedSlice",
      name: "x",
      variations: [{ id: "d", name: "x", primary: { [id]: { type: "Text" } }, items: {} }],
    };
    expect(() => loadSchema({ customTypes: [], slices: [slice] })).toThrow(SchemaError);
  });

  test.each(badIds)("a tabbed field with id %j", (id) => {
    expect(() =>
      loadSchema({ customTypes: [type("page", { [id]: { type: "Text" } })], slices: [] }),
    ).toThrow(SchemaError);
  });

  test.each(badIds)("a Group's inner field with id %j", (id) => {
    const group = { type: "Group", config: { fields: { [id]: { type: "Text" } } } };
    expect(() => loadSchema({ customTypes: [type("page", { g: group })], slices: [] })).toThrow(
      SchemaError,
    );
  });

  test("the same field id in two tabs of one type", () => {
    const input = {
      customTypes: [
        {
          id: "page",
          label: "p",
          repeatable: false,
          json: { Main: { title: { type: "Text" } }, Other: { title: { type: "Text" } } },
        },
      ],
      slices: [],
    };
    expect(() => loadSchema(input)).toThrow(SchemaError);
    expect(() => loadSchema(input)).toThrow(/title/);
  });

  test("two variations with the same id in one slice", () => {
    const v = { id: "d", name: "x", primary: {}, items: {} };
    const input = {
      customTypes: [],
      slices: [{ id: "hero", type: "SharedSlice", name: "x", variations: [v, v] }],
    };
    expect(() => loadSchema(input)).toThrow(SchemaError);
    expect(() => loadSchema(input)).toThrow(/hero/);
  });
});

describe("emptyValue is unchanged by the review", () => {
  test("the Link empty value has no id and no url", () => {
    expect(Object.keys(emptyValue({ type: "Link" }) as object)).toEqual(["link_type"]);
  });
});
