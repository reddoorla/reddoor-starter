// Round 1 rows (E1 to E6), folded into the gate by fix 1. Runs beside tables.test.ts.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InsertType, Selectable } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";
import { migrate } from "./migrate.ts";
import { migrations as every } from "./migrations.ts";
import { openDb, type Db } from "./open.ts";
import type {
  Database,
  Flag,
  ReleaseStatus,
  ReviewOutcome,
  RevisionReason,
  Role,
  TokenScope,
} from "./schema.ts";

// The two these tests were written for. Each later migration has tests of its own.
const migrations = every.slice(0, 2);

type Table = Exclude<
  keyof Database,
  | "settings"
  | "cms_migrations"
  | "cms_migration_claim"
  | "people"
  | "sessions"
  | "passkeys"
  | "challenges"
  | "emailed_links"
>;
type Eq<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Sel<T extends Table> = Selectable<Database[T]>;
type NullKeys<T extends Table> = {
  [C in keyof Sel<T>]: null extends Sel<T>[C] ? C : never;
}[keyof Sel<T>];
type GenKeys<T extends Table> = {
  [C in keyof Database[T]]: undefined extends InsertType<Database[T][C]> ? C : never;
}[keyof Database[T]];
type NumKeys<T extends Table> = {
  [C in keyof Sel<T>]: NonNullable<Sel<T>[C]> extends number ? C : never;
}[keyof Sel<T>];
// An empty key set must reject every key, which Record<never, true> does not.
type Only<K extends PropertyKey> = [K] extends [never] ? Record<string, never> : Record<K, true>;
// tsc ties these to schema.ts; the test ties them to the database.
const NULLABLE: { [T in Table]: Only<NullKeys<T>> } = {
  documents: {
    uid: true,
    published_revision: true,
    first_published_at: true,
    last_published_at: true,
    archived_at: true,
  },
  revisions: { uid: true, release_id: true },
  drafts: { base_revision: true, uid: true },
  releases: {
    made_from: true,
    review_asked_by: true,
    reviewer: true,
    review_outcome: true,
    review_note: true,
    reviewed_by: true,
    reviewed_at: true,
    recorded_versions: true,
    scheduled_for: true,
    scheduled_by: true,
    claimed_at: true,
    published_by: true,
    published_at: true,
    created_by: true,
  },
  deploys: { hook_sent_at: true, hook_status: true, live_at: true },
  assets: {
    width: true,
    height: true,
    alt: true,
    credit: true,
    replaced_by: true,
    hidden_at: true,
  },
  asset_variants: {},
  uploads: {},
  comments: {
    release_id: true,
    slice_id: true,
    field_path: true,
    resolved_at: true,
    resolved_by: true,
    parent_id: true,
  },
  locks: {},
  tokens: { last_used_at: true, revoked_at: true },
  invites: { role: true, user_id: true, used_at: true, mail: true },
  setup_codes: { user_id: true },
  limits: {},
  audit: { object: true },
};
const DEFAULTED: { [T in Table]: Only<GenKeys<T>> } = {
  documents: { last_draft_version: true },
  revisions: { id: true, meta: true, tags: true },
  drafts: { meta: true, unpublish: true },
  releases: { standing: true },
  deploys: { attempts: true },
  assets: { decorative: true, tags: true },
  asset_variants: {},
  uploads: { parts_received: true, bytes_received: true },
  comments: {},
  locks: {},
  tokens: { held: true },
  invites: {},
  setup_codes: {},
  limits: {},
  audit: { detail: true },
};
const NUMBERS: { [T in Table]: Only<NumKeys<T>> } = {
  documents: { published_revision: true, last_draft_version: true },
  revisions: { id: true },
  drafts: { base_revision: true, version: true, unpublish: true },
  releases: { standing: true },
  deploys: { target_revision: true, hook_status: true, attempts: true },
  assets: { size: true, width: true, height: true, decorative: true },
  asset_variants: { signed: true },
  uploads: { declared_size: true, parts_received: true, bytes_received: true },
  comments: {},
  locks: {},
  tokens: { held: true },
  invites: { emailed: true },
  setup_codes: {},
  limits: { count: true },
  audit: {},
};
const listed: [
  Eq<Flag, 0 | 1>,
  Eq<Sel<"revisions">["reason"], RevisionReason>,
  Eq<Sel<"releases">["status"], ReleaseStatus>,
  Eq<Sel<"releases">["review_outcome"], ReviewOutcome | null>,
  Eq<Sel<"tokens">["scope"], TokenScope>,
  Eq<Sel<"tokens">["role"], Role>,
  Eq<Sel<"invites">["role"], Role | null>,
  Eq<Sel<"drafts">["unpublish"], Flag>,
  Eq<Sel<"releases">["standing"], Flag>,
  Eq<Sel<"assets">["decorative"], Flag>,
  Eq<Sel<"asset_variants">["signed"], Flag>,
  Eq<Sel<"tokens">["held"], Flag>,
  Eq<Sel<"invites">["emailed"], Flag>,
] = [true, true, true, true, true, true, true, true, true, true, true, true, true];

const STATEMENTS = [
  "CREATE TABLE documents ( id TEXT NOT NULL PRIMARY KEY, type TEXT NOT NULL, uid TEXT, lang TEXT NOT NULL, locale_group TEXT NOT NULL, published_revision INTEGER REFERENCES revisions (id), last_draft_version INTEGER NOT NULL DEFAULT 0, first_published_at TEXT, last_published_at TEXT, archived_at TEXT, created_at TEXT NOT NULL, created_by TEXT NOT NULL )",
  "CREATE TABLE revisions ( id INTEGER PRIMARY KEY AUTOINCREMENT CHECK (id > 0), document_id TEXT NOT NULL REFERENCES documents (id), data TEXT NOT NULL CHECK (json_valid(data)), meta TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(meta)), uid TEXT, tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags) AND json_type(tags) = 'array'), reason TEXT NOT NULL CHECK (reason IN ('import', 'edit', 'review', 'approve', 'schedule', 'publish', 'unpublish', 'restore', 'conflict')), release_id TEXT REFERENCES releases (id), author TEXT NOT NULL, created_at TEXT NOT NULL )",
  "CREATE TABLE drafts ( document_id TEXT NOT NULL PRIMARY KEY REFERENCES documents (id), release_id TEXT NOT NULL REFERENCES releases (id), base_revision INTEGER REFERENCES revisions (id), data TEXT NOT NULL CHECK (json_valid(data)), uid TEXT, version INTEGER NOT NULL, meta TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(meta)), unpublish INTEGER NOT NULL DEFAULT 0 CHECK (unpublish IN (0, 1)), updated_by TEXT NOT NULL, updated_at TEXT NOT NULL )",
  "CREATE TABLE releases ( id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, standing INTEGER NOT NULL DEFAULT 0 CHECK (standing IN (0, 1)), made_from TEXT REFERENCES releases (id), status TEXT NOT NULL CHECK (status IN ('open', 'in_review', 'approved', 'scheduled', 'publishing', 'published', 'failed', 'closed')), review_asked_by TEXT, reviewer TEXT, review_outcome TEXT CHECK (review_outcome IN ('approved', 'changes_asked')), review_note TEXT, reviewed_by TEXT, reviewed_at TEXT, recorded_versions TEXT CHECK (json_valid(recorded_versions)), scheduled_for TEXT, scheduled_by TEXT, claimed_at TEXT, published_by TEXT, published_at TEXT, created_at TEXT NOT NULL, created_by TEXT, CONSTRAINT standing_is_open CHECK (standing = 0 OR status = 'open') )",
  "CREATE TABLE deploys ( id TEXT NOT NULL PRIMARY KEY, release_id TEXT NOT NULL REFERENCES releases (id), target_revision INTEGER NOT NULL REFERENCES revisions (id), requested_at TEXT NOT NULL, hook_sent_at TEXT, hook_status INTEGER, attempts INTEGER NOT NULL DEFAULT 0, live_at TEXT )",
  "CREATE TABLE assets ( id TEXT NOT NULL PRIMARY KEY, filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, width INTEGER, height INTEGER, sha256 TEXT NOT NULL, alt TEXT, decorative INTEGER NOT NULL DEFAULT 0 CHECK (decorative IN (0, 1)), credit TEXT, tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags) AND json_type(tags) = 'array'), store_key TEXT NOT NULL, replaced_by TEXT REFERENCES assets (id), created_by TEXT NOT NULL, created_at TEXT NOT NULL, hidden_at TEXT ) WITHOUT ROWID",
  "CREATE TABLE asset_variants ( asset_id TEXT NOT NULL REFERENCES assets (id), variant TEXT NOT NULL, signed INTEGER NOT NULL CHECK (signed IN (0, 1)), store_key TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (asset_id, variant) )",
  "CREATE TABLE uploads ( id TEXT NOT NULL PRIMARY KEY, filename TEXT NOT NULL, declared_size INTEGER NOT NULL, parts_received INTEGER NOT NULL DEFAULT 0, bytes_received INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, expires_at TEXT NOT NULL )",
  "CREATE TABLE comments ( id TEXT NOT NULL PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents (id), release_id TEXT REFERENCES releases (id), slice_id TEXT, field_path TEXT, body TEXT NOT NULL, author TEXT NOT NULL, created_at TEXT NOT NULL, resolved_at TEXT, resolved_by TEXT, parent_id TEXT REFERENCES comments (id) )",
  "CREATE TABLE locks ( document_id TEXT NOT NULL PRIMARY KEY REFERENCES documents (id), holder TEXT NOT NULL, tab TEXT NOT NULL, expires_at TEXT NOT NULL )",
  "CREATE TABLE tokens ( id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL, prefix TEXT NOT NULL, scope TEXT NOT NULL CHECK (scope IN ('full', 'export')), role TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'publisher', 'admin')), expires_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT, held INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0, 1)), created_by TEXT NOT NULL, created_at TEXT NOT NULL, CONSTRAINT expires_after_created CHECK (expires_at > created_at) )",
  "CREATE TABLE invites ( id TEXT NOT NULL PRIMARY KEY, hash TEXT NOT NULL, email TEXT NOT NULL, emailed INTEGER NOT NULL CHECK (emailed IN (0, 1)), role TEXT CHECK (role IN ('viewer', 'editor', 'publisher', 'admin')), user_id TEXT, expires_at TEXT NOT NULL, used_at TEXT, created_by TEXT NOT NULL, CONSTRAINT role_or_user CHECK ((role IS NULL) <> (user_id IS NULL)) )",
  "CREATE TABLE setup_codes ( hash TEXT NOT NULL PRIMARY KEY, used_at TEXT NOT NULL, user_id TEXT ) WITHOUT ROWID",
  "CREATE TABLE limits ( key TEXT NOT NULL PRIMARY KEY, count INTEGER NOT NULL, window_ends_at TEXT NOT NULL )",
  "CREATE TABLE audit ( id TEXT NOT NULL PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, object TEXT, detail TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail)), result TEXT NOT NULL ) WITHOUT ROWID",
  "CREATE TRIGGER revisions_no_update BEFORE UPDATE ON revisions BEGIN SELECT RAISE(ABORT, 'append-only'); END",
  "CREATE TRIGGER revisions_no_delete BEFORE DELETE ON revisions BEGIN SELECT RAISE(ABORT, 'append-only'); END",
  "CREATE TRIGGER revisions_no_replace BEFORE INSERT ON revisions WHEN EXISTS (SELECT 1 FROM revisions WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'append-only'); END",
  "CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'append-only'); END",
  "CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'append-only'); END",
  "CREATE TRIGGER audit_no_replace BEFORE INSERT ON audit WHEN EXISTS (SELECT 1 FROM audit WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'append-only'); END",
  "CREATE TRIGGER assets_no_delete BEFORE DELETE ON assets BEGIN SELECT RAISE(ABORT, 'assets are never removed'); END",
  "CREATE TRIGGER assets_id_stays BEFORE UPDATE OF id ON assets WHEN NEW.id IS NOT OLD.id BEGIN SELECT RAISE(ABORT, 'assets are never removed'); END",
  "CREATE TRIGGER setup_codes_no_update BEFORE UPDATE ON setup_codes BEGIN SELECT RAISE(ABORT, 'append-only'); END",
  "CREATE TRIGGER setup_codes_no_delete BEFORE DELETE ON setup_codes BEGIN SELECT RAISE(ABORT, 'append-only'); END",
  "CREATE TRIGGER setup_codes_no_replace BEFORE INSERT ON setup_codes WHEN EXISTS (SELECT 1 FROM setup_codes WHERE hash = NEW.hash) BEGIN SELECT RAISE(ABORT, 'append-only'); END",
  "CREATE TRIGGER releases_standing_stays BEFORE UPDATE ON releases WHEN OLD.standing = 1 AND NEW.standing = 0 BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END",
  "CREATE TRIGGER releases_standing_no_delete BEFORE DELETE ON releases WHEN OLD.standing = 1 BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END",
  "CREATE TRIGGER releases_standing_after_insert AFTER INSERT ON releases WHEN (SELECT count(*) FROM releases WHERE standing = 1 AND id = 'next-publish') <> 1 BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END",
  "CREATE TRIGGER releases_standing_after_update AFTER UPDATE ON releases WHEN (SELECT count(*) FROM releases WHERE standing = 1 AND id = 'next-publish') <> 1 BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END",
];

let dir = "";
let db: Db;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-db-extra-"));
  db = openDb({ url: `file:${join(dir, "x.db")}` });
});
afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});
const run = (s: string): Promise<string> =>
  db.client.execute(s).then(
    () => "accepted",
    (e: unknown) => String(e),
  );
const T = "'2026-12-01T00:00:00.000Z'";

it("E1 stores exactly the 15 tables, 15 triggers and no view, statement by statement", async () => {
  await migrate(db, migrations);
  const r = await db.client.execute(
    "SELECT sql FROM sqlite_master WHERE type <> 'index' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('settings','cms_migrations','cms_migration_claim')",
  );
  expect(r.rows.map((x) => String(x.sql).replace(/\s+/g, " ")).sort()).toEqual(
    [...STATEMENTS].sort(),
  );
});

it("E2 the types' nullable, defaulted and number columns are the database's", async () => {
  // All of them: a later one adds a column.
  await migrate(db, every);
  expect(listed).not.toContain(false);
  for (const table of Object.keys(NULLABLE) as Table[]) {
    const { rows } = await db.client.execute(`PRAGMA table_info(${table})`);
    const names = (f: (r: (typeof rows)[number]) => boolean) =>
      rows
        .filter(f)
        .map((r) => String(r.name))
        .sort();
    const rowid = (r: (typeof rows)[number]) => r.pk === 1 && r.type === "INTEGER";
    expect(Object.keys(NULLABLE[table]).sort(), table).toEqual(
      names((r) => r.notnull === 0 && !rowid(r)),
    );
    expect(Object.keys(DEFAULTED[table]).sort(), table).toEqual(
      names((r) => r.dflt_value !== null || rowid(r)),
    );
    expect(Object.keys(NUMBERS[table]).sort(), table).toEqual(names((r) => r.type === "INTEGER"));
  }
});

const DOC = `INSERT INTO documents (id, type, lang, locale_group, created_at, created_by) VALUES ('d1', 'page', 'en', 'g', ${T}, 'u')`;
it("E3 refuses an update of every column, and a delete whatever the row holds", async () => {
  await migrate(db, migrations);
  await run(DOC);
  await run(
    `INSERT INTO revisions (id, document_id, data, reason, author, created_at) VALUES (1, 'd1', '{}', 'edit', 'u', ${T}), (2, 'd1', '{}', 'publish', 'u', ${T})`,
  );
  await run(
    `INSERT INTO audit (id, at, actor, action, result) VALUES ('1', ${T}, 'u', 'x', 'ok'), ('2', ${T}, 'u', 'x', 'refused')`,
  );
  await run(`INSERT INTO setup_codes (hash, used_at) VALUES ('1', ${T}), ('2', ${T})`);
  const keys: Record<string, string> = { revisions: "id", audit: "id", setup_codes: "hash" };
  for (const table of Object.keys(keys)) {
    const { rows } = await db.client.execute(`PRAGMA table_info(${table})`);
    for (const r of rows)
      expect(
        await run(`UPDATE ${table} SET ${String(r.name)} = ${String(r.name)}`),
        `${table}.${String(r.name)}`,
      ).toContain("append-only");
    for (const id of ["1", "2"])
      expect(await run(`DELETE FROM ${table} WHERE ${keys[table]} = '${id}'`), table).toContain(
        "append-only",
      );
  }
  expect(
    await run("UPDATE releases SET standing = 0, name = 'x', status = 'closed' WHERE standing = 1"),
  ).toContain("the standing release stays");
});

it("E4 fails when any of the fifteen tables is already there", async () => {
  for (const table of Object.keys(NULLABLE)) {
    const other = openDb({ url: `file:${join(dir, table)}.db` });
    try {
      await other.client.execute(`CREATE TABLE ${table} (x TEXT)`);
      await expect(migrate(other, migrations), table).rejects.toThrow(
        `table ${table} already exists`,
      );
    } finally {
      await other.close();
    }
  }
});

it("E5 revisions.id null gives the next number", async () => {
  await migrate(db, migrations);
  await run(DOC);
  for (const id of ["7", "NULL"])
    await run(
      `INSERT INTO revisions (id, document_id, data, reason, author, created_at) VALUES (${id}, 'd1', '{}', 'edit', 'u', ${T})`,
    );
  const r = await db.client.execute("SELECT id FROM revisions ORDER BY id");
  expect(r.rows.map((x) => x.id)).toEqual([7, 8]);
});

// Was red on 7e4cdd9 (REPLACE removed the standing row). Green since fix 1; plain it, not it.fails.
it("E6 REPLACE cannot remove the standing release", async () => {
  await migrate(db, migrations);
  await run(`INSERT INTO releases (id, name, status, created_at) VALUES ('r1', 'x', 'open', ${T})`);
  await run("UPDATE OR REPLACE releases SET standing = 1 WHERE id = 'r1'");
  await run(
    `INSERT OR REPLACE INTO releases (id, name, status, created_at) VALUES ('next-publish', 'x', 'closed', ${T})`,
  );
  const r = await db.client.execute("SELECT id FROM releases WHERE standing = 1");
  expect(r.rows.map((x) => x.id)).toEqual(["next-publish"]);
});
