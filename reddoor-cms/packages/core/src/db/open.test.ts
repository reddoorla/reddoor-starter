import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { inspect } from "node:util";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { Kysely, sql } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LibsqlDialect } from "./dialect.ts";
import { migrate } from "./migrate.ts";
import { migrations } from "./migrations.ts";
import { canonicalDbUrl, openDb, type Db } from "./open.ts";
import type { Database } from "./schema.ts";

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
const BAD_FILE =
  "Unsupported file: database URL. Use file: followed by a plain path to the database file, with no host, query or fragment.";
const BAD_URL =
  "Unsupported database URL. Use file:<path>, libsql://<host>, or http:// on 127.0.0.1, localhost or [::1] for a local server. Pass the token as authToken, not in the URL; the only query allowed is tls=1, or tls=0 on a local host.";
const NOT_A_STRING = "The database URL must be a string.";
const WHITESPACE = "authToken contains whitespace or control characters.";

/** The error canonicalDbUrl throws for this input, or undefined when it accepts it. */
function thrown(input: unknown): unknown {
  try {
    canonicalDbUrl(input);
  } catch (error) {
    return error;
  }
  return undefined;
}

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
      [":memory:", IN_MEMORY],
      ["file::memory:?cache=shared", IN_MEMORY],
      ["file:%3Amemory%3A", IN_MEMORY],
      ["file:///:memory:", IN_MEMORY],
      ["file:", IN_MEMORY],
      ["file:x.db?mode=memory", IN_MEMORY],
    ])("refuses the in-memory URL %j with its exact message", (url, message) => {
      expect(refusal(url)).toBe(message);
    });

    it.each([
      ["https://db.example/?authToken=SECRET"],
      ["postgres://u:SECRET@h/db"],
      ["x"],
      ["http://example.com:8080"],
    ])("refuses the URL %j with the fixed message, without the URL", (url) => {
      expect(refusal(url)).toBe(BAD_URL);
      expect(refusal(url)).not.toContain("SECRET");
    });

    it.each([["libsql://db.example?authToken=SECRET"], ["libsql://db.example?AUTHTOKEN=SECRET"]])(
      "refuses a token in the URL %j and never prints it",
      (url) => {
        expect(refusal(url)).toBe(BAD_URL);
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

/** The error openDb or canonicalDbUrl throws for this input, checked for its class and its fixed message. */
function expectRefused(input: unknown, message: string, kind: ErrorConstructor): void {
  const error = thrown(input);
  expect(error).toBeInstanceOf(kind);
  expect((error as Error).message).toBe(message);
  for (const text of [String(error), (error as Error).stack ?? ""]) {
    expect(text).not.toContain("SECRET");
  }
  // Nothing hangs off the error: no cause, and no hidden property that
  // util.inspect would print.
  expect((error as Error & { cause?: unknown }).cause).toBeUndefined();
  expect(inspect(error, { depth: 9, showHidden: true })).not.toContain("SECRET");
}

describe("canonicalDbUrl", () => {
  it.each([
    ":memory:",
    "file::memory:",
    "file:?mode=memory",
    "file:x1?MODE=memory",
    "file:%3amemory%3a",
    "file:",
    "file:   ",
    "file:\t",
    "file:%20",
    "file://",
    "file://localhost",
    "file::MEMORY:",
  ])("refuses the in-memory URL %j with the in-memory message", (url) => {
    expectRefused(url, IN_MEMORY, Error);
  });

  it.each([
    "file:file:%253amemory%253a",
    "file:file:x2%3fmode=%256demory",
    "file://LOCALHOST",
    "file://?",
    "file://localhost?",
    "file://localhost?tls=1",
    "file:?tls=0",
    "file:#",
    "file:file:",
    "file:FILE:x",
    "file:file:%3fcache=shared",
    "file:?authToken=a",
    "file:file:/x5%3fvfs=memdb",
    "file:x6.db?mode=ro",
    "file:x7?",
    "file:x3%00.db",
    "file:x%1f.db",
    "file:x%7f.db",
    "file:http://127.0.0.1:1",
    "file:%68ttp%3a//127.0.0.1:1",
    "file:libsql://h",
    "file:https://h",
    "file:%66ile:%253amemory%253a",
    "file:C:/x.db",
    "file:////x",
    "file://localhost//x.db",
    "file://SECRET@h/x",
    "file://u:SECRET@/x",
    "file://SECRET/x",
    "file:x.db?authToken=SECRET",
    "file:x.db?tls=SECRET",
    "file:x.db?SECRET",
    "file:x.db#SECRET",
    "file:%zzSECRET",
    "file:x?mode=SECRET",
  ])("refuses the file URL %j with the file message, without the input", (url) => {
    expectRefused(url, BAD_FILE, Error);
  });

  it.each([
    "http://127.0.0.1.evil.example:8080",
    "http://localhost@evil.example",
    "http://127.0.0.1:80@evil.example/",
    "http://localhost:x@evil.example:80",
    "http://[::1]:x",
    "http://[::1]:x@evil.example",
    "http://localhost:80\\@evil.example",
    "http://127.0.0.1:80%40evil.example",
    "http://127.0.0.1:1:@evil.example",
    "HTTP://127.0.0.1:80",
    "http://127.0.0.1:/x@evil.example",
    "http://localhost:80?@evil.example",
    "http://127.0.0.1:@evil.example",
    "libsql://db.example?authToken=SECRET",
    "libsql://db.example?%61uthToken=SECRET",
    "libsql://db.example?auth%54oken=SECRET",
    "libsql://db.example#authToken=SECRET",
    "libsql://db.example?tls=SECRET",
    "libsql://db.example?SECRET",
    "libsql://db.example?jwt=SECRET",
    "libsql://u:SECRET@db.example",
    "libsql://SECRET@db.example",
    "LIBSQL://u:SECRET@h",
    "libsql:SECRET",
    "libsql://[SECRET",
    "libsql://a:b:SECRET",
    "libsql://h:SECRET",
    "libsql://h/%zzSECRET",
    "libsql://SECRET h",
    "libsql://a@SECRET%00",
    "libsql://u:SECRET@h h",
    "SECRET",
    "SECRET:foo",
    "https://u:SECRET@h",
    "FILE:x.db",
    "LIBSQL://db.example",
    "libsql:db.example",
    "libsql://",
    "libsql://db.example?tls=0",
    "libsql://db.example/path",
    "http://localhost:8080#",
    "http://localhost:8080/x",
    "https://db.example",
    "https://localhost:8080",
    "https://127.0.0.1:8080",
    "http://127.0.0.2:8080",
    "http://127.0.0.2:8080?tls=0",
    "http://0.0.0.0:8080",
    "x",
    "",
    "http://127.0.0.1:SECRET",
    "http://[::1]:SECRET",
    "http://127.0.0.1:%zzSECRET@127.0.0.1:1",
    "http://localhost:SECRET@127.0.0.1:1",
    "http://127.0.0.1:SECRET@127.0.0.1:1",
    "http://127.0.0.1:1?authToken=SECRET",
    "http://127.0.0.1:1?AUTHTOKEN=SECRET",
    "http://127.0.0.1:1?auth_token=SECRET",
    "http://127.0.0.1:1?jwt=SECRET",
    "http://127.0.0.1:1?%61uthToken=SECRET",
    "http://127.0.0.1:1?%61uthToken=SECRET#x",
    "http://127.0.0.1:1?tls=0&%61uthToken=SECRET",
    "http://127.0.0.1:1?SECRET",
    "http://127.0.0.1:1?tls=SECRET",
    "http://127.0.0.1:1?tls=0&%74ls=SECRET",
    "http://127.0.0.1:1#authToken=SECRET",
    "http://127.0.0.1:1#SECRET",
    "http://127.0.0.1:1/SECRET",
    "http://127.0.0.1:1?x=1#SECRET",
    "http://127.0.0.1:1?x=%zzSECRET",
    "http://127.0.0.1:1?authToken",
    "http://127.0.0.1:1?%61uthToken=SECRET%0Ax",
    "http://127.0.0.1:1?%61uthToken=SECRET%00",
    "http://127.0.0.1:1?%61uthToken=SECRET%20x",
    "http://127.0.0.1:1?a=1?%61uthToken=SECRET",
    "libsql://db.example?tls=1&SECRET=1",
    "http://localhost:8080?tls=1",
    "http://127.0.0.1:1?tls=1",
    "libsql://db.example?tls=1&tls=0",
    "http://localhost.evil.example:80",
    "http://evillocalhost:80",
    "http://[::]:80",
    "http://localhost:80\\",
    "libsql://SECRET%40evil.example",
    "libsql://evil.example%2F.db.example",
    "libsql://SECRET%20x",
    "libsql://bücher.example",
    "http://127.0.0.1:1\n",
    "http://127.0.0.1:1\t",
    "http://127.0.0.1:1 ",
    "http://127.0.0.1:1#SECRET",
    "http://localhost:1?tls=0&x=SECRET",
  ])("refuses the server URL %j with the fixed message, without the input", (url) => {
    expectRefused(url, BAD_URL, Error);
  });

  it.each(["http://127.0.0.1:1?authToken=SECRET", "http://127.0.0.1:1?tls=SECRET"])(
    "refuses the loopback query %j with the server message",
    (url) => {
      expectRefused(url, BAD_URL, Error);
    },
  );

  it.each([
    5,
    null,
    undefined,
    { toString: () => "SECRET" },
    ["file:SECRET"],
    new URL("https://u:SECRET@h/"),
  ])("refuses the non-string %j with a TypeError", (value) => {
    expectRefused(value, NOT_A_STRING, TypeError);
  });

  it.each([
    ["file:./x4.db", "file:./x4.db"],
    ["file:c%20d.db", "file:c%20d.db"],
    ["file:%253amemory%253a", "file:%253amemory%253a"],
    ["file:/abs/x.db", "file:/abs/x.db"],
    ["file:///abs/x.db", "file:/abs/x.db"],
    ["file://localhost/abs/x.db", "file:/abs/x.db"],
    ["file:/nonexist/SECRET", "file:/nonexist/SECRET"],
    ["file:a/b:c.db", "file:a/b:c.db"],
    ["file:./a:b.db", "file:./a:b.db"],
    ["libsql://xn--bcher-kva.example", "libsql://xn--bcher-kva.example"],
    ["http://127.0.0.1:80", "http://127.0.0.1"],
    ["http://127.0.0.1:8080", "http://127.0.0.1:8080"],
    ["http://LOCALHOST:8080", "http://localhost:8080"],
    ["http://127.1:8080", "http://127.0.0.1:8080"],
    ["http://0x7f.1:8080", "http://127.0.0.1:8080"],
    ["http://[::1]:8080", "http://[::1]:8080"],
    ["http://localhost:8080/", "http://localhost:8080"],
    ["http://localhost:8080?", "http://localhost:8080"],
    ["http://localhost:8080?tls=0", "http://localhost:8080?tls=0"],
    ["libsql://db.example", "libsql://db.example"],
    ["libsql://db.example:443/", "libsql://db.example:443"],
    ["libsql://db.example?tls=1", "libsql://db.example?tls=1"],
    ["libsql://127.0.0.1:8080?tls=0", "libsql://127.0.0.1:8080?tls=0"],
    ["libsql://localhost:8080?tls=0", "libsql://localhost:8080?tls=0"],
    ["libsql://[::1]:8080?tls=0", "libsql://[::1]:8080?tls=0"],
    ["libsql://localhost:8080?tls=1", "libsql://localhost:8080?tls=1"],
    ["libsql://127.0.0.1:8080?tls=1", "libsql://127.0.0.1:8080?tls=1"],
    ["libsql://a~b.example", "libsql://a~b.example"],
  ])("accepts %j and returns %j", (url, returned) => {
    expect(canonicalDbUrl(url)).toBe(returned);
  });
});

describe("canonicalDbUrl, review round 4", () => {
  // A host that the https: parser refuses is a refusal here, with the fixed
  // message: the client would rebuild it as https: and Node would echo it.
  it.each([
    "libsql://SECRET.1",
    "libsql://SECRET.0x1",
    "libsql://1.2.3.4.SECRET.5",
    "libsql://SECRET..1",
    "libsql://999.SECRET.1",
    "libsql://[SECRET]",
    "libsql://SECRET^x",
    "libsql://SECRET|x",
    "libsql://SECRET<x",
    "libsql://SECRET\u007f.example",
    "http://127.0.0.1:1\r",
    "http://127.0.0.1:1\u0000",
    "libsql://db.exa\u200bmple",
    "libsql://db.exa\u00e9mple",
    "libsql://SECRET.1:8080",
    "libsql://SECRET.1?tls=1",
    "libsql://db%2eexample",
  ])("refuses the malformed host in %j with the fixed message, without the input", (url) => {
    expectRefused(url, BAD_URL, Error);
  });

  // Node 22's URL parser refuses these hosts and Node 24's accepts them, so
  // the test allows either, and only requires that a refusal leaks nothing.
  it("a host the runtime's URL parser may or may not accept never leaks", () => {
    for (const url of ["libsql://xn--SECRET", "libsql://xn--SECRET:8080"]) {
      try {
        opened.push(openDb({ url }));
      } catch (error) {
        const e = error as Error;
        expect(e.message).toBe(BAD_URL);
        expect(e.cause).toBeUndefined();
        expect(inspect(error, { depth: 9, showHidden: true })).not.toContain("SECRET");
      }
    }
  });

  it.each([
    ["libsql://db-1.turso.io", "libsql://db-1.turso.io"],
    ["libsql://1.2.3.4", "libsql://1.2.3.4"],
    ["libsql://db.example:443", "libsql://db.example:443"],
    ["libsql://a_b.example", "libsql://a_b.example"],
    ["http://[::1]:8080", "http://[::1]:8080"],
    ["libsql://[::1]:8080?tls=1", "libsql://[::1]:8080?tls=1"],
  ])("accepts the server URL %j and returns %j", (url, returned) => {
    expect(canonicalDbUrl(url)).toBe(returned);
  });

  it.each(["file:a1:x", "file:a+b:x", "file:a.b:x", "file:a-b:x", "file:A:x"])(
    "refuses the file URL %j, whose scheme-like prefix has only characters inside the scheme class",
    (url) => {
      expectRefused(url, BAD_FILE, Error);
    },
  );

  it.each([
    ["file:1a:x.db", "file:1a:x.db"],
    ["file:+a:x.db", "file:+a:x.db"],
    ["file:a/b+c:d.db", "file:a/b+c:d.db"],
  ])("accepts the file URL %j and returns %j", (url, returned) => {
    expect(canonicalDbUrl(url)).toBe(returned);
  });
});

describe("openDb opens the accepted server URLs", () => {
  it.each([
    "libsql://db.example",
    "libsql://db.example:443/",
    "libsql://db.example?tls=1",
    "libsql://127.0.0.1:8080?tls=0",
    "libsql://[::1]:8080?tls=0",
    "libsql://localhost:8080?tls=0",
    "libsql://localhost:8080?tls=1",
    "libsql://127.0.0.1:8080?tls=1",
    "libsql://a~b.example",
    "http://127.0.0.1:80",
    "http://127.0.0.1:8080",
    "http://LOCALHOST:8080",
    "http://127.1:8080",
    "http://0x7f.1:8080",
    "http://localhost:8080/",
    "http://localhost:8080?",
    "http://localhost:8080?tls=0",
    "libsql://xn--bcher-kva.example",
    "libsql://db-1.turso.io",
    "libsql://1.2.3.4",
    "libsql://db.example:443",
    "libsql://a_b.example",
    "http://[::1]:8080",
    "libsql://[::1]:8080?tls=1",
  ])("does not throw for %j, and the handle closes", (url) => {
    expect(() => open(url)).not.toThrow();
  });
});

describe("openDb checks, through the public entry point", () => {
  it.each([
    ["https://db.example", BAD_URL],
    ["file::memory:", IN_MEMORY],
    ["file://x@h/y", BAD_FILE],
  ])("throws the fixed message for %j from openDb", (url, message) => {
    expect(() => openDb({ url })).toThrow(new Error(message));
  });

  it("throws the non-string message from openDb for a number URL", () => {
    expect(() => openDb({ url: 5 as unknown as string })).toThrow(new TypeError(NOT_A_STRING));
  });

  it("opens file://localhost plus an absolute path at that path, and another handle reads the row", async () => {
    const path = join(dir, "local.db");
    const writer = open(`file://localhost${path}`);
    await sql`CREATE TABLE t (x INTEGER)`.execute(writer.kysely);
    await sql`INSERT INTO t VALUES (1)`.execute(writer.kysely);

    const reader = open(`file:${path}`);
    const rows = (await reader.client.execute("SELECT x FROM t")).rows;
    expect(rows.map((row) => row.x)).toEqual([1]);
  });

  it.each([
    5,
    null,
    { a: "SECRET" },
    ["SECRET"],
    { trim: () => "SECRET" },
    Buffer.from("SECRET"),
    true,
  ])("refuses the non-string authToken %j with a TypeError that never prints it", (token) => {
    const error = (() => {
      try {
        openDb({ url: fileUrl(), authToken: token as unknown as string });
      } catch (caught) {
        return caught;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toBe("authToken must be a string.");
    expect(String(error)).not.toContain("SECRET");
  });

  it("opens with no authToken", () => {
    expect(refusal(fileUrl(), undefined)).toBeUndefined();
  });
});

describe("openDb, one connection and the token in the query", () => {
  it.each(["a\u001fb", "a\u007fb"])("X13 refuses the control character in %j", (token) => {
    expect(refusal(fileUrl(), token)).toBe(WHITESPACE);
  });

  it("X1 a non-busy error is thrown at once, tried once, with no reconnect", async () => {
    const db = open(fileUrl());
    await migrate(db, migrations);
    await db.kysely.insertInto("settings").values({ key: "k", value: "" }).execute();
    let calls = 0;
    const real = db.client.execute.bind(db.client) as (s: unknown) => Promise<unknown>;
    db.client.execute = ((s: unknown) => (calls++, real(s))) as typeof db.client.execute;
    await expect(
      db.kysely.insertInto("settings").values({ key: "k", value: "" }).execute(),
    ).rejects.toThrow(/UNIQUE/);
    expect(calls).toBe(1);
  });

  it("X2 a remote busy error goes to the caller: one try, no reconnect", async () => {
    const { log, kysely } = fakeClient("http");
    await expect(sql`SELECT 1`.execute(kysely)).rejects.toMatchObject({ code: "SQLITE_BUSY" });
    expect(log).toEqual({ execute: 1, reconnect: 0 });
  });

  it("X3 the local retry stops between 2.0 s and 2.2 s, about every 20 ms, healing each time", async () => {
    const { log, kysely } = fakeClient("file");
    const start = Date.now();
    await expect(sql`SELECT 1`.execute(kysely)).rejects.toMatchObject({ code: "SQLITE_BUSY" });
    expect(Date.now() - start).toBeGreaterThanOrEqual(2000);
    expect(Date.now() - start).toBeLessThan(2200);
    expect(log.execute).toBeGreaterThan(20);
    expect(log.reconnect).toBe(log.execute);
  });

  it("X4 a busy statement inside a transaction is not retried", async () => {
    const db = open(fileUrl());
    const begin = db.client.transaction.bind(db.client);
    let calls = 0;
    db.client.transaction = (async (mode: "write") => {
      const t = await begin(mode);
      t.execute = async () => {
        calls++;
        throw busy();
      };
      return t;
    }) as typeof db.client.transaction;
    await expect(
      db.kysely.transaction().execute((tx) => sql`SELECT 1`.execute(tx)),
    ).rejects.toMatchObject({ code: "SQLITE_BUSY" });
    expect(calls).toBe(1);
  });

  it("X5 one pinned connection runs statements after a committed and a rolled-back transaction", async () => {
    const db = open(fileUrl());
    await migrate(db, migrations);
    await db.kysely.connection().execute(async (c) => {
      await c
        .transaction()
        .execute((tx) => tx.insertInto("settings").values({ key: "a", value: "" }).execute());
      await c.insertInto("settings").values({ key: "b", value: "" }).execute();
    });
    await db.kysely.connection().execute(async (c) => {
      await c
        .transaction()
        .execute(async () => {
          throw new Error("boom");
        })
        .catch(() => undefined);
      await c.insertInto("settings").values({ key: "c", value: "" }).execute();
    });
    const rows = await db.kysely.selectFrom("settings").select("key").orderBy("key").execute();
    expect(rows.map((r) => r.key)).toEqual(["a", "b", "c"]);
  });

  it("X7 reports insertId", async () => {
    const db = open(fileUrl());
    await sql`CREATE TABLE settings (key TEXT, value TEXT)`.execute(db.kysely);
    const r = await db.kysely
      .insertInto("settings")
      .values({ key: "a", value: "" })
      .executeTakeFirstOrThrow();
    expect(r.insertId).toBe(1n);
  });

  it("X8 stream() says it is unsupported", async () => {
    const db = open(fileUrl());
    await expect(async () => {
      for await (const _ of db.kysely.selectFrom("settings").selectAll().stream()) void _;
    }).rejects.toThrow(/streamQuery is not supported/);
  });

  it("X14 the trimmed token reaches the server", async () => {
    const seen: (string | undefined)[] = [];
    const server = createServer((req, res) => {
      seen.push(req.headers.authorization);
      res.statusCode = 500;
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const db = openDb({
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      authToken: " tok \n",
    });
    try {
      await db.client.execute("SELECT 1").catch(() => undefined);
    } finally {
      await db.close();
      server.close();
    }
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set(["Bearer tok"]));
  });

  it("X31 a Db has one connection: a raw client call during a transaction is refused", async () => {
    for (const authToken of [undefined, "tok"]) {
      const db = openDb(
        authToken === undefined ? { url: fileUrl() } : { url: fileUrl(), authToken },
      );
      opened.push(db);
      await db.kysely.transaction().execute(async () => {
        await expect(db.client.execute("SELECT 1")).rejects.toMatchObject({
          code: "TRANSACTION_ACTIVE",
        });
      });
    }
  });

  it("INSERT OR ROLLBACK inside a transaction leaves the Db usable", async () => {
    const db = open(fileUrl());
    await db.client.execute("CREATE TABLE t (x UNIQUE)");
    await sql`INSERT INTO t VALUES (1)`.execute(db.kysely);
    await expect(
      db.kysely
        .transaction()
        .execute((tx) => sql`INSERT OR ROLLBACK INTO t VALUES (1)`.execute(tx)),
    ).rejects.toThrow(/UNIQUE/);
    await sql`INSERT INTO t VALUES (2)`.execute(db.kysely);
  });

  it("Y3 a token in the fragment is refused without printing it", () => {
    expect(refusal("libsql://h.example#authToken=SECRET")).toBe(BAD_URL);
    expect(refusal("libsql://h.example#authToken=SECRET")).not.toContain("SECRET");
  });

  it("Y4 a percent-encoded authToken parameter is refused with the fixed message", () => {
    expect(refusal("libsql://h.example?auth%54oken=SECRET")).toBe(BAD_URL);
  });

  it("Y5 a URL that is not a string is refused with the non-string message", () => {
    expect(() => openDb({ url: undefined as unknown as string })).toThrow(
      new TypeError(NOT_A_STRING),
    );
  });

  it("Y6 userinfo in the URL never reaches an error message", async () => {
    let text = "";
    try {
      const db = openDb({ url: "libsql://u:SECRET@127.0.0.1/db" });
      await db.client.execute("SELECT 1").catch((e: Error) => (text = e.message));
      await db.close();
    } catch (e) {
      text = (e as Error).message;
    }
    expect(text).toBe(BAD_URL);
    expect(text).not.toContain("SECRET");
  });
});

/** A client whose every execute is busy, for the retry rules. */
function busy() {
  return Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
}

function fakeClient(protocol: string) {
  const log = { execute: 0, reconnect: 0 };
  const client = {
    protocol,
    closed: false,
    execute: async () => {
      log.execute++;
      throw busy();
    },
    reconnect: async () => void log.reconnect++,
    close: () => {},
  } as unknown as Client;
  return { log, kysely: new Kysely<Database>({ dialect: new LibsqlDialect(client) }) };
}
