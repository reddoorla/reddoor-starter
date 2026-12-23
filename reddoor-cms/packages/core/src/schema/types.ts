// The schema a document is checked against: Prismic's custom types and shared
// slices, read into plain typed objects. Built by loadSchema, read by everything else.

const FIELD_TYPES = [
  "UID",
  "Text",
  "StructuredText",
  "Image",
  "Link",
  "Select",
  "Boolean",
  "Number",
  "Color",
  "Date",
  "Timestamp",
  "Group",
  "Slices",
] as const;

export function isFieldType(value: unknown): value is (typeof FIELD_TYPES)[number] {
  return typeof value === "string" && (FIELD_TYPES as readonly string[]).includes(value);
}

// A field, with only the config each type needs read. Simple types carry none. The label is the
// model's config.label, when it gives one.
export type FieldDef = FieldKind & { readonly label?: string };

type FieldKind =
  | { readonly type: "UID" | "Text" | "StructuredText" | "Image" | "Link" }
  | { readonly type: "Number" | "Color" | "Date" | "Timestamp" }
  | { readonly type: "Boolean"; readonly config?: { readonly default_value?: boolean } }
  | { readonly type: "Select"; readonly config: { readonly options: readonly string[] } }
  | {
      readonly type: "Group";
      readonly config: { readonly fields: Readonly<Record<string, FieldDef>> };
    }
  | { readonly type: "Slices"; readonly config: { readonly choices: readonly string[] } };

// A custom type's field, with the tab it sits on.
export type TypeField = FieldDef & { readonly tab: string };

export interface TypeDef {
  readonly id: string;
  readonly label: string;
  readonly repeatable: boolean;
  readonly tabs: readonly string[];
  readonly fields: Readonly<Record<string, TypeField>>;
}

export interface VariationDef {
  readonly id: string;
  readonly name: string;
  readonly primary: Readonly<Record<string, FieldDef>>;
  readonly items: Readonly<Record<string, FieldDef>>;
}

export interface SliceDef {
  readonly id: string;
  readonly name: string;
  readonly variations: Readonly<Record<string, VariationDef>>;
}

export interface Schema {
  readonly types: Readonly<Record<string, TypeDef>>;
  readonly slices: Readonly<Record<string, SliceDef>>;
}

// Thrown by loadSchema for a model it cannot read. The message names the model and field.
export class SchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaError";
  }
}
