// The Kysely table types. The content tables arrive in a later task; for now
// this is the settings table and the two bookkeeping tables the runner owns.

export interface SettingsTable {
  key: string;
  value: string;
}

export interface MigrationsTable {
  id: string;
  applied_at: string;
}

export interface MigrationClaimTable {
  lock: number;
  holder: string;
  expires_at: string;
}

export interface Database {
  settings: SettingsTable;
  cms_migrations: MigrationsTable;
  cms_migration_claim: MigrationClaimTable;
}
