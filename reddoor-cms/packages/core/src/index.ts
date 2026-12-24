export const CMS_SCHEMA_VERSION = 1;

export { openDb, type Db, type OpenDbOptions } from "./db/open.ts";
export { LibsqlDialect } from "./db/dialect.ts";
export type { Database } from "./db/schema.ts";
export {
  migrate,
  MigrationClaimError,
  MigrationOrderError,
  ReadOnlyError,
  type Migration,
  type MigrateOptions,
  type MigrateResult,
} from "./db/migrate.ts";
export { migrations } from "./db/migrations.ts";
export * from "./schema/index.ts";
export * from "./media/store.ts";
export * from "./media/clean.ts";
