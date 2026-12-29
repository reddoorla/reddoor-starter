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
import { migrations as every } from "./migrations.ts";
import { openDb, type Db } from "./open.ts";

// The two these tests were written for. Each later migration has tests of its own.
const migrations = every.slice(0, 2);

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
    expect(await migrate(db, migrations)).toEqual({
      applied: ["0001_settings", "0002_tables"],
      skipped: [],
    });
  });

  it("applies nothing on a second run and reports the id as skipped", async () => {
    const db = open(filePath());
    await migrate(db, migrations);
    expect(await migrate(db, migrations)).toEqual({
      applied: [],
      skipped: ["0001_settings", "0002_tables"],
    });
  });

  it("leaves nothing behind when a migration throws halfway, and keeps earlier ones", async () => {
    const db = open(filePath());
    const halfway: Migration = {
      id: "9001_halfway",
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
    expect(recorded.rows.map((row) => row[0])).toEqual(["0001_settings", "0002_tables"]);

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
      applied: ["0001_settings", "0002_tables"],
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
      skipped: ["0001_settings", "0002_tables"],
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

    expect(await migrate(db, migrations)).toEqual({
      applied: [],
      skipped: ["0001_settings", "0002_tables"],
    });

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
      migrate(db, [...migrations, { id: "9002", up: noop }], { claimMs: 150 }),
    ).rejects.toThrow(/claim/);

    const holder = await db.client.execute("SELECT holder FROM cms_migration_claim");
    expect(holder.rows.map((row) => row[0])).toEqual(["other"]);
  });

  it("reports a mix of skipped and applied ids in one run", async () => {
    const db = open(filePath());
    await migrate(db, migrations);
    expect(await migrate(db, [...migrations, { id: "9002", up: noop }])).toEqual({
      applied: ["9002"],
      skipped: ["0001_settings", "0002_tables"],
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

    expect(await waiting).toEqual({ applied: ["0001_settings", "0002_tables"], skipped: [] });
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
        applied: ["0001_settings", "0002_tables"],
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
      applied: ["0001_settings", "0002_tables"],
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
      applied: ["0001_settings", "0002_tables"],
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
      applied: ["0001_settings", "0002_tables"],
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
    // Every release DELETE rejects, so the claim row is left behind; the run
    // still reports its result, and a failing up still reports its own error.
    const real = db.client.execute.bind(db.client) as (s: unknown) => Promise<unknown>;
    db.client.execute = ((s: string | { sql: string }) => {
      const text = typeof s === "string" ? s : s.sql;
      if (text.startsWith("DELETE FROM cms_migration_claim")) {
        return Promise.reject(new Error("release failed"));
      }
      return real(s);
    }) as typeof db.client.execute;

    expect(await migrate(db, [{ id: "0001_ok", up: noop }], { claimMs: 300 })).toEqual({
      applied: ["0001_ok"],
      skipped: [],
    });

    await expect(
      migrate(
        db,
        [
          {
            id: "0002_boom",
            up: async () => {
              throw new Error("boom");
            },
          },
        ],
        { claimMs: 300 },
      ),
    ).rejects.toThrow(/boom/);
  });
});

const busy = () => Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });

/** Runs `hook` in place of client.execute; `real` is the original. */
function intercept(
  db: Db,
  hook: (text: string, real: () => Promise<unknown>) => Promise<unknown>,
): void {
  const real = db.client.execute.bind(db.client) as (s: unknown) => Promise<unknown>;
  db.client.execute = ((s: string | { sql: string }) =>
    hook(typeof s === "string" ? s : s.sql, () => real(s))) as typeof db.client.execute;
}

const putClaim = (db: Db, holder: string, expires: string) =>
  db.client.execute({
    sql: "INSERT INTO cms_migration_claim (lock, holder, expires_at) VALUES (1, ?, ?)",
    args: [holder, expires],
  });

/** A migration that takes `ms` and creates its own table. */
const step = (id: string, ms: number): Migration => ({
  id,
  up: async (tx) => {
    await sleep(ms);
    await sql.raw(`CREATE TABLE m${id} (x)`).execute(tx);
  },
});

describe("migrate, review round 2", () => {
  it("Y1 a busy release heals the connection: a later write is not lost", async () => {
    const u = `file:${filePath("y1.db")}`;
    const [a, b, c] = [openDb({ url: u }), openDb({ url: u }), openDb({ url: u })];
    opened.push(a, b, c);
    await migrate(b, migrations);
    const real = a.client.execute.bind(a.client) as (s: unknown) => Promise<unknown>;
    let hold: Awaited<ReturnType<typeof b.client.transaction>> | undefined;
    a.client.execute = (async (s: { sql: string }) => {
      if (s.sql.startsWith("DELETE")) hold = await b.client.transaction("write");
      return real(s);
    }) as typeof a.client.execute;
    await migrate(a, migrations);
    await hold?.commit();
    await a.kysely.insertInto("settings").values({ key: "later", value: "" }).execute();
    const rows = await c.kysely.selectFrom("settings").select("key").execute();
    expect(rows).toEqual([{ key: "later" }]);
  });

  it("Y2 two migrate() calls on one Db both resolve", async () => {
    const db = open(filePath("y2.db"));
    const list = ["1", "2"].map((id): Migration => ({
      id,
      up: async (tx) => {
        await sleep(200);
        await sql.raw(`CREATE TABLE t${id} (x)`).execute(tx);
      },
    }));
    const r = await Promise.allSettled([migrate(db, list), migrate(db, list)]);
    expect(r.map((x) => x.status)).toEqual(["fulfilled", "fulfilled"]);
  });

  it("E1 a waiter that skips while the holder is still migrating keeps a durable handle", async () => {
    const u = filePath("e1.db");
    const [a, b, c] = [open(u), open(u), open(u)];
    await a.client.execute("CREATE TABLE t (x)");
    const running = migrate(a, [step("1", 300), step("2", 600)]);
    await sleep(50);
    expect(await migrate(b, [step("1", 0)])).toEqual({ applied: [], skipped: ["1"] });
    await running;
    await sql`INSERT INTO t VALUES (1)`.execute(b.kysely);
    expect((await c.client.execute("SELECT x FROM t")).rows).toHaveLength(1);
  });

  it("E2 a frozen now() still ends in MigrationClaimError, within half a second of real time", async () => {
    const db = open(filePath());
    await migrate(db, []);
    await db.client.execute(
      "INSERT INTO cms_migration_claim VALUES (1, 'o', '1970-01-01T00:00:05.000Z')",
    );
    const start = Date.now();
    await expect(
      migrate(db, [step("1", 0)], { now: () => new Date(0), claimMs: 300 }),
    ).rejects.toBeInstanceOf(MigrationClaimError);
    expect(Date.now() - start).toBeLessThan(500);
  }, 3000);

  it("E3 a clock running backwards with a live claim still ends in MigrationClaimError inside 3 s", async () => {
    const db = open(filePath());
    await migrate(db, []);
    await putClaim(db, "other", "1970-01-01T00:01:00.000Z");
    let t = 10_000;
    const now = () => new Date(t--);
    const start = Date.now();
    await expect(migrate(db, [step("1", 0)], { now, claimMs: 300 })).rejects.toBeInstanceOf(
      MigrationClaimError,
    );
    expect(Date.now() - start).toBeLessThan(3000);
  });

  it("E4 two migrate() calls on one Db with three migrations both resolve", async () => {
    const db = open(filePath());
    const list = ["1", "2", "3"].map((id) => step(id, 250));
    const results = await Promise.all([migrate(db, list), migrate(db, list)]);
    expect(results.flatMap((r) => r.applied)).toEqual(["1", "2", "3"]);
  });

  it("F a migrate waiting while the app runs Kysely transactions on the same Db takes the expired claim", async () => {
    const db = open(filePath());
    await migrate(db, []);
    await putClaim(db, "dead", new Date(Date.now() + 1000).toISOString());
    let go = true;
    const app = (async () => {
      while (go) {
        await db.kysely.transaction().execute(async () => {
          await sleep(30);
        });
      }
    })();
    const start = Date.now();
    const result = await migrate(db, [{ id: "1", up: noop }], { claimMs: 3000 }).finally(() => {
      go = false;
    });
    const elapsed = Date.now() - start;
    await app;
    expect(result).toEqual({ applied: ["1"], skipped: [] });
    // The claim expires at 1 s; the attempt waits its turn behind the app's
    // transactions instead of being refused, so it resolves well inside 2.5 s.
    expect(elapsed).toBeLessThan(2500);
  });

  it("X15 accepts the boundary claimMs values 1 and 600000", async () => {
    for (const claimMs of [1, 600_000]) {
      expect(
        (await migrate(open(filePath(`x15-${claimMs}.db`)), migrations, { claimMs })).applied,
      ).toEqual(["0001_settings", "0002_tables"]);
    }
  });

  it("X16 the RangeError names the range", async () => {
    await expect(migrate(open(filePath()), migrations, { claimMs: 0 })).rejects.toThrow(
      /from 1 to 600000/,
    );
  });

  it("X17 a claim released after 150 ms is picked up within 700 ms", async () => {
    const db = open(filePath());
    await migrate(db, []);
    await putClaim(db, "other", new Date(Date.now() + 60_000).toISOString());
    const start = Date.now();
    const waiting = migrate(db, migrations);
    await sleep(150);
    await db.client.execute("DELETE FROM cms_migration_claim");
    await waiting;
    expect(Date.now() - start).toBeLessThan(700);
  });

  it("X18 expiry is judged by the caller's clock", async () => {
    const db = open(filePath());
    await migrate(db, []);
    await putClaim(db, "ghost", new Date(Date.now() + 60_000).toISOString());
    const now = () => new Date(Date.now() + 120_000);
    expect((await migrate(db, migrations, { now, claimMs: 300 })).applied).toEqual([
      "0001_settings",
      "0002_tables",
    ]);
  });

  it("X19 the claim statement itself writes holder and now + claimMs over an expired row", async () => {
    const db = open(filePath());
    await migrate(db, []);
    await putClaim(db, "ghost", "2029-01-01T00:00:00.000Z");
    const seen: unknown[] = [];
    const client = open(filePath()).client;
    intercept(db, async (text, real) => {
      const result = await real();
      if (text.startsWith("INSERT INTO cms_migration_claim"))
        seen.push(
          (await client.execute("SELECT expires_at FROM cms_migration_claim")).rows[0]?.[0],
        );
      return result;
    });
    await migrate(db, migrations, { now: () => new Date("2030-01-01T00:00:00Z"), claimMs: 5000 });
    expect(seen).toEqual(["2030-01-01T00:00:05.000Z"]);
  });

  it("X20 a claim exactly 600 s ahead is live", async () => {
    const db = open(filePath());
    await migrate(db, []);
    const start = Date.parse("2030-01-01T00:00:00Z");
    await putClaim(db, "other", new Date(start + 600_000).toISOString());
    let calls = 0;
    const now = () => new Date(calls++ < 2 ? start : start + 300);
    await expect(migrate(db, migrations, { now, claimMs: 300 })).rejects.toBeInstanceOf(
      MigrationClaimError,
    );
  });

  it.each([23, 25])(
    "X21 a live-looking expires_at of %i characters is taken over",
    async (length) => {
      const db = open(filePath());
      await migrate(db, []);
      const soon = new Date(Date.now() + 60_000).toISOString();
      await putClaim(db, "ghost", `${soon}Z`.slice(0, length));
      expect((await migrate(db, migrations, { claimMs: 300 })).applied).toEqual([
        "0001_settings",
        "0002_tables",
      ]);
    },
  );

  it("X22 a claim statement that fails for another reason is thrown, not waited on", async () => {
    const db = open(filePath());
    intercept(db, async (text, real) => {
      if (text.startsWith("INSERT INTO cms_migration_claim")) throw new Error("disk gone");
      return real();
    });
    await expect(migrate(db, migrations, { claimMs: 300 })).rejects.toThrow(/disk gone/);
  });

  it("X23 a failed read of the applied ids is thrown when it is not busy", async () => {
    const db = open(filePath());
    await migrate(db, []);
    await putClaim(db, "other", new Date(Date.now() + 60_000).toISOString());
    intercept(db, async (text, real) => {
      if (text.startsWith("select")) throw new Error("disk gone");
      return real();
    });
    await expect(migrate(db, migrations, { claimMs: 300 })).rejects.toThrow(/disk gone/);
  });

  it("X24 a busy read of the applied ids means keep waiting", async () => {
    const db = open(filePath());
    await migrate(db, []);
    await putClaim(db, "other", new Date(Date.now() + 60_000).toISOString());
    intercept(db, async (text, real) => {
      if (text.startsWith("select")) throw busy();
      return real();
    });
    await expect(migrate(db, migrations, { claimMs: 300 })).rejects.toBeInstanceOf(
      MigrationClaimError,
    );
  });

  it("X25 the release has finished when migrate resolves", async () => {
    const db = open(filePath());
    let released = false;
    intercept(db, async (text, real) => {
      if (!text.startsWith("DELETE")) return real();
      await sleep(30);
      const result = await real();
      released = true;
      return result;
    });
    await migrate(db, migrations);
    expect(released).toBe(true);
  });

  it("X26 each migration extends the claim from the time it starts", async () => {
    const db = open(filePath());
    let at = Date.parse("2030-01-01T00:00:00Z");
    let row: { expires_at: string } | undefined;
    await migrate(
      db,
      [
        {
          id: "1",
          up: async () => {
            at += 4000;
          },
        },
        {
          id: "2",
          up: async (tx) => {
            row = await tx
              .selectFrom("cms_migration_claim")
              .select("expires_at")
              .executeTakeFirst();
          },
        },
      ],
      { now: () => new Date(at), claimMs: 5000 },
    );
    expect(row?.expires_at).toBe("2030-01-01T00:00:09.000Z");
  });

  it("X27 two runs with no holder option never share a holder", async () => {
    const db = open(filePath());
    const holders: string[] = [];
    const probe = (id: string): Migration => ({
      id,
      up: async (tx) => {
        const row = await tx.selectFrom("cms_migration_claim").select("holder").executeTakeFirst();
        holders.push(row?.holder ?? "");
      },
    });
    await migrate(db, [probe("1")]);
    await migrate(db, [probe("1"), probe("2")]);
    expect(holders).toHaveLength(2);
    expect(holders[0]).not.toBe(holders[1]);
  });

  it("X28 gives up at claimMs, not later", async () => {
    const db = open(filePath());
    await migrate(db, []);
    await putClaim(db, "other", new Date(Date.now() + 60_000).toISOString());
    const start = Date.now();
    await expect(migrate(db, migrations, { claimMs: 1000 })).rejects.toThrow(/claim/);
    expect(Date.now() - start).toBeLessThan(1600);
  });

  it("X29 a lost claim does not restart the deadline", async () => {
    const db = open(filePath());
    let ahead = 0;
    const now = () => new Date(Date.now() + ahead);
    const lose: Migration = {
      id: "1",
      up: async (tx) => {
        ahead = 3000;
        await tx
          .updateTable("cms_migration_claim")
          .set({ holder: "other", expires_at: new Date(Date.now() + 60_000).toISOString() })
          .execute();
      },
    };
    const start = Date.now();
    await expect(
      migrate(db, [lose, { id: "2", up: noop }], { now, claimMs: 3000 }),
    ).rejects.toBeInstanceOf(MigrationClaimError);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it("X30 after a lost claim whose taker finished the list, reports what this run applied", async () => {
    const db = open(filePath());
    const lose: Migration = {
      id: "1",
      up: async (tx) => {
        await tx
          .updateTable("cms_migration_claim")
          .set({ holder: "other", expires_at: new Date(Date.now() + 60_000).toISOString() })
          .execute();
        await tx.insertInto("cms_migrations").values({ id: "2", applied_at: "x" }).execute();
      },
    };
    expect(await migrate(db, [lose, { id: "2", up: noop }])).toEqual({
      applied: ["1"],
      skipped: ["2"],
    });
  });
});

describe("migrate, review round 3: the heal runs under Kysely's lock", () => {
  // The first claim (or release) statement is busy, and a Kysely insert starts
  // at that moment. The insert is held back for 20 ms before the busy error is
  // thrown, so a Kysely write that is not queued behind the lock would reach
  // the client before the heal does. With the lock, the heal's reconnect()
  // comes first and the insert runs after it.
  async function busyThenInsert(prefix: string, name: string) {
    const u = filePath(name);
    const [a, fresh] = [open(u), open(u)];
    await a.client.execute("CREATE TABLE t (x)");
    const log: string[] = [];
    const realExecute = a.client.execute.bind(a.client) as (s: unknown) => Promise<unknown>;
    const realReconnect = a.client.reconnect.bind(a.client);
    a.client.reconnect = async () => {
      log.push("reconnect");
      await realReconnect();
    };
    let inserted: Promise<unknown> | undefined;
    a.client.execute = (async (s: string | { sql: string }) => {
      const text = typeof s === "string" ? s : s.sql;
      if (text.startsWith("INSERT INTO t")) log.push("insert");
      if (inserted === undefined && text.startsWith(prefix)) {
        inserted = sql`INSERT INTO t VALUES (1)`.execute(a.kysely);
        await sleep(20);
        throw busy();
      }
      return realExecute(s);
    }) as typeof a.client.execute;

    const result = await migrate(a, [step("1", 0)]);
    await inserted;
    expect(log).toEqual(["reconnect", "insert"]);
    expect(result).toEqual({ applied: ["1"], skipped: [] });
    // The log order above is the evidence. This row check only shows that the
    // wrapper did not drop the insert.
    expect((await fresh.client.execute("SELECT x FROM t")).rows).toHaveLength(1);
  }

  it("L1 a busy claim heals inside the lock, so a Kysely write queued behind it is not lost", async () => {
    await busyThenInsert("INSERT INTO cms_migration_claim", "l1.db");
  });

  it("L2 a busy release heals inside the lock, so a Kysely write queued behind it is not lost", async () => {
    await busyThenInsert("DELETE FROM cms_migration_claim", "l2.db");
  });

  it("K1 a claim error with another code is rethrown, not taken for busy", async () => {
    const db = open(filePath("k1.db"));
    await migrate(db, []);
    intercept(db, async (text, real) => {
      if (text.startsWith("INSERT INTO cms_migration_claim")) {
        throw Object.assign(new Error("disk full"), { code: "SQLITE_FULL" });
      }
      return real();
    });
    await expect(migrate(db, [step("1", 0)], { claimMs: 300 })).rejects.toThrow(/disk full/);
  });

  it("K2 a non-busy release error does not reconnect, and a transaction open on that handle still commits", async () => {
    const u = filePath("k2.db");
    const [a, fresh] = [open(u), open(u)];
    await migrate(a, migrations);
    let reconnects = 0;
    const realReconnect = a.client.reconnect.bind(a.client);
    a.client.reconnect = async () => {
      reconnects++;
      await realReconnect();
    };
    let tx: Awaited<ReturnType<typeof a.client.transaction>> | undefined;
    intercept(a, async (text, real) => {
      if (text.startsWith("DELETE FROM cms_migration_claim")) {
        tx = await a.client.transaction("write");
        await tx.execute("INSERT INTO settings (key, value) VALUES ('k2', '')");
        throw Object.assign(new Error("disk full"), { code: "SQLITE_FULL" });
      }
      return real();
    });
    await expect(migrate(a, [step("1", 0)])).resolves.toEqual({ applied: ["1"], skipped: [] });
    expect(reconnects).toBe(0);
    await tx?.commit();
    expect(
      (await fresh.kysely.selectFrom("settings").select("key").where("key", "=", "k2").execute())
        .length,
    ).toBe(1);
  });

  it("K3 the real-time budget is one for the whole run, not restarted after a lost claim", async () => {
    const db = open(filePath("k3.db"));
    const at = new Date("2030-01-01T00:00:00Z");
    let taken = 0;
    const lose: Migration = {
      id: "1",
      up: async (tx) => {
        await sleep(500);
        await tx
          .updateTable("cms_migration_claim")
          .set({ holder: "other", expires_at: "2030-01-01T00:01:00.000Z" })
          .execute();
        taken += 1;
      },
    };
    const start = Date.now();
    await expect(
      migrate(db, [lose, { id: "2", up: noop }], { now: () => at, claimMs: 600 }),
    ).rejects.toBeInstanceOf(MigrationClaimError);
    expect(taken).toBe(1);
    expect(Date.now() - start).toBeLessThan(950);
  });
});

describe("migrate, review round 4: a failed release cannot change the outcome", () => {
  it("A1 a migration that closes the Db and throws rejects with its own error", async () => {
    const db = open(filePath("a1.db"));
    await migrate(db, []);
    await expect(
      migrate(db, [
        {
          id: "1",
          up: async () => {
            await db.close();
            throw new Error("ORIGINAL");
          },
        },
      ]),
    ).rejects.toThrow(new Error("ORIGINAL"));
  });

  it("A2 a close right after the last commit does not fail a run that committed", async () => {
    const path = filePath("a2.db");
    const db = open(path);
    await migrate(db, []);
    // Close the Db in the commit of the migration's transaction, after the
    // commit has returned and before the claim is released.
    const realTransaction = db.client.transaction.bind(db.client);
    db.client.transaction = (async (mode: "write") => {
      const transaction = await realTransaction(mode);
      const commit = transaction.commit.bind(transaction);
      transaction.commit = async () => {
        await commit();
        await db.close();
      };
      return transaction;
    }) as typeof db.client.transaction;

    expect(await migrate(db, [{ id: "1", up: noop }], { claimMs: 300 })).toEqual({
      applied: ["1"],
      skipped: [],
    });
    const other = open(path);
    const recorded = await other.client.execute("SELECT id FROM cms_migrations ORDER BY id");
    expect(recorded.rows.map((row) => row[0])).toEqual(["1"]);
  }, 10_000);

  it("A3 a Db closed before the call makes migrate reject, and does not hang", async () => {
    const db = open(filePath("a3.db"));
    await db.close();
    await expect(migrate(db, migrations)).rejects.toThrow();
  });

  it("A4 a release whose heal fails still cannot change the outcome", async () => {
    const db = open(filePath("a4.db"));
    await migrate(db, []);
    // The release DELETE reports SQLITE_BUSY, so the release heals the
    // connection, and the heal's reconnect() fails too.
    intercept(db, (text, real) => {
      if (text.startsWith("DELETE FROM cms_migration_claim")) {
        return Promise.reject(Object.assign(new Error("busy"), { code: "SQLITE_BUSY" }));
      }
      return real();
    });
    db.client.reconnect = async () => {
      throw new Error("reconnect failed");
    };

    await expect(migrate(db, [{ id: "1", up: noop }])).resolves.toEqual({
      applied: ["1"],
      skipped: [],
    });
  });
});

describe("migrate, review round 4: the claim on the deadline attempt holds the lock", () => {
  it("C1 a busy claim on the deadline attempt heals inside the lock, so a Kysely write queued behind it is not lost", async () => {
    const u = filePath("c1.db");
    const [a, fresh] = [open(u), open(u)];
    await a.client.execute("CREATE TABLE t (x)");
    await migrate(a, []);
    await putClaim(a, "other", new Date(Date.now() + 60_000).toISOString());
    const log: string[] = [];
    const realReconnect = a.client.reconnect.bind(a.client);
    a.client.reconnect = async () => {
      log.push("reconnect");
      await realReconnect();
    };
    const realExecute = a.client.execute.bind(a.client) as (s: unknown) => Promise<unknown>;
    // The first claim statement is the attempt before the deadline; the second
    // is the deadline attempt. The clock is frozen at `start` for the first two
    // now() calls, then jumps past the deadline, so the second claim is the
    // deadline one.
    const start = Date.now();
    let calls = 0;
    const now = () => new Date(calls++ < 2 ? start : start + 1000);
    let claims = 0;
    let inserted: Promise<unknown> | undefined;
    a.client.execute = (async (s: string | { sql: string }) => {
      const text = typeof s === "string" ? s : s.sql;
      if (text.startsWith("INSERT INTO t")) log.push("insert");
      if (text.startsWith("INSERT INTO cms_migration_claim")) {
        claims += 1;
        if (claims === 2) {
          inserted = sql`INSERT INTO t VALUES (1)`.execute(a.kysely);
          await sleep(20);
          throw busy();
        }
      }
      return realExecute(s);
    }) as typeof a.client.execute;

    await expect(migrate(a, [step("1", 0)], { now, claimMs: 50 })).rejects.toBeInstanceOf(
      MigrationClaimError,
    );
    await inserted;
    expect(log).toEqual(["reconnect", "insert"]);
    expect((await fresh.client.execute("SELECT x FROM t")).rows).toHaveLength(1);
  });
});

describe("migrate, review round 4: a raw transaction on the Db", () => {
  // A claim attempt refused with TRANSACTION_ACTIVE must not heal the
  // connection: the heal is for a busy error only. The run's outcome is not
  // asserted here.
  it("D1 a claim attempt refused by an open raw transaction does not reconnect", async () => {
    const db = open(filePath("d1.db"));
    await migrate(db, []);
    await putClaim(db, "other", new Date(Date.now() + 60_000).toISOString());
    let reconnects = 0;
    const realReconnect = db.client.reconnect.bind(db.client);
    db.client.reconnect = async () => {
      reconnects += 1;
      await realReconnect();
    };
    const running = migrate(db, [step("1", 0)], { claimMs: 400 }).then(
      () => undefined,
      () => undefined,
    );
    await sleep(30);
    const raw = await db.client.transaction("write");
    await sleep(150);
    await raw.commit();
    raw.close();
    await running;
    expect(reconnects).toBe(0);
  });
});
