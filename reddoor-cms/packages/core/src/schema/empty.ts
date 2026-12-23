import type { FieldDef } from "./types.ts";

// Prismic's empty form for each field type: the value its rendering helpers test for.
export function emptyValue(field: FieldDef): unknown {
  switch (field.type) {
    case "Text":
    case "Select":
    case "Color":
    case "Number":
    case "Date":
    case "Timestamp":
    case "UID":
      return null;
    case "Boolean": {
      const preset = field.config?.default_value;
      return typeof preset === "boolean" ? preset : false;
    }
    case "StructuredText":
    case "Group":
    case "Slices":
      return [];
    case "Image":
      return {};
    case "Link":
      return { link_type: "Any" };
  }
}
