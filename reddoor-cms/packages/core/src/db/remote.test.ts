import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { sql } from "kysely";
import { describe, expect, it } from "vitest";
import { migrate, type Migration } from "./migrate.ts";
import { migrations } from "./migrations.ts";
import { openDb, type Db } from "./open.ts";

// Runs against a local sqld (a libSQL server) on 127.0.0.1, so the server's
// own transaction and foreign-key behaviour is checked. Skipped when there is
// no sqld: set SQLD_BIN to its path, or put it on PATH. Nothing else is
// contacted, and no TURSO_* variable is read.

function findSqld(): string | undefined {
  const fromEnv = process.env.SQLD_BIN;
  if (fromEnv) return fromEnv;
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, "sqld");
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // not in this directory
    }
  }
  return undefined;
}

const binary = findSqld();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (typeof address === "object" && address !== null) resolve(address.port);
        else reject(new Error("no port"));
      });
    });
  });
}

/**
 * Starts sqld on a free 127.0.0.1 port with a fresh data directory, runs `run`,
 * then stops it. `sqldPath` defaults to the binary found above.
 */
async function withSqld(
  run: (url: string) => Promise<void>,
  sqldPath: string = binary as string,
): Promise<void> {
  const dataDir = mkdtempSync(join(tmpdir(), "cms-sqld-"));
  const port = await freePort();
  // Only PATH is passed on, so no variable of the test process reaches sqld.
  const child = spawn(sqldPath, ["--db-path", dataDir, "--http-listen-addr", `127.0.0.1:${port}`], {
    env: { PATH: process.env.PATH ?? "" },
  });
  // A failed spawn emits 'error' and may never emit 'exit', so both end the wait.
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  let spawnError: Error | undefined;
  child.once("error", (error) => {
    spawnError = new Error("sqld could not be started", { cause: error });
  });
  // If the test process exits first, sqld must not outlive it.
  const kill = () => {
    child.kill("SIGTERM");
  };
  process.once("exit", kill);
  // A SIGINT or SIGTERM to the test process stops sqld too. The listeners are
  // then removed and the signal is sent again, so the process ends as it would
  // have without them. They are also removed when the wait ends.
  const handlers = new Map<NodeJS.Signals, () => void>();
  const removeSignals = () => {
    for (const [signal, handler] of handlers) process.off(signal, handler);
    handlers.clear();
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    const handler = () => {
      removeSignals();
      kill();
      process.kill(process.pid, signal);
    };
    handlers.set(signal, handler);
    process.once(signal, handler);
  }
  const url = `http://127.0.0.1:${port}`;
  try {
    const deadline = Date.now() + 15_000;
    for (;;) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error("sqld exited before it was ready");
      try {
        if ((await fetch(`${url}/health`)).ok) break;
      } catch {
        // not listening yet
      }
      if (Date.now() > deadline) throw new Error("sqld did not answer GET /health");
      await sleep(100);
    }
    await run(url);
  } finally {
    process.off("exit", kill);
    removeSignals();
    kill();
    await exited;
    await rm(dataDir, { recursive: true, force: true });
  }
}

async function withDb(url: string, run: (db: Db) => Promise<void>): Promise<void> {
  const db = openDb({ url });
  try {
    await run(db);
  } finally {
    await db.close();
  }
}

it("a binary that cannot be started is refused at once, whether or not sqld is installed", async () => {
  const started = Date.now();
  await expect(withSqld(async () => {}, "/nonexistent/cms-no-sqld")).rejects.toThrow(
    "sqld could not be started",
  );
  expect(Date.now() - started).toBeLessThan(2000);
});

describe.skipIf(binary === undefined)("remote sqld on 127.0.0.1", () => {
  it("migrates the real list and round-trips a typed row through Kysely", async () => {
    await withSqld((url) =>
      withDb(url, async (db) => {
        expect(await migrate(db, migrations)).toEqual({
          applied: ["0001_settings", "0002_tables"],
          skipped: [],
        });
        await db.kysely.insertInto("settings").values({ key: "k", value: "v" }).execute();
        expect(
          await db.kysely.selectFrom("settings").select(["key", "value"]).executeTakeFirstOrThrow(),
        ).toEqual({ key: "k", value: "v" });
      }),
    );
  }, 30_000);

  it("a second migrate applies nothing and reports the id as skipped", async () => {
    await withSqld((url) =>
      withDb(url, async (db) => {
        await migrate(db, migrations);
        expect(await migrate(db, migrations)).toEqual({
          applied: [],
          skipped: ["0001_settings", "0002_tables"],
        });
      }),
    );
  }, 30_000);

  it("a Kysely transaction that throws rolls back", async () => {
    await withSqld((url) =>
      withDb(url, async (db) => {
        await migrate(db, migrations);
        await expect(
          db.kysely.transaction().execute(async (tx) => {
            await tx.insertInto("settings").values({ key: "k", value: "v" }).execute();
            throw new Error("boom");
          }),
        ).rejects.toThrow("boom");
        expect(await db.kysely.selectFrom("settings").selectAll().execute()).toEqual([]);
      }),
    );
  }, 30_000);

  it("a deferred foreign-key violation rejects at commit", async () => {
    await withSqld((url) =>
      withDb(url, async (db) => {
        await db.client.execute("CREATE TABLE p (i INTEGER PRIMARY KEY)");
        await db.client.execute(
          "CREATE TABLE c (i INTEGER REFERENCES p (i) DEFERRABLE INITIALLY DEFERRED)",
        );
        await expect(
          db.kysely.transaction().execute((tx) => sql`INSERT INTO c VALUES (9)`.execute(tx)),
        ).rejects.toThrow(/FOREIGN KEY/i);
      }),
    );
  }, 30_000);

  it("a foreign-key violation is refused at once by the server's default", async () => {
    await withSqld((url) =>
      withDb(url, async (db) => {
        await db.client.execute("CREATE TABLE p2 (i INTEGER PRIMARY KEY)");
        await db.client.execute("CREATE TABLE c2 (i INTEGER REFERENCES p2 (i))");
        await expect(sql`INSERT INTO c2 VALUES (9)`.execute(db.kysely)).rejects.toThrow(
          /FOREIGN KEY/i,
        );
      }),
    );
  }, 30_000);

  it("two handles calling migrate together both resolve, with one row per id", async () => {
    const slow: Migration = {
      id: "0001_items",
      up: async (tx) => {
        await sleep(200);
        await sql`CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)`.execute(tx);
        await sql`INSERT INTO items (name) VALUES ('only')`.execute(tx);
      },
    };
    await withSqld(async (url) => {
      const first = openDb({ url });
      const second = openDb({ url });
      try {
        const [a, b] = await Promise.all([migrate(first, [slow]), migrate(second, [slow])]);
        expect([...a.applied, ...b.applied]).toEqual(["0001_items"]);
        expect([...a.skipped, ...b.skipped]).toEqual(["0001_items"]);

        const rows = await first.client.execute("SELECT COUNT(*) AS n FROM items");
        expect(Number(rows.rows[0]?.[0])).toBe(1);
        const recorded = await first.client.execute(
          "SELECT COUNT(*) AS n FROM cms_migrations WHERE id = '0001_items'",
        );
        expect(Number(recorded.rows[0]?.[0])).toBe(1);
      } finally {
        await first.close();
        await second.close();
      }
    });
  }, 60_000);
});
