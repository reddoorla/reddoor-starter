import { isRecord, isString, type Dict } from "./guards.ts";
import {
  isFieldType,
  SchemaError,
  type FieldDef,
  type Schema,
  type SliceDef,
  type TypeDef,
  type TypeField,
  type VariationDef,
} from "./types.ts";

export interface SchemaInput {
  customTypes: unknown[];
  slices: unknown[];
}

// Reads one field. `where` names the model and tab for the error message.
function readField(
  raw: unknown,
  where: string,
  fieldId: string,
  sliceIds: ReadonlySet<string>,
): FieldDef {
  if (!isRecord(raw) || !isString(raw.type)) {
    throw new SchemaError(`${where}: field "${fieldId}" has no type`);
  }
  const type = raw.type;
  if (!isFieldType(type)) {
    throw new SchemaError(
      `${where}: field "${fieldId}" has type "${type}", which is not a known field type`,
    );
  }
  const config = isRecord(raw.config) ? raw.config : {};
  switch (type) {
    case "Boolean": {
      const def = config.default_value;
      return typeof def === "boolean" ? { type, config: { default_value: def } } : { type };
    }
    case "Select": {
      const options = Array.isArray(config.options) ? config.options.filter(isString) : [];
      return { type, config: { options } };
    }
    case "Group": {
      const inner = isRecord(config.fields) ? config.fields : {};
      const fields: Record<string, FieldDef> = {};
      for (const [id, field] of Object.entries(inner)) {
        fields[id] = readField(field, where, `${fieldId}.${id}`, sliceIds);
      }
      return { type, config: { fields } };
    }
    case "Slices": {
      const choices = isRecord(config.choices) ? Object.keys(config.choices) : [];
      for (const sliceId of choices) {
        if (!sliceIds.has(sliceId)) {
          throw new SchemaError(
            `${where}: slice zone "${fieldId}" names slice "${sliceId}", which was not passed in`,
          );
        }
      }
      return { type, config: { choices } };
    }
    default:
      return { type };
  }
}

function readVariation(raw: unknown, where: string, sliceIds: ReadonlySet<string>): VariationDef {
  if (!isRecord(raw) || !isString(raw.id)) {
    throw new SchemaError(`${where}: a variation has no id`);
  }
  const variationId = raw.id;
  const fields = (value: unknown, part: string): Record<string, FieldDef> => {
    const out: Record<string, FieldDef> = {};
    if (!isRecord(value)) return out;
    for (const [id, field] of Object.entries(value)) {
      out[id] = readField(field, `${where}, variation "${variationId}" ${part}`, id, sliceIds);
    }
    return out;
  };
  return {
    id: variationId,
    name: isString(raw.name) ? raw.name : raw.id,
    primary: fields(raw.primary, "primary"),
    items: fields(raw.items, "items"),
  };
}

export function loadSchema(input: SchemaInput): Schema {
  // Every slice id passed in, so a Slices choice can be checked against them.
  const sliceIds = new Set<string>();
  input.slices.forEach((raw, index) => {
    if (!isRecord(raw) || !isString(raw.id)) {
      throw new SchemaError(`slice model at index ${index} has no id`);
    }
    if (sliceIds.has(raw.id)) {
      throw new SchemaError(`two slice models have the id "${raw.id}"`);
    }
    sliceIds.add(raw.id);
  });

  const slices: Record<string, SliceDef> = {};
  for (const raw of input.slices as Dict[]) {
    const id = raw.id as string;
    const variations: Record<string, VariationDef> = {};
    const list = Array.isArray(raw.variations) ? raw.variations : [];
    for (const variation of list) {
      const v = readVariation(variation, `slice model "${id}"`, sliceIds);
      variations[v.id] = v;
    }
    slices[id] = { id, name: isString(raw.name) ? raw.name : id, variations };
  }

  const types: Record<string, TypeDef> = {};
  input.customTypes.forEach((raw, index) => {
    if (!isRecord(raw) || !isString(raw.id)) {
      throw new SchemaError(`custom type at index ${index} has no id`);
    }
    const id = raw.id;
    if (Object.hasOwn(types, id)) {
      throw new SchemaError(`two custom types have the id "${id}"`);
    }
    const tabs: string[] = [];
    const fields: Record<string, TypeField> = {};
    const json = isRecord(raw.json) ? raw.json : {};
    for (const [tab, tabFields] of Object.entries(json)) {
      tabs.push(tab);
      if (!isRecord(tabFields)) continue;
      for (const [fieldId, field] of Object.entries(tabFields)) {
        fields[fieldId] = {
          ...readField(field, `custom type "${id}", tab "${tab}"`, fieldId, sliceIds),
          tab,
        };
      }
    }
    types[id] = {
      id,
      label: isString(raw.label) ? raw.label : id,
      repeatable: raw.repeatable === true,
      tabs,
      fields,
    };
  });

  return { types, slices };
}
