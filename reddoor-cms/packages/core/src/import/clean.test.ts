import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { directoryStore } from "../media/store.ts";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import { validateDocument } from "../schema/validate.ts";
import { withoutHidden } from "./clean.ts";
import { prepareDocuments } from "./prepare.ts";
import { importDocuments } from "./run.ts";

// Rows H1 to H11 of docs/tasks/04c-import-hidden-characters.md.

type Obj = Record<string, unknown>;

const REPO = "caltex-landing";
const HIDDEN = /[\u034F\u{E0120}-\u{E017E}\u200B\u200C\u2063\u2064]/gu;
const ZW = "\u200B";
const schema = loadSchema(caltexInput());
const fixtures = readFixture("content/documents.json") as Obj[];
const obj = (value: unknown): Obj => value as Obj;
const contact = (): Obj => structuredClone(fixtures.find((doc) => doc.uid === "contact") ?? {});
const strip = (text: string): string => text.replace(HIDDEN, "");

// The validator's data with no picture and `extra` as an unknown field, as the import tests have it.
function withExtra(extra: unknown): Obj {
  const doc = contact();
  Object.assign(obj(doc.data), { slices: [], meta_image: {}, extra });
  return doc;
}

// A rich text block of the fixture's shape.
const block = (text: string, spans: unknown[] = []): Obj => ({
  type: "paragraph",
  text,
  spans,
  direction: "ltr",
});

const span = (start: number, end: number, type = "strong"): Obj => ({ type, start, end });

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

// H1: each of the four, at the start, the middle, the end, in a row, in a text, a select, a nested
// list, an alt text. The exact value after, and the path of each string that lost one.
describe("H1: each hidden character goes, wherever it is", () => {
  // The tags' signs too (docs/tasks/22-tags.md, rule 9): the last three are two UTF-16 units each.
  const tags = ["\u034F", "\u{E0120}", "\u{E0150}", "\u{E017E}"];
  const chars = ["\u200B", "\u200C", "\u2063", "\u2064", ...tags];
  for (const char of chars) {
    it(`takes ${char.codePointAt(0)?.toString(16)} at the start, middle and end`, () => {
      const cleaned: string[] = [];
      const input = [`${char}ab`, `a${char}b`, `ab${char}`];
      expect(withoutHidden(input, "p", cleaned)).toEqual(["ab", "ab", "ab"]);
      expect(cleaned).toEqual(["p/0", "p/1", "p/2"]);
    });
  }

  it("takes several in a row, of every kind", () => {
    const cleaned: string[] = [];
    expect(withoutHidden(`a${ZW}\u200C\u2063\u2064${ZW}b`, "p", cleaned)).toBe("ab");
    expect(cleaned).toEqual(["p"]);
  });

  it("takes them from a select, a nested list and an alt text", () => {
    const cleaned: string[] = [];
    const value = {
      text_float: `le${ZW}ft`,
      items: [{ deep: [{ alt: `Pic${ZW}` }] }],
    };
    expect(withoutHidden(value, "documents/0/slices/0/primary", cleaned)).toEqual({
      text_float: "left",
      items: [{ deep: [{ alt: "Pic" }] }],
    });
    expect(cleaned).toEqual([
      "documents/0/slices/0/primary/text_float",
      "documents/0/slices/0/primary/items/0/deep/0/alt",
    ]);
  });

  it("takes them from a plain text, at the path of the string", () => {
    const cleaned: string[] = [];
    expect(withoutHidden({ title: `Con${ZW}tact` }, "documents/0", cleaned)).toEqual({
      title: "Contact",
    });
    expect(cleaned).toEqual(["documents/0/title"]);
  });
});

// H2: a text of nothing but hidden characters is empty.
describe("H2: a text of nothing but hidden characters", () => {
  it("is the empty text, and is listed", () => {
    const cleaned: string[] = [];
    expect(withoutHidden({ text: `${ZW}\u2063${ZW}` }, "p", cleaned)).toEqual({ text: "" });
    expect(cleaned).toEqual(["p/text"]);
  });
});

// H3: spans move with their text. The words each covers are the words before, less the hidden
// characters.
describe("H3: spans follow their words", () => {
  const cases: [string, string, [number, number][], string[]][] = [
    ["a hidden character before the span", `x${ZW}ab`, [[2, 4]], ["ab"]],
    ["a hidden character at its first letter", `${ZW}ab`, [[1, 3]], ["ab"]],
    ["a hidden character inside", `a${ZW}b`, [[0, 3]], ["ab"]],
    ["a hidden character just after", `ab${ZW}c`, [[0, 2]], ["ab"]],
    ["a hidden character far before", `ab${ZW}${ZW}${ZW}cdef`, [[6, 9]], ["def"]],
    [
      "two spans with one hidden character between",
      `ab${ZW}cd`,
      [
        [0, 2],
        [3, 5],
      ],
      ["ab", "cd"],
    ],
    [
      "emoji beside a hidden character",
      `😀${ZW}😀`,
      [
        [0, 2],
        [3, 5],
      ],
      ["😀", "😀"],
    ],
  ];
  for (const [name, text, spans, words] of cases) {
    it(`keeps the words, with ${name}`, () => {
      const cleaned: string[] = [];
      const out = obj(
        withoutHidden(
          block(
            text,
            spans.map(([s, e]) => span(s, e)),
          ),
          "p",
          cleaned,
        ),
      );
      const outText = out.text as string;
      const moved = out.spans as Obj[];
      expect(outText).toBe(strip(text));
      expect(moved.map((s) => outText.slice(s.start as number, s.end as number))).toEqual(words);
      expect(words).toEqual(spans.map(([s, e]) => strip(text.slice(s, e))));
      expect(cleaned).toEqual(text === strip(text) ? [] : ["p/text"]);
    });
  }

  it("counts a sign of two UTF-16 units as two, and a whole tag as all of it", () => {
    const tag = "\u034F\u{E0161}\u{E012F}\u{E0130}\u034F";
    const text = `One${tag} two\u{E0150}`;
    const out = obj(withoutHidden(block(text, [span(0, 11), span(12, 15), span(3, 11)]), "p", []));
    expect(out).toEqual(block("One two", [span(0, 3), span(4, 7)]));
    // From one half of a sign to the letter after it.
    // Each alone: together, a wrong count of the first gives what is right for the second.
    const half = (one: Obj) => obj(withoutHidden(block("\u{E0150}ab", [one]), "p", []));
    expect(half(span(1, 3))).toEqual(block("ab", [span(0, 1)]));
    expect(half(span(0, 1))).toEqual(block("ab", []));
  });

  it("moves the numbers exactly", () => {
    const out = obj(withoutHidden(block(`x${ZW}ab`, [span(2, 4)]), "p", []));
    expect(out.spans).toEqual([span(1, 3)]);
  });
});

// H4: rule 5, all three cases.
describe("H4: a span of only hidden characters", () => {
  it("goes when it held only hidden characters", () => {
    const out = obj(withoutHidden(block(`a${ZW}b`, [span(1, 2)]), "p", []));
    expect(out.spans).toEqual([]);
  });

  it("stays when it was empty before", () => {
    const out = obj(withoutHidden(block(`a${ZW}b`, [span(2, 2)]), "p", []));
    expect(out.spans).toEqual([span(1, 1)]);
  });

  it("stays, moved, when it held visible characters and some hidden", () => {
    const out = obj(withoutHidden(block(`a${ZW}b`, [span(1, 3)]), "p", []));
    expect(out.spans).toEqual([span(1, 2)]);
  });
});

// H5: spans not of the shape: same as given, or moved by rule 4; never a throw.
describe("H5: spans that are not of the shape", () => {
  const others: [string, unknown][] = [
    ["a number", 5],
    ["null", null],
    ["start as text", { type: "strong", start: "1", end: 3 }],
    ["a fraction", { type: "strong", start: 1.5, end: 3 }],
  ];
  for (const [name, bad] of others) {
    it(`leaves ${name} as it is`, () => {
      const out = obj(withoutHidden(block(`a${ZW}bc`, [bad]), "p", []));
      expect(out.spans).toEqual([bad]);
    });
  }

  it("moves only the end of a negative start, by the hidden characters before it", () => {
    const out = obj(
      withoutHidden(block(`a${ZW}bc`, [{ type: "strong", start: -1, end: 2 }]), "p", []),
    );
    expect(out.spans).toEqual([{ type: "strong", start: -1, end: 1 }]);
  });

  it("moves a span past the end by the hidden characters before it, and never throws", () => {
    const out = obj(withoutHidden(block(`a${ZW}b`, [span(5, 9)]), "p", []));
    expect(out.spans).toEqual([span(4, 8)]);
  });

  it("gives a span with a number type back as given when nothing moves", () => {
    const odd = { type: 7, start: 1, end: 9 };
    expect(obj(withoutHidden(block("abc", [odd]), "p", [])).spans).toEqual([odd]);
  });
});

// H6: addresses, ids and keys are left as they are; the validator still refuses them.
describe("H6: url, id, uid and keys are not cleaned", () => {
  it("leaves the values under url, id and uid as they are, and cleans a neighbour", () => {
    const cleaned: string[] = [];
    const value = {
      url: `https://e.invalid/a${ZW}b`,
      id: `x${ZW}y`,
      uid: `z${ZW}`,
      note: `n${ZW}`,
    };
    expect(withoutHidden(value, "p", cleaned)).toEqual({ ...value, note: "n" });
    expect(cleaned).toEqual(["p/note"]);
  });

  it("leaves a value under url as it is, whatever it holds", () => {
    const url = { deep: [`a${ZW}`] };
    const value = { url };
    expect(withoutHidden(value, "p", [])).toBe(value);
  });

  it("leaves keys as they are", () => {
    const value = { [`k${ZW}`]: "v" };
    expect(withoutHidden(value, "p", [])).toBe(value);
  });

  it.each([
    ["url", { link_type: "Web", url: `https://e.invalid/${ZW}` }, "documents/0/extra/url"],
    ["id", { id: `a${ZW}` }, "documents/0/extra/id"],
    ["uid", { uid: `a${ZW}` }, "documents/0/extra/uid"],
    ["a key", { [`k${ZW}`]: 1 }, `documents/0/extra/k${ZW}`],
  ])(
    "prepareDocuments still refuses hidden characters in %s, at the exact path",
    (_, extra, path) => {
      const prepared = prepareDocuments(schema, REPO, [withExtra(extra)]);
      expect(prepared.issues.map((issue) => [issue.code, issue.path])).toContainEqual([
        "hidden_character",
        path,
      ]);
      expect(prepared.cleaned).toEqual([]);
    },
  );
});

// H7: nothing given is changed; a value with nothing to take out is the same object.
describe("H7: nothing given is changed", () => {
  it("leaves the frozen input as it was, and gives back a new value", () => {
    const input = deepFreeze({ title: `a${ZW}`, list: [{ text: `b${ZW}` }] });
    const out = withoutHidden(input, "p", []);
    expect(out).toEqual({ title: "a", list: [{ text: "b" }] });
    expect(input.title).toBe("a\u200B");
  });

  it("gives back the same object when nothing is hidden", () => {
    const input = { a: [{ b: "x" }], c: "y" };
    expect(withoutHidden(input, "p", [])).toBe(input);
  });

  it("keeps an untouched neighbour as the same object", () => {
    const neighbour = { d: "y" };
    const input = { a: { b: `x${ZW}` }, c: neighbour };
    const out = obj(withoutHidden(input, "p", []));
    expect(out.c).toBe(neighbour);
    expect(out.a).toEqual({ b: "x" });
  });
});

// H8: deeper than the validator goes, a value is given back as it is.
describe("H8: depth", () => {
  it.each([
    ["in lists", (leaf: unknown) => [leaf]],
    ["in objects", (leaf: unknown) => ({ k: leaf })],
  ])("gives back a value 20,000 deep %s as it is, and does not overflow", (_, wrap) => {
    let deep: unknown = `a${ZW}`;
    for (let i = 0; i < 20_000; i++) deep = wrap(deep);
    const cleaned: string[] = [];
    expect(withoutHidden(deep, "p", cleaned)).toBe(deep);
    expect(cleaned).toEqual([]);
  });

  it("prepareDocuments answers too_deep for the same data, as before", () => {
    let deep: unknown = [];
    for (let i = 0; i < 20_000; i++) deep = [deep];
    const prepared = prepareDocuments(schema, REPO, [withExtra(deep)]);
    expect(prepared.issues.map((issue) => issue.code)).toEqual(["too_deep"]);
  });

  it("keeps a __proto__ made by JSON.parse as a key of its own", () => {
    const input = JSON.parse(`{"__proto__": {"a": "x${ZW}"}}`) as Obj;
    const out = obj(withoutHidden(input, "p", []));
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.hasOwn(out, "__proto__")).toBe(true);
    expect(obj(Object.getOwnPropertyDescriptor(out, "__proto__")?.value).a).toBe("x");
  });
});

// H9: a whole document, through prepareDocuments.
describe("H9: a document with hidden characters is prepared", () => {
  it("takes them from the title, moves the link, cleans the alt text", () => {
    const doc = contact();
    const data = obj(doc.data);
    data.title = [
      {
        type: "paragraph",
        text: `A${ZW}bc`,
        spans: [
          {
            type: "hyperlink",
            start: 2,
            end: 4,
            data: { link_type: "Web", url: "https://e.invalid/" },
          },
        ],
        direction: "ltr",
      },
    ];
    const image = obj(obj((data.slices as Obj[])[0]?.primary).image);
    image.alt = `Pic${ZW}`;
    const prepared = prepareDocuments(schema, REPO, [doc]);
    expect(prepared.issues).toEqual([]);
    const stored = JSON.parse(prepared.documents[0]?.data ?? "{}") as Obj;
    expect(prepared.documents[0]?.data).not.toMatch(HIDDEN);
    const title = (stored.title as Obj[])[0] as Obj;
    expect(title.text).toBe("Abc");
    expect((title.spans as Obj[])[0]).toMatchObject({ start: 1, end: 3, type: "hyperlink" });
    expect(prepared.assets[0]?.alt).toBe("Pic");
    expect(prepared.cleaned).toEqual([
      "documents/0/title/0/text",
      "documents/0/slices/0/primary/image/alt",
    ]);
  });
});

// H10: the whole import to a file database.
describe("H10: the import to a file database", () => {
  let dir: string;
  let db: Db | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "clean-"));
  });

  afterEach(async () => {
    db?.close();
    db = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  it("reports what it cleaned, and stores the clean data", async () => {
    db = openDb({ url: `file:${join(dir, "test.db")}` });
    await migrate(db, migrations);
    const doc = withExtra({ note: `n${ZW}` });
    obj(doc.data).title = [block(`T${ZW}`)];
    const result = await importDocuments({
      db,
      schema,
      repository: REPO,
      documents: [doc],
      fetcher: {
        async fetch() {
          throw new Error("no picture is expected");
        },
      },
      store: directoryStore(join(dir, "store")),
      now: () => new Date("2026-12-24T12:00:00.000Z"),
    });
    expect(result.cleaned).toEqual(["documents/0/title/0/text", "documents/0/extra/note"]);
    const rows = await db.kysely
      .selectFrom("revisions")
      .select("data")
      .where("reason", "=", "import")
      .execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.data).not.toMatch(HIDDEN);
    expect(rows[0]?.data).toContain("T");
  });
});

// H11: 2,000 made blocks, with a named seed. For each span the words it covered before, less the
// hidden characters, are the words it covers after; the validator takes the result.
describe("H11: 2,000 made blocks", () => {
  // mulberry32: a seeded generator, so a failure can be run again.
  function seeded(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it("keeps every span's words, and the result validates", () => {
    const random = seeded(20261230);
    const alphabet = [
      "a",
      "b",
      "é",
      " ",
      ZW,
      "\u200C",
      "\u2063",
      "\u2064",
      "\u034F",
      "\u{E0161}",
      "\u{1F44D}",
    ];
    const blocks: Obj[] = [];
    for (let n = 0; n < 2_000; n++) {
      const length = Math.floor(random() * 30);
      let text = "";
      for (let i = 0; i < length; i++) text += alphabet[Math.floor(random() * alphabet.length)];
      const spans: Obj[] = [];
      if (length > 0) {
        const count = Math.floor(random() * 4);
        for (let i = 0; i < count; i++) {
          // Never between the two halves of one character.
          const isHalf = (at: number) => /^[\uDC00-\uDFFF]/.test(text.slice(at));
          const from = Math.floor(random() * text.length);
          const start = isHalf(from) ? from - 1 : from;
          const to = start + 1 + Math.floor(random() * (text.length - start));
          const end = isHalf(to) ? to + 1 : to;
          spans.push(span(start, end));
        }
      }
      blocks.push(block(text, spans));
    }

    const cleaned: string[] = [];
    const out = withoutHidden(blocks, "documents/0/title", cleaned) as Obj[];
    expect(out).toHaveLength(blocks.length);
    blocks.forEach((before, index) => {
      const after = out[index] as Obj;
      const text = before.text as string;
      expect(after.text).toBe(strip(text));
      // A span that held only hidden characters is gone; the others keep their order.
      const kept = (before.spans as Obj[]).filter(
        (s) => strip(text.slice(s.start as number, s.end as number)) !== "",
      );
      const afterSpans = after.spans as Obj[];
      expect(afterSpans).toHaveLength(kept.length);
      kept.forEach((s, i) => {
        const words = strip(text.slice(s.start as number, s.end as number));
        const now = after.text as string;
        const moved = afterSpans[i] as Obj;
        expect(now.slice(moved.start as number, moved.end as number)).toBe(words);
        // The same words may stand elsewhere too: these are the ones.
        expect(moved.start).toBe(strip(text.slice(0, s.start as number)).length);
      });
    });

    const data = { ...obj(contact().data), title: out };
    expect(validateDocument(schema, { type: "page", data }).errors).toEqual([]);
  });
});
