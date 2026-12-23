import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MigrationClaimError,
  MigrationOrderError,
  ReadOnlyError,
  migrate,
  type Migration,
} from "./migrate.ts";
import { migrations } from "./migrations.ts";
import { openDb, type Db } from "./open.ts";

let dir: string;
const opened: Db[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-db-migrate-"));
});

afterEach(async () => {
  await Promise.allSettled(opened.splice(0).map((db) => db.close()));
  await rm(dir, { recursive: true, force: true });
});

function open(path: string, options: { readOnly?: boolean } = {}): Db {
  const db = openDb({ url: `file:${path}`, ...options });
  opened.push(db);
  return db;
}

const filePath = (name = "test.db") => join(dir, name);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const noop = async () => {};

describe("migrate", () => {
  it("applies the real list once and reports it as applied", async () => {
    const db = open(filePath());
    expect(await migrate(db, migrations)).toEqual({ applied: ["0001_settings"], skipped: [] });
  });

  it("applies nothing on a second run and reports the id as skipped", async () => {
    const db = open(filePath());
    await migrate(db, migrations);
    expect(await migrate(db, migrations)).toEqual({ applied: [], skipped: ["0001_settings"] });
  });

  it("leaves nothing behind when a migration throws halfway, and keeps earlier ones", async () => {
    const db = open(filePath());
    const halfway: Migration = {
      id: "0002_halfway",
      up: async (tx) => {
        await sql`CREATE TABLE half_a (id INTEGER PRIMARY KEY)`.execute(tx);
        await sql`INSERT INTO no_such_table (id) VALUES (1)`.execute(tx);
      },
    };

    await expect(migrate(db, [...migrations, halfway])).rejects.toThrow();

    const halfTable = await db.client.execute(
      "SELECT name FROM sqlite_master WHERE name = 'half_a'",
    );
    expect(halfTable.rows).toEqual([]);

    const recorded = await db.client.execute("SELECT id FROM cms_migrations ORDER BY id");
    expect(recorded.rows.map((row) => row[0])).toEqual(["0001_settings"]);

    const claims = await db.client.execute("SELECT lock FROM cms_migration_claim");
    expect(claims.rows).toEqual([]);

    const settings = await db.client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'",
    );
    expect(settings.rows).toHaveLength(1);
  });

  it("lets two concurrent starts on separate connections apply a slow migration once", async () => {
    const slow: Migration = {
      id: "0001_items",
      up: async (tx) => {
        await sleep(200);
        await sql`CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)`.execute(tx);
        await sql`INSERT INTO items (name) VALUES ('only')`.execute(tx);
      },
    };

    for (let run = 0; run < 20; run++) {
      const path = filePath(`race-${run}.db`);
      const first = open(path);
      const second = open(path);

      const [a, b] = await Promise.all([migrate(first, [slow]), migrate(second, [slow])]);

      const applied = [...a.applied, ...b.applied];
      const skipped = [...a.skipped, ...b.skipped];
      expect(applied).toEqual(["0001_items"]);
      expect(skipped).toEqual(["0001_items"]);

      const rows = await first.client.execute("SELECT COUNT(*) AS n FROM items");
      expect(Number(rows.rows[0]?.[0])).toBe(1);

      const recorded = await first.client.execute(
        "SELECT COUNT(*) AS n FROM cms_migrations WHERE id = '0001_items'",
      );
      expect(Number(recorded.rows[0]?.[0])).toBe(1);
    }
  }, 120_000);

  it("takes over an expired claim", async () => {
    const db = open(filePath());
    await migrate(db, []);
    const past = new Date(Date.now() - 60_000).toISOString();
    await sql`INSERT INTO cms_migration_claim (lock, holder, expires_at) VALUES (1, 'ghost', ${past})`.execute(
      db.kysely,
    );

    expect(await migrate(db, migrations, { claimMs: 500 })).toEqual({
      applied: ["0001_settings"],
      skipped: [],
    });
  });

  it("returns skipped behind a live claim when nothing is left to apply", async () => {
    const db = open(filePath());
    await migrate(db, migrations);
    const future = new Date(Date.now() + 60_000).toISOString();
    await sql`INSERT INTO cms_migration_claim (lock, holder, expires_at) VALUES (1, 'other', ${future})`.execute(
      db.kysely,
    );

    expect(await migrate(db, migrations, { claimMs: 500 })).toEqual({
      applied: [],
      skipped: ["0001_settings"],
    });
  });

  it("throws MigrationClaimError behind a live claim that never releases with work left", async () => {
    const db = open(filePath());
    await migrate(db, []);
    const future = new Date(Date.now() + 60_000).toISOString();
    await sql`INSERT INTO cms_migration_claim (lock, holder, expires_at) VALUES (1, 'other', ${future})`.execute(
      db.kysely,
    );

    await expect(migrate(db, migrations, { claimMs: 300 })).rejects.toBeInstanceOf(
      MigrationClaimError,
    );
  });

  it("refuses with ReadOnlyError and leaves the file unchanged", async () => {
    const path = filePath();
    const writer = open(path);
    await sql`CREATE TABLE other (x INTEGER)`.execute(writer.kysely);
    await writer.close();
    const before = await readFile(path);

    const reader = open(path, { readOnly: true });
    expect(reader.readOnly).toBe(true);
    await expect(migrate(reader, migrations)).rejects.toBeInstanceOf(ReadOnlyError);
    await reader.close();

    expect(await readFile(path)).toEqual(before);
    const tables = await openDb({ url: `file:${path}`, readOnly: true }).client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    expect(tables.rows.map((row) => row[0])).toEqual(["other"]);
  });

  it("throws MigrationOrderError for duplicate ids and for ids out of order, touching nothing", async () => {
    const db = open(filePath());
    const a: Migration = { id: "0001_a", up: noop };
    const b: Migration = { id: "0002_b", up: noop };

    await expect(migrate(db, [a, { id: "0001_a", up: noop }])).rejects.toBeInstanceOf(
      MigrationOrderError,
    );
    await expect(migrate(db, [b, a])).rejects.toBeInstanceOf(MigrationOrderError);

    const tables = await db.client.execute("SELECT name FROM sqlite_master WHERE type = 'table'");
    expect(tables.rows).toEqual([]);
  });

  it("does not fail on an id it does not know, and leaves that row alone", async () => {
    const db = open(filePath());
    await migrate(db, migrations);
    await sql`INSERT INTO cms_migrations (id, applied_at) VALUES ('9999_from_newer_deploy', '2026-12-01T00:00:00.000Z')`.execute(
      db.kysely,
    );

    expect(await migrate(db, migrations)).toEqual({ applied: [], skipped: ["0001_settings"] });

    const kept = await db.client.execute(
      "SELECT id FROM cms_migrations WHERE id = '9999_from_newer_deploy'",
    );
    expect(kept.rows).toHaveLength(1);
  });
});
