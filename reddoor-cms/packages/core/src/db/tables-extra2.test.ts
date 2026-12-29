// Review round 2 rows: each one kills mutants of 0002-tables.ts that only the
// stored-SQL comparison (E1) caught. Runs beside tables.test.ts.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InValue } from "@libsql/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { migrate } from "./migrate.ts";
import { migrations as every } from "./migrations.ts";
import { openDb, type Db } from "./open.ts";

// The two these tests were written for. Each later migration has tests of its own.
const migrations = every.slice(0, 2);

type Row = Record<string, InValue>;

const T = "2026-12-01T00:00:00.000Z";
const LATER = "2026-12-31T00:00:00.000Z";
const STAYS = "SQLITE_CONSTRAINT: the standing release stays";
const APPEND = "SQLITE_CONSTRAINT: append-only";
const NEVER = "SQLITE_CONSTRAINT: assets are never removed";

let dir = "";
let db: Db;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-db-extra2-"));
  db = openDb({ url: `file:${join(dir, "x.db")}` });
  await migrate(db, migrations);
  for (const [table, row] of SEED) await insert(table, row);
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

// The outcome of one statement run outside a transaction: "accepted", or the whole message.
async function run(sql: string, args: InValue[] = []): Promise<string> {
  try {
    await db.client.execute({ sql, args });
    return "accepted";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function insert(table: string, row: Row): Promise<void> {
  const columns = Object.keys(row);
  await db.client.execute({
    sql: `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    args: Object.values(row),
  });
}

async function values(sql: string): Promise<unknown[][]> {
  const { rows, columns } = await db.client.execute(sql);
  return rows.map((row) => columns.map((column) => row[column]));
}

const asset = (id: string): Row => ({
  id,
  filename: "file.jpg",
  mime: "image/jpeg",
  size: 1,
  width: 1,
  height: 1,
  sha256: "sha",
  alt: "alt",
  decorative: 0,
  credit: "credit",
  tags: '["tag"]',
  store_key: "key",
  replaced_by: null,
  created_by: "user:u1",
  created_at: T,
  hidden_at: null,
});
const revision = (id: number, more: Row = {}): Row => ({
  id,
  document_id: "d1",
  data: '{"a":1}',
  meta: '{"m":1}',
  uid: "home",
  tags: '["tag"]',
  reason: "edit",
  release_id: null,
  author: "user:u1",
  created_at: T,
  ...more,
});
const audit = (id: string, more: Row = {}): Row => ({
  id,
  at: T,
  actor: "user:u1",
  action: "act",
  object: "obj",
  detail: '{"d":1}',
  result: "ok",
  ...more,
});
const release = (id: string, status = "open"): Row => ({
  id,
  name: "Release",
  status,
  created_at: T,
});

// Rows in the states a guard could wrongly make an exception for.
const SEED: Array<[string, Row]> = [
  [
    "documents",
    { id: "d1", type: "page", lang: "en", locale_group: "g1", created_at: T, created_by: "u" },
  ],
  ["releases", release("r1")],
  ["releases", release("r2", "closed")],
  ["revisions", revision(1)],
  ["revisions", revision(2, { reason: "publish", release_id: "r1" })],
  ["assets", asset("a1")],
  ["assets", asset("a2")],
  ["assets", { ...asset("a3"), hidden_at: T }],
  ["assets", { ...asset("a4"), replaced_by: "a1" }],
  ["assets", asset("a5")],
  ["asset_variants", { asset_id: "a5", variant: "w400", signed: 0, store_key: "k", created_at: T }],
  ["audit", audit("m1")],
  ["audit", audit("m2", { result: "refused", object: null })],
  ["setup_codes", { hash: "m1", used_at: T, user_id: null }],
  ["setup_codes", { hash: "m2", used_at: T, user_id: "user-1" }],
];

const GUARDED = {
  revisions: "SELECT * FROM revisions ORDER BY id",
  audit: "SELECT * FROM audit ORDER BY id",
  setup_codes: "SELECT * FROM setup_codes ORDER BY hash",
  assets: "SELECT * FROM assets ORDER BY id",
  releases: "SELECT * FROM releases ORDER BY id",
};
async function snapshot(): Promise<Record<string, unknown[][]>> {
  const all: Record<string, unknown[][]> = {};
  for (const [table, sql] of Object.entries(GUARDED)) all[table] = await values(sql);
  return all;
}

// Each statement runs outside a transaction and must be refused with exactly this
// message, and must leave every row of the guarded tables as it was.
const REFUSED: Array<[string, string]> = [
  // Every row is guarded, whatever it holds: a published revision, a refused audit
  // entry, a code with a user, an asset that is hidden, replaced or has variants.
  ["UPDATE revisions SET author = 'x' WHERE id = 1", APPEND],
  ["UPDATE revisions SET author = 'x' WHERE id = 2", APPEND],
  ["DELETE FROM revisions WHERE id = 1", APPEND],
  ["DELETE FROM revisions WHERE id = 2", APPEND],
  ["UPDATE audit SET actor = 'x' WHERE id = 'm1'", APPEND],
  ["UPDATE audit SET actor = 'x' WHERE id = 'm2'", APPEND],
  ["DELETE FROM audit WHERE id = 'm1'", APPEND],
  ["DELETE FROM audit WHERE id = 'm2'", APPEND],
  ["UPDATE setup_codes SET used_at = 'x' WHERE hash = 'm1'", APPEND],
  ["UPDATE setup_codes SET used_at = 'x' WHERE hash = 'm2'", APPEND],
  ["DELETE FROM setup_codes WHERE hash = 'm1'", APPEND],
  ["DELETE FROM setup_codes WHERE hash = 'm2'", APPEND],
  ...["a1", "a2", "a3", "a4", "a5"].map((id): [string, string] => [
    `DELETE FROM assets WHERE id = '${id}'`,
    NEVER,
  ]),
  // A replace is refused whether the new row's other columns are the old ones or not.
  ...['{"a":1}', "{}"].map((data): [string, string] => [
    `REPLACE INTO revisions (id, document_id, data, reason, author, created_at) VALUES (1, 'd1', '${data}', 'edit', 'x', '${T}')`,
    APPEND,
  ]),
  ...["user:u1", "x"].map((actor): [string, string] => [
    `REPLACE INTO audit (id, at, actor, action, result) VALUES ('m1', '${T}', '${actor}', 'x', 'ok')`,
    APPEND,
  ]),
  ...["m1", "m2"].flatMap((hash) =>
    [T, LATER].map((at): [string, string] => [
      `REPLACE INTO setup_codes (hash, used_at) VALUES ('${hash}', '${at}')`,
      APPEND,
    ]),
  ),
  // The guard runs first: OR IGNORE cannot turn a change that also breaks another
  // constraint into a silent success.
  ["UPDATE OR IGNORE revisions SET reason = 'bad' WHERE id = 1", APPEND],
  ["UPDATE OR IGNORE audit SET detail = '{' WHERE id = 'm1'", APPEND],
  ["UPDATE OR IGNORE setup_codes SET hash = 'm2' WHERE hash = 'm1'", APPEND],
  ["UPDATE OR IGNORE assets SET id = 'a2' WHERE id = 'a1'", NEVER],
  ["UPDATE OR IGNORE releases SET standing = 0, status = 'bad' WHERE standing = 1", STAYS],
  ["UPDATE releases SET standing = 0, status = 'bad' WHERE standing = 1", STAYS],
  ["UPDATE OR IGNORE releases SET standing = 0, review_outcome = 'bad' WHERE standing = 1", STAYS],
  // An asset's id: up, down, case only, null, on a hidden asset.
  ["UPDATE assets SET id = 'z' WHERE id = 'a2'", NEVER],
  ["UPDATE assets SET id = '0' WHERE id = 'a2'", NEVER],
  ["UPDATE assets SET id = 'A2' WHERE id = 'a2'", NEVER],
  ["UPDATE assets SET id = NULL WHERE id = 'a2'", NEVER],
  ["UPDATE assets SET id = 'z' WHERE id = 'a3'", NEVER],
  // A refusal on a later row undoes the earlier rows of the same statement.
  ["UPDATE assets SET alt = 'x', id = CASE id WHEN 'a5' THEN 'z' ELSE id END", NEVER],
  [
    `INSERT INTO assets (id, filename, mime, size, sha256, store_key, created_by, created_at) VALUES ('n1', 'f', 'm', 1, 's', 'k', 'u', '${T}'), ('a1', 'f', 'm', 1, 's', 'k', 'u', '${T}') ON CONFLICT (id) DO UPDATE SET id = 'z'`,
    NEVER,
  ],
  // The standing release keeps its exact id.
  ["UPDATE releases SET id = 'next-publish-2' WHERE standing = 1", STAYS],
  ["UPDATE releases SET id = 'NEXT-PUBLISH' WHERE standing = 1", STAYS],
  [
    `REPLACE INTO releases (id, name, standing, status, created_at) VALUES ('next-publish-2', 'x', 1, 'open', '${T}')`,
    STAYS,
  ],
  [
    `REPLACE INTO releases (id, name, standing, status, created_at) VALUES ('NEXT-PUBLISH', 'x', 1, 'open', '${T}')`,
    STAYS,
  ],
  // An ordinary release that is not open cannot take its place either.
  ["UPDATE OR REPLACE releases SET id = 'next-publish' WHERE id = 'r2'", STAYS],
  // The named constraints, by their exact names.
  [
    "UPDATE releases SET status = 'closed' WHERE standing = 1",
    "SQLITE_CONSTRAINT: CHECK constraint failed: standing_is_open",
  ],
  [
    `INSERT INTO tokens (id, name, hash, prefix, scope, role, expires_at, created_by, created_at) VALUES ('t', 'n', 'h', 'p', 'full', 'viewer', '${T}', 'u', '${T}')`,
    "SQLITE_CONSTRAINT: CHECK constraint failed: expires_after_created",
  ],
  [
    `INSERT INTO invites (id, hash, email, emailed, expires_at, created_by) VALUES ('i', 'h', 'e', 0, '${T}', 'u')`,
    "SQLITE_CONSTRAINT: CHECK constraint failed: role_or_user",
  ],
];

it("X1 refuses each statement with the exact message, and changes no row", async () => {
  const before = await snapshot();
  for (const [statement, message] of REFUSED) {
    expect(await run(statement), statement).toBe(message);
    expect(await snapshot(), statement).toEqual(before);
  }
});

it("X2 a renamed standing release still cannot be deleted", async () => {
  expect(await run("UPDATE releases SET name = 'Renamed' WHERE standing = 1")).toBe("accepted");
  expect(await run("DELETE FROM releases WHERE standing = 1")).toBe(STAYS);
  expect(await values("SELECT id, name FROM releases WHERE standing = 1")).toEqual([
    ["next-publish", "Renamed"],
  ]);
});

it("X3 takes new audit entries and setup codes on either side of the stored ones", async () => {
  for (const id of ["a", "z", "M1", ""]) {
    await insert("audit", audit(id));
    await insert("setup_codes", { hash: id, used_at: T });
  }
  expect(await values("SELECT (SELECT COUNT(*) FROM audit), COUNT(*) FROM setup_codes")).toEqual([
    [6, 6],
  ]);
});

// Two rows of each table that are the same but for the key, every column that can
// hold a value holding one.
const token = (id: string): Row => ({
  id,
  name: "name",
  hash: id,
  prefix: "pre",
  scope: "full",
  role: "viewer",
  expires_at: LATER,
  last_used_at: T,
  revoked_at: T,
  held: 0,
  created_by: "user:u1",
  created_at: T,
});
const invite = (id: string, who: Row): Row => ({
  id,
  hash: id,
  email: "e@example.com",
  emailed: 0,
  expires_at: LATER,
  used_at: T,
  created_by: "user:u1",
  ...who,
});
const twin = (id: string): Array<[string, Row]> => [
  [
    "documents",
    {
      id,
      type: "page",
      uid: id,
      lang: "en",
      locale_group: "group",
      published_revision: 1,
      last_draft_version: 1,
      first_published_at: T,
      last_published_at: T,
      archived_at: T,
      created_at: T,
      created_by: "user:u1",
    },
  ],
  [
    "releases",
    {
      id,
      name: "name",
      standing: 0,
      made_from: "r1",
      status: "scheduled",
      review_asked_by: "user:u1",
      reviewer: "user:u2",
      review_outcome: "approved",
      review_note: "note",
      reviewed_by: "user:u2",
      reviewed_at: T,
      recorded_versions: '{"d1":1}',
      scheduled_for: T,
      scheduled_by: "user:u1",
      claimed_at: T,
      published_by: "user:u1",
      published_at: T,
      created_at: T,
      created_by: "user:u1",
    },
  ],
  [
    "drafts",
    {
      document_id: id,
      release_id: "r1",
      base_revision: 1,
      data: '{"a":1}',
      uid: "home",
      version: 1,
      meta: '{"m":1}',
      unpublish: 0,
      updated_by: "user:u1",
      updated_at: T,
    },
  ],
  [
    "deploys",
    {
      id,
      release_id: "r1",
      target_revision: 1,
      requested_at: T,
      hook_sent_at: T,
      hook_status: 200,
      attempts: 1,
      live_at: T,
    },
  ],
  ["assets", { ...asset(id), replaced_by: "a1", hidden_at: T }],
  ["asset_variants", { asset_id: "a1", variant: id, signed: 0, store_key: "key", created_at: T }],
  [
    "uploads",
    {
      id,
      filename: "file",
      declared_size: 1,
      parts_received: 1,
      bytes_received: 1,
      created_by: "user:u1",
      expires_at: T,
    },
  ],
  [
    "comments",
    {
      id,
      document_id: "d1",
      release_id: "r1",
      slice_id: "slice",
      field_path: "path",
      body: "body",
      author: "user:u1",
      created_at: T,
      resolved_at: T,
      resolved_by: "user:u1",
      parent_id: null,
    },
  ],
  ["locks", { document_id: id, holder: "user:u1", tab: "tab", expires_at: T }],
  ["tokens", token(id)],
  ["invites", invite(`${id}r`, { role: "viewer" })],
  ["invites", invite(`${id}u`, { user_id: "user-1" })],
  ["setup_codes", { hash: id, used_at: T, user_id: "user-1" }],
  ["limits", { key: id, count: 1, window_ends_at: T }],
  ["audit", audit(id)],
];

it("X4 keeps two rows of each table that differ only in the key, and in its case alone", async () => {
  // Case alone also shows that no key, hash or uid is compared without case.
  for (const id of ["twin", "TWIN"]) for (const [table, row] of twin(id)) await insert(table, row);
  await insert("comments", { ...twin("reply1")[7]?.[1], parent_id: "twin" });
  await insert("comments", { ...twin("reply2")[7]?.[1], parent_id: "twin" });
  await insert("revisions", revision(8, { release_id: "r1" }));
  await insert("revisions", revision(9, { release_id: "r1" }));
  const stored = await values(
    "SELECT (SELECT COUNT(*) FROM documents WHERE lower(id) = 'twin'), (SELECT COUNT(*) FROM releases WHERE lower(id) = 'twin'), (SELECT COUNT(*) FROM tokens), (SELECT COUNT(*) FROM invites), (SELECT COUNT(*) FROM comments)",
  );
  expect(stored).toEqual([[2, 2, 2, 4, 4]]);
});

it("X5 compares every text column with case", async () => {
  await insert("revisions", revision(8, { release_id: "r1" }));
  for (const [table, row] of twin("twin")) await insert(table, row);
  await insert("comments", { ...twin("reply")[7]?.[1], parent_id: "twin" });
  let compared = 0;
  const { rows: tables } = await db.client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'cms_%' AND name <> 'settings'",
  );
  for (const table of tables.map((row) => String(row.name))) {
    const { rows } = await db.client.execute(`PRAGMA table_info(${table})`);
    for (const column of rows.filter((r) => r.type === "TEXT").map((r) => String(r.name))) {
      // A stored value with a letter in it, looked up in the other case.
      const [found] = await values(
        `SELECT ${column} FROM ${table} WHERE upper(${column}) <> lower(${column}) LIMIT 1`,
      );
      const value = String(found?.[0]);
      expect(found, `${table}.${column} has a value to compare`).toBeDefined();
      const other = value === value.toLowerCase() ? value.toUpperCase() : value.toLowerCase();
      const hit = await db.client.execute({
        sql: `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ? AND CAST(${column} AS BLOB) <> CAST(? AS BLOB)`,
        args: [other, other],
      });
      expect(Number(hit.rows[0]?.n), `${table}.${column}`).toBe(0);
      compared += 1;
    }
  }
  expect(compared).toBeGreaterThan(100);
});

it("X6 a flag is 0 or 1, never between, and a listed value is written in lower case", async () => {
  const flags: Array<[string, Row, string]> = [
    ["drafts", twin("d1")[2]?.[1] ?? {}, "unpublish"],
    ["releases", release("f"), "standing"],
    ["assets", asset("f"), "decorative"],
    ["asset_variants", twin("f")[5]?.[1] ?? {}, "signed"],
    ["tokens", token("f"), "held"],
    ["invites", invite("f", { role: "viewer" }), "emailed"],
  ];
  for (const [table, row, column] of flags)
    await expect(insert(table, { ...row, [column]: 0.5 }), `${table}.${column}`).rejects.toThrow(
      "CHECK constraint failed",
    );
  const listed: Array<[string, Row]> = [
    ["revisions", revision(9, { reason: "Edit" })],
    ["releases", release("f", "Closed")],
    ["releases", { ...release("f"), review_outcome: "Approved" }],
    ["tokens", { ...token("f"), scope: "Full" }],
    ["tokens", { ...token("f"), role: "Viewer" }],
    ["invites", invite("f", { role: "Viewer" })],
  ];
  for (const [table, row] of listed)
    await expect(insert(table, row), table).rejects.toThrow("CHECK constraint failed");
});

it("X7 only assets, audit and setup_codes have no rowid, and no table is STRICT", async () => {
  const { rows } = await db.client.execute("PRAGMA table_list");
  const own = rows.filter(
    (r) => r.schema === "main" && !/^(sqlite_|cms_|settings)/.test(String(r.name)),
  );
  expect(own).toHaveLength(15);
  expect(
    own
      .filter((r) => Number(r.wr) === 1)
      .map((r) => String(r.name))
      .sort(),
  ).toEqual(["assets", "audit", "setup_codes"]);
  expect(own.filter((r) => Number(r.strict) === 1)).toEqual([]);
});

it("X8 a delete of every release undoes the rows it removed before the standing one", async () => {
  // Rewriting the standing row whole is allowed, and gives it the highest rowid, so
  // a delete reaches the ordinary releases first.
  expect(
    await run(
      `REPLACE INTO releases (id, name, standing, status, created_at) VALUES ('next-publish', 'x', 1, 'open', '${T}')`,
    ),
  ).toBe("accepted");
  expect(await run("DELETE FROM releases WHERE id <> 'r1'")).toBe(STAYS);
  expect(await values("SELECT id FROM releases ORDER BY rowid")).toEqual([
    ["r1"],
    ["r2"],
    ["next-publish"],
  ]);
});

it("X9 of every word the stored table names, a listed column takes its own list and no other", async () => {
  const lists: Array<[string, (value: string) => Row, string[]]> = [
    [
      "revisions",
      (reason) => revision(9, { reason }),
      "import edit review approve schedule publish unpublish restore conflict".split(" "),
    ],
    [
      "releases",
      (status) => release("f", status),
      "open in_review approved scheduled publishing published failed closed".split(" "),
    ],
    [
      "releases",
      (review_outcome) => ({ ...release("f"), review_outcome }),
      ["approved", "changes_asked"],
    ],
    ["tokens", (scope) => ({ ...token("f"), scope }), ["full", "export"]],
    ["tokens", (role) => ({ ...token("f"), role }), ["viewer", "editor", "publisher", "admin"]],
    ["invites", (role) => invite("f", { role }), ["viewer", "editor", "publisher", "admin"]],
  ];
  for (const [table, row, expected] of lists) {
    const [stored] = await values(`SELECT sql FROM sqlite_master WHERE name = '${table}'`);
    const words = new Set([...String(stored?.[0]).matchAll(/'([^']*)'/g)].map((m) => m[1] ?? ""));
    const taken: string[] = [];
    for (const word of words) {
      const candidate = row(word);
      const columns = Object.keys(candidate);
      const tx = await db.client.transaction("write");
      try {
        await tx.execute({
          sql: `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
          args: Object.values(candidate),
        });
        taken.push(word);
      } catch (error) {
        expect(String(error)).toContain("CHECK constraint failed");
      } finally {
        await tx.rollback();
        tx.close();
      }
    }
    expect(taken.sort(), table).toEqual([...expected].sort());
  }
});
