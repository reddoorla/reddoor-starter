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

    await expect(migrate(db, [...migrations, halfway])).rejects.toThrow(/no such table/i);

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
    const holder = await db.client.execute("SELECT holder FROM cms_migration_claim");
    expect(holder.rows.map((row) => row[0])).toEqual(["other"]);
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
    const checker = open(path, { readOnly: true });
    const tables = await checker.client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    expect(tables.rows.map((row) => row[0])).toEqual(["other"]);
    await checker.close();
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

  it("holds the claim as '<holder>:<uuid>' expiring now + claimMs, then releases it", async () => {
    const db = open(filePath());
    await migrate(db, []);
    await sql`INSERT INTO cms_migration_claim (lock, holder, expires_at) VALUES (1, 'ghost', '2030-01-01T00:00:00.000Z')`.execute(
      db.kysely,
    );
    let row: unknown;
    const probe: Migration = {
      id: "1",
      up: async (tx) => {
        row = await tx.selectFrom("cms_migration_claim").selectAll().executeTakeFirst();
      },
    };

    await migrate(db, [probe], {
      now: () => new Date("2030-01-01T00:00:01Z"),
      claimMs: 5000,
      holder: "me",
    });

    expect(row).toEqual({
      lock: 1,
      holder: expect.stringMatching(/^me:/),
      expires_at: "2030-01-01T00:00:06.000Z",
    });
    expect(await db.kysely.selectFrom("cms_migrations").selectAll().execute()).toEqual([
      { id: "1", applied_at: "2030-01-01T00:00:01.000Z" },
    ]);
    expect(await db.kysely.selectFrom("cms_migration_claim").selectAll().execute()).toEqual([]);
  });

  it("does not release a claim another run took over, and ends in MigrationClaimError", async () => {
    const db = open(filePath());
    await migrate(db, []);
    const future = new Date(Date.now() + 60_000).toISOString();
    const takeover: Migration = {
      id: "0001_takeover",
      up: async (tx) => {
        await tx
          .updateTable("cms_migration_claim")
          .set({ holder: "other", expires_at: future })
          .execute();
      },
    };

    await expect(
      migrate(db, [takeover, { id: "0002_never", up: noop }], { claimMs: 300 }),
    ).rejects.toBeInstanceOf(MigrationClaimError);

    expect(await db.kysely.selectFrom("cms_migration_claim").selectAll().execute()).toEqual([
      { lock: 1, holder: "other", expires_at: future },
    ]);
    const recorded = await db.client.execute("SELECT id FROM cms_migrations ORDER BY id");
    expect(recorded.rows.map((row) => row[0])).toEqual(["0001_takeover"]);
  });

  it("a waiter whose ids are only partly applied does not report skipped, and does not steal a live claim", async () => {
    const db = open(filePath());
    await migrate(db, migrations);
    await sql`INSERT INTO cms_migration_claim (lock, holder, expires_at) VALUES (1, 'other', ${new Date(Date.now() + 60_000).toISOString()})`.execute(
      db.kysely,
    );

    await expect(
      migrate(db, [...migrations, { id: "0002", up: noop }], { claimMs: 150 }),
    ).rejects.toThrow(/claim/);

    const holder = await db.client.execute("SELECT holder FROM cms_migration_claim");
    expect(holder.rows.map((row) => row[0])).toEqual(["other"]);
  });

  it("reports a mix of skipped and applied ids in one run", async () => {
    const db = open(filePath());
    await migrate(db, migrations);
    expect(await migrate(db, [...migrations, { id: "0002", up: noop }])).toEqual({
      applied: ["0002"],
      skipped: ["0001_settings"],
    });
  });

  it("refuses ids out of order even when the first two are in order", async () => {
    const db = open(filePath());
    await expect(
      migrate(db, [
        { id: "1", up: noop },
        { id: "3", up: noop },
        { id: "2", up: noop },
      ]),
    ).rejects.toThrow(/order/);
  });

  it("uses a 20 s default claim", async () => {
    const db = open(filePath());
    let row: { expires_at: string } | undefined;
    await migrate(
      db,
      [
        {
          id: "1",
          up: async (tx) => {
            row = await tx
              .selectFrom("cms_migration_claim")
              .select("expires_at")
              .executeTakeFirst();
          },
        },
      ],
      { now: () => new Date(0) },
    );
    expect(row?.expires_at).toBe("1970-01-01T00:00:20.000Z");
  });

  it("writes the migration's row and runs its up in one transaction", async () => {
    const db = open(filePath());
    await expect(
      migrate(db, [
        {
          id: "1",
          up: async (tx) => {
            await sql`CREATE TABLE t (x INTEGER)`.execute(tx);
            await sql`INSERT INTO cms_migrations (id, applied_at) VALUES ('1', 'x')`.execute(tx);
          },
        },
      ]),
    ).rejects.toThrow(/UNIQUE/);

    const table = await db.client.execute("SELECT name FROM sqlite_master WHERE name = 't'");
    expect(table.rows).toEqual([]);
  });

  it("old and new deploy start together on one file, and the new one applies only what is missing", async () => {
    const m = (id: string): Migration => ({
      id,
      up: async (tx) => {
        await sleep(200);
        await sql.raw(`CREATE TABLE t${id} (x INTEGER)`).execute(tx);
      },
    });

    for (let run = 0; run < 20; run++) {
      const path = filePath(`deploy-${run}.db`);
      const old = open(path);
      const current = open(path);
      const [, result] = await Promise.all([
        migrate(old, [m("1")]),
        migrate(current, [m("1"), m("2")]),
      ]);
      expect(result).toEqual({ applied: ["2"], skipped: ["1"] });
    }
  }, 120_000);

  it("waits behind a raw write transaction held on another handle, then applies", async () => {
    const path = filePath();
    const holder = open(path);
    const waiter = open(path);
    await migrate(holder, []);

    const hold = await holder.client.transaction("write");
    const waiting = migrate(waiter, migrations, { claimMs: 3000 });
    await sleep(500);
    await hold.commit();
    hold.close();

    expect(await waiting).toEqual({ applied: ["0001_settings"], skipped: [] });
  });

  it("claim lost mid-run: the first migration commits before the loss is seen, the second never runs", async () => {
    const db = open(filePath());
    await migrate(db, []);
    const ran: string[] = [];
    const future = new Date(Date.now() + 60_000).toISOString();
    const first: Migration = {
      id: "0001_first",
      up: async (tx) => {
        ran.push("0001_first");
        await tx.deleteFrom("cms_migration_claim").execute();
        await tx
          .insertInto("cms_migration_claim")
          .values({ lock: 1, holder: "other", expires_at: future })
          .execute();
      },
    };
    const second: Migration = {
      id: "0002_second",
      up: async () => {
        ran.push("0002_second");
      },
    };

    await expect(migrate(db, [first, second], { claimMs: 300 })).rejects.toBeInstanceOf(
      MigrationClaimError,
    );

    expect(ran).toEqual(["0001_first"]);
    const recorded = await db.client.execute("SELECT id FROM cms_migrations ORDER BY id");
    expect(recorded.rows.map((row) => row[0])).toEqual(["0001_first"]);
    expect(await db.kysely.selectFrom("cms_migration_claim").selectAll().execute()).toEqual([
      { lock: 1, holder: "other", expires_at: future },
    ]);
  });

  it.each([["9999-12-31T23:59:59.999Z"], ["garbage"], [""]])(
    "takes over a bad claim row with expires_at %j",
    async (expiresAt) => {
      const db = open(filePath());
      await migrate(db, []);
      await db.client.execute({
        sql: "INSERT INTO cms_migration_claim (lock, holder, expires_at) VALUES (1, 'ghost', ?)",
        args: [expiresAt],
      });

      expect(await migrate(db, migrations, { claimMs: 500 })).toEqual({
        applied: ["0001_settings"],
        skipped: [],
      });
    },
  );

  it("takes over a live-looking claim whose expires_at is not a 24-character ISO time", async () => {
    const db = open(filePath());
    await migrate(db, []);
    // Between now and the ceiling, so only the length rule can take it over.
    const soon = new Date(Date.now() + 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    await db.client.execute({
      sql: "INSERT INTO cms_migration_claim (lock, holder, expires_at) VALUES (1, 'ghost', ?)",
      args: [soon],
    });

    expect(await migrate(db, migrations, { claimMs: 500 })).toEqual({
      applied: ["0001_settings"],
      skipped: [],
    });
  });

  it("takes over a far-future claim row, more than 600 s ahead", async () => {
    const db = open(filePath());
    await migrate(db, []);
    await db.client.execute({
      sql: "INSERT INTO cms_migration_claim (lock, holder, expires_at) VALUES (1, 'ghost', ?)",
      args: [new Date(Date.now() + 601_000).toISOString()],
    });

    expect(await migrate(db, migrations, { claimMs: 500 })).toEqual({
      applied: ["0001_settings"],
      skipped: [],
    });
  });

  it("does not take over a live claim 599 s from expiry, and leaves its row unchanged", async () => {
    const db = open(filePath());
    await migrate(db, []);
    const future = new Date(Date.now() + 599_000).toISOString();
    await sql`INSERT INTO cms_migration_claim (lock, holder, expires_at) VALUES (1, 'other', ${future})`.execute(
      db.kysely,
    );

    await expect(migrate(db, migrations, { claimMs: 300 })).rejects.toBeInstanceOf(
      MigrationClaimError,
    );
    expect(await db.kysely.selectFrom("cms_migration_claim").selectAll().execute()).toEqual([
      { lock: 1, holder: "other", expires_at: future },
    ]);
  });

  it("takes over a claim that expires 50 ms before the deadline, on the last try, not refuses", async () => {
    const db = open(filePath());
    await migrate(db, []);
    const start = Date.parse("2030-01-01T00:00:00.000Z");
    await db.client.execute({
      sql: "INSERT INTO cms_migration_claim (lock, holder, expires_at) VALUES (1, 'ghost', ?)",
      args: [new Date(start + 350).toISOString()],
    });
    // Each call to now() advances a fake clock by 100 ms, so the claim is
    // live on every regular try and expired only at the last try after 400 ms.
    let calls = 0;
    const now = () => new Date(start + 100 * calls++);

    expect(await migrate(db, migrations, { now, claimMs: 400 })).toEqual({
      applied: ["0001_settings"],
      skipped: [],
    });
  }, 10_000);

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1e15, 600_001, "5" as unknown as number])(
    "refuses claimMs %s with a RangeError before touching the database",
    async (claimMs) => {
      const db = open(filePath());
      await expect(migrate(db, migrations, { claimMs })).rejects.toBeInstanceOf(RangeError);

      const bookkeeping = await db.client.execute(
        "SELECT name FROM sqlite_master WHERE name LIKE 'cms_%'",
      );
      expect(bookkeeping.rows).toEqual([]);
    },
  );

  it("a failed release does not replace the outcome of the run", async () => {
    const db = open(filePath());
    await migrate(db, []);
    // The up drops the claim table, so the release DELETE fails after the
    // migration has committed; the run still reports success.
    const dropClaim: Migration = {
      id: "0001_drop_claim",
      up: async (tx) => {
        await sql`DROP TABLE cms_migration_claim`.execute(tx);
      },
    };
    expect(await migrate(db, [dropClaim])).toEqual({
      applied: ["0001_drop_claim"],
      skipped: [],
    });

    // And a failing up still reports its own error, not the release's.
    await expect(
      migrate(db, [
        {
          id: "0002_boom",
          up: async () => {
            throw new Error("boom");
          },
        },
      ]),
    ).rejects.toThrow(/boom/);
  });
});
