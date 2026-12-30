// Tests O of docs/tasks/17-page-in-frame.md: what the outline shows of anything that can be stored.
import {
  emptyValue,
  loadSchema,
  validateDocument,
  type FieldDef,
  type Schema,
} from "@reddoorla/cms-core";
import { afterEach, describe, expect, it, vi } from "vitest";
// A date is read in the zone of the reader: this file is written for Los Angeles, whatever the machine.
vi.hoisted(() => vi.stubEnv("TZ", "America/Los_Angeles"));
import { previewAt } from "./addresses.ts";
import { outlineOf as outlined, wordsOf, type Row } from "./outline.ts";
import { forget, readList, readPage } from "./pages.ts";

const outlineOf = (schema: Schema, type: string, data: unknown, uid: string | null = null) =>
  outlined(schema, type, { data, uid });
const rich = (...texts: string[]) =>
  texts.map((text) => ({ type: "paragraph", text, spans: [], direction: "ltr" }));

// Every type of field, once on the page and once in a row of a group.
const EACH = {
  text: { type: "Text" },
  uid: { type: "UID" },
  color: { type: "Color" },
  select: { type: "Select", config: { options: ["Loud", "Quiet"] } },
  rich: { type: "StructuredText" },
  image: { type: "Image" },
  link: { type: "Link" },
  number: { type: "Number" },
  on: { type: "Boolean" },
  date: { type: "Date" },
  time: { type: "Timestamp" },
};
const SCHEMA = loadSchema({
  customTypes: [
    {
      id: "page",
      label: "Page",
      repeatable: true,
      json: {
        Main: {
          title: { type: "StructuredText", config: { label: "Title" } },
          slices: { type: "Slices", config: { choices: { quote: {}, grid: {} } } },
          lead: { type: "Text", config: { label: "" } },
        },
        "Only blocks": {},
        SEO: { meta: { type: "Text", config: { label: "Meta title" } } },
      },
    },
    { id: "each", label: "Each", repeatable: true, json: { Main: EACH } },
    {
      id: "rows",
      label: "Rows",
      repeatable: true,
      json: { Main: { rows: { type: "Group", config: { fields: EACH } } } },
    },
    {
      id: "two",
      label: "Two",
      repeatable: true,
      json: {
        A: { top: { type: "Slices", config: { label: "Top", choices: { quote: {} } } } },
        B: { slices1: { type: "Slices", config: { choices: { quote: {} } } } },
      },
    },
    {
      id: "odd",
      label: "Odd",
      repeatable: true,
      json: {
        Main: {
          toString: { type: "Text" },
          hasOwnProperty: { type: "Group", config: { fields: { valueOf: { type: "Text" } } } },
        },
      },
    },
  ],
  slices: [
    {
      id: "quote",
      name: "Quote",
      variations: [
        {
          id: "default",
          name: "Default",
          primary: { picture: { type: "Image" }, said: { type: "Text" } },
          items: { cite: { type: "Text" } },
        },
        { id: "bare", name: "Bare", primary: {}, items: {} },
      ],
    },
    {
      id: "grid",
      name: "Grid",
      variations: [
        {
          id: "default",
          name: "Default",
          primary: {
            cards: {
              type: "Group",
              config: { label: "Cards", fields: { icon: { type: "Image" }, note: EACH.rich } },
            },
            closing: { type: "Text", config: { label: "Closing text" } },
          },
        },
      ],
    },
  ],
});
const quote = (said: unknown, more = {}) => ({
  slice_type: "quote",
  variation: "default",
  primary: { said },
  items: [],
  ...more,
});
const blocksOf = (slices: unknown): Row[] | undefined =>
  outlineOf(SCHEMA, "page", { slices })?.zones[0]?.rows;
const fieldOf = (id: string, value: unknown): string | undefined => {
  const label = (rows: Row[] | undefined) => rows?.find((row) => row.label === wordsOf(id))?.text;
  // A page's own uid is not in its data, so only the group's row has this one.
  const there = label(outlineOf(SCHEMA, "each", { [id]: value }, value as string)?.tabs[0]?.rows);
  // The same in a row of a group.
  const [group] = outlineOf(SCHEMA, "rows", { rows: [{ [id]: value }] })?.tabs[0]?.rows ?? [];
  expect(label(group?.rows?.[0]?.rows)).toBe(there);
  return there?.replace(/\u202f/g, " ");
};

describe("O1 a value on one line", () => {
  const own = "https://www.example.com/a.png";
  const at = new Date(2026, 9, 5, 14, 5).toISOString();
  const ROWS: [string, unknown, string][] = [
    ["text", "  Two\n\n words ", "Two words"],
    ["text", "<b>Bold</b> & co", "<b>Bold</b> & co"],
    ["text", "Empty", "Empty"],
    ["text", "0", "0"],
    ["text", "a".repeat(200), "a".repeat(200)],
    ["text", "a".repeat(201), `${"a".repeat(200)}…`],
    ["text", "😀".repeat(1_000_000), `${"😀".repeat(200)}…`],
    ["text", `${" \u200b\n".repeat(5000)}late`, "late"],
    ["uid", "contact", "contact"],
    ["color", "#ff0000", "#ff0000"],
    ["select", "Loud", "Loud"],
    ["select", "No longer a choice", "No longer a choice"],
    ["rich", rich("", "One", "two"), "One two"],
    ["rich", [null, 3, { text: 4 }, { type: "x", text: "Read" }], "Read"],
    ["rich", [{ type: "image", url: own, alt: "A door" }], "Picture: A door"],
    [
      "rich",
      [
        { type: "image", url: own },
        { type: "image", url: own },
      ],
      "Picture, no alt text",
    ],
    ["image", { url: own, alt: "A door" }, "Picture: A door"],
    ["image", { url: own, alt: null }, "Picture, no alt text"],
    ["image", { url: own, alt: 7 }, "Picture, no alt text"],
    ["link", { link_type: "Web", url: own }, `Link to ${own}`],
    ["link", { link_type: "Web", url: own, text: "More" }, `More, a link to ${own}`],
    ["link", { link_type: "Web", url: "javascript:alert(1)" }, "Link to javascript:alert(1)"],
    ["link", { link_type: "Document", id: "a" }, "Link to a page of this site"],
    ["link", { link_type: "Media", url: own, name: "a.pdf" }, "Link to the file a.pdf"],
    ["link", { link_type: "Media", url: own, name: 1 }, `Link to the file ${own}`],
    ["number", 0, "0"],
    ["number", -1.5, "-1.5"],
    ["number", 2026, "2026"],
    ["on", true, "Yes"],
    ["on", false, "No"],
    ["date", "2026-10-05", "Oct 5, 2026"],
    ["date", "2026-02-30", "2026-02-30"],
    ["date", "soon", "soon"],
    ["time", at, "Oct 5, 2026, 2:05 PM"],
    ["time", at.replace("Z", "+0000"), "Oct 5, 2026, 2:05 PM"],
    ["time", "2026-02-30T10:00:00+0000", "2026-02-30T10:00:00+0000"],
    ["time", "2026-10-05", "2026-10-05"],
    ["time", "2026-10-05Tnoon", "2026-10-05Tnoon"],
  ];
  // Named by place, so two rows that look alike are two tests.
  it.each(ROWS.map((row, index) => [index + 1, ...row] as const))(
    "row %i: %s %j",
    (_, id, value, wanted) => {
      expect(fieldOf(id, value)).toBe(wanted);
    },
  );
});

describe("O7 a developer's name, in words", () => {
  it.each([
    ["ImageAndText", "Image and text"],
    ["s2_icons", "S2 icons"],
    ["background_image", "Background image"],
    ["contact-details", "Contact details"],
    ["__Icon--grid__", "Icon grid"],
    ["heading", "Heading"],
    ["Hero", "Hero"],
    ["SEO", "SEO"],
    ["FAQList", "FAQ list"],
    ["FAQs", "FAQs"],
    ["OurFAQsPage", "Our FAQs page"],
    ["MP3Player", "MP3 player"],
    ["s2Icons", "S2 icons"],
    ["CTA_BANNER", "CTA BANNER"],
    ["Grid2", "Grid2"],
    ["PlanA", "Plan a"],
    ["ÉcoleÉté", "École été"],
    // A person's own.
    ["Contact Details", "Contact Details"],
    ["Image and Text_2", "Image and Text_2"],
    [" Two\n\nLines ", "Two Lines"],
    // Whatever else can be stored.
    ["", "No name"],
    [" \n\u200b", "No name"],
    ["_", "_"],
    ["---", "---"],
    ["7", "7"],
    ["__proto__", "Proto"],
    ["constructor", "Constructor"],
    ["<b>Bold</b>", "<b>bold</b>"],
    ["😀Party", "😀party"],
    ["\ud800", "\ud800"],
    ["標題", "標題"],
    ["a".repeat(201), `A${"a".repeat(199)}…`],
  ])("%j: %j", (name, wanted) => {
    expect(wordsOf(name)).toBe(wanted);
  });
  it("a megabyte of seams takes no more than a moment", () => {
    const start = performance.now();
    for (const name of ["aB", "_", "A", "As", "-a"]) wordsOf(name.repeat(500_000));
    expect(performance.now() - start).toBeLessThan(500);
  });
  it("what the model gives for a field is shown as it is; names and ids are not", () => {
    const schema = loadSchema({
      customTypes: [
        {
          id: "page",
          label: "Page",
          repeatable: true,
          json: {
            Main: {
              s2_icons: { type: "Text" },
              given: { type: "Text", config: { label: "s2_icons" } },
              zone: { type: "Slices", config: { choices: { image_text: {}, Odd_One: {} } } },
            },
          },
        },
      ],
      slices: [
        {
          id: "image_text",
          name: "ImageAndText",
          variations: [
            { id: "a", name: "imageLeft", primary: { alt_text: { type: "Text" } } },
            { id: "b", name: "Image Right", primary: {} },
          ],
        },
        { id: "Odd_One", name: "Odd_One", variations: [{ id: "a", name: "x", primary: {} }] },
      ],
    });
    const zone = [
      { slice_type: "image_text", variation: "a" },
      { slice_type: "image_text", variation: "b" },
      { slice_type: "image_text", variation: "c" },
      { slice_type: "Odd_One", variation: "a" },
      { slice_type: "gone_block" },
    ];
    const shown = outlineOf(schema, "page", { zone });
    expect(shown?.zones[0]?.rows.map(({ label }) => label)).toStrictEqual([
      "Image and text, Image left",
      "Image and text, Image Right",
      "Image and text",
      "Odd one",
      "Gone block",
    ]);
    expect(shown?.zones[0]?.rows[0]?.rows).toStrictEqual([{ label: "Alt text" }]);
    expect(shown?.tabs[0]?.rows).toStrictEqual([{ label: "S2 icons" }, { label: "s2_icons" }]);
  });
});

describe("O2 Empty", () => {
  const HOSTILE: unknown[] = [
    ...[undefined, null, "", " \n\t", "\u200b\u2060", "\0", 0, 7, Infinity, true, false, "text"],
    ...[[], [[]], [null], [{}], {}, { link_type: "Any" }, { link_type: "Any", text: "Go" }],
    ...[{ link_type: "Web" }, { link_type: "Web", url: null }, { link_type: "Web", url: {} }],
    ...[{ link_type: "Document" }, { link_type: "constructor", id: "a" }, { url: "" }, { url: 3 }],
    ...[{ alt: "No picture" }, { length: 3 }, { text: "a" }, rich("", " "), [["a"]]],
  ];
  // What each type takes for a value, of the list above.
  const TAKES: Record<string, (value: unknown) => boolean> = {
    number: (value) => value === 0 || value === 7,
    on: (value) => typeof value === "boolean",
    rich: () => false,
    image: () => false,
    link: () => false,
  };
  it.each(Object.keys(EACH))("%s: absent, null, of the wrong shape or with nothing in it", (id) => {
    const takes = TAKES[id] ?? ((value) => value === "text");
    for (const value of HOSTILE) {
      expect(fieldOf(id, value) !== undefined, `${id} ${JSON.stringify(value)}`).toBe(takes(value));
    }
  });
  it("agrees with the empty value of each type, and with what the validator takes", () => {
    for (const [id, field] of Object.entries(EACH) as [string, FieldDef][]) {
      // A Boolean has none: the one that is stored for it is a value.
      expect(fieldOf(id, emptyValue(field)), id).toBe(id === "on" ? "No" : undefined);
      for (const value of HOSTILE) {
        const { ok } = validateDocument(SCHEMA, { type: "each", data: { [id]: value } });
        // What the validator refuses may be shown as it is only when it is text.
        if (!ok && !["text", undefined].includes(value as string)) {
          expect(fieldOf(id, value), `${id} ${JSON.stringify(value)}`).toBeUndefined();
        }
      }
    }
  });
  it("a group and a zone with nothing in them, whatever they hold", () => {
    for (const value of [undefined, null, [], {}, "rows", 3, { 0: {}, length: 1 }]) {
      const said = JSON.stringify(value);
      expect(outlineOf(SCHEMA, "rows", { rows: value })?.tabs[0]?.rows, said).toStrictEqual([
        { label: "Rows" },
      ]);
      expect(blocksOf(value), said).toStrictEqual([]);
    }
  });
});

describe("O3 the blocks", () => {
  it("in page order, each with its name, its layout, its first text and its fields", () => {
    const shown = blocksOf([
      {
        slice_type: "grid",
        variation: "default",
        primary: { cards: [{ note: rich(" ") }, { icon: { url: "/a" }, note: rich("Second") }] },
      },
      quote("To be", { items: [{ cite: "Hamlet" }] }),
      quote("", { items: [{ cite: "Only here" }] }),
      quote("Twice", { variation: "bare" }),
    ]);
    expect(shown).toStrictEqual([
      {
        label: "Grid",
        text: "Second",
        rows: [
          {
            label: "Cards",
            text: "2 rows",
            rows: [
              { label: "Row 1", text: "", rows: [{ label: "Icon" }, { label: "Note" }] },
              {
                label: "Row 2",
                text: "Second",
                rows: [
                  { label: "Icon", text: "Picture, no alt text" },
                  { label: "Note", text: "Second" },
                ],
              },
            ],
          },
          { label: "Closing text" },
        ],
      },
      {
        label: "Quote, Default",
        text: "To be",
        rows: [
          { label: "Picture" },
          { label: "Said", text: "To be" },
          {
            label: "Items",
            text: "1 row",
            rows: [{ label: "Row 1", text: "Hamlet", rows: [{ label: "Cite", text: "Hamlet" }] }],
          },
        ],
      },
      expect.objectContaining({ label: "Quote, Default", text: "Only here" }),
      { label: "Quote, Bare", text: "", rows: [] },
    ]);
  });

  const UNREAD = { text: "This block can't be read." };
  const UNKNOWN = { text: "The site has no block of this kind." };
  const LAYOUT = { label: "Quote", text: "The site doesn't have this block's layout." };
  it.each<[unknown, Row]>([
    [null, { label: "Block 2", ...UNREAD }],
    ["quote", { label: "Block 2", ...UNREAD }],
    [7, { label: "Block 2", ...UNREAD }],
    [[], { label: "Block 2", ...UNREAD }],
    [{}, { label: "Block 2", ...UNKNOWN }],
    [{ slice_type: 3 }, { label: "Block 2", ...UNKNOWN }],
    [{ slice_type: "\u200b" }, { label: "Block 2", ...UNKNOWN }],
    [{ slice_type: ["quote"] }, { label: "Block 2", ...UNKNOWN }],
    [{ slice_type: "gone" }, { label: "Gone", ...UNKNOWN }],
    [
      { slice_type: "constructor", variation: "name" },
      { label: "Constructor", ...UNKNOWN },
    ],
    [{ slice_type: "__proto__" }, { label: "Proto", ...UNKNOWN }],
    [{ slice_type: "quote" }, LAYOUT],
    [quote("x", { variation: null }), LAYOUT],
    [quote("x", { variation: "toString" }), LAYOUT],
    [quote("x", { variation: "__proto__" }), LAYOUT],
  ])("%j is told of in words, and its neighbours are whole", (odd, wanted) => {
    const shown = blocksOf([quote("Before"), odd, quote("After")]);
    expect(shown?.[1]).toStrictEqual(wanted);
    expect(shown?.map(({ text }) => text)).toStrictEqual(["Before", wanted.text, "After"]);
  });
  it("a block whose parts are of the wrong shape has all its fields, each empty", () => {
    const empty = [{ label: "Picture" }, { label: "Said" }, { label: "Items" }];
    for (const bad of [undefined, null, 3, "x", [], [{ said: "x" }]]) {
      const [shown] = blocksOf([quote("", { primary: bad, items: {} })]) ?? [];
      expect(shown?.rows, JSON.stringify(bad)).toStrictEqual(empty);
    }
    const [shown] = blocksOf([quote("", { items: [null, "x", { cite: "Read" }] })]) ?? [];
    expect(shown?.text).toBe("Read");
    expect(shown?.rows?.[2]?.rows).toStrictEqual([
      { label: "Row 1", text: "This row can't be read." },
      { label: "Row 2", text: "This row can't be read." },
      { label: "Row 3", text: "Read", rows: [{ label: "Cite", text: "Read" }] },
    ]);
  });
  it("two zones each have their name", () => {
    const shown = outlineOf(SCHEMA, "two", { top: [quote("a")], slices1: "x" });
    expect(shown?.zones.map(({ label, rows }) => [label, rows.length])).toStrictEqual([
      ["Top", 1],
      ["Slices1", 0],
    ]);
    expect(shown?.tabs).toStrictEqual([]);
  });
});

describe("O4 the page", () => {
  const EMPTY = [
    { label: "Main", text: "", rows: [{ label: "Title" }, { label: "Lead" }] },
    { label: "SEO", text: "", rows: [{ label: "Meta title" }] },
  ];
  it.each([undefined, null, 3, "data", [], [{ title: "x" }], {}])(
    "data that is %j shows every field, empty",
    (data) => {
      expect(outlineOf(SCHEMA, "page", data)).toStrictEqual({
        zones: [{ label: "Blocks", rows: [] }],
        tabs: EMPTY,
      });
    },
  );
  it("its address is the one stored beside its data", () => {
    const uidOf = (data: unknown, uid: string | null) =>
      outlineOf(SCHEMA, "each", data, uid)?.tabs[0]?.rows?.[1];
    expect(uidOf({}, "contact")).toStrictEqual({ label: "Uid", text: "contact" });
    expect(uidOf({ uid: "other" }, "contact")).toStrictEqual({ label: "Uid", text: "contact" });
    expect(uidOf({ uid: "other" }, null)).toStrictEqual({ label: "Uid" });
  });
  it("a type that the schema does not have has no outline", () => {
    for (const type of ["gone", "", "constructor", "__proto__", "toString"]) {
      expect(outlineOf(SCHEMA, type, { title: rich("x") }), type).toBeUndefined();
    }
  });
  it("a field is what the document itself has by that name, never what it inherits", () => {
    const none = [{ label: "To string" }, { label: "Has own property" }];
    for (const data of [{}, JSON.parse('{"__proto__": {"toString": "no"}}')]) {
      expect(outlineOf(SCHEMA, "odd", data)?.tabs[0]?.rows).toStrictEqual(none);
    }
    const given = JSON.parse('{"toString": "a", "hasOwnProperty": [{"valueOf": "b"}, {}]}');
    const [first, second] = outlineOf(SCHEMA, "odd", given)?.tabs[0]?.rows ?? [];
    expect(first).toStrictEqual({ label: "To string", text: "a" });
    expect(second?.rows?.map(({ rows }) => rows)).toStrictEqual([
      [{ label: "Value of", text: "b" }],
      [{ label: "Value of" }],
    ]);
  });
  it("10,000 blocks take no more than a moment", () => {
    const start = performance.now();
    expect(blocksOf(Array.from({ length: 10_000 }, () => quote("x".repeat(100))))).toHaveLength(
      10_000,
    );
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("O5 where the preview shows an address", () => {
  it.each<[string | null, string | undefined]>([
    ["/", "/preview"],
    ["/?a=1", "/preview?a=1"],
    ["/contact", "/preview/contact"],
    ["/es-us/contact/", "/preview/es-us/contact/"],
    ["/team?m=ann#top", "/preview/team?m=ann"],
    ["/a%2Fb%3F", "/preview/a%2Fb%3F"],
    ["/josé", "/preview/jos%C3%A9"],
    ["contact", "/preview/contact"],
    ["https://www.example.com/contact?a=1", "/preview/contact?a=1"],
    ["https://www.example.com", "/preview"],
    ["//host/x", "/preview/x"],
    ["\\\\host\\x", "/preview/x"],
    ["/.//host/x", "/preview//host/x"],
    ["/../../cms", "/preview/cms"],
    ["/%2e%2e/cms", "/preview/cms"],
    [`/<img src=x onerror="a">`, "/preview/%3Cimg%20src=x%20onerror=%22a%22%3E"],
    ["javascript:alert(1)", undefined],
    ["data:text/html,<h1>", undefined],
    ["mailto:a@example.com", undefined],
    ["http://", undefined],
    ["//", undefined],
    ["", undefined],
    [null, undefined],
  ])("%j: %j", (url, wanted) => {
    expect(previewAt(url)).toBe(wanted);
    // As the browser reads it: on this origin, and in the preview.
    if (wanted === undefined) return;
    const { origin, pathname } = new URL(wanted, "https://cms.example.com/cms/pages/a");
    expect([origin, /^\/preview(\/|$)/.test(pathname)]).toEqual(["https://cms.example.com", true]);
  });
});

describe("O6 a page and the models, read side by side", () => {
  afterEach(() => vi.unstubAllGlobals());
  const signal = () => new AbortController().signal;
  it("the models are read once, by the list or the page, and again when a session has ended", async () => {
    forget();
    const calls: string[] = [];
    const status: Record<string, number> = { schema: 200, "documents/a": 200, documents: 200 };
    const models = { types: { page: { id: "page", label: "Page" } }, slices: {} };
    vi.stubGlobal("fetch", async (address: string) => {
      const path = address.replace("/cms/api/v1/", "");
      calls.push(path);
      // What the server says of an error: its code and words, in a body of JSON.
      const code = status[path] ?? 404;
      if (code !== 200) {
        const error = { 401: "not_signed_in", 404: "not_found" }[code] ?? "server";
        return Response.json({ error: { code: error, message: "Said." } }, { status: code });
      }
      return Response.json(path === "schema" ? models : { id: "a", documents: [], more: false });
    });
    const ended = new AbortController();
    ended.abort();
    // One that was let go of is not kept.
    await readPage("a", ended.signal);
    const got = await readPage("a", signal());
    expect(got).toMatchObject({ kind: "ok", value: { document: { id: "a" }, schema: models } });
    await readPage("a", signal());
    await readList({ q: "", archived: false }, signal());
    expect(calls.filter((path) => path === "schema")).toHaveLength(2);
    forget();
    expect(await readPage("nope", signal())).toStrictEqual({ kind: "missing" });
    status.schema = 500;
    await readPage("a", signal());
    expect(calls.filter((path) => path === "schema")).toHaveLength(3);
    forget();
    expect(await readPage("a", signal())).toStrictEqual({
      kind: "failed",
      message: "Said.",
      code: "server",
    });
    // The document's own answer is told before the models'.
    expect(await readPage("nope", signal())).toStrictEqual({ kind: "missing" });
    status["documents/a"] = 401;
    expect(await readPage("a", signal())).toStrictEqual({ kind: "signedOut" });
  });
});

describe("O8 dates, pictures and links, and the words of a block", () => {
  const url = "https://www.example.com/a.png";
  const KILL = loadSchema({
    customTypes: [
      {
        id: "p",
        label: "P",
        repeatable: true,
        json: {
          Main: {
            date: { type: "Date" },
            time: { type: "Timestamp" },
            link: { type: "Link" },
            rich: { type: "StructuredText" },
            odd: { type: "Text", config: { label: " \n" } },
            slices: { type: "Slices", config: { choices: { hero: {} } } },
          },
        },
      },
    ],
    slices: [
      {
        id: "hero",
        name: "Hero",
        variations: [
          {
            id: "default",
            name: "Default",
            primary: {
              tone: { type: "Select" },
              to: { type: "Link" },
              key: { type: "UID" },
              pic: { type: "StructuredText" },
              said: { type: "Text" },
            },
          },
        ],
      },
    ],
  });
  const of = (id: string, value: unknown) =>
    outlined(KILL, "p", { data: { [id]: value }, uid: null })?.tabs[0]?.rows?.find(
      (row) => row.label === wordsOf(id),
    )?.text;
  it.each<[string, unknown, string | undefined]>([
    ["date", "2026-10-05", "Oct 5, 2026"],
    ["date", "2026-13-45", "2026-13-45"],
    ["time", "2026-13-45T10:00:00+0000", "2026-13-45T10:00:00+0000"],
    ["date", "2026-10", "2026-10"],
    ["link", { link_type: "Media", name: "a.pdf" }, undefined],
    [
      "rich",
      [
        { type: "paragraph", text: "" },
        { type: "image", url },
      ],
      "Picture, no alt text",
    ],
  ])("%s %j", (id, value, wanted) => expect(of(id, value)).toBe(wanted));
  it("a run of capitals is one word, and the word after it starts small", () => {
    expect(wordsOf("CTAAside")).toBe("CTA aside");
  });
  it("a label with nothing to see is no label", () => {
    expect(outlined(KILL, "p", { data: {}, uid: null })?.tabs[0]?.rows?.[4]).toStrictEqual({
      label: "Odd",
    });
  });
  it("a block's first line is text, whatever comes before it", () => {
    const primary = {
      tone: "Loud",
      to: { link_type: "Web", url },
      key: "k",
      pic: [{ type: "image", url }],
      said: "Read",
    };
    const data = { slices: [{ slice_type: "hero", variation: "default", primary }] };
    expect(outlined(KILL, "p", { data, uid: null })?.zones[0]?.rows[0]?.text).toBe("Read");
  });
});
