import { describe, expect, test } from "vitest";
import { imageSignature } from "./sign.ts";
import { snapParams, WIDTHS } from "./params.ts";

const KEY = "test-image-key-0123456789abcdefghij";
const ID = "a_-1";

const sig = (rect = "", fpX = "", fpY = "", id = ID, key = KEY): string =>
  imageSignature(key, { id, rect, fpX, fpY });

const R_RECT = "0,49,1200,630";
const SIG_R = sig(R_RECT);
const SIG_F = sig("", "0.4", "0.25");
const SIG_RF = sig(R_RECT, "0.4", "0.25");
const R = `rect=${R_RECT}&sig=${SIG_R}`;
const F = `fp-x=0.4&fp-y=0.25&sig=${SIG_F}`;
const RF_CROP = `rect=${R_RECT}&fp-x=0.4&fp-y=0.25`;
const RF = `rect=${R_RECT}&fp-x=0.4&fp-y=0.25&sig=${SIG_RF}`;

const snap = (query: string) => snapParams(ID, new URLSearchParams(query), KEY);

describe("signatures (P0)", () => {
  test("the signatures of the fixtures are the ones the task names", () => {
    expect(imageSignature(KEY, { id: "Z4W9e5bqstJ99Z7B", rect: R_RECT, fpX: "", fpY: "" })).toBe(
      "cwkoqmBnOfkGyTlK5E6trc",
    );
    expect(imageSignature(KEY, { id: ID, rect: "", fpX: "0.4", fpY: "0.25" })).toBe(
      "xN-ugerrV0Kv05r9P1Jb0w",
    );
  });
});

describe("already snapped (P1)", () => {
  const snapped = [
    "",
    ...WIDTHS.map((width) => `width=${width}`),
    "width=640&q=60",
    "width=640&height=360",
    "height=360&width=640",
    "q=60&width=64&height=114",
    R,
    `${R}&width=640`,
    `${R}&width=640&height=336&q=60`,
    `${R}&width=640&height=640`,
    `${R}&q=60`,
    `rect=0%2C49%2C1200%2C630&sig=${SIG_R}&width=640`,
    F,
    `${F}&width=640`,
    RF,
    `width=640&${RF}`,
    "utm_source=x",
    "width=640&ixlib=js&__proto__=1&WIDTH=7&widths=3&rect%20=1",
  ];
  test.each(snapped)("%s is snapped", (query) => {
    expect(snap(query).snapped).toBe(true);
  });
});

describe("not snapped (P2)", () => {
  const rows: [string, string][] = [
    ["w=640", "width=640"],
    ["width=0640", "width=640"],
    ["width=640.4", "width=640"],
    ["width=640&width=640", "width=640"],
    ["w=100&width=640", "width=640"],
    ["fm=webp&width=640", "width=640"],
    ["width=1", "width=64"],
    ["width=0.2", "width=64"],
    ["width=641", "width=768"],
    ["width=640.5", "width=768"],
    ["w=641&utm_source=x", "width=768"],
    ["width=829", "width=1024"],
    ["width=3841", "width=3840"],
    ["width=999999999", "width=3840"],
    ["width=800&width=100", "width=828"],
    ["width=x&w=100", "width=128"],
    ["width=1000000000", ""],
    ["dpr=2", ""],
    ["auto=format,compress", ""],
    ["q=60", ""],
    ["height=600", ""],
    ["h=600&q=75", ""],
    ["width=320&dpr=2", "width=640"],
    ["width=320&dpr=1", "width=320"],
    ["width=320&dpr=1.5", "width=480"],
    ["width=320&dpr=0.5", "width=160"],
    ["width=320&dpr=x", "width=320"],
    ["width=128&dpr=5", "width=640"],
    ["width=128&dpr=9", "width=640"],
    ["fit=crop&width=640&height=360", "width=640&height=360"],
    ["fit=facearea&width=640&height=361", "width=640&height=360"],
    ["fit=max&width=640&height=360", "width=640"],
    ["fit=clip&width=640&height=360", "width=640"],
    ["width=640&q=75", "width=640"],
    ["width=640&q=100", "width=640"],
    ["width=640&q=68", "width=640"],
    ["width=640&q=67.5", "width=640"],
    ["width=640&q=0", "width=640"],
    ["width=640&q=high", "width=640"],
    ["width=640&q=67", "width=640&q=60"],
    ["width=640&q=1", "width=640&q=60"],
    ["width=640&q=60&q=75", "width=640&q=60"],
    ["w=800&h=450", "width=828&height=466"],
    ["w=800&h=600", "width=828&height=621"],
    ["w=400&h=300&dpr=2", "width=828&height=621"],
    ["w=1920&h=1080&fit=crop&auto=format", "width=1920&height=1080"],
    ["width=640&height=1", "width=640&height=360"],
    ["width=640&height=392", "width=640&height=360"],
    ["width=640&height=393", "width=640&height=427"],
    ["width=640&height=452", "width=640&height=427"],
    ["width=640&height=453", "width=640&height=480"],
    ["width=640&height=640.4", "width=640&height=640"],
    ["width=640&height=9999", "width=640&height=1138"],
    ["width=640&height=0", "width=640"],
    ["width=640&height=-5", "width=640"],
    [`${R}&width=600&height=315`, `rect=${R_RECT}&sig=${SIG_R}&width=640&height=336`],
    [`${R}&width=640&height=337`, `rect=${R_RECT}&sig=${SIG_R}&width=640&height=336`],
    [`${R}&w=100`, `rect=${R_RECT}&sig=${SIG_R}&width=128`],
    [`${R}&dpr=2`, `rect=${R_RECT}&sig=${SIG_R}`],
    [`${R}&height=5`, `rect=${R_RECT}&sig=${SIG_R}`],
    [`${F}&w=640&h=360`, `fp-x=0.4&fp-y=0.25&sig=${SIG_F}&width=640&height=360`],
    [`${F}&q=60`, `fp-x=0.4&fp-y=0.25&sig=${SIG_F}`],
    [`${RF}&w=1`, `rect=${R_RECT}&fp-x=0.4&fp-y=0.25&sig=${SIG_RF}&width=64`],
  ];
  test.each(rows)("%s gives %s", (asked, query) => {
    const result = snap(asked);
    expect(result.snapped).toBe(false);
    expect(result.query).toBe(query);
  });

  test.each([
    "-640",
    "+640",
    "640 ",
    "640px",
    "1e3",
    "0x280",
    "\u0666\u0664\u0660",
    "NaN",
    "Infinity",
    "",
    "0",
    "0.0",
    "6,40",
    "640\n",
    "640.",
    ".5",
  ])("width %j is no width", (value) => {
    const result = snap(`width=${encodeURIComponent(value)}`);
    expect(result.picture).toBeUndefined();
    expect(result.query).toBe("");
  });

  test("every whole width from 1 to 4000 goes to the first step that holds it", () => {
    for (let width = 1; width <= 4000; width++) {
      const step = WIDTHS.find((candidate) => candidate >= width) ?? 3840;
      expect(snap(`width=${width}`).query).toBe(`width=${step}`);
    }
  });
});

describe("what is honoured (P3)", () => {
  test("the picture for the empty query and for F is undefined", () => {
    expect(snap("").picture).toBeUndefined();
    expect(snap(F).picture).toBeUndefined();
  });

  test("the picture for width=640 is whole", () => {
    expect(snap("width=640").picture).toStrictEqual({
      width: 640,
      height: undefined,
      quality: 75,
      rect: undefined,
      focal: undefined,
    });
  });

  test("the picture for R is whole, at 3840", () => {
    expect(snap(R).picture).toStrictEqual({
      width: 3840,
      height: undefined,
      quality: 75,
      rect: { x: 0, y: 49, width: 1200, height: 630 },
      focal: undefined,
    });
  });

  test("the picture for R with a width, height and q=60 is whole", () => {
    expect(snap(`${R}&width=640&height=336&q=60`).picture).toStrictEqual({
      width: 640,
      height: 336,
      quality: 60,
      rect: { x: 0, y: 49, width: 1200, height: 630 },
      focal: undefined,
    });
  });

  test("the picture for a focal point with a width is whole", () => {
    expect(snap(`${F}&width=640`).picture).toStrictEqual({
      width: 640,
      height: undefined,
      quality: 75,
      rect: undefined,
      focal: { x: 0.4, y: 0.25 },
    });
  });

  const dropped: [string, string][] = [
    ["no sig", `rect=${R_RECT}`],
    ["an empty sig", `rect=${R_RECT}&sig=`],
    ["a rect of 0,50,1200,630", `rect=0,50,1200,630&sig=${SIG_R}`],
    ["a rect of 0,49,1200,630.0", `rect=0,49,1200,630.0&sig=${SIG_R}`],
    ["a space after rect", `rect%20=${R_RECT}&sig=${SIG_R}`],
    [
      "a sig in lower case, cut by one, with an A",
      `rect=${R_RECT}&sig=${SIG_R.toLowerCase().slice(0, 21)}A`,
    ],
    ["é 22 times as a sig", `rect=${R_RECT}&sig=${"é".repeat(22)}`],
    ["é 11 times as a sig", `rect=${R_RECT}&sig=${"é".repeat(11)}`],
    ["fp-x and fp-y added", `rect=${R_RECT}&fp-x=0.4&fp-y=0.25&sig=${SIG_R}`],
    ["rect twice, the same", `rect=${R_RECT}&rect=${R_RECT}&sig=${SIG_R}`],
    ["rect twice, the good one first", `rect=${R_RECT}&rect=1,1,1,1&sig=${SIG_R}`],
    ["rect twice, the good one last", `rect=1,1,1,1&rect=${R_RECT}&sig=${SIG_R}`],
    ["sig twice", `rect=${R_RECT}&sig=${SIG_R}&sig=${SIG_R}`],
    ["F with a rect added", `${F}&rect=${R_RECT}`],
    ["F with fp-x twice", `fp-x=0.4&fp-x=0.4&fp-y=0.25&sig=${SIG_F}`],
    ["F with fp-y twice", `fp-x=0.4&fp-y=0.25&fp-y=0.25&sig=${SIG_F}`],
    ["R signed for asset b", `rect=${R_RECT}&sig=${sig(R_RECT, "", "", "b")}`],
    [
      "R signed with another key",
      `rect=${R_RECT}&sig=${sig(R_RECT, "", "", ID, "another-key-0123456789abcdefghijklmn")}`,
    ],
  ];
  test.each(dropped)("%s is not honoured", (_label, input) => {
    const alone = snap(input);
    expect(alone.query).toBe("");
    expect(alone.picture).toBeUndefined();
    expect(alone.snapped).toBe(false);
    const withWidth = snap(`${input}&width=640`);
    expect(withWidth.query).toBe("width=640");
    expect(withWidth.snapped).toBe(false);
  });

  const rightlySigned: [string, string][] = [
    ["nothing at all", `sig=${sig()}`],
    ["fp-x alone", `fp-x=0.4&sig=${sig("", "0.4", "")}`],
    ["fp-y alone", `fp-y=0.25&sig=${sig("", "", "0.25")}`],
    ["fp-x 1.1", `fp-x=1.1&fp-y=0.25&sig=${sig("", "1.1", "0.25")}`],
    ["fp-y 1.1", `fp-x=0.4&fp-y=1.1&sig=${sig("", "0.4", "1.1")}`],
    ["rect 1,2,0,4", `rect=1,2,0,4&sig=${sig("1,2,0,4")}`],
    ["rect 1,2,3,00", `rect=1,2,3,00&sig=${sig("1,2,3,00")}`],
    ["rect 1,2,3", `rect=1,2,3&sig=${sig("1,2,3")}`],
    ["rect 1,2,3,4,5", `rect=1,2,3,4,5&sig=${sig("1,2,3,4,5")}`],
    ["rect 100000,2,3,4", `rect=100000,2,3,4&sig=${sig("100000,2,3,4")}`],
    ["rect -1,2,3,4", `rect=-1,2,3,4&sig=${sig("-1,2,3,4")}`],
    ["rect NaN", `rect=NaN&sig=${sig("NaN")}`],
    [
      "rect 1,2,3,4 with focal 2 and 2",
      `rect=1,2,3,4&fp-x=2&fp-y=2&sig=${sig("1,2,3,4", "2", "2")}`,
    ],
  ];
  test.each(rightlySigned)("%s is rightly signed and still not honoured", (_label, input) => {
    const alone = snap(input);
    expect(alone.query).toBe("");
    expect(alone.picture).toBeUndefined();
    expect(alone.snapped).toBe(false);
    const withWidth = snap(`${input}&width=640`);
    expect(withWidth.query).toBe("width=640");
    expect(withWidth.snapped).toBe(false);
  });
});

describe("snapping is final (P4)", () => {
  test("20,000 random queries snap to a result that snaps to itself", () => {
    let seed = 20_241_224;
    const random = (): number => {
      seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
      return seed / 0x1_0000_0000;
    };
    const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)] as T;
    const names = [
      "width",
      "height",
      "w",
      "h",
      "rect",
      "fit",
      "q",
      "dpr",
      "auto",
      "fm",
      "fp-x",
      "fp-y",
      "sig",
      "utm_source",
      "x",
    ];
    const values = [
      "640",
      "64",
      "0",
      "-1",
      "1.5",
      "640.4",
      "9999999999",
      "abc",
      "60",
      "75",
      "67.5",
      "0.4",
      "1.1",
      "1,2,3,4",
      "0,49,1200,630",
      "max",
      "clip",
      "crop",
      "",
      "2",
      "5",
      "0.25",
      "1.0",
      SIG_R,
      SIG_F,
      SIG_RF,
      "bad",
    ];
    const bases = ["", R, F, RF];
    for (let index = 0; index < 20_000; index++) {
      const parts: string[] = [];
      const count = Math.floor(random() * 7);
      for (let part = 0; part < count; part++) {
        parts.push(`${pick(names)}=${encodeURIComponent(pick(values))}`);
      }
      const base = pick(bases);
      const query = [base, ...parts].filter((piece) => piece !== "").join("&");
      const first = snap(query);
      const second = snap(first.query);
      expect(second.query).toBe(first.query);
      expect(second.snapped).toBe(true);
    }
  }, 60_000);

  test("the unsigned addresses give exactly 210 different queries (15 by 7 by 2)", () => {
    const seen = new Set<string>();
    for (let width = 1; width <= 4200; width++) {
      seen.add(snap(`width=${width}`).query);
      seen.add(snap(`width=${width}&q=60`).query);
      // 25 heights a width, spread by an eighth of an octave so that every shape is reached.
      for (let step = 0; step < 25; step++) {
        const height = Math.max(1, Math.round(width * 2 ** ((step - 12) / 8)));
        seen.add(snap(`width=${width}&height=${height}`).query);
        seen.add(snap(`width=${width}&height=${height}&q=60`).query);
        const forged = `width=${width}&height=${height}&rect=${R_RECT}&sig=AAAAAAAAAAAAAAAAAAAAAA`;
        seen.add(snap(forged).query);
      }
    }
    expect(seen.size).toBe(210);
  }, 120_000);
});

describe("crops snap to their own shape (P5)", () => {
  const rects = ["0,0,1,99999", "0,0,99999,1", "3,4,5,7", "0,0,1601,901", "0,0,16,9"];
  for (const rect of rects) {
    test(`the shape of ${rect} snaps to itself at all fifteen widths`, () => {
      const [, , rw = 1, rh = 1] = rect.split(",").map(Number);
      const signature = sig(rect);
      for (const width of WIDTHS) {
        const height = Math.max(1, Math.round((width * rh) / rw));
        const result = snap(`rect=${rect}&sig=${signature}&width=${width}&height=${height}`);
        expect(result.snapped).toBe(true);
        expect(result.picture?.height).toBe(height);
      }
    });
  }
});

describe("Prismic's helpers (P6)", () => {
  test("the helpers' addresses keep the crop and are snapped", async () => {
    const { asImageSrc, asImagePixelDensitySrcSet, asImageWidthSrcSet } =
      await import("@prismicio/client");
    const image = {
      url: `https://example.com/cms/media/${ID}/a.jpg?rect=${R_RECT}&fp-x=0.4&fp-y=0.25&sig=${SIG_RF}`,
      dimensions: { width: 1200, height: 728 },
      alt: null,
      copyright: null,
      id: "x",
      edit: { x: 0, y: 0, zoom: 1, background: "" },
    } as unknown as Parameters<typeof asImageSrc>[0];
    const widths = [64, 480, 640, 828, 1200, 2048, 3840];
    const srcset = asImageWidthSrcSet(image, { widths })?.srcset;
    const candidates = (srcset ?? "").split(", ").map((entry) => entry.split(" ")[0] ?? "");
    expect(candidates).toHaveLength(widths.length);
    for (const candidate of candidates) {
      expect(candidate).toContain("rect=0%2C49%2C1200%2C630");
      const url = new URL(candidate);
      const result = snapParams(ID, url.searchParams, KEY);
      expect(result.snapped).toBe(true);
      expect(result.query).toContain(`rect=${R_RECT}`);
    }
    const src = asImageSrc(image) ?? "";
    expect(snapParams(ID, new URL(src).searchParams, KEY).snapped).toBe(true);
    const small = asImageSrc(image, { w: 100 }) ?? "";
    expect(snapParams(ID, new URL(small).searchParams, KEY).query).toBe(
      `${RF_CROP}&sig=${SIG_RF}&width=128`,
    );
    const density = asImagePixelDensitySrcSet(image, { density: 2, w: 320 })?.srcset;
    const twoX = (density ?? "").split(", ").find((entry) => entry.endsWith(" 2x")) ?? "";
    const twoXUrl = twoX.split(" ")[0] ?? "";
    expect(snapParams(ID, new URL(twoXUrl).searchParams, KEY).query).toBe(
      `${RF_CROP}&sig=${SIG_RF}&width=640`,
    );
  });
});
