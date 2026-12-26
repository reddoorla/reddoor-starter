import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DISSOLVE } from "./motion";

const CSS = readFileSync("src/app.css", "utf8");

describe("motion", () => {
  // A cross-fade that ends before or after the clock's hand-over is the defect
  // this stops. The length itself is free to change, in both places.
  it("DISSOLVE and --motion-dissolve are the same length", () => {
    const [, length, unit] = /^\s*--motion-dissolve: ([\d.]+)(m?s);$/m.exec(CSS) ?? [];
    expect(Number(length) * (unit === "s" ? 1000 : 1)).toBe(DISSOLVE);
  });
});
