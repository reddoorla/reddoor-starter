import { describe, expect, test } from "vitest";
import { loadSchema, SchemaError } from "./index.ts";
import { caltexInput, readFixture, readSliceModels } from "./caltex-fixtures.ts";

// A one-field custom type, for the error cases.
function typeWith(id: string, fields: Record<string, unknown>): unknown {
  return { id, label: id, repeatable: false, status: true, json: { Main: fields } };
}

describe("loadSchema on the CalTex models (test 1)", () => {
  test("loads two custom types and nine slices", () => {
    const schema = loadSchema(caltexInput());
    expect(Object.keys(schema.types).sort()).toEqual(["home", "page"]);
    expect(Object.keys(schema.slices)).toHaveLength(9);
  });

  test("page's slice zone allows exactly the slice ids its model's choices list", () => {
    const schema = loadSchema(caltexInput());
    const page = readFixture("customtypes/page/index.json") as {
      json: { Main: { slices: { config: { choices: Record<string, unknown> } } } };
    };
    const listed = Object.keys(page.json.Main.slices.config.choices).sort();
    const zone = schema.types.page?.fields.slices;
    expect(zone?.type).toBe("Slices");
    if (zone?.type !== "Slices") throw new Error("zone is not a Slices field");
    expect([...zone.config.choices].sort()).toEqual(listed);
  });

  test("every variation of every slice model is present", () => {
    const schema = loadSchema(caltexInput());
    for (const model of readSliceModels() as { id: string; variations: { id: string }[] }[]) {
      const loaded = schema.slices[model.id];
      expect(loaded, model.id).toBeDefined();
      for (const variation of model.variations) {
        expect(loaded?.variations[variation.id], `${model.id}/${variation.id}`).toBeDefined();
      }
    }
  });
});

describe("loadSchema throws SchemaError (test 2)", () => {
  test("a model with no id", () => {
    expect(() => loadSchema({ customTypes: [{ label: "no id", json: {} }], slices: [] })).toThrow(
      SchemaError,
    );
    expect(() => loadSchema({ customTypes: [{ label: "no id", json: {} }], slices: [] })).toThrow(
      /no id/,
    );
  });

  test("a field with no type names the model and field", () => {
    const input = { customTypes: [typeWith("page", { title: { config: {} } })], slices: [] };
    expect(() => loadSchema(input)).toThrow(SchemaError);
    expect(() => loadSchema(input)).toThrow(/page.*title/);
  });

  test("a field type not in the list names the type", () => {
    const input = { customTypes: [typeWith("page", { clip: { type: "Video" } })], slices: [] };
    expect(() => loadSchema(input)).toThrow(SchemaError);
    expect(() => loadSchema(input)).toThrow(/Video/);
  });

  test("a Slices choice naming a slice that was not passed in", () => {
    const zone = { type: "Slices", config: { choices: { ghost: { type: "SharedSlice" } } } };
    const input = { customTypes: [typeWith("page", { slices: zone })], slices: [] };
    expect(() => loadSchema(input)).toThrow(SchemaError);
    expect(() => loadSchema(input)).toThrow(/ghost/);
  });

  test("two custom types with the same id", () => {
    const input = {
      customTypes: [typeWith("page", {}), typeWith("page", {})],
      slices: [],
    };
    expect(() => loadSchema(input)).toThrow(SchemaError);
    expect(() => loadSchema(input)).toThrow(/page/);
  });

  test("two slice models with the same id", () => {
    const model = { id: "hero", type: "SharedSlice", name: "Hero", variations: [] };
    const input = { customTypes: [], slices: [model, model] };
    expect(() => loadSchema(input)).toThrow(SchemaError);
    expect(() => loadSchema(input)).toThrow(/hero/);
  });
});
