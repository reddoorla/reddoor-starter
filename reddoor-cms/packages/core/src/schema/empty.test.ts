import { describe, expect, test } from "vitest";
import { emptyValue, loadSchema } from "./index.ts";

describe("emptyValue (test 3)", () => {
  test("null for the scalar types", () => {
    for (const type of ["Text", "Color", "Number", "Date", "Timestamp", "UID"] as const) {
      expect(emptyValue({ type }), type).toBeNull();
    }
    expect(emptyValue({ type: "Select", config: { options: ["a", "b"] } })).toBeNull();
  });

  test("Boolean is false unless config.default_value is a boolean", () => {
    expect(emptyValue({ type: "Boolean" })).toBe(false);
    expect(emptyValue({ type: "Boolean", config: { default_value: true } })).toBe(true);
    expect(emptyValue({ type: "Boolean", config: { default_value: false } })).toBe(false);
    // A non-boolean default is ignored: read through loadSchema, which keeps only a boolean.
    const schema = loadSchema({
      customTypes: [
        {
          id: "flags",
          json: { Main: { on: { type: "Boolean", config: { default_value: "yes" } } } },
        },
      ],
      slices: [],
    });
    const on = schema.types.flags?.fields.on;
    expect(on).toBeDefined();
    expect(on && emptyValue(on)).toBe(false);
  });

  test("[] for StructuredText, Group and Slices", () => {
    expect(emptyValue({ type: "StructuredText" })).toEqual([]);
    expect(emptyValue({ type: "Group", config: { fields: {} } })).toEqual([]);
    expect(emptyValue({ type: "Slices", config: { choices: [] } })).toEqual([]);
  });

  test("{} for Image", () => {
    expect(emptyValue({ type: "Image" })).toEqual({});
  });

  test('Link is { link_type: "Any" } with neither an id nor a url key', () => {
    const value = emptyValue({ type: "Link" });
    expect(value).toEqual({ link_type: "Any" });
    expect(value).not.toHaveProperty("id");
    expect(value).not.toHaveProperty("url");
    expect(Object.keys(value as object)).toEqual(["link_type"]);
  });

  test("each call returns a fresh object", () => {
    expect(emptyValue({ type: "Link" })).not.toBe(emptyValue({ type: "Link" }));
    expect(emptyValue({ type: "Image" })).not.toBe(emptyValue({ type: "Image" }));
  });
});
