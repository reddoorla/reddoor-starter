import { randomUUID } from "node:crypto";
import { sql, type Transaction } from "kysely";
import { healAfterBusy, isBusy, sleep } from "./dialect.ts";
import type { Db } from "./open.ts";
import type { Database } from "./schema.ts";

export type Migration = {
  id: string;
  // Use the `tx` you are given. A query on `db.kysely` inside `up` waits for the
  // transaction that is running `up`, forever.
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

// Netlify's synchronous functions get 60 s. A claim plus a wait must fit well
// inside that, so the default is 20 s and the ceiling is 10 minutes.
const DEFAULT_CLAIM_MS = 20_000;
const MAX_CLAIM_MS = 600_000;
const POLL_MS = 100;

// Raised inside a migration's transaction when its claim row is no longer ours.
class ClaimLostError extends Error {}

const iso = (ms: number) => new Date(ms).toISOString();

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

// One atomic statement. It takes the single claim row when the row is absent,
// expired, far in the future, or not a 24-character ISO time. Raw SQL through
// db.client, so the dialect's own retry is not inside it.
const CLAIM_SQL = `INSERT INTO cms_migration_claim (lock, holder, expires_at) VALUES (1, ?, ?)
ON CONFLICT(lock) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at
WHERE cms_migration_claim.expires_at < ?
   OR cms_migration_claim.expires_at > ?
   OR length(cms_migration_claim.expires_at) <> 24`;

async function tryClaimRaw(
  db: Db,
  holder: string,
  now: () => Date,
  claimMs: number,
): Promise<boolean> {
  const at = now().getTime();
  try {
    const result = await db.client.execute({
      sql: CLAIM_SQL,
      args: [holder, iso(at + claimMs), iso(at), iso(at + MAX_CLAIM_MS)],
    });
    return result.rowsAffected > 0;
  } catch (error) {
    // A raw db.client.transaction() is open on this Db (Kysely's own
    // transactions are waited for, above): not granted, ask again at the next
    // poll. dialect.ts says not to mix the two; this only keeps the claim
    // attempt itself from rejecting.
    if ((error as { code?: unknown }).code === "TRANSACTION_ACTIVE") return false;
    if (!isBusy(error)) throw error;
    await healAfterBusy(db.client);
    return false;
  }
}

async function releaseClaimRaw(db: Db, holder: string): Promise<void> {
  try {
    await db.client.execute({
      sql: "DELETE FROM cms_migration_claim WHERE holder = ?",
      args: [holder],
    });
  } catch (error) {
    // Without the heal, this handle's later writes report success and are lost.
    if (isBusy(error)) await healAfterBusy(db.client);
    // The claim expires on its own. A failed release must not change the outcome.
  }
}

// Both raw statements, and the heal after a busy error, run while holding
// Kysely's connection lock. Without it the heal's reconnect() can close the
// connection under another call on the same Db, and a Kysely write can land on
// the poisoned connection between the busy error and the heal, and be lost.
// The statements stay raw inside, so no 2 s busy retry is added.
const tryClaim = (db: Db, holder: string, now: () => Date, claimMs: number) =>
  db.kysely.connection().execute(() => tryClaimRaw(db, holder, now, claimMs));
// connection() itself rejects once the Db is closed, before releaseClaimRaw's
// own catch is reached. A failed release must not change the outcome, so that
// rejection is dropped here too; the claim expires on its own.
const releaseClaim = (db: Db, holder: string) =>
  db.kysely
    .connection()
    .execute(() => releaseClaimRaw(db, holder))
    .catch(() => undefined);

async function allApplied(db: Db, ids: readonly string[]): Promise<boolean> {
  try {
    const rows = await db.kysely.selectFrom("cms_migrations").select("id").execute();
    const done = new Set(rows.map((row) => row.id));
    return ids.every((id) => done.has(id));
  } catch (error) {
    // Busy while reading: not all applied yet.
    if (isBusy(error)) return false;
    throw error;
  }
}

// Returns true once the claim is ours, false when every id is already applied
// (nothing is left to claim for), and throws at the deadline.
async function acquire(
  db: Db,
  holder: string,
  ids: readonly string[],
  now: () => Date,
  claimMs: number,
  deadline: number,
  started: number,
): Promise<boolean> {
  for (;;) {
    if (await tryClaim(db, holder, now, claimMs)) return true;
    if (await allApplied(db, ids)) return false;
    if (now().getTime() >= deadline || performance.now() - started >= claimMs) {
      if (await tryClaim(db, holder, now, claimMs)) return true;
      throw new MigrationClaimError(claimMs);
    }
    await sleep(POLL_MS);
  }
}

// Applies one migration in its own transaction. Returns false when, once the
// claim is confirmed inside the transaction, its id is already recorded.
async function runOne(
  db: Db,
  migration: Migration,
  holder: string,
  now: () => Date,
  claimMs: number,
): Promise<boolean> {
  return db.kysely.transaction().execute(async (tx) => {
    const extended = await tx
      .updateTable("cms_migration_claim")
      .set({ expires_at: iso(now().getTime() + claimMs) })
      .where("holder", "=", holder)
      .executeTakeFirst();
    if (extended.numUpdatedRows === 0n) throw new ClaimLostError("claim lost");

    const recorded = await tx
      .selectFrom("cms_migrations")
      .select("id")
      .where("id", "=", migration.id)
      .executeTakeFirst();
    if (recorded !== undefined) return false;

    await migration.up(tx);
    await tx
      .insertInto("cms_migrations")
      .values({ id: migration.id, applied_at: iso(now().getTime()) })
      .execute();
    return true;
  });
}

export async function migrate(
  db: Db,
  migrations: readonly Migration[],
  options: MigrateOptions = {},
): Promise<MigrateResult> {
  if (db.readOnly) throw new ReadOnlyError();
  checkOrder(migrations);

  const claimMs = options.claimMs ?? DEFAULT_CLAIM_MS;
  if (!Number.isFinite(claimMs) || claimMs < 1 || claimMs > MAX_CLAIM_MS) {
    throw new RangeError(
      `claimMs must be a number of milliseconds from 1 to ${MAX_CLAIM_MS}; got ${String(claimMs)}.`,
    );
  }

  const now = options.now ?? (() => new Date());
  const holder = options.holder === undefined ? randomUUID() : `${options.holder}:${randomUUID()}`;
  const ids = migrations.map((migration) => migration.id);

  await ensureBookkeeping(db);

  // One deadline for the whole run, shared by every wait, including a wait
  // after a lost claim. It ends on the injected clock or on real elapsed time,
  // whichever comes first, so a stopped or backwards clock cannot wait forever.
  const deadline = now().getTime() + claimMs;
  const started = performance.now();
  const appliedHere: string[] = [];
  let next = 0;
  try {
    for (;;) {
      if (!(await acquire(db, holder, ids, now, claimMs, deadline, started))) break;
      try {
        while (next < migrations.length) {
          const migration = migrations[next];
          if (migration === undefined) break;
          if (await runOne(db, migration, holder, now, claimMs)) appliedHere.push(migration.id);
          next += 1;
        }
        break;
      } catch (error) {
        // The claim was taken over mid-run: wait for it again, same deadline.
        if (!(error instanceof ClaimLostError)) throw error;
      }
    }
  } finally {
    await releaseClaim(db, holder);
  }

  return {
    applied: appliedHere,
    skipped: ids.filter((id) => !appliedHere.includes(id)),
  };
}
