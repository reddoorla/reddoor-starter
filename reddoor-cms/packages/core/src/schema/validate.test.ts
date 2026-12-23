import { describe, expect, test } from "vitest";
import { loadSchema, validateDocument, type Schema } from "./index.ts";
import {
  caltexDocument,
  caltexDocuments,
  caltexInput,
  type CaltexDocument,
} from "./caltex-fixtures.ts";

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

describe("the five real CalTex documents (test 4)", () => {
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

describe("one error per code, each with its exact path (test 5)", () => {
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

describe("unknown keys (rule 8)", () => {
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
});

describe("link schemes (test 6)", () => {
  const refused = [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " javascript:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,x",
    "vbscript:x",
  ];
  const allowed = [
    "https://x.test/",
    "mailto:a@b.test",
    "tel:+15551234",
    "/contact",
    "#top",
    " https://x.test/",
    "\u0001https://x.test/",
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
});

describe("hidden characters in fields the schema does not know (rule 7)", () => {
  test("a zero-width-style character in an unknown field is refused", () => {
    const doc = contact();
    doc.data.unknown_text = "a\u2063b";
    const result = validateDocument(schema, doc);
    expect(codesAndPaths(result)).toEqual([["hidden_character", "unknown_text"]]);
    expect(result.unknown).toEqual(["unknown_text"]);
  });
});

describe("validateDocument does not mutate its input (test 7)", () => {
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
