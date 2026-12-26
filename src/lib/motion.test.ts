import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DISSOLVE } from "./motion";

const CSS = readFileSync("src/app.css", "utf8");

/** A `--motion-*` token's length in ms. */
const token = (name: string) => {
  const ms = new RegExp(`^\\s*${name}: (\\d+)ms;$`, "m").exec(CSS)?.[1];
  expect(ms, `${name} is not in app.css in whole ms`).toBeDefined();
  return Number(ms);
};

/** One of `stagger-in`'s times, in ms, for line `i` of `n`. */
const staggerIn = (property: string, n: number, i: number) => {
  const rule = CSS.slice(CSS.indexOf("@utility stagger-in {"));
  const calc = new RegExp(`${property}: calc\\(([^;]+)\\);`).exec(rule)![1]!;
  const sum = calc
    .replace("var(--n)", String(n))
    .replace("var(--i)", String(i))
    .replace(/var\((--motion-[\w-]+)\)/g, (_, name: string) => String(token(name)));
  expect(sum, "only numbers and arithmetic are left").toMatch(/^[\d\s()*+-]+$/);
  return Number(new Function(`return (${sum})`)());
};

describe("motion", () => {
  // A cross-fade that ends before or after the clock's hand-over is the defect
  // this stops. The length itself is free to change, in both places.
  it("DISSOLVE and --motion-dissolve are the same length", () => {
    expect(token("--motion-dissolve")).toBe(DISSOLVE);
  });

  it("stagger-in lands the last line on the dissolve, however many lines there are", () => {
    for (const n of [1, 2, 4, 6])
      expect(
        staggerIn("transition-delay", n, n - 1) + staggerIn("transition-duration", n, n - 1),
        `${n} lines`,
      ).toBe(DISSOLVE);
  });
});
