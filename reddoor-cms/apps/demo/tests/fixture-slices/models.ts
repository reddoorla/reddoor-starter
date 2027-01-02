// The models of the slices beside this file, which the tests' own build alone has (gap 5 of the
// plan's phase-2-split.md): CalTex draws no Select, Boolean, Number, Color, accordion or button.
// `accordion` and `cta_banner` have the starter's fields; `every_kind` has one of each kind.
import { loadSchema, type FieldDef, type Schema } from "@reddoorla/cms-core";

const field = (type: string, config: object = {}) => ({ type, config });
const group = (fields: object) => field("Group", { fields });
const slice = (id: string, name: string, primary: object, items: object = {}) => ({
  id,
  name,
  variations: [{ id: "default", name: "Default", primary, items }],
});

export const { slices } = loadSchema({
  customTypes: [],
  slices: [
    slice("accordion", "Accordion", {
      items: group({ title: field("Text"), body: field("Text") }),
      allowMultiple: field("Boolean", { default_value: true }),
    }),
    slice("cta_banner", "CtaBanner", {
      heading: field("StructuredText", { single: "heading2,heading3", allowTargetBlank: true }),
      buttonLabel: field("Text"),
      buttonLink: field("Link", { allowTargetBlank: true }),
      background: field("Select", { options: ["light", "dark", "white"] }),
    }),
    slice(
      "every_kind",
      "EveryKind",
      {
        text: field("Text"),
        rich: field("StructuredText", {
          multi: "paragraph,heading3,strong,em,hyperlink,list-item,image",
        }),
        picture: field("Image", { thumbnails: [{ name: "Phone", width: 300, height: 200 }] }),
        link: field("Link"),
        side: field("Select", { options: ["left", "right"] }),
        loud: field("Boolean"),
        size: field("Number"),
        tint: field("Color"),
        day: field("Date"),
        moment: field("Timestamp"),
        rows: group({ label: field("Text") }),
        // Two texts that the component uses as something else than words.
        anchor: field("Text", { label: "Anchor, for links to this block" }),
        hint: field("Text", { label: "Hint, shown on hover" }),
      },
      { note: field("Text") },
    ),
  ],
});

/** The site's schema, with these slices allowed in each slice zone. */
export function withFixtures(schema: Schema): Schema {
  const allow = <F extends FieldDef>(one: F): F =>
    one.type === "Slices"
      ? { ...one, config: { choices: [...one.config.choices, ...Object.keys(slices)] } }
      : one;
  const types = Object.entries(schema.types).map(([id, type]) => {
    const fields = Object.entries(type.fields).map(([name, one]) => [name, allow(one)]);
    return [id, { ...type, fields: Object.fromEntries(fields) }];
  });
  return { types: Object.fromEntries(types), slices: { ...schema.slices, ...slices } };
}
