import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "./migrate.ts";
import { migrations } from "./migrations.ts";
import { openDb, type Db } from "./open.ts";

let dir: string;
const opened: Db[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-db-open-"));
});

afterEach(async () => {
  await Promise.allSettled(opened.splice(0).map((db) => db.close()));
  await rm(dir, { recursive: true, force: true });
});

function open(url: string, authToken?: string): Db {
  const db = openDb(authToken === undefined ? { url } : { url, authToken });
  opened.push(db);
  return db;
}

/** The message openDb throws for these options, or undefined when it opens. */
function refusal(url: string, authToken?: string): string | undefined {
  try {
    openDb(authToken === undefined ? { url } : { url, authToken });
  } catch (error) {
    return (error as Error).message;
  }
  return undefined;
}

const fileUrl = (name = "test.db") => `file:${join(dir, name)}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const IN_MEMORY =
  "In-memory databases are not supported: two connections to one in-memory database do not share data. Use a file: URL.";
const TOKEN_IN_URL = "Pass the token as authToken, not in the URL.";
const WHITESPACE = "authToken contains whitespace or control characters.";
const scheme = (name: string) => `Unsupported database URL scheme "${name}": use file: or libsql:`;

const keys = async (db: Db) =>
  (await db.client.execute("SELECT key FROM settings ORDER BY key")).rows.map((row) => row[0]);

describe("openDb", () => {
  it("opens a file database and round-trips a typed settings row after migrate", async () => {
    const db = open(fileUrl());
    expect(db.readOnly).toBe(false);

    await migrate(db, migrations);

    const table = await db.client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'",
    );
    expect(table.rows).toHaveLength(1);

    await db.kysely.insertInto("settings").values({ key: "site.name", value: "Reddoor" }).execute();
    const row = await db.kysely
      .selectFrom("settings")
      .select(["key", "value"])
      .where("key", "=", "site.name")
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ key: "site.name", value: "Reddoor" });
  });

  it("has foreign keys on for a fresh connection and after reconnect (the client's default; we set no pragma)", async () => {
    // This guards the client's default. There is no pragma of ours to remove:
    // a local file: connection enforces foreign keys, and reconnect keeps that.
    const db = open(fileUrl());
    await sql`CREATE TABLE parent (id INTEGER PRIMARY KEY)`.execute(db.kysely);
    await sql`CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL REFERENCES parent (id))`.execute(
      db.kysely,
    );
    const pragma = async () =>
      Number((await db.client.execute("PRAGMA foreign_keys")).rows[0]?.[0]);

    expect(await pragma()).toBe(1);
    await db.client.reconnect();
    expect(await pragma()).toBe(1);
    await expect(
      sql`INSERT INTO child (id, parent_id) VALUES (1, 999)`.execute(db.kysely),
    ).rejects.toThrow(/FOREIGN KEY/);
  });

  it("throws a clear error for file::memory:, which two connections cannot share", () => {
    expect(() => openDb({ url: "file::memory:" })).toThrow(/in-memory/);
  });

  it("rolls back a Kysely transaction that throws", async () => {
    const db = open(fileUrl());
    await migrate(db, migrations);

    await expect(
      db.kysely.transaction().execute(async (tx) => {
        await tx.insertInto("settings").values({ key: "k", value: "v" }).execute();
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    const rows = await db.kysely.selectFrom("settings").selectAll().execute();
    expect(rows).toEqual([]);
  });

  it("two handles run contending read-modify-write transactions without losing an update", async () => {
    const url = fileUrl();
    const a = open(url);
    const b = open(url);
    await migrate(a, migrations);
    await a.kysely.insertInto("settings").values({ key: "n", value: "0" }).execute();

    const increment = (db: Db) =>
      db.kysely.transaction().execute(async (tx) => {
        const row = await tx
          .selectFrom("settings")
          .select("value")
          .where("key", "=", "n")
          .executeTakeFirstOrThrow();
        await sleep(50);
        await tx
          .updateTable("settings")
          .set({ value: String(Number(row.value) + 1) })
          .where("key", "=", "n")
          .execute();
      });
    await Promise.all([increment(a), increment(b)]);

    expect(await a.kysely.selectFrom("settings").selectAll().execute()).toEqual([
      { key: "n", value: "2" },
    ]);
  });

  it("a failed deferred foreign-key commit keeps its own error and writes nothing", async () => {
    const db = open(fileUrl());
    await sql`CREATE TABLE p (i INTEGER PRIMARY KEY)`.execute(db.kysely);
    await sql`CREATE TABLE c (i INTEGER REFERENCES p (i) DEFERRABLE INITIALLY DEFERRED)`.execute(
      db.kysely,
    );

    await expect(
      db.kysely.transaction().execute((tx) => sql`INSERT INTO c VALUES (9)`.execute(tx)),
    ).rejects.toThrow(/FOREIGN KEY/);
    expect((await db.client.execute("SELECT * FROM c")).rows).toEqual([]);
  });

  it("a statement that aborts its own transaction reports its error, not the rollback's", async () => {
    const db = open(fileUrl());
    await migrate(db, migrations);
    await db.kysely.insertInto("settings").values({ key: "k", value: "v" }).execute();

    await expect(
      db.kysely
        .transaction()
        .execute((tx) =>
          sql`INSERT OR ROLLBACK INTO settings (key, value) VALUES ('k', 'dup')`.execute(tx),
        ),
    ).rejects.toThrow(/UNIQUE/);
  });

  it("a rollback that fails does not replace the error that caused it", async () => {
    // libsql marks a transaction closed whenever SQL ends it, so the driver
    // skips the rollback in that case. This forces a rollback that fails on a
    // transaction the driver still holds, and checks that the original error wins.
    const db = open(fileUrl());
    const client = db.client;
    const begin = client.transaction.bind(client);
    client.transaction = (async (...args: Parameters<typeof begin>) => {
      const transaction = await begin(...args);
      const rollback = transaction.rollback.bind(transaction);
      transaction.rollback = async () => {
        await rollback();
        throw new Error("rollback failed");
      };
      return transaction;
    }) as typeof begin;
    try {
      await expect(
        db.kysely.transaction().execute(async () => {
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");
    } finally {
      client.transaction = begin;
    }
  });

  it("close() on an unused Db closes the client, and a second close() does not throw", async () => {
    const db = openDb({ url: fileUrl() });
    await db.close();
    expect(db.client.closed).toBe(true);
    await expect(db.close()).resolves.toBeUndefined();
  });

  it("close() after use closes the client", async () => {
    const db = open(fileUrl());
    await sql`SELECT 1`.execute(db.kysely);
    await db.close();
    expect(db.client.closed).toBe(true);
  });

  it("a busy autocommit write is retried, and the healed connection's later writes are seen by others", async () => {
    const url = fileUrl();
    const a = open(url);
    const b = open(url);
    const c = open(url);
    await migrate(a, migrations);

    const hold = a.kysely.transaction().execute(async (tx) => {
      await tx.insertInto("settings").values({ key: "a", value: "" }).execute();
      await sleep(300);
    });
    await sleep(10);
    // Retried until a commits; it must not block the event loop.
    await b.kysely.insertInto("settings").values({ key: "b", value: "" }).execute();
    await hold;
    expect(await keys(c)).toEqual(["a", "b"]);

    await b.kysely.insertInto("settings").values({ key: "b2", value: "" }).execute();
    expect(await keys(c)).toEqual(["a", "b", "b2"]);
  });

  it("a retried autocommit write is visible to other handles", async () => {
    const url = fileUrl();
    const a = open(url);
    const b = open(url);
    const c = open(url);
    await migrate(a, migrations);
    await sql`SELECT 1`.execute(b.kysely);

    const hold = a.kysely.transaction().execute(async (tx) => {
      await tx.insertInto("settings").values({ key: "a", value: "" }).execute();
      await sleep(100);
    });
    await sleep(10);
    await b.kysely.insertInto("settings").values({ key: "b", value: "" }).execute();
    await hold;

    expect(await keys(c)).toEqual(["a", "b"]);
  });

  it("a busy write past the 2 s budget rejects with SQLITE_BUSY, and the connection is healed before the throw", async () => {
    const url = fileUrl();
    const a = open(url);
    const b = open(url);
    const c = open(url);
    await migrate(a, migrations);

    const hold = a.kysely.transaction().execute(async (tx) => {
      await tx.insertInto("settings").values({ key: "a", value: "" }).execute();
      await sleep(2600);
    });
    await sleep(10);
    const started = Date.now();
    const error = await b.kysely
      .insertInto("settings")
      .values({ key: "b", value: "" })
      .execute()
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );
    expect(error).toMatchObject({ code: "SQLITE_BUSY" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(1900);
    await hold;

    await b.kysely.insertInto("settings").values({ key: "b2", value: "" }).execute();
    expect(await keys(c)).toEqual(["a", "b2"]);
  }, 10_000);

  describe("URL checks", () => {
    it.each([
      ["file::memory:", IN_MEMORY],
      [":memory:", scheme("")],
      ["file::memory:?cache=shared", IN_MEMORY],
      ["file:%3Amemory%3A", IN_MEMORY],
      ["file:///:memory:", IN_MEMORY],
      ["file:", IN_MEMORY],
      ["file:x.db?mode=memory", IN_MEMORY],
    ])("refuses the in-memory URL %j with its exact message", (url, message) => {
      expect(refusal(url)).toBe(message);
    });

    it.each([
      ["https://db.example/?authToken=SECRET", scheme("https")],
      ["postgres://u:SECRET@h/db", scheme("postgres")],
      ["x", scheme("x")],
      ["http://example.com:8080", scheme("http")],
    ])("refuses the scheme of %j with its exact message, without the URL", (url, message) => {
      expect(refusal(url)).toBe(message);
      expect(refusal(url)).not.toContain("SECRET");
    });

    it.each([["libsql://db.example?authToken=SECRET"], ["libsql://db.example?AUTHTOKEN=SECRET"]])(
      "refuses a token in the URL %j and never prints it",
      (url) => {
        expect(refusal(url)).toBe(TOKEN_IN_URL);
        expect(refusal(url)).not.toContain("SECRET");
      },
    );

    it("opens and closes a file: path in the temp directory", async () => {
      const db = open(fileUrl());
      expect(db.client.closed).toBe(false);
      await db.close();
      expect(db.client.closed).toBe(true);
    });
  });

  describe("authToken checks", () => {
    it.each(["a b", "a\nb", "\u0000", "   "])(
      "refuses the token %j with the whitespace message, without the value",
      (token) => {
        const message = refusal(fileUrl(), token);
        expect(message).toBe(WHITESPACE);
        expect(message).not.toContain(token);
      },
    );

    it("trims the token and opens", async () => {
      const db = open(fileUrl(), " tok \n");
      await db.close();
      expect(db.client.closed).toBe(true);
    });
  });
});
