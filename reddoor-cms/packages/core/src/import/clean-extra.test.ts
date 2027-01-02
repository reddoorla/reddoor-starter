import { describe, expect, it } from "vitest";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import { encode } from "../tags.ts";
import { validateDocument } from "../schema/validate.ts";
import { withoutHidden } from "./clean.ts";
import { prepareDocuments } from "./prepare.ts";

// Rows H12 to H19 of docs/tasks/04c-import-hidden-characters.md. Beside clean.test.ts, whose rows each ask one thing.
type Obj = Record<string, unknown>;
const ZW = "\u200B";
const schema = loadSchema(caltexInput());
const fixtures = readFixture("content/documents.json") as Obj[];

const document = (data: Obj): Obj => {
  const doc = structuredClone(fixtures.find((d) => d.uid === "contact") ?? {});
  Object.assign(doc.data as Obj, { slices: [], meta_image: {} }, data);
  return doc;
};
const paragraph = (text: unknown, spans: unknown): Obj => ({
  type: "paragraph",
  text,
  spans,
  direction: "ltr",
});
const prepare = (data: Obj) => prepareDocuments(schema, "caltex-landing", [document(data)]);
const codes = (data: Obj) => prepare(data).issues.map((issue) => [issue.code, issue.path]);
const strong = { type: "strong" };

describe("H12: spans that are refused stay, beside one that moves", () => {
  const good = { ...strong, start: 2, end: 3 };
  it.each([
    ["null", null, "bad_shape"],
    ["end as text", { ...strong, start: 0, end: "3" }, "bad_shape"],
    ["end a fraction", { ...strong, start: 2, end: 2.5 }, "bad_shape"],
    ["a reversed span over one hidden character", { ...strong, start: 2, end: 1 }, "span_range"],
    ["an empty span", { ...strong, start: 2, end: 2 }, "span_range"],
  ])("%s", (_, bad, code) => {
    const found = prepare({ title: [paragraph(`a${ZW}b`, [bad, good])] }).issues;
    expect(found).toHaveLength(1);
    expect(found[0]?.path).toBe("documents/0/title/0/spans/0");
    if (code === "span_range") expect(found[0]?.code).toBe(code);
  });
});

it("H13: a block whose text or spans is not of the shape is refused, never thrown on", () => {
  expect(codes({ title: [paragraph(null, [{ ...strong, start: 0, end: 1 }])] })).toHaveLength(1);
  expect(codes({ title: [paragraph(`a${ZW}`, null)] })).toHaveLength(1);
  const odd = paragraph({ in: `a${ZW}` }, [{ ...strong, start: 0, end: 1 }]);
  expect(codes({ title: [odd] })).toHaveLength(1);
});

it("H14: a list whose first item has nothing hidden is cleaned", () => {
  const prepared = prepare({ title: [paragraph("one", []), paragraph(`t${ZW}wo`, [])] });
  expect(prepared.issues).toEqual([]);
  expect(prepared.documents[0]?.data).not.toContain(ZW);
  expect(prepared.cleaned).toEqual(["documents/0/title/1/text"]);
});

it("H15: the words inside a span's own data are cleaned", () => {
  const label = { type: "label", start: 0, end: 1, data: { label: `no${ZW}te` } };
  const prepared = prepare({ title: [paragraph("a", [label])] });
  expect(prepared.issues).toEqual([]);
  expect(prepared.cleaned).toEqual(["documents/0/title/0/spans/0/data/label"]);
  // And when the span itself moves.
  const moved = prepare({ title: [paragraph(`${ZW}ab`, [{ ...label, start: 1, end: 2 }])] });
  expect(moved.issues).toEqual([]);
  expect(moved.documents[0]?.data).not.toContain(ZW);
});

it("H21: a page with the signs of a tag is imported without them, and only without them is it one", () => {
  const tag = encode("abc/title/0");
  const before = {
    title: [paragraph(`Contact${tag} us \u034F`, [{ ...strong, start: 0, end: 7 + tag.length }])],
    meta_title: `\u{E0150}Flag \u{1F3F4}\u{E0075}\u{E007F} and \u845B\u{E0100}`,
  };
  const prepared = prepare(before);
  expect(prepared.issues).toEqual([]);
  expect(prepared.cleaned).toEqual(["documents/0/title/0/text", "documents/0/meta_title"]);
  const data = JSON.parse(prepared.documents[0]?.data ?? "") as Obj;
  expect([data.title, data.meta_title]).toEqual([
    [paragraph("Contact us ", [{ ...strong, start: 0, end: 7 }])],
    "Flag \u{1F3F4}\u{E0075}\u{E007F} and \u845B\u{E0100}",
  ]);
  // What the import stored can be saved; what it was given could not.
  const check = (one: Obj) =>
    validateDocument(schema, { type: "page", data: one }).errors.map(({ code, path }) => [
      code,
      path,
    ]);
  expect(check(data)).toEqual([]);
  expect(check(document(before).data as Obj)).toEqual([
    ["hidden_character", "title/0/text"],
    ["hidden_character", "meta_title"],
  ]);
});

it("H16: a string at the validator's last depth is cleaned", () => {
  // data is depth 0 and extra depth 1, so 63 lists put the string at depth 64.
  let deep: unknown = `a${ZW}`;
  for (let i = 0; i < 63; i++) deep = [deep];
  expect(codes({ extra: deep })).toEqual([]);
  expect(codes({ extra: [deep] }).map(([code]) => code)).toEqual(["too_deep"]);
});

it("H17: a refused import has cleaned empty, though a title was cleaned", () => {
  const prepared = prepare({ title: [paragraph(`a${ZW}`, [])], extra: { id: ZW } });
  expect(prepared.issues).toHaveLength(1);
  expect(prepared.cleaned).toEqual([]);
});

it("H18: the path names the document it is in", () => {
  const second = document({ extra: `a${ZW}` });
  Object.assign(second, { id: "second", uid: "second", alternate_languages: [] });
  const prepared = prepareDocuments(schema, "caltex-landing", [document({}), second]);
  expect(prepared.issues).toEqual([]);
  expect(prepared.cleaned).toEqual(["documents/1/extra"]);
});

it("H7 inside a block: the spans given are not changed, an unmoved one is the same object", () => {
  const still = Object.freeze({ ...strong, start: 0, end: 1 });
  const moves = Object.freeze({ ...strong, start: 2, end: 3 });
  const spans = Object.freeze([still, moves]);
  const out = withoutHidden(Object.freeze(paragraph(`a${ZW}b`, spans)), "p", []) as Obj;
  expect((out.spans as unknown[])[0]).toBe(still);
  expect((out.spans as unknown[])[1]).toEqual({ ...strong, start: 1, end: 2 });
  const unmoved = Object.freeze([still]);
  expect((withoutHidden(paragraph(`a${ZW}`, unmoved), "p", []) as Obj).spans).toBe(unmoved);
});

it("H19: an object used many times over meets the validator's limit, and is not walked", () => {
  let value: unknown = `a${ZW}`;
  for (let n = 0; n < 24; n++) value = [value, value];
  const from = performance.now();
  expect(prepare({ extra: value }).issues[0]?.code).toBe("too_large");
  expect(performance.now() - from).toBeLessThan(1_000);
});

it("H20: a long text with very many spans is refused without a long wait", () => {
  const spans = Array.from({ length: 20_000 }, () => ({ ...strong, start: 500_000, end: 500_001 }));
  const from = performance.now();
  expect(codes({ title: [paragraph(ZW + "a".repeat(500_000), spans)] })).toEqual([
    // The document's own limit, and the block's.
    ["too_many_spans", "documents/0/data"],
    ["too_many_spans", "documents/0/title/0/spans"],
  ]);
  expect(performance.now() - from).toBeLessThan(2_000);
});
