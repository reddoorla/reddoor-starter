// Tests B of docs/tasks/22-tags.md: which fields of a document are tagged, and with which path.
import { asHTML, type RichTextField } from "@prismicio/client";
import { describe, expect, it, test } from "vitest";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import { encode, pathsIn, strip } from "../tags.ts";
import { tagDocument } from "./tagging.ts";

const f = (type: string, config: object = {}) => ({ type, config });
const KINDS = {
  text: f("Text"),
  rich: f("StructuredText"),
  picture: f("Image"),
  link: f("Link"),
  choice: f("Select", { options: ["Big Words"] }),
  yes: f("Boolean"),
  size: f("Number"),
  tint: f("Color"),
  day: f("Date"),
  moment: f("Timestamp"),
};
const schema = loadSchema({
  customTypes: [
    {
      id: "page",
      json: {
        Main: {
          uid: f("UID"),
          ...KINDS,
          rows: f("Group", { fields: { ...KINDS, inner: f("Group", { fields: KINDS }) } }),
          body: f("Slices", { choices: { block: {} } }),
        },
        SEO: { meta_title: f("Text") },
      },
    },
    { id: "person", json: { Main: { name: f("Text"), about: f("StructuredText") } } },
  ],
  slices: [
    { id: "block", variations: [{ id: "default", primary: KINDS, items: { note: f("Text") } }] },
  ],
});
const para = (text: string, spans: unknown[] = [], type = "paragraph") => ({ type, text, spans });
const tagged = <T>(data: T, type = "page"): T => {
  const document = { id: "d-1", type, data: structuredClone(data) };
  tagDocument(schema, document);
  return document.data;
};
const t = (path: string) => encode(`d-1/${path}`);

// Every value is one that would be words, so only its field's type can hold the tag back.
const values = () => ({
  text: "Big Words",
  rich: [
    para("Big Words"),
    { type: "image", url: "https://x/a.png", alt: "Big Words", text: "Big Words" },
  ],
  picture: {
    ...{ id: "Big Words", url: "https://x/Big Words", alt: "Big Words", copyright: "Big Words" },
    dimensions: { width: 1, height: 1 },
    Phone: { url: "https://x/b.png", alt: "Small Words", dimensions: { width: 1, height: 1 } },
  },
  link: { link_type: "Web", url: "https://x/", text: "Big Words", target: "_blank" },
  choice: "Big Words",
  yes: true,
  size: 3,
  tint: "Big Words",
  day: "Big Words",
  moment: "Big Words",
});
const valuesAt = (path: string) => ({
  ...values(),
  text: `Big Words${t(`${path}text`)}`,
  rich: [
    para(`Big Words${t(`${path}rich/0`)}`),
    { ...values().rich[1], alt: `Big Words${t(`${path}rich/1/alt`)}` },
  ],
  picture: {
    ...{ ...values().picture, alt: `Big Words${t(`${path}picture/alt`)}` },
    Phone: { ...values().picture.Phone, alt: `Small Words${t(`${path}picture/Phone/alt`)}` },
  },
});

test("B1 texts, rich texts and alt texts are tagged, at every depth, and nothing else", () => {
  const block = (primary: object, note: string) => ({
    ...{ id: "Big Words", slice_type: "block", slice_label: "Big Words", variation: "default" },
    ...{ version: "Big Words", primary, items: [{ note }] },
  });
  const data = {
    ...{ uid: "Big Words", ...values(), meta_title: "Big Words", unknown: "Big Words" },
    rows: [values(), { ...values(), inner: [values()] }],
    body: [block(values(), "Big Words"), block(values(), "Big Words")],
  };
  expect(tagged(data)).toStrictEqual({
    ...{ uid: "Big Words", ...valuesAt(""), unknown: "Big Words" },
    meta_title: `Big Words${t("meta_title")}`,
    rows: [valuesAt("rows/0/"), { ...valuesAt("rows/1/"), inner: [valuesAt("rows/1/inner/0/")] }],
    body: [0, 1].map((n) =>
      block(valuesAt(`body/${n}/primary/`), `Big Words${t(`body/${n}/items/0/note`)}`),
    ),
  });
});

test("B2 what fetchLinks brought is tagged as its own document's", () => {
  const link = (type: string) => ({
    ...{ link_type: "Document", id: "p-9", type, uid: "ann" },
    data: { name: "Ann Lee", about: [para("About her")], odd: "Ann Lee" },
  });
  const { data } = tagged({ link: link("person") }).link;
  expect(data).toStrictEqual({
    name: `Ann Lee${encode("p-9/name")}`,
    about: [para(`About her${encode("p-9/about/0")}`)],
    odd: "Ann Lee",
  });
  expect(tagged({ link: link("gone") })).toStrictEqual({ link: link("gone") });
});

describe("B3 a span goes with its words, and one to the end holds the tag", () => {
  const TAG = t("rich/0");
  const size = TAG.length;
  // "Two words  " has its tag at 9.
  it.each([
    ["before the last word", [0, 3], [0, 3]],
    ["to the last letter", [4, 9], [4, 9 + size]],
    ["over the white space too", [4, 11], [4, 11 + size]],
    ["to inside it", [4, 10], [4, 10 + size]],
    ["the white space alone", [9, 11], [9 + size, 11 + size]],
    ["past the end", [4, 99], [4, 99 + size]],
  ])("%s", (_, [start, end], [from, to]) => {
    const data = { rich: [para("Two words  ", [{ type: "strong", start, end }])] };
    expect(tagged(data).rich).toStrictEqual([
      para(`Two words${TAG}  `, [{ type: "strong", start: from, end: to }]),
    ]);
  });
  it("is drawn in the same elements, over 5,000 made texts with a named seed", () => {
    let state = 7;
    const random = (below: number) => (state = (state * 48271) % 2147483647) % below;
    const letters = ["a", "B", " ", "\n", "é", "\u{1f44d}", "x ", "word"];
    let inside = 0;
    for (let n = 0; n < 5_000; n++) {
      const text = `W${Array.from({ length: random(7) }, () => letters[random(8)]).join("")}`;
      const spans = Array.from({ length: random(4) }, (_, i) => {
        const start = random(text.length);
        const end = start + 1 + random(text.length - start);
        const data = { link_type: "Web", url: "https://x/" };
        return { type: ["strong", "em", "hyperlink"][i], start, end, ...(i === 2 && { data }) };
      });
      const rich = [para(text, spans)];
      const html = asHTML(tagged({ rich }).rich as unknown as RichTextField);
      const message = JSON.stringify(rich);
      expect(strip(html), message).toBe(asHTML(rich as unknown as RichTextField));
      const ends = spans.some(({ end }) => end >= text.trimEnd().length);
      // Never in a text of its own, after an element has ended.
      if (pathsIn(html).length > 0) expect(html, message).not.toMatch(/<\/\w+>\u034f/);
      if (ends && pathsIn(html).length > 0) inside += 1;
    }
    expect(inside).toBeGreaterThan(1_000);
  });
});

test("B4 what is not of its field's shape stays as it is, and nothing throws", () => {
  const odd = [
    null,
    1,
    true,
    "",
    [],
    {},
    [null],
    [1, "Big Words"],
    [[]],
    { alt: 1 },
    [{ text: 1 }],
  ];
  const fields = ["rich", "picture", "link", "rows", "body"];
  for (const value of [...odd, "Big Words", { text: "Big Words", type: "person" }]) {
    for (const field of value === "Big Words" ? fields : ["text", ...fields]) {
      const data = { [field]: value };
      expect(tagged(data), JSON.stringify(data)).toStrictEqual(data);
    }
  }
  const slices = [
    { slice_type: "gone", variation: "default", primary: { text: "Big Words" } },
    { slice_type: "constructor", variation: "default", primary: { text: "Big Words" } },
    { slice_type: "block", variation: "gone", primary: { text: "Big Words" } },
    { slice_type: "block", variation: "default", primary: null, items: "x" },
    { slice_type: "block", variation: "default" },
    { slice_type: "block", variation: "constructor", primary: { text: "Big Words" } },
  ];
  expect(tagged({ body: slices })).toStrictEqual({ body: slices });
  for (const spans of [
    undefined,
    null,
    "x",
    [null, 1, { start: "0", end: null }],
    [{ start: "9", end: "9" }],
  ]) {
    const block = { type: "paragraph", text: "Big Words", spans };
    expect(tagged({ rich: [block] }).rich[0]).toStrictEqual({
      ...block,
      text: `Big Words${t("rich/0")}`,
    });
  }
  for (const data of [null, undefined, "Big Words", ["Big Words"]]) {
    expect(tagged(data)).toStrictEqual(data);
  }
  expect(tagged({ text: "Big Words" }, "gone")).toStrictEqual({ text: "Big Words" });
});

test("B6 CalTex: each tag leads to the field that its text is from, and out of it comes the text", () => {
  const site = loadSchema(caltexInput());
  const counts: Record<string, number> = {};
  for (const before of readFixture("content/documents.json") as Record<string, unknown>[]) {
    const document = structuredClone(before) as { id: string; type: string; data: unknown };
    tagDocument(site, document);
    expect(JSON.parse(strip(JSON.stringify(document)))).toStrictEqual(before);
    let count = 0;
    JSON.stringify(document, (_key, value: unknown) => {
      for (const path of typeof value === "string" ? pathsIn(value) : []) {
        const [id, ...keys] = path.split("/");
        expect(id).toBe(document.id);
        const at = keys.reduce<unknown>((in_, key) => (in_ as never)[key], before.data);
        const text = typeof at === "string" ? at : (at as { text: string }).text;
        expect(text, path).toBe(strip(value as string));
        count += 1;
      }
      return value;
    });
    counts[String(before.uid ?? before.type)] = count;
  }
  expect(counts).toStrictEqual({
    ...{ contact: 3, home: 50, "aed-programs": 9, community: 4, "our-story": 4 },
  });
});
test("a page that a rich text or its picture links to is tagged as its own", () => {
  const brought = () => ({
    link_type: "Document",
    id: "d-2",
    type: "person",
    data: { name: "Ann Lee" },
  });
  const link = { type: "hyperlink", start: 0, end: 3, data: brought() };
  const { rich } = tagged({
    rich: [para("See her page", [link]), { type: "image", alt: "A face", linkTo: brought() }],
  }) as never as { rich: [{ spans: [typeof link] }, { linkTo: typeof link.data }] };
  const name = `Ann Lee${encode("d-2/name")}`;
  expect(rich[0].spans[0].data.data.name).toBe(name);
  expect(rich[1].linkTo.data.name).toBe(name);
});

test("A links: only a link to a document is that document's, at each of the three places", () => {
  for (const link_type of ["Web", "Media", "Any", "Document"]) {
    const brought = () => ({
      link_type,
      url: "https://x/",
      id: "d-2",
      type: "person",
      data: { name: "Ann Lee" },
    });
    const out = tagged({
      link: brought(),
      rich: [
        para("See her page", [{ type: "hyperlink", start: 0, end: 3, data: brought() }]),
        { type: "image", alt: "A face", linkTo: brought() },
      ],
    }) as never as { link: object; rich: [{ spans: [{ data: object }] }, { linkTo: object }] };
    const tagsOf = (value: unknown) => pathsIn(JSON.stringify(value));
    const want = link_type === "Document" ? ["d-2/name"] : [];
    expect(tagsOf(out.link), link_type).toStrictEqual(want);
    expect(tagsOf(out.rich[0].spans[0]?.data), link_type).toStrictEqual(want);
    expect(tagsOf(out.rich[1].linkTo), link_type).toStrictEqual(want);
  }
});

test("R1 a link is followed to the end of a text with no tag, from a picture with no alt, and only with an id", () => {
  const brought = (id?: unknown) => ({
    link_type: "Document",
    id,
    type: "person",
    data: { name: "Ann Lee" },
  });
  const linkedTo = (id?: unknown) =>
    pathsIn(
      JSON.stringify(
        tagged({
          link: brought(id),
          rich: [
            para("ann", [{ type: "hyperlink", start: 0, end: 3, data: brought(id) }]),
            { type: "image", alt: null, linkTo: brought(id) },
          ],
        }),
      ),
    );
  expect(linkedTo("d-2")).toStrictEqual(["d-2/name", "d-2/name", "d-2/name"]);
  for (const id of [undefined, null, 2]) expect(linkedTo(id)).toStrictEqual([]);
});

test("R2 only a hyperlink's data is a link: a strong, an em or a label span's data is not followed", () => {
  const brought = { link_type: "Document", id: "d-2", type: "person", data: { name: "Ann Lee" } };
  for (const type of ["strong", "em", "label"]) {
    const span = { type, start: 0, end: 3, data: brought };
    expect(pathsIn(JSON.stringify(tagged({ rich: [para("ann", [span])] }))), type).toStrictEqual(
      [],
    );
  }
});
