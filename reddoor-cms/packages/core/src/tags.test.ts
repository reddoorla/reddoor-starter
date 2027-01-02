// Tests A of docs/tasks/22-tags.md: the signs, and which text gets a tag. The signs are written out
// here by hand: a test that made them with `encode` would agree with any encoder.
import { describe, expect, it, test } from "vitest";
import { tagText } from "./client/tagging.ts";
import { HIDDEN_CHARACTER } from "./schema/validate.ts";
import { encode, pathsIn, strip } from "./tags.ts";

const E = "\u034f";
/** "a/0" in signs, and its tag. */
const SIGNS = "\u{e0161}\u{e012f}\u{e0130}";
const TAG = `${E}${SIGNS}${E}`;

describe("A1 the signs", () => {
  it("are the path's letters with 0xE0100 added, between two U+034F", () => {
    expect(encode("a/0")).toBe(TAG);
    expect(encode(" ~")).toBe(`${E}\u{e0120}\u{e017e}${E}`);
  });
  it("give each letter of a path back", () => {
    const letters = Array.from({ length: 0x7f - 0x20 }, (_, n) => String.fromCharCode(0x20 + n));
    expect(pathsIn(encode(letters.join("")))).toStrictEqual([letters.join("")]);
  });
  it.each(["", "é", "a/é", "a\n", "a\u007f", "a\u001f", "\u{1f44d}", "\ud800"])(
    "a path that cannot be written has none: %j",
    (path) => {
      expect(encode(path)).toBe("");
      expect(tagText("Words", path)).toBe("Words");
    },
  );
  it("no tag can be saved: the validator refuses each of its signs, alone", () => {
    const all = Array.from({ length: 0x7f - 0x20 }, (_, n) => String.fromCharCode(0x20 + n));
    for (const sign of encode(all.join(""))) {
      expect(HIDDEN_CHARACTER.test(sign), sign.codePointAt(0)?.toString(16)).toBe(true);
    }
  });
});

describe("A2 strip gives back exactly the text that was tagged", () => {
  it.each([
    ["a space at the end", "Words "],
    ["two lines at the end", "Words\n  \n"],
    ["a space that does not break", "Words\u00a0"],
    ["white space at the start", "\n Words"],
    ["an emoji with its selector", "Heart \u2764\ufe0f"],
    ["a skin colour", "Thumb \u{1f44d}\u{1f3fd}"],
    ["a family", "Family \u{1f468}\u200d\u{1f469}\u200d\u{1f467}"],
    ["a flag of a state", "Texas \u{1f3f4}\u{e0075}\u{e0073}\u{e0074}\u{e0078}\u{e007f}"],
    ["a keycap", "Key 1\ufe0f\u20e3"],
    ["a mark put on a letter", "Cafe\u0301"],
    ["a rare form of a letter", "\u845b\u{e0100}"],
    ["half an emoji", "Half \ud83d"],
    ["half a sign", "Half \udb40"],
  ])("%s", (_, text) => {
    const tagged = tagText(text, "a/0");
    expect(tagged).not.toBe(text);
    expect(strip(tagged)).toBe(text);
    expect(pathsIn(tagged)).toStrictEqual(["a/0"]);
  });
  it.each([
    ["one with its end cut off", `Words${E}${SIGNS}`],
    ["one with its start cut off", `Words${SIGNS}${E}`],
    ["one cut in two by a letter", `Words${E}${SIGNS}x${SIGNS}${E}`],
    ["one end alone", `Words${E}`],
    ["two ends", `Words${E}${E}`],
    ["half a sign inside", `Words${E}\udb40${E}`],
    ["a sign above the last", `Words${E}\u{e017f}${E}`],
    ["a sign below the first", `Words${E}\u{e011f}${E}`],
  ])("a broken tag stays, and gets no whole one beside it: %s", (_, text) => {
    expect(strip(text)).toBe(text);
    expect(pathsIn(text)).toStrictEqual([]);
    expect(tagText(text, "a/0")).toBe(text);
  });
  it("20,000 made texts, with a named seed", () => {
    // mulberry32, so a failure can be run again.
    let state = 22;
    const random = (below: number) => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), state | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
    };
    const pieces = [
      ...["a", "Word", "é", "e\u0301", " ", "\n", "\u00a0", "\u3000", "\ufeff", "1", "/", "<"],
      ...["\u2764\ufe0f", "\u{1f468}\u200d\u{1f469}", "\u{1f1fa}\u{1f1f8}", "\u05e9\u05b8"],
      ...[E, "\u{e0161}", "\udb40", "\udd61", "\u{e0100}", "\u{e007f}", "\u200b"],
    ];
    let tagged = 0;
    for (let n = 0; n < 20_000; n++) {
      const parts = Array.from({ length: random(8) }, () => pieces[random(pieces.length)] ?? "");
      const text = parts.join("");
      const out = tagText(text, "a/0");
      // The one text that strip changes holds a whole tag, and no page can: it gets no second one.
      if (/\u034f\u{e0161}+\u034f/u.test(text)) {
        expect(out).toBe(text);
        continue;
      }
      expect(strip(out), JSON.stringify(text)).toBe(text);
      if (out !== text) tagged += 1;
    }
    expect(tagged).toBeGreaterThan(5_000);
  });
});

test("A3 the tag stands before the white space at the end", () => {
  expect(tagText("Two words \n", "a/0")).toBe(`Two words${TAG} \n`);
  expect(tagText(" Word\u00a0", "a/0")).toBe(` Word${TAG}\u00a0`);
});

test("A4 a title made of two fields has two paths, and loses both", () => {
  const title = `${tagText("Contact", "a/0")} | ${tagText("Our site", "b/title")}`;
  expect(pathsIn(title)).toStrictEqual(["a/0", "b/title"]);
  expect(strip(title)).toBe("Contact | Our site");
  expect(strip(TAG + TAG)).toBe("");
});

describe("A5 what gets no tag by its looks", () => {
  it.each([
    ...["", " ", "\n\t", "\u00a0"],
    // Numbers, prices, dates and phone numbers.
    ...["0", "42", "1,200", "-3.5", "98%", "$40", "24/7", "2026-01-02", "+1 (830) 555-0100"],
    ...["24px", "1.5rem", "3D", "10k", "76979871", " 76979871 ", "\u0664\u0662", "--", "\u2605"],
    // Addresses.
    ...[
      "https://example.com/a?b=c",
      "HTTP://X.Y",
      "mailto:a@b.co",
      "tel:+18305550100",
      "/",
      "/a-b",
    ],
    ...["#Contact", "?q=X", "Ann@example.com", "www.Example.com", "Example.com/Path", "Logo.SVG"],
    ...["//cdn.x/Y", "javascript:alert(1)", "data:image/png;base64,AAAA"],
    // Colours.
    ...["#fff", "#EA7724", "rgb(1, 2, 3)", "RGBA(1 2 3 / 50%)", "hsl(1 2% 3%)", "oklch(1 2 3)"],
    ...["var(--color-dark)", "white"],
    ...["hwb(1 2% 3%)", "lab(1% 2 3)", "lch(1% 2 3)", "color(srgb 1 0 0)", "rgb(1,\n 2, 3)"],
    // Numbers with a unit.
    ...["-1.5rem", "+2.5vmin"],
    // Addresses, with what follows the host.
    ...[
      "svn+ssh://X",
      "svn+ssh:X",
      "Example.com?q=X",
      "Example.com:8080",
      "Example.com#Top",
      "Example.co",
    ],
    // An id of ten, and HTML that begins with no letter.
    ...["Abcdefgh1X", "</p>Some words", "<!-- --><p>Some words</p>"],
    // Options, classes, anchors and ids.
    ...[
      "left",
      "request-info",
      " left ",
      "\n#Contact",
      "text_float",
      "Text_Float",
      "s1",
      "dQw4w9WgXcQ",
      "a",
    ],
    ...["6f1a2b3c-4D5E-6f70-8a9b-0c1d2e3f4a5b"],
    // Addresses with white space in them, moments, and a video's id with no digit.
    ...["tel:+1 (830) 555-0100", "mailto:a@b.co?subject=Hello there"],
    ...["https://x.co/Price List.pdf", "/files/Price List.pdf"],
    ...["sms:+1 830 555 0100", "FTP://x.co/Price List.pdf", "svn+ssh://x.co/Price List"],
    ...["/2026/Price List.pdf", "//cdn.x.co/Price List.pdf", "../files/Price List.pdf"],
    ...["/~ann/Our Page", "/.hidden dir/a b", "/%20 sale", "/-x y", "/_a b"],
    ...["/événements/Été 2026.pdf", "data:image/png base64 AAAA", "geo:48.2 16.3 Vienna"],
    ...['{ "lat": 30.1, "lng": -97.7 }', '{\n  "lat": 30.1\n}'],
    ...["/24 hours", "./a b", '{"a": 1}', '{"a": "b c"}', "{}", '[1, "a"]', "[-1, x y]"],
    ...['[\n  "a b",\n  1\n]', "s3://bucket/Price List.pdf", "/日本語/価格 表.pdf"],
    ...["[{a b}]", "[] a b]", '[ "a b" ]', '["a" and more]', "[[a b]]", "{} {a b}"],
    ...["2027-01-01 10:00:00Z", "2027-01-01T10:00:00.000-06:00", "2027-01-01t10:00 +00:00"],
    ...["aBcDeFgHi-k", "ABcDEFGHI-K"],
    ...["2027-01-01T10:00:00Z", "2027-01-01T10:00:00+0000", "2027-01-01T10:00", "aBcDeFgHiJk"],
    // HTML that a component may draw as it is.
    ...["<p>Some words</p>", '<iframe src="x"></iframe>'],
  ])("%j", (text) => {
    expect(tagText(text, "a/0")).toBe(text);
  });
});

describe("A6 what is words", () => {
  it.each([
    ...["A", "Contact", "AED Programs", "GRANTS & COMMUNITY", "Our Story", "and some more"],
    ...[
      "1 year",
      "24 hours a day",
      "#1 in Texas",
      "McDonalds",
      "Tel: 830 555 0100",
      "10:30am",
      "Open 24/7",
      "Since 1998",
      "No. 1",
      "COVID-19",
      "E-mail",
    ],
    ...["Write to ann@example.com", "See https://example.com", "Hours:", "Note: bring this"],
    ...["AEDs, CPR/First aid", "Café", "café", "日本語", "مرحبا", "x < y", "O'Brien", "Ph.D."],
    ...["/ per month", "left or right", "Our colour is rgb(1, 2, 3)", "Certification(s)", "😀 yes"],
    ...["PlayStations", "JavaScript", "Smith-Jones", "CERTIFICATE", "2027-01-01T10:00 Doors open"],
    // What cannot be told from words keeps its tag (rule 6); a bracket is JSON only up to its end.
    ...[
      "[Your name here]",
      "[1] Note",
      '{"a" note',
      "{Name}",
      "calc(100% - 2rem)",
      "mt-4 text-center",
    ],
    ...["USD", "en-US"],
    ...["/(per month)", "/½ price", "...//x y", "Mon:/Tue: closed", "[2027]\nDoors open"],
    ...["Abcdefgh1", "12Weeks", ".Hidden", "Color(s) we stock", "Note:\u00a0bring"],
  ])("%j", (text) => {
    expect(tagText(text, "a/0")).toBe(text + TAG);
  });
});

test("A7 a text of a megabyte takes no long time, whatever it is made of", () => {
  const long = (piece: string) => piece.repeat(Math.ceil(1_000_000 / piece.length));
  const texts = [
    "a",
    " ",
    "@",
    "a@",
    ".",
    "a.bb/",
    "a.bb!",
    "/",
    "a:",
    "1",
    "_",
    "-",
    "rgb(",
    "(",
    "tel:",
    "/a",
    "https://",
    "2027-01-01T",
    "aBcDeFgHiJk",
    "Ab",
    "./",
    "../",
    "//",
    "data:",
    "geo:",
    "/é",
    '{"',
    "{}",
    "[1",
    '[ "',
  ];
  const from = performance.now();
  for (const piece of [...texts, E, "\u{e0161}", TAG, "\udb40"]) {
    for (const text of [long(piece), `${long(piece)}!`, `X ${long(piece)}`, `rgb(${long(piece)}`]) {
      strip(tagText(text, "a/0"));
      pathsIn(text);
    }
  }
  expect(performance.now() - from).toBeLessThan(10_000);
});
