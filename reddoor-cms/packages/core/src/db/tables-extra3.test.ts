// Review round 3 rows: each one kills mutants of 0002-tables.ts that no behaviour
// test caught. Runs beside tables.test.ts.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { migrate } from "./migrate.ts";
import { migrations as every } from "./migrations.ts";
import { openDb, type Db } from "./open.ts";

// The two these tests were written for. Each later migration has tests of its own.
const migrations = every.slice(0, 2);

const T = "2026-12-01T00:00:00.000Z";
const STAYS = "SQLITE_CONSTRAINT: the standing release stays";
const NEVER = "SQLITE_CONSTRAINT: assets are never removed";

let dir = "";
let db: Db;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-db-extra3-"));
  db = openDb({ url: `file:${join(dir, "x.db")}` });
  await migrate(db, migrations);
  for (const id of ["a1", "a2"])
    await db.client.execute(
      `INSERT INTO assets (id, filename, mime, size, sha256, store_key, created_by, created_at) VALUES ('${id}', 'f', 'm', 1, 's', 'k', 'u', '${T}')`,
    );
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

async function run(sql: string): Promise<string> {
  try {
    await db.client.execute(sql);
    return "accepted";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

it("Y1 the standing release cannot be deleted whichever of its nullable columns are filled", async () => {
  await db.client.execute(
    `INSERT INTO releases (id, name, status, created_at) VALUES ('r1', 'x', 'open', '${T}')`,
  );
  expect(
    await run(
      `UPDATE releases SET made_from = 'r1', review_asked_by = 'u', reviewer = 'u', review_outcome = 'approved', review_note = 'n', reviewed_by = 'u', reviewed_at = '${T}', recorded_versions = '{}', scheduled_for = '${T}', scheduled_by = 'u', claimed_at = '${T}', published_by = 'u', published_at = '${T}' WHERE standing = 1`,
    ),
  ).toBe("accepted");
  expect(await run("DELETE FROM releases WHERE standing = 1")).toBe(STAYS);
  const { rows } = await db.client.execute("SELECT id FROM releases WHERE standing = 1");
  expect(rows.map((row) => row.id)).toEqual(["next-publish"]);
});

it("Y2 a replaced asset keeps its id", async () => {
  expect(await run("UPDATE assets SET replaced_by = 'a1' WHERE id = 'a2'")).toBe("accepted");
  expect(await run("UPDATE assets SET id = 'z' WHERE id = 'a2'")).toBe(NEVER);
  const { rows } = await db.client.execute("SELECT id FROM assets ORDER BY id");
  expect(rows.map((row) => row.id)).toEqual(["a1", "a2"]);
});

it("Y3 a variant is stored once per asset, signed or not", async () => {
  const variant = (signed: 0 | 1): string =>
    `INSERT INTO asset_variants (asset_id, variant, signed, store_key, created_at) VALUES ('a1', 'w400', ${signed}, 'k', '${T}')`;
  expect(await run(variant(0))).toBe("accepted");
  expect(await run(variant(1))).toBe(
    "SQLITE_CONSTRAINT: UNIQUE constraint failed: asset_variants.asset_id, asset_variants.variant",
  );
});

it("Y4 an asset keeps its id when the same statement changes every other column", async () => {
  expect(
    await run(
      `UPDATE assets SET id = 'z', filename = 'g', mime = 'n', size = 2, width = 3, height = 4, sha256 = 't', alt = 'a', decorative = 1, credit = 'c', tags = '["x"]', store_key = 'l', replaced_by = 'a1', created_by = 'v', created_at = '2026-12-02T00:00:00.000Z', hidden_at = '${T}' WHERE id = 'a2'`,
    ),
  ).toBe(NEVER);
  const { rows } = await db.client.execute(
    "SELECT id, filename, store_key FROM assets ORDER BY id",
  );
  expect(rows.map((row) => [row.id, row.filename, row.store_key])).toEqual([
    ["a1", "f", "k"],
    ["a2", "f", "k"],
  ]);
});
