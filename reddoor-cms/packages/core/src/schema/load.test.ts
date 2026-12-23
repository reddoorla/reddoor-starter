import { describe, expect, test } from "vitest";
import { emptyValue, loadSchema, SchemaError } from "./index.ts";
import { caltexInput, readFixture, readSliceModels } from "./caltex-fixtures.ts";

// A one-field custom type, for the error cases.
function typeWith(id: string, fields: Record<string, unknown>): unknown {
  return { id, label: id, repeatable: false, status: true, json: { Main: fields } };
}

describe("loadSchema on the CalTex models", () => {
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

  test("page: repeatable, tab order, each field's tab", () => {
    const raw = readFixture("customtypes/page/index.json") as {
      repeatable: boolean;
      json: Record<string, Record<string, unknown>>;
    };
    const page = loadSchema(caltexInput()).types.page!;
    expect(page.repeatable).toBe(raw.repeatable);
    expect(page.tabs).toEqual(Object.keys(raw.json));
    for (const [tab, fields] of Object.entries(raw.json)) {
      for (const id of Object.keys(fields)) expect(page.fields[id]?.tab, id).toBe(tab);
    }
    expect(Object.keys(page.fields).sort()).toEqual(
      Object.values(raw.json)
        .flatMap((f) => Object.keys(f))
        .sort(),
    );
  });

  test("home is not repeatable", () => {
    expect(loadSchema(caltexInput()).types.home?.repeatable).toBe(false);
  });

  test("a Group's inner field ids", () => {
    const nav = loadSchema(caltexInput()).types.home?.fields.navigation;
    if (nav?.type !== "Group") throw new Error("navigation is not a Group");
    expect(Object.keys(nav.config.fields).sort()).toEqual(["label", "link"]);
  });

  test("a variation's items field ids, for a slice with items", () => {
    const schema = loadSchema(caltexInput());
    const models = readSliceModels() as {
      id: string;
      variations: { id: string; items: Record<string, unknown> }[];
    }[];
    const model = models.find((m) => m.variations.some((v) => Object.keys(v.items).length > 0));
    expect(model).toBeDefined();
    for (const v of model!.variations) {
      expect(
        Object.keys(schema.slices[model!.id]!.variations[v.id]!.items).sort(),
        `${model!.id}/${v.id}`,
      ).toEqual(Object.keys(v.items).sort());
    }
  });
});

describe("loadSchema throws SchemaError", () => {
  test("a model with no id", () => {
    expect(() => loadSchema({ customTypes: [{ label: "no id", json: {} }], slices: [] })).toThrow(
      SchemaError,
    );
    expect(() => loadSchema({ customTypes: [{ label: "no id", json: {} }], slices: [] })).toThrow(
      /no id/,
    );
  });

  test("a slice model with no id", () => {
    const input = { customTypes: [], slices: [{ type: "SharedSlice", name: "x", variations: [] }] };
    expect(() => loadSchema(input)).toThrow(SchemaError);
    expect(() => loadSchema(input)).toThrow(/no id/);
  });

  test("a variation with no id", () => {
    const input = {
      customTypes: [],
      slices: [
        {
          id: "hero",
          type: "SharedSlice",
          name: "Hero",
          variations: [{ name: "x", primary: {}, items: {} }],
        },
      ],
    };
    expect(() => loadSchema(input)).toThrow(SchemaError);
    expect(() => loadSchema(input)).toThrow(/variation/);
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

  const badIds = ["", "__proto__", "constructor", "prototype"];
  const type = (id: string, json: unknown): unknown => ({
    id,
    label: id,
    repeatable: false,
    json: { Main: json },
  });

  test.each(badIds)("a custom type with id %j", (id) => {
    expect(() => loadSchema({ customTypes: [type(id, {})], slices: [] })).toThrow(SchemaError);
  });

  test.each(badIds)("a slice model with id %j", (id) => {
    expect(() =>
      loadSchema({
        customTypes: [],
        slices: [{ id, type: "SharedSlice", name: "x", variations: [] }],
      }),
    ).toThrow(SchemaError);
  });

  test.each(badIds)("a variation with id %j", (id) => {
    const slice = {
      id: "hero",
      type: "SharedSlice",
      name: "x",
      variations: [{ id, name: "x", primary: {}, items: {} }],
    };
    expect(() => loadSchema({ customTypes: [], slices: [slice] })).toThrow(SchemaError);
  });

  test.each(badIds)("a tab-less field (slice primary) with id %j", (id) => {
    const slice = {
      id: "hero",
      type: "SharedSlice",
      name: "x",
      variations: [{ id: "d", name: "x", primary: { [id]: { type: "Text" } }, items: {} }],
    };
    expect(() => loadSchema({ customTypes: [], slices: [slice] })).toThrow(SchemaError);
  });

  test.each(badIds)("a tabbed field with id %j", (id) => {
    expect(() =>
      loadSchema({ customTypes: [type("page", { [id]: { type: "Text" } })], slices: [] }),
    ).toThrow(SchemaError);
  });

  test.each(badIds)("a Group's inner field with id %j", (id) => {
    const group = { type: "Group", config: { fields: { [id]: { type: "Text" } } } };
    expect(() => loadSchema({ customTypes: [type("page", { g: group })], slices: [] })).toThrow(
      SchemaError,
    );
  });

  test("the same field id in two tabs of one type", () => {
    const input = {
      customTypes: [
        {
          id: "page",
          label: "p",
          repeatable: false,
          json: { Main: { title: { type: "Text" } }, Other: { title: { type: "Text" } } },
        },
      ],
      slices: [],
    };
    expect(() => loadSchema(input)).toThrow(SchemaError);
    expect(() => loadSchema(input)).toThrow(/title/);
  });

  test("two variations with the same id in one slice", () => {
    const v = { id: "d", name: "x", primary: {}, items: {} };
    const input = {
      customTypes: [],
      slices: [{ id: "hero", type: "SharedSlice", name: "x", variations: [v, v] }],
    };
    expect(() => loadSchema(input)).toThrow(SchemaError);
    expect(() => loadSchema(input)).toThrow(/hero/);
  });
});

describe("loadSchema keeps what the validator and the editor read", () => {
  test("a variation's name, a slice's name and a field's label", () => {
    const schema = loadSchema({
      customTypes: [
        {
          id: "page",
          label: "Page",
          repeatable: false,
          json: { Main: { title: { type: "Text", config: { label: "Title" } } } },
        },
      ],
      slices: [
        {
          id: "hero",
          type: "SharedSlice",
          name: "Hero Banner",
          variations: [
            {
              id: "default",
              name: "Default",
              primary: { heading: { type: "Text", config: { label: "Heading" } } },
              items: {},
            },
          ],
        },
      ],
    });
    expect(schema.slices.hero?.name).toBe("Hero Banner");
    expect(schema.slices.hero?.variations.default?.name).toBe("Default");
    expect(schema.slices.hero?.variations.default?.primary.heading?.label).toBe("Heading");
    expect(schema.types.page?.fields.title?.label).toBe("Title");
  });

  test("a Boolean field's default_value of true survives loading", () => {
    const schema = loadSchema({
      customTypes: [
        {
          id: "flags",
          json: {
            Main: {
              on: { type: "Boolean", config: { default_value: true } },
              off: { type: "Boolean", config: { default_value: false } },
              plain: { type: "Boolean" },
            },
          },
        },
      ],
      slices: [],
    });
    const fields = schema.types.flags!.fields;
    expect(fields.on).toMatchObject({ type: "Boolean", config: { default_value: true } });
    expect(fields.off).toMatchObject({ type: "Boolean", config: { default_value: false } });
    expect(fields.plain).not.toHaveProperty("config");
    expect(emptyValue(fields.on!)).toBe(true);
    expect(emptyValue(fields.off!)).toBe(false);
    expect(emptyValue(fields.plain!)).toBe(false);
  });
});

describe("loadSchema reads labels", () => {
  test("a Group's inner field keeps its label; a non-string label is left out; a missing one leaves no label", () => {
    const fields = loadSchema({
      customTypes: [
        {
          id: "p",
          json: {
            Main: {
              nav: {
                type: "Group",
                config: { fields: { item: { type: "Text", config: { label: "Item" } } } },
              },
              plain: { type: "Text" },
              number: { type: "Text", config: { label: 5 } },
              empty: { type: "Text", config: { label: "" } },
            },
          },
        },
      ],
      slices: [],
    }).types.p!.fields;
    if (fields.nav?.type !== "Group") throw new Error("nav is not a Group");
    expect(fields.nav.config.fields.item?.label).toBe("Item");
    expect(fields.plain).not.toHaveProperty("label");
    expect(fields.number).not.toHaveProperty("label");
    expect(fields.empty?.label).toBe("");
  });
});
