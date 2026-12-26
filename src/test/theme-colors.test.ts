import { describe, expect, it } from "vitest";
import {
  contrast,
  groundsOf,
  inkOf as ink,
  over,
  ownColor,
  tailwindCss,
  themeColors,
  THEME,
  toHex,
  worstOn,
} from "./theme-colors";

/** The one ground of an element with no gradient under it, and its text on it. */
const groundOf = (el: Element) => groundsOf(el)[0];
const inkOf = (el: Element) => over(ink(el), groundOf(el));

/** The innermost element of nested divs, one per class list. */
function nested(...classLists: string[]): Element {
  let at: Element = document.createElement("div");
  classLists.forEach((cls, i) => {
    const el = document.createElement("div");
    el.className = cls;
    if (i) at.append(el);
    at = el;
  });
  return at;
}

describe("toHex", () => {
  // Read from Chromium: each value filled a canvas and its pixel was read
  // back. The last row is outside sRGB, so it holds the per-channel clip.
  it.each([
    ["oklch(21% 0.034 264.665)", "#101828"],
    ["oklch(62.3% 0.214 259.815)", "#2b7fff"],
    ["oklch(72.3% 0.219 149.579)", "#00c950"],
    ["oklch(63.7% 0.237 25.331)", "#fb2c36"],
    ["oklch(57.7% 0.245 27.325)", "#e7000b"],
    ["oklch(80% 0.05 250)", "#a6c1dd"],
    ["oklch(70% 0.35 145)", "#00cd00"],
  ])("%s is what the browser paints", (value, painted) => {
    expect(toHex(value)).toBe(painted);
  });

  it("reads hex, white and black", () => {
    expect([toHex("#333"), toHex("#0A1F44"), toHex("white"), toHex("black")]).toEqual([
      "#333333",
      "#0a1f44",
      "#ffffff",
      "#000000",
    ]);
  });

  it.each([
    "oklch(20.5% 0 none)",
    "oklch(21% 0.034 264.665 / 50%)",
    "oklch(2.1.0% 0.03 264)",
    "var(--x)",
    "#11223344",
  ])("refuses %s", (value) => expect(toHex(value)).toBeUndefined());
});

describe("themeColors", () => {
  it("lets a later sheet win, and `--color-*: initial` clear the palette", () => {
    const base = themeColors("@theme default {\n  --color-a: #111;\n  --color-b: #222;\n}");
    expect(themeColors("@theme {\n  --color-b: #333;\n}", base)).toEqual({ a: "#111", b: "#333" });
    expect(themeColors("@theme {\n  --color-*: initial;\n  --color-c: red;\n}", base)).toEqual({
      c: "red",
    });
  });

  it("reads Tailwind's palette", () => {
    expect(themeColors(tailwindCss)).toHaveProperty("slate-900");
  });
});

describe("what an element is painted in", () => {
  it("is its own colour, or the nearest ancestor's", () => {
    expect(groundOf(nested("bg-black", "p-4")).hex).toBe("#000000");
    expect(inkOf(nested("bg-black text-white", "p-4")).hex).toBe("#ffffff");
    expect(groundOf(nested("bg-black", "bg-cover bg-white")).hex).toBe("#ffffff");
    expect(groundOf(nested("bg-black", "bg-transparent")).hex).toBe("#000000");
    expect(inkOf(nested("text-white", "text-sm text-[14px]")).hex).toBe("#ffffff");
  });

  it("is the body's when nothing on the way up is painted", () => {
    expect(groundOf(nested("p-4")).hex).toBe(toHex(THEME.background));
    expect(contrast(inkOf(nested("p-4")).hex!, "#ffffff")).toBeGreaterThan(4.5);
  });

  it("reads a palette name, a hyphenated token and an arbitrary value", () => {
    expect(groundOf(nested("bg-neutral-900")).hex).toBe(toHex(THEME["neutral-900"]));
    expect(groundOf(nested("bg-[#0b1d3a]")).hex).toBe("#0b1d3a");
    expect(inkOf(nested("text-[oklch(62.3%_0.214_259.815)]")).hex).toBe("#2b7fff");
  });

  it("composites an opacity modifier over what is behind it", () => {
    expect(groundOf(nested("bg-white", "bg-black/50")).hex).toBe("#808080");
    expect(inkOf(nested("bg-black", "text-white/50")).hex).toBe("#808080");
  });

  it("is unmeasured, never the ancestor's, when its own value cannot be read", () => {
    for (const cls of [
      "bg-[rgb(1_2_3)]",
      "bg-[rebeccapurple]",
      "bg-(--x)",
      "bg-black/[var(--o)]",
    ]) {
      expect(groundOf(nested("bg-white", cls))).toEqual({ label: cls, hex: undefined, alpha: 1 });
    }
  });

  // Each compiled with Tailwind 4: all four paint, and the first version of
  // this reader answered every one with the ancestor's colour.
  it.each(["text-(--color-dark)", "text-(color:--color-dark)", "text-[color:var(--color-dark)]"])(
    "reads %s as the theme's colour",
    (cls) => expect(inkOf(nested("text-white", cls)).hex).toBe(toHex(THEME.dark)),
  );
  it("reads a CSS colour keyword", () => {
    expect(inkOf(nested("text-white", "text-[black]")).hex).toBe("#000000");
  });

  it("is unmeasured when two resting colours are on one element", () => {
    expect(groundOf(nested("bg-black bg-white")).hex).toBeUndefined();
  });

  it.each([
    "bg-[length:200px]",
    "bg-[url(/a.png)]",
    "bg-[center_top]",
    "bg-(image:--x)",
    "bg-[50%]",
  ])("passes over %s, which is not a colour", (cls) =>
    expect(groundOf(nested("bg-black", cls)).hex).toBe("#000000"),
  );

  it("gives every stop of a gradient, and holds a pair to the worst of them", () => {
    const hex = (cls: string) => groundsOf(nested("bg-white", cls)).map((g) => g.hex);
    expect(hex("bg-linear-to-b from-black to-[#333]")).toEqual(["#000000", "#333333"]);
    // A stop with no class is transparent, and an element's own colour is under both.
    for (const cls of ["from-black", "from-black to-transparent!", "from-black md:to-black"]) {
      expect(hex(`!bg-linear-to-b ${cls}`), cls).toEqual(["#000000", "#ffffff"]);
    }
    expect(hex("bg-linear-to-b from-black via-transparent to-black")).toEqual([
      "#000000",
      "#ffffff",
      "#000000",
    ]);
    expect(hex("bg-black bg-linear-to-b from-white/50 to-transparent")).toEqual([
      "#808080",
      "#000000",
    ]);
    for (const cls of [
      "bg-[linear-gradient(#000,#fff)]",
      "bg-[image:linear-gradient(#000,#fff)]",
    ]) {
      expect(hex(cls), cls).toEqual([undefined]);
    }
    expect(hex("-bg-linear-45")).toEqual([undefined]);
    expect(hex("bg-linear-to-b from-current to-black")).toEqual([undefined, "#000000"]);
    const grounds = groundsOf(nested("bg-linear-to-b from-black to-white"));
    expect(worstOn({ label: "white", hex: "#ffffff" }, grounds).ratio).toBe(1);
    expect(worstOn({ label: "white", hex: undefined }, grounds).ratio).toBe(0);
    // 4.5:1 on both ends, and the same colour as the ground part-way.
    expect(worstOn({ label: "grey", hex: "#767676" }, grounds).ratio).toBe(1);
  });

  it("reads a bracketed opacity, and leaves bg-current unmeasured", () => {
    for (const cls of ["bg-black/[0.5]", "bg-black/[50%]"]) {
      expect(groundOf(nested("bg-white", cls)).hex).toBe("#808080");
    }
    expect(groundOf(nested("bg-white", "bg-current")).hex).toBeUndefined();
  });

  it("does not take a variant's colour for the resting one", () => {
    expect(ownColor(nested("hover:bg-black"), "bg")).toBeUndefined();
  });
});
