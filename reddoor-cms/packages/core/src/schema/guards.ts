// Type guards for JSON-shaped data. Shared by the loader and the validator.

export type Dict = Record<string, unknown>;

export function isRecord(value: unknown): value is Dict {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isString(value: unknown): value is string {
  return typeof value === "string";
}

/** What `of` itself has by this key: never what it inherits, as with a key "constructor". */
export const own = <T>(of: Readonly<Record<string, T>> | undefined, key: unknown): T | undefined =>
  of !== undefined && isString(key) && Object.hasOwn(of, key) ? of[key] : undefined;
