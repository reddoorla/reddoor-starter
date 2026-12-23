import { randomUUID } from "node:crypto";
import { sql, type Transaction } from "kysely";
import type { Db } from "./open.ts";
import type { Database } from "./schema.ts";

export type Migration = {
  id: string;
  up: (tx: Transaction<Database>) => Promise<void>;
};

export interface MigrateOptions {
  now?: () => Date;
  claimMs?: number;
  holder?: string;
}

export interface MigrateResult {
  applied: string[];
  skipped: string[];
}

export class ReadOnlyError extends Error {
  constructor() {
    super("This database connection is read-only; migrations must not run on it.");
    this.name = "ReadOnlyError";
  }
}

export class MigrationOrderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationOrderError";
  }
}

export class MigrationClaimError extends Error {
  constructor(claimMs: number) {
    super(
      `Another run has held the migration claim for ${claimMs} ms and has not released it; giving up.`,
    );
    this.name = "MigrationClaimError";
  }
}

const DEFAULT_CLAIM_MS = 60_000;
const POLL_MS = 100;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function checkOrder(migrations: readonly Migration[]): void {
  let previous: string | undefined;
  for (const { id } of migrations) {
    if (previous !== undefined && id <= previous) {
      throw new MigrationOrderError(
        `Migration ids must be unique and in ascending order: ${JSON.stringify(id)} follows ${JSON.stringify(previous)}.`,
      );
    }
    previous = id;
  }
}

async function ensureBookkeeping(db: Db): Promise<void> {
  await sql`CREATE TABLE IF NOT EXISTS cms_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`.execute(
    db.kysely,
  );
  await sql`CREATE TABLE IF NOT EXISTS cms_migration_claim (lock INTEGER PRIMARY KEY CHECK (lock = 1), holder TEXT NOT NULL, expires_at TEXT NOT NULL)`.execute(
    db.kysely,
  );
}

// One atomic statement: take the single claim row if it is absent or expired.
async function tryClaim(db: Db, holder: string, at: Date, claimMs: number): Promise<boolean> {
  const expiresAt = new Date(at.getTime() + claimMs).toISOString();
  const result = await db.kysely
    .insertInto("cms_migration_claim")
    .values({ lock: 1, holder, expires_at: expiresAt })
    .onConflict((oc) =>
      oc
        .column("lock")
        .doUpdateSet({ holder, expires_at: expiresAt })
        .where("cms_migration_claim.expires_at", "<", at.toISOString()),
    )
    .executeTakeFirst();
  return (result.numInsertedOrUpdatedRows ?? 0n) > 0n;
}

async function releaseClaim(db: Db, holder: string): Promise<void> {
  await db.kysely.deleteFrom("cms_migration_claim").where("holder", "=", holder).execute();
}

async function appliedIds(db: Db): Promise<Set<string>> {
  const rows = await db.kysely.selectFrom("cms_migrations").select("id").execute();
  return new Set(rows.map((row) => row.id));
}

export async function migrate(
  db: Db,
  migrations: readonly Migration[],
  options: MigrateOptions = {},
): Promise<MigrateResult> {
  if (db.readOnly) throw new ReadOnlyError();
  checkOrder(migrations);

  const now = options.now ?? (() => new Date());
  const claimMs = options.claimMs ?? DEFAULT_CLAIM_MS;
  const holder = options.holder ?? randomUUID();
  const allIds = migrations.map((m) => m.id);

  await ensureBookkeeping(db);

  const started = Date.now();
  for (;;) {
    if (await tryClaim(db, holder, now(), claimMs)) break;
    await sleep(POLL_MS);
    const done = await appliedIds(db);
    if (allIds.every((id) => done.has(id))) return { applied: [], skipped: allIds };
    if (Date.now() - started >= claimMs) throw new MigrationClaimError(claimMs);
  }

  try {
    const done = await appliedIds(db);
    const applied: string[] = [];
    const skipped: string[] = [];
    for (const migration of migrations) {
      if (done.has(migration.id)) {
        skipped.push(migration.id);
        continue;
      }
      await db.kysely.transaction().execute(async (tx) => {
        await migration.up(tx);
        await tx
          .insertInto("cms_migrations")
          .values({ id: migration.id, applied_at: now().toISOString() })
          .execute();
      });
      applied.push(migration.id);
    }
    return { applied, skipped };
  } finally {
    await releaseClaim(db, holder);
  }
}
