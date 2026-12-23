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

function open(url: string): Db {
  const db = openDb({ url });
  opened.push(db);
  return db;
}

const fileUrl = (name = "test.db") => `file:${join(dir, name)}`;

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

  it("enforces foreign keys on every connection to the file", async () => {
    const first = open(fileUrl());
    await sql`CREATE TABLE parent (id INTEGER PRIMARY KEY)`.execute(first.kysely);
    await sql`CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL REFERENCES parent (id))`.execute(
      first.kysely,
    );

    const second = open(fileUrl());
    for (const db of [first, second]) {
      await expect(
        sql`INSERT INTO child (id, parent_id) VALUES (1, 999)`.execute(db.kysely),
      ).rejects.toThrow(/FOREIGN KEY/);
    }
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
});
