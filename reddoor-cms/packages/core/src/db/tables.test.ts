import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InValue } from "@libsql/client";
import type { Selectable } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "./migrate.ts";
import { migrations } from "./migrations.ts";
import { openDb, type Db } from "./open.ts";
import type {
  Database,
  ReleaseStatus,
  ReviewOutcome,
  RevisionReason,
  Role,
  TokenScope,
} from "./schema.ts";

// The gate for migration 0002_tables. Each test has its own file database in a
// fresh directory. A refused statement runs in a write transaction that is
// rolled back, so it leaves nothing behind.

type Row = Record<string, InValue>;
type Table = keyof typeof EXPECTED;

const T = "2026-12-01T00:00:00.000Z";
const LATER = "2026-12-31T00:00:00.000Z";

let dir = "";
const opened: Db[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-db-tables-"));
});

afterEach(async () => {
  await Promise.allSettled(opened.splice(0).map((db) => db.close()));
  await rm(dir, { recursive: true, force: true });
});

function openFile(name = "test.db"): Db {
  const db = openDb({ url: `file:${join(dir, name)}` });
  opened.push(db);
  return db;
}

async function migrated(): Promise<Db> {
  const db = openFile();
  await migrate(db, migrations);
  return db;
}

// The expected shape of each table, written out by hand, not generated from
// the migration. See "Expected columns" in docs/tasks/03-tables.md.
const EXPECTED = {
  documents: [
    "id TEXT NOTNULL PK1",
    "type TEXT NOTNULL",
    "uid TEXT",
    "lang TEXT NOTNULL",
    "locale_group TEXT NOTNULL",
    "published_revision INTEGER",
    "last_draft_version INTEGER NOTNULL DEFAULT 0",
    "first_published_at TEXT",
    "last_published_at TEXT",
    "archived_at TEXT",
    "created_at TEXT NOTNULL",
    "created_by TEXT NOTNULL",
  ],
  revisions: [
    "id INTEGER PK1",
    "document_id TEXT NOTNULL",
    "data TEXT NOTNULL",
    "meta TEXT NOTNULL DEFAULT '{}'",
    "uid TEXT",
    "tags TEXT NOTNULL DEFAULT '[]'",
    "reason TEXT NOTNULL",
    "release_id TEXT",
    "author TEXT NOTNULL",
    "created_at TEXT NOTNULL",
  ],
  drafts: [
    "document_id TEXT NOTNULL PK1",
    "release_id TEXT NOTNULL",
    "base_revision INTEGER",
    "data TEXT NOTNULL",
    "uid TEXT",
    "version INTEGER NOTNULL",
    "meta TEXT NOTNULL DEFAULT '{}'",
    "unpublish INTEGER NOTNULL DEFAULT 0",
    "updated_by TEXT NOTNULL",
    "updated_at TEXT NOTNULL",
  ],
  releases: [
    "id TEXT NOTNULL PK1",
    "name TEXT NOTNULL",
    "standing INTEGER NOTNULL DEFAULT 0",
    "made_from TEXT",
    "status TEXT NOTNULL",
    "review_asked_by TEXT",
    "reviewer TEXT",
    "review_outcome TEXT",
    "review_note TEXT",
    "reviewed_by TEXT",
    "reviewed_at TEXT",
    "recorded_versions TEXT",
    "scheduled_for TEXT",
    "scheduled_by TEXT",
    "claimed_at TEXT",
    "published_by TEXT",
    "published_at TEXT",
    "created_at TEXT NOTNULL",
    "created_by TEXT",
  ],
  deploys: [
    "id TEXT NOTNULL PK1",
    "release_id TEXT NOTNULL",
    "target_revision INTEGER NOTNULL",
    "requested_at TEXT NOTNULL",
    "hook_sent_at TEXT",
    "hook_status INTEGER",
    "attempts INTEGER NOTNULL DEFAULT 0",
    "live_at TEXT",
  ],
  assets: [
    "id TEXT NOTNULL PK1",
    "filename TEXT NOTNULL",
    "mime TEXT NOTNULL",
    "size INTEGER NOTNULL",
    "width INTEGER",
    "height INTEGER",
    "sha256 TEXT NOTNULL",
    "alt TEXT",
    "decorative INTEGER NOTNULL DEFAULT 0",
    "credit TEXT",
    "tags TEXT NOTNULL DEFAULT '[]'",
    "store_key TEXT NOTNULL",
    "replaced_by TEXT",
    "created_by TEXT NOTNULL",
    "created_at TEXT NOTNULL",
    "hidden_at TEXT",
  ],
  asset_variants: [
    "asset_id TEXT NOTNULL PK1",
    "variant TEXT NOTNULL PK2",
    "signed INTEGER NOTNULL",
    "store_key TEXT NOTNULL",
    "created_at TEXT NOTNULL",
  ],
  uploads: [
    "id TEXT NOTNULL PK1",
    "filename TEXT NOTNULL",
    "declared_size INTEGER NOTNULL",
    "parts_received INTEGER NOTNULL DEFAULT 0",
    "bytes_received INTEGER NOTNULL DEFAULT 0",
    "created_by TEXT NOTNULL",
    "expires_at TEXT NOTNULL",
  ],
  comments: [
    "id TEXT NOTNULL PK1",
    "document_id TEXT NOTNULL",
    "release_id TEXT",
    "slice_id TEXT",
    "field_path TEXT",
    "body TEXT NOTNULL",
    "author TEXT NOTNULL",
    "created_at TEXT NOTNULL",
    "resolved_at TEXT",
    "resolved_by TEXT",
    "parent_id TEXT",
  ],
  locks: [
    "document_id TEXT NOTNULL PK1",
    "holder TEXT NOTNULL",
    "tab TEXT NOTNULL",
    "expires_at TEXT NOTNULL",
  ],
  tokens: [
    "id TEXT NOTNULL PK1",
    "name TEXT NOTNULL",
    "hash TEXT NOTNULL",
    "prefix TEXT NOTNULL",
    "scope TEXT NOTNULL",
    "role TEXT NOTNULL",
    "expires_at TEXT NOTNULL",
    "last_used_at TEXT",
    "revoked_at TEXT",
    "held INTEGER NOTNULL DEFAULT 0",
    "created_by TEXT NOTNULL",
    "created_at TEXT NOTNULL",
  ],
  invites: [
    "id TEXT NOTNULL PK1",
    "hash TEXT NOTNULL",
    "email TEXT NOTNULL",
    "emailed INTEGER NOTNULL",
    "role TEXT",
    "user_id TEXT",
    "expires_at TEXT NOTNULL",
    "used_at TEXT",
    "created_by TEXT NOTNULL",
  ],
  setup_codes: ["hash TEXT NOTNULL PK1", "used_at TEXT NOTNULL", "user_id TEXT"],
  limits: ["key TEXT NOTNULL PK1", "count INTEGER NOTNULL", "window_ends_at TEXT NOTNULL"],
  audit: [
    "id TEXT NOTNULL PK1",
    "at TEXT NOTNULL",
    "actor TEXT NOTNULL",
    "action TEXT NOTNULL",
    "object TEXT",
    "detail TEXT NOTNULL DEFAULT '{}'",
    "result TEXT NOTNULL",
  ],
};

const TABLE_NAMES = Object.keys(EXPECTED) as Table[];

const INDEXES = [
  "CREATE UNIQUE INDEX documents_address ON documents (type, uid, lang) WHERE uid IS NOT NULL",
  "CREATE INDEX documents_by_type ON documents (type, lang)",
  "CREATE INDEX documents_by_locale_group ON documents (locale_group)",
  "CREATE INDEX revisions_by_document ON revisions (document_id, id)",
  "CREATE INDEX revisions_by_release ON revisions (release_id)",
  "CREATE INDEX drafts_by_release ON drafts (release_id)",
  "CREATE UNIQUE INDEX releases_one_standing ON releases (standing) WHERE standing = 1",
  "CREATE INDEX releases_by_status ON releases (status, scheduled_for)",
  "CREATE INDEX deploys_by_release ON deploys (release_id)",
  "CREATE INDEX comments_by_document ON comments (document_id)",
  "CREATE INDEX comments_by_release ON comments (release_id)",
  "CREATE UNIQUE INDEX tokens_hash ON tokens (hash)",
  "CREATE INDEX tokens_by_prefix ON tokens (prefix)",
  "CREATE UNIQUE INDEX invites_hash ON invites (hash)",
  "CREATE INDEX invites_by_email ON invites (email)",
  "CREATE INDEX audit_by_time ON audit (at)",
  "CREATE INDEX audit_by_actor ON audit (actor, at)",
  "CREATE INDEX audit_by_action ON audit (action, at)",
];

// Values the CHECK lists must have, from the types in schema.ts. tsc fails
// when a type gains or loses a value and these records do not follow.
const REVISION_REASONS: Record<RevisionReason, true> = {
  import: true,
  edit: true,
  review: true,
  approve: true,
  schedule: true,
  publish: true,
  unpublish: true,
  restore: true,
  conflict: true,
};
const RELEASE_STATUSES: Record<ReleaseStatus, true> = {
  open: true,
  in_review: true,
  approved: true,
  scheduled: true,
  publishing: true,
  published: true,
  failed: true,
  closed: true,
};
const REVIEW_OUTCOMES: Record<ReviewOutcome, true> = { approved: true, changes_asked: true };
const TOKEN_SCOPES: Record<TokenScope, true> = { full: true, export: true };
const ROLES: Record<Role, true> = { viewer: true, editor: true, publisher: true, admin: true };

// The rows the others point at. Every one is written by `seed`.
async function seed(db: Db): Promise<void> {
  await insert(db, "documents", {
    id: "d1",
    type: "page",
    uid: null,
    lang: "en",
    locale_group: "g1",
    published_revision: null,
    last_draft_version: 0,
    first_published_at: null,
    last_published_at: null,
    archived_at: null,
    created_at: T,
    created_by: "user:u1",
  });
  await insert(db, "releases", {
    id: "r1",
    name: "Release one",
    standing: 0,
    status: "open",
    created_at: T,
    created_by: "user:u1",
  });
  await insert(db, "revisions", {
    id: 1,
    document_id: "d1",
    data: '{"title":"One"}',
    meta: "{}",
    uid: null,
    tags: "[]",
    reason: "edit",
    release_id: null,
    author: "user:u1",
    created_at: T,
  });
  await insert(db, "assets", {
    id: "a1",
    filename: "a.jpg",
    mime: "image/jpeg",
    size: 10,
    width: null,
    height: null,
    sha256: "sha-a1",
    alt: null,
    decorative: 0,
    credit: null,
    tags: "[]",
    store_key: "key-a1",
    replaced_by: null,
    created_by: "user:u1",
    created_at: T,
    hidden_at: null,
  });
  await insert(db, "comments", {
    id: "c1",
    document_id: "d1",
    release_id: null,
    slice_id: null,
    field_path: null,
    body: "First",
    author: "user:u1",
    created_at: T,
    resolved_at: null,
    resolved_by: null,
    parent_id: null,
  });
}

// One valid row for each table, every column present. Its ids and hashes are
// its own, and it points only at the seed rows.
const GOOD: { [name in Table]: () => Row } = {
  documents: () => ({
    id: "d2",
    type: "page",
    uid: "home",
    lang: "en",
    locale_group: "g2",
    published_revision: 1,
    last_draft_version: 0,
    first_published_at: T,
    last_published_at: T,
    archived_at: null,
    created_at: T,
    created_by: "user:u1",
  }),
  revisions: () => ({
    id: null,
    document_id: "d1",
    data: '{"title":"Two"}',
    meta: "{}",
    uid: "home",
    tags: "[]",
    reason: "edit",
    release_id: "r1",
    author: "user:u1",
    created_at: T,
  }),
  drafts: () => ({
    document_id: "d1",
    release_id: "r1",
    base_revision: 1,
    data: '{"title":"Draft"}',
    uid: null,
    version: 1,
    meta: "{}",
    unpublish: 0,
    updated_by: "user:u1",
    updated_at: T,
  }),
  releases: () => ({
    id: "r2",
    name: "Release two",
    standing: 0,
    made_from: "r1",
    status: "open",
    review_asked_by: null,
    reviewer: null,
    review_outcome: null,
    review_note: null,
    reviewed_by: null,
    reviewed_at: null,
    recorded_versions: null,
    scheduled_for: null,
    scheduled_by: null,
    claimed_at: null,
    published_by: null,
    published_at: null,
    created_at: T,
    created_by: "user:u1",
  }),
  deploys: () => ({
    id: "dep1",
    release_id: "r1",
    target_revision: 1,
    requested_at: T,
    hook_sent_at: null,
    hook_status: null,
    attempts: 0,
    live_at: null,
  }),
  assets: () => ({
    id: "a2",
    filename: "b.png",
    mime: "image/png",
    size: 20,
    width: 10,
    height: 10,
    sha256: "sha-a2",
    alt: "A picture",
    decorative: 0,
    credit: "Photographer",
    tags: "[]",
    store_key: "key-a2",
    replaced_by: null,
    created_by: "user:u1",
    created_at: T,
    hidden_at: null,
  }),
  asset_variants: () => ({
    asset_id: "a1",
    variant: "w400-jpg",
    signed: 0,
    store_key: "key-a1-400",
    created_at: T,
  }),
  uploads: () => ({
    id: "up1",
    filename: "c.pdf",
    declared_size: 100,
    parts_received: 0,
    bytes_received: 0,
    created_by: "user:u1",
    expires_at: LATER,
  }),
  comments: () => ({
    id: "c2",
    document_id: "d1",
    release_id: "r1",
    slice_id: "s1",
    field_path: "title",
    body: "Reply",
    author: "user:u1",
    created_at: T,
    resolved_at: null,
    resolved_by: null,
    parent_id: "c1",
  }),
  locks: () => ({
    document_id: "d1",
    holder: "user:u1",
    tab: "content",
    expires_at: LATER,
  }),
  tokens: () => ({
    id: "tok2",
    name: "CI",
    hash: "hash-tok2",
    prefix: "pfx-tok2",
    scope: "full",
    role: "editor",
    expires_at: LATER,
    last_used_at: null,
    revoked_at: null,
    held: 0,
    created_by: "user:u1",
    created_at: T,
  }),
  invites: () => ({
    id: "inv1",
    hash: "hash-inv1",
    email: "new@example.com",
    emailed: 0,
    role: "viewer",
    user_id: null,
    expires_at: LATER,
    used_at: null,
    created_by: "user:u1",
  }),
  setup_codes: () => ({ hash: "hash-sc1", used_at: T, user_id: null }),
  limits: () => ({ key: "limit-1", count: 1, window_ends_at: LATER }),
  audit: () => ({
    id: "au2",
    at: T,
    actor: "user:u1",
    action: "document.save",
    object: "d1",
    detail: "{}",
    result: "ok",
  }),
};

const name = (line: string): string => line.split(" ")[0] ?? "";
const hasFlag = (line: string, flag: string): boolean => line.split(" ").includes(flag);
const columnsWithFlag = (table: Table, flag: string): string[] =>
  EXPECTED[table].filter((line) => hasFlag(line, flag)).map(name);

function insertStatement(table: string, row: Row): { sql: string; args: InValue[] } {
  const entries = Object.entries(row);
  return {
    sql: `INSERT INTO ${table} (${entries.map(([column]) => column).join(", ")}) VALUES (${entries.map(() => "?").join(", ")})`,
    args: entries.map(([, value]) => value),
  };
}

async function insert(db: Db, table: string, row: Row): Promise<void> {
  await db.client.execute(insertStatement(table, row));
}

// Runs one statement in a write transaction, rolls it back, and reports the
// error message, or "accepted".
async function attempt(db: Db, statement: string, args: InValue[] = []): Promise<string> {
  const tx = await db.client.transaction("write");
  try {
    await tx.execute({ sql: statement, args });
    return "accepted";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    await tx.rollback();
    tx.close();
  }
}

async function expectRefused(
  db: Db,
  statement: string,
  args: InValue[],
  message: string,
): Promise<void> {
  expect(await attempt(db, statement, args), statement).toContain(message);
}

async function expectAccepted(db: Db, statement: string, args: InValue[] = []): Promise<void> {
  expect(await attempt(db, statement, args), statement).toBe("accepted");
}

async function expectRowRefused(db: Db, table: string, row: Row, message: string): Promise<void> {
  const { sql, args } = insertStatement(table, row);
  await expectRefused(db, sql, args, message);
}

async function expectRowAccepted(db: Db, table: string, row: Row): Promise<void> {
  const { sql, args } = insertStatement(table, row);
  await expectAccepted(db, sql, args);
}

// PRAGMA table_info, rendered the way EXPECTED writes a column.
async function describeColumns(db: Db, table: string): Promise<string[]> {
  const pragma = await db.client.execute(`PRAGMA table_info(${table})`);
  return pragma.rows.map((row) => {
    const notNull = Number(row.notnull) === 1 ? " NOTNULL" : "";
    const dflt = row.dflt_value === null ? "" : ` DEFAULT ${String(row.dflt_value)}`;
    const pk = Number(row.pk) > 0 ? ` PK${String(row.pk)}` : "";
    return `${String(row.name)} ${String(row.type)}${notNull}${dflt}${pk}`;
  });
}

async function columnNames(db: Db, table: string): Promise<string[]> {
  const pragma = await db.client.execute(`PRAGMA table_info(${table})`);
  return pragma.rows.map((row) => String(row.name)).sort();
}

describe("the tables migration, 0002_tables", () => {
  it("1. creates the fifteen tables beside the three existing ones", async () => {
    const db = await migrated();
    const rows = await db.client.execute("SELECT name FROM sqlite_master WHERE type = 'table'");
    const names = rows.rows
      .map((row) => String(row.name))
      .filter((table) => !table.startsWith("sqlite_"))
      .sort();
    expect(TABLE_NAMES).toHaveLength(15);
    expect(names).toEqual(
      [...TABLE_NAMES, "settings", "cms_migrations", "cms_migration_claim"].sort(),
    );
  });

  it("2. gives each table the columns of Expected columns, in order", async () => {
    const db = await migrated();
    for (const table of TABLE_NAMES) {
      expect(await describeColumns(db, table), table).toEqual(EXPECTED[table]);
    }
  });

  it("3. creates exactly the eighteen indexes, with their statements", async () => {
    const db = await migrated();
    const rows = await db.client.execute(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL",
    );
    const actual = rows.rows.map((row) => String(row.sql).replace(/\s+/g, " ")).sort();
    expect(actual).toEqual([...INDEXES].sort());
  });

  it("4. refuses a null in each NOT NULL column", async () => {
    const db = await migrated();
    await seed(db);
    for (const table of TABLE_NAMES) {
      await expectRowAccepted(db, table, GOOD[table]());
      for (const column of columnsWithFlag(table, "NOTNULL")) {
        await expectRowRefused(
          db,
          table,
          { ...GOOD[table](), [column]: null },
          `NOT NULL constraint failed: ${table}.${column}`,
        );
      }
    }
  });

  it("5. accepts a row with every nullable column null", async () => {
    const db = await migrated();
    await seed(db);
    for (const table of TABLE_NAMES) {
      if (table === "invites") continue;
      const nulls: Row = {};
      for (const line of EXPECTED[table]) {
        if (!hasFlag(line, "NOTNULL")) nulls[name(line)] = null;
      }
      await expectRowAccepted(db, table, { ...GOOD[table](), ...nulls });
    }
    await expectRowAccepted(db, "invites", {
      ...GOOD.invites(),
      role: null,
      user_id: "user-9",
      used_at: null,
    });
    await expectRowAccepted(db, "invites", {
      ...GOOD.invites(),
      role: "viewer",
      user_id: null,
      used_at: null,
    });
  });

  it("6. applies each default when the column is left out", async () => {
    const db = await migrated();
    await seed(db);
    for (const table of TABLE_NAMES) {
      const defaults = EXPECTED[table].filter((line) => line.includes(" DEFAULT "));
      if (defaults.length === 0) continue;
      const columns = defaults.map(name);
      const row = GOOD[table]();
      for (const column of columns) delete row[column];
      const inserted = await db.client.execute(insertStatement(table, row));
      const read = await db.client.execute({
        sql: `SELECT ${columns.join(", ")} FROM ${table} WHERE rowid = ?`,
        args: [inserted.lastInsertRowid ?? 0n],
      });
      const values = defaults.map((line) => {
        const raw = line.split(" DEFAULT ")[1] ?? "";
        return raw.startsWith("'") ? raw.slice(1, -1) : Number(raw);
      });
      expect(
        columns.map((column) => read.rows[0]?.[column]),
        table,
      ).toEqual(values);
    }
  });

  it("7. accepts each listed value and refuses each other value", async () => {
    const db = await migrated();
    await seed(db);
    const lists: Array<{ table: Table; column: string; good: InValue[]; bad: InValue[] }> = [
      {
        table: "revisions",
        column: "reason",
        good: Object.keys(REVISION_REASONS),
        bad: ["discard", "Publish", "extra", ""],
      },
      {
        table: "releases",
        column: "status",
        good: Object.keys(RELEASE_STATUSES),
        bad: ["in review", "draft", "extra", ""],
      },
      {
        table: "releases",
        column: "review_outcome",
        good: [...Object.keys(REVIEW_OUTCOMES), null],
        bad: ["changes asked", "extra", ""],
      },
      {
        table: "tokens",
        column: "scope",
        good: Object.keys(TOKEN_SCOPES),
        bad: ["read", "extra", ""],
      },
      {
        table: "tokens",
        column: "role",
        good: Object.keys(ROLES),
        bad: ["owner", "Admin", "extra", ""],
      },
      {
        table: "invites",
        column: "role",
        good: Object.keys(ROLES),
        bad: ["owner", "Admin", "extra", ""],
      },
      { table: "drafts", column: "unpublish", good: [0, 1], bad: [2, -1, "yes"] },
      // 1 is shown good by the standing row the migration made, checked below.
      { table: "releases", column: "standing", good: [0], bad: [2, -1, "yes"] },
      { table: "assets", column: "decorative", good: [0, 1], bad: [2, -1, "yes"] },
      { table: "asset_variants", column: "signed", good: [0, 1], bad: [2, -1, "yes"] },
      { table: "tokens", column: "held", good: [0, 1], bad: [2, -1, "yes"] },
      { table: "invites", column: "emailed", good: [0, 1], bad: [2, -1, "yes"] },
    ];
    for (const { table, column, good, bad } of lists) {
      for (const value of good) {
        await expectRowAccepted(db, table, { ...GOOD[table](), [column]: value });
      }
      for (const value of bad) {
        await expectRowRefused(
          db,
          table,
          { ...GOOD[table](), [column]: value },
          "CHECK constraint failed",
        );
      }
    }
    const standing = await db.client.execute(
      "SELECT standing FROM releases WHERE id = 'next-publish'",
    );
    expect(standing.rows[0]?.standing).toBe(1);
  });

  it("8. refuses broken JSON and accepts valid JSON in each JSON column", async () => {
    const db = await migrated();
    await seed(db);
    const jsonColumns: Array<[Table, string]> = [
      ["revisions", "data"],
      ["revisions", "meta"],
      ["revisions", "tags"],
      ["drafts", "data"],
      ["drafts", "meta"],
      ["releases", "recorded_versions"],
      ["assets", "tags"],
      ["audit", "detail"],
    ];
    for (const [table, column] of jsonColumns) {
      for (const bad of ["{", ""]) {
        await expectRowRefused(
          db,
          table,
          { ...GOOD[table](), [column]: bad },
          "CHECK constraint failed",
        );
      }
      await expectRowAccepted(db, table, { ...GOOD[table](), [column]: '{"a":[1]}' });
    }
  });

  it("9. refuses an invite with both or neither of role and user, and a token that does not expire after it is made", async () => {
    const db = await migrated();
    await seed(db);
    await expectRowRefused(
      db,
      "invites",
      { ...GOOD.invites(), user_id: "user-9" },
      "CHECK constraint failed: role_or_user",
    );
    await expectRowRefused(
      db,
      "invites",
      { ...GOOD.invites(), role: null },
      "CHECK constraint failed: role_or_user",
    );

    const created = "2026-12-01T00:00:00.001Z";
    const token = { ...GOOD.tokens(), created_at: created };
    await expectRowRefused(
      db,
      "tokens",
      { ...token, expires_at: created },
      "CHECK constraint failed: expires_after_created",
    );
    await expectRowRefused(
      db,
      "tokens",
      { ...token, expires_at: T },
      "CHECK constraint failed: expires_after_created",
    );
    await expectRowAccepted(db, "tokens", {
      ...token,
      expires_at: "2026-12-01T00:00:00.002Z",
    });
  });

  it("10. the rows the Kysely types describe insert and read back, column for column", async () => {
    const db = await migrated();
    await seed(db);
    const documents: Selectable<Database["documents"]> = {
      id: "t-doc",
      type: "page",
      uid: "t-uid",
      lang: "fr",
      locale_group: "t-group",
      published_revision: 1,
      last_draft_version: 3,
      first_published_at: T,
      last_published_at: T,
      archived_at: null,
      created_at: T,
      created_by: "user:u1",
    };
    const revisions: Selectable<Database["revisions"]> = {
      id: 10,
      document_id: "d1",
      data: '{"a":1}',
      meta: '{"m":true}',
      uid: "rev-uid",
      tags: '["x"]',
      reason: "publish",
      release_id: "r1",
      author: "user:u1",
      created_at: T,
    };
    const drafts: Selectable<Database["drafts"]> = {
      document_id: "d1",
      release_id: "r1",
      base_revision: 1,
      data: "{}",
      uid: null,
      version: 2,
      meta: "{}",
      unpublish: 1,
      updated_by: "user:u1",
      updated_at: T,
    };
    const releases: Selectable<Database["releases"]> = {
      id: "t-rel",
      name: "T",
      standing: 0,
      made_from: "r1",
      status: "in_review",
      review_asked_by: "user:u1",
      reviewer: "user:u2",
      review_outcome: "changes_asked",
      review_note: "note",
      reviewed_by: "user:u2",
      reviewed_at: T,
      recorded_versions: "{}",
      scheduled_for: LATER,
      scheduled_by: "system:scheduler",
      claimed_at: T,
      published_by: "user:u1",
      published_at: T,
      created_at: T,
      created_by: "user:u1",
    };
    const deploys: Selectable<Database["deploys"]> = {
      id: "t-dep",
      release_id: "r1",
      target_revision: 1,
      requested_at: T,
      hook_sent_at: T,
      hook_status: 200,
      attempts: 1,
      live_at: T,
    };
    const assets: Selectable<Database["assets"]> = {
      id: "t-asset",
      filename: "f.jpg",
      mime: "image/jpeg",
      size: 9,
      width: 3,
      height: 4,
      sha256: "sha-t",
      alt: "alt",
      decorative: 1,
      credit: "credit",
      tags: '["t"]',
      store_key: "key-t",
      replaced_by: "a1",
      created_by: "user:u1",
      created_at: T,
      hidden_at: T,
    };
    const assetVariants: Selectable<Database["asset_variants"]> = {
      asset_id: "a1",
      variant: "t-variant",
      signed: 1,
      store_key: "key-t-variant",
      created_at: T,
    };
    const uploads: Selectable<Database["uploads"]> = {
      id: "t-up",
      filename: "f.pdf",
      declared_size: 9,
      parts_received: 1,
      bytes_received: 4,
      created_by: "user:u1",
      expires_at: LATER,
    };
    const comments: Selectable<Database["comments"]> = {
      id: "t-cm",
      document_id: "d1",
      release_id: "r1",
      slice_id: "s",
      field_path: "f",
      body: "b",
      author: "user:u1",
      created_at: T,
      resolved_at: T,
      resolved_by: "user:u2",
      parent_id: "c1",
    };
    const locks: Selectable<Database["locks"]> = {
      document_id: "d1",
      holder: "user:u1",
      tab: "content",
      expires_at: LATER,
    };
    const tokens: Selectable<Database["tokens"]> = {
      id: "t-tok",
      name: "n",
      hash: "h-t",
      prefix: "p-t",
      scope: "export",
      role: "viewer",
      expires_at: LATER,
      last_used_at: T,
      revoked_at: null,
      held: 0,
      created_by: "user:u1",
      created_at: T,
    };
    const invites: Selectable<Database["invites"]> = {
      id: "t-inv",
      hash: "h-i",
      email: "e@example.com",
      emailed: 1,
      role: "editor",
      user_id: null,
      expires_at: LATER,
      used_at: null,
      created_by: "user:u1",
    };
    const setupCodes: Selectable<Database["setup_codes"]> = {
      hash: "t-sc",
      used_at: T,
      user_id: "user-1",
    };
    const limits: Selectable<Database["limits"]> = {
      key: "t-limit",
      count: 3,
      window_ends_at: LATER,
    };
    const audit: Selectable<Database["audit"]> = {
      id: "t-au",
      at: T,
      actor: "token:t1",
      action: "a",
      object: null,
      detail: "{}",
      result: "ok",
    };

    await db.kysely.insertInto("documents").values(documents).execute();
    expect(
      await db.kysely
        .selectFrom("documents")
        .selectAll()
        .where("id", "=", "t-doc")
        .executeTakeFirstOrThrow(),
    ).toEqual(documents);
    await db.kysely.insertInto("revisions").values(revisions).execute();
    expect(
      await db.kysely
        .selectFrom("revisions")
        .selectAll()
        .where("id", "=", 10)
        .executeTakeFirstOrThrow(),
    ).toEqual(revisions);
    await db.kysely.insertInto("drafts").values(drafts).execute();
    expect(
      await db.kysely
        .selectFrom("drafts")
        .selectAll()
        .where("document_id", "=", "d1")
        .executeTakeFirstOrThrow(),
    ).toEqual(drafts);
    await db.kysely.insertInto("releases").values(releases).execute();
    expect(
      await db.kysely
        .selectFrom("releases")
        .selectAll()
        .where("id", "=", "t-rel")
        .executeTakeFirstOrThrow(),
    ).toEqual(releases);
    await db.kysely.insertInto("deploys").values(deploys).execute();
    expect(
      await db.kysely
        .selectFrom("deploys")
        .selectAll()
        .where("id", "=", "t-dep")
        .executeTakeFirstOrThrow(),
    ).toEqual(deploys);
    await db.kysely.insertInto("assets").values(assets).execute();
    expect(
      await db.kysely
        .selectFrom("assets")
        .selectAll()
        .where("id", "=", "t-asset")
        .executeTakeFirstOrThrow(),
    ).toEqual(assets);
    await db.kysely.insertInto("asset_variants").values(assetVariants).execute();
    expect(
      await db.kysely
        .selectFrom("asset_variants")
        .selectAll()
        .where("variant", "=", "t-variant")
        .executeTakeFirstOrThrow(),
    ).toEqual(assetVariants);
    await db.kysely.insertInto("uploads").values(uploads).execute();
    expect(
      await db.kysely
        .selectFrom("uploads")
        .selectAll()
        .where("id", "=", "t-up")
        .executeTakeFirstOrThrow(),
    ).toEqual(uploads);
    await db.kysely.insertInto("comments").values(comments).execute();
    expect(
      await db.kysely
        .selectFrom("comments")
        .selectAll()
        .where("id", "=", "t-cm")
        .executeTakeFirstOrThrow(),
    ).toEqual(comments);
    await db.kysely.insertInto("locks").values(locks).execute();
    expect(
      await db.kysely
        .selectFrom("locks")
        .selectAll()
        .where("document_id", "=", "d1")
        .executeTakeFirstOrThrow(),
    ).toEqual(locks);
    await db.kysely.insertInto("tokens").values(tokens).execute();
    expect(
      await db.kysely
        .selectFrom("tokens")
        .selectAll()
        .where("id", "=", "t-tok")
        .executeTakeFirstOrThrow(),
    ).toEqual(tokens);
    await db.kysely.insertInto("invites").values(invites).execute();
    expect(
      await db.kysely
        .selectFrom("invites")
        .selectAll()
        .where("id", "=", "t-inv")
        .executeTakeFirstOrThrow(),
    ).toEqual(invites);
    await db.kysely.insertInto("setup_codes").values(setupCodes).execute();
    expect(
      await db.kysely
        .selectFrom("setup_codes")
        .selectAll()
        .where("hash", "=", "t-sc")
        .executeTakeFirstOrThrow(),
    ).toEqual(setupCodes);
    await db.kysely.insertInto("limits").values(limits).execute();
    expect(
      await db.kysely
        .selectFrom("limits")
        .selectAll()
        .where("key", "=", "t-limit")
        .executeTakeFirstOrThrow(),
    ).toEqual(limits);
    await db.kysely.insertInto("audit").values(audit).execute();
    expect(
      await db.kysely
        .selectFrom("audit")
        .selectAll()
        .where("id", "=", "t-au")
        .executeTakeFirstOrThrow(),
    ).toEqual(audit);

    // Each row's keys are the table's columns, by name.
    const keyed: Array<[Table, object]> = [
      ["documents", documents],
      ["revisions", revisions],
      ["drafts", drafts],
      ["releases", releases],
      ["deploys", deploys],
      ["assets", assets],
      ["asset_variants", assetVariants],
      ["uploads", uploads],
      ["comments", comments],
      ["locks", locks],
      ["tokens", tokens],
      ["invites", invites],
      ["setup_codes", setupCodes],
      ["limits", limits],
      ["audit", audit],
    ];
    for (const [table, row] of keyed) {
      expect(Object.keys(row).sort(), table).toEqual(await columnNames(db, table));
    }
  });

  it("11. refuses a second row with a key the table already has", async () => {
    const db = await migrated();
    await seed(db);
    const cases: Array<{ table: Table; column: string; second: Row }> = [
      { table: "documents", column: "id", second: { uid: "other" } },
      { table: "drafts", column: "document_id", second: {} },
      { table: "releases", column: "id", second: {} },
      { table: "deploys", column: "id", second: {} },
      { table: "assets", column: "id", second: { sha256: "sha-other" } },
      { table: "asset_variants", column: "asset_id", second: {} },
      { table: "uploads", column: "id", second: {} },
      { table: "comments", column: "id", second: {} },
      { table: "locks", column: "document_id", second: {} },
      { table: "tokens", column: "id", second: { hash: "hash-other" } },
      { table: "invites", column: "id", second: { hash: "hash-other" } },
      { table: "setup_codes", column: "hash", second: {} },
      { table: "limits", column: "key", second: {} },
    ];
    for (const { table, column, second } of cases) {
      await expectRowAccepted(db, table, GOOD[table]());
      await db.client.execute(insertStatement(table, GOOD[table]()));
      const duplicate = { ...GOOD[table](), ...second };
      const message =
        table === "asset_variants"
          ? "UNIQUE constraint failed: asset_variants.asset_id, asset_variants.variant"
          : `UNIQUE constraint failed: ${table}.${column}`;
      await expectRowRefused(db, table, duplicate, message);
    }
    await expectRowRefused(
      db,
      "documents",
      { ...GOOD.documents(), id: "d9", uid: "home" },
      "UNIQUE constraint failed: documents.type, documents.uid, documents.lang",
    );
    await expectRowRefused(
      db,
      "tokens",
      { ...GOOD.tokens(), id: "tok9" },
      "UNIQUE constraint failed: tokens.hash",
    );
    await expectRowRefused(
      db,
      "invites",
      { ...GOOD.invites(), id: "inv9" },
      "UNIQUE constraint failed: invites.hash",
    );
  });

  it("12. allows what the unique indexes and non-unique indexes allow", async () => {
    const db = await migrated();
    await seed(db);
    const base = GOOD.documents();
    await insert(db, "documents", { ...base, id: "n1", uid: null });
    await insert(db, "documents", { ...base, id: "n2", uid: null });
    await insert(db, "documents", { ...base, id: "n3", uid: "shared", lang: "en" });
    await insert(db, "documents", { ...base, id: "n4", uid: "shared", lang: "fr" });
    await insert(db, "documents", { ...base, id: "n5", type: "news", uid: "shared", lang: "en" });
    await insert(db, "tokens", GOOD.tokens());
    await insert(db, "tokens", { ...GOOD.tokens(), id: "tok3", hash: "hash-tok3" });
    await insert(db, "assets", GOOD.assets());
    await insert(db, "assets", { ...GOOD.assets(), id: "a3" });
    await insert(db, "deploys", GOOD.deploys());
    await insert(db, "deploys", { ...GOOD.deploys(), id: "dep2" });
    await insert(db, "asset_variants", GOOD.asset_variants());
    await insert(db, "asset_variants", { ...GOOD.asset_variants(), variant: "w800-jpg" });
    await insert(db, "asset_variants", {
      ...GOOD.asset_variants(),
      asset_id: "a2",
      variant: "w400-jpg",
    });
    await insert(db, "releases", { ...GOOD.releases(), id: "r3", standing: 0 });
    await insert(db, "releases", { ...GOOD.releases(), id: "r4", standing: 0 });
    const count = await db.client.execute("SELECT COUNT(*) AS n FROM documents");
    expect(Number(count.rows[0]?.n)).toBe(1 + 5);
    // r1 from the seed, r3 and r4 here.
    const releases = await db.client.execute(
      "SELECT COUNT(*) AS n FROM releases WHERE standing = 0",
    );
    expect(Number(releases.rows[0]?.n)).toBe(3);
  });

  it("13. refuses an orphan in each of the fifteen foreign-key columns", async () => {
    const db = await migrated();
    await seed(db);
    const orphans: Array<[Table, string, InValue]> = [
      ["documents", "published_revision", 999],
      ["revisions", "document_id", "nope"],
      ["revisions", "release_id", "nope"],
      ["drafts", "document_id", "nope"],
      ["drafts", "release_id", "nope"],
      ["drafts", "base_revision", 999],
      ["releases", "made_from", "nope"],
      ["deploys", "release_id", "nope"],
      ["deploys", "target_revision", 999],
      ["assets", "replaced_by", "nope"],
      ["asset_variants", "asset_id", "nope"],
      ["comments", "document_id", "nope"],
      ["comments", "release_id", "nope"],
      ["comments", "parent_id", "nope"],
      ["locks", "document_id", "nope"],
    ];
    for (const [table, column, value] of orphans) {
      await expectRowAccepted(db, table, GOOD[table]());
      await expectRowRefused(
        db,
        table,
        { ...GOOD[table](), [column]: value },
        "FOREIGN KEY constraint failed",
      );
    }

    const foreignKeys: string[] = [];
    for (const table of TABLE_NAMES) {
      const list = await db.client.execute(`PRAGMA foreign_key_list(${table})`);
      for (const row of list.rows) {
        expect(String(row.on_update), table).toBe("NO ACTION");
        expect(String(row.on_delete), table).toBe("NO ACTION");
        foreignKeys.push(`${table}.${String(row.from)} -> ${String(row.table)}.${String(row.to)}`);
      }
    }
    expect(foreignKeys.sort()).toEqual(
      [
        "documents.published_revision -> revisions.id",
        "revisions.document_id -> documents.id",
        "revisions.release_id -> releases.id",
        "drafts.document_id -> documents.id",
        "drafts.release_id -> releases.id",
        "drafts.base_revision -> revisions.id",
        "releases.made_from -> releases.id",
        "deploys.release_id -> releases.id",
        "deploys.target_revision -> revisions.id",
        "assets.replaced_by -> assets.id",
        "asset_variants.asset_id -> assets.id",
        "comments.document_id -> documents.id",
        "comments.release_id -> releases.id",
        "comments.parent_id -> comments.id",
        "locks.document_id -> documents.id",
      ].sort(),
    );

    await insert(db, "releases", { ...GOOD.releases(), id: "r9", made_from: null });
    await insert(db, "drafts", { ...GOOD.drafts(), document_id: "d1", release_id: "r9" });
    await expectRefused(
      db,
      "DELETE FROM releases WHERE id = 'r9'",
      [],
      "FOREIGN KEY constraint failed",
    );
    await db.client.execute("DELETE FROM drafts WHERE document_id = 'd1'");
    await db.client.execute("DELETE FROM releases WHERE id = 'r9'");
    const left = await db.client.execute("SELECT COUNT(*) AS n FROM releases WHERE id = 'r9'");
    expect(Number(left.rows[0]?.n)).toBe(0);
  });

  it("14. refuses every change to revisions and audit, and still takes plain inserts", async () => {
    const db = await migrated();
    await seed(db);
    await insert(db, "audit", GOOD.audit());

    const refusals: Array<[string, InValue[]]> = [
      ["UPDATE revisions SET author = 'user:u2' WHERE id = 1", []],
      ["UPDATE revisions SET author = author WHERE id = 1", []],
      ["DELETE FROM revisions WHERE id = 1", []],
      ["DELETE FROM revisions", []],
      [
        "INSERT OR REPLACE INTO revisions (id, document_id, data, meta, tags, reason, author, created_at) VALUES (1, 'd1', '{}', '{}', '[]', 'edit', 'user:u2', ?)",
        [T],
      ],
      ["UPDATE audit SET actor = 'user:u2' WHERE id = 'au2'", []],
      ["UPDATE audit SET actor = actor WHERE id = 'au2'", []],
      ["DELETE FROM audit WHERE id = 'au2'", []],
      ["DELETE FROM audit", []],
      [
        "INSERT OR REPLACE INTO audit (id, at, actor, action, object, detail, result) VALUES ('au2', ?, 'user:u2', 'x', NULL, '{}', 'ok')",
        [T],
      ],
    ];
    for (const [statement, args] of refusals) {
      await expectRefused(db, statement, args, "append-only");
    }

    const revision = await db.client.execute("SELECT author FROM revisions WHERE id = 1");
    expect(revision.rows[0]?.author).toBe("user:u1");
    const entry = await db.client.execute("SELECT actor FROM audit WHERE id = 'au2'");
    expect(entry.rows[0]?.actor).toBe("user:u1");

    await insert(db, "revisions", { ...GOOD.revisions(), id: null });
    await insert(db, "revisions", { ...GOOD.revisions(), id: 77 });
    const count = await db.client.execute("SELECT COUNT(*) AS n FROM revisions");
    expect(Number(count.rows[0]?.n)).toBe(3);
  });

  it("15. gives revision ids only upward, and keeps AUTOINCREMENT's sequence", async () => {
    const db = await migrated();
    await insert(db, "documents", {
      ...GOOD.documents(),
      id: "d1",
      uid: null,
      published_revision: null,
    });
    const add =
      "INSERT INTO revisions (document_id, data, reason, author, created_at) VALUES ('d1', '{}', 'import', 'system:import', ?)";
    for (let i = 0; i < 3; i += 1) await db.client.execute({ sql: add, args: [T] });
    const first = await db.client.execute("SELECT id FROM revisions ORDER BY id");
    expect(first.rows.map((row) => Number(row.id))).toEqual([1, 2, 3]);

    await db.client.execute({
      sql: "INSERT INTO revisions (id, document_id, data, reason, author, created_at) VALUES (50, 'd1', '{}', 'import', 'system:import', ?)",
      args: [T],
    });
    await db.client.execute({ sql: add, args: [T] });
    const after = await db.client.execute("SELECT MAX(id) AS id FROM revisions");
    expect(Number(after.rows[0]?.id)).toBe(51);

    const sequence = await db.client.execute(
      "SELECT name FROM sqlite_sequence WHERE name = 'revisions'",
    );
    expect(sequence.rows).toHaveLength(1);
  });

  it("16. never deletes an asset, and takes updates to alt, hidden_at and replaced_by", async () => {
    const db = await migrated();
    await seed(db);
    await insert(db, "assets", GOOD.assets());

    await expectRefused(db, "DELETE FROM assets WHERE id = 'a1'", [], "assets are never removed");
    const kept = await db.client.execute("SELECT COUNT(*) AS n FROM assets WHERE id = 'a1'");
    expect(Number(kept.rows[0]?.n)).toBe(1);

    await expectAccepted(db, "UPDATE assets SET alt = 'A cat' WHERE id = 'a1'");
    await expectAccepted(db, "UPDATE assets SET hidden_at = ? WHERE id = 'a1'", [T]);
    await expectAccepted(db, "UPDATE assets SET replaced_by = 'a2' WHERE id = 'a1'");
  });

  it("17. keeps exactly one standing release, always open, and refuses every change to it that the rules forbid", async () => {
    const db = await migrated();
    await seed(db);

    const standing = await db.kysely
      .selectFrom("releases")
      .selectAll()
      .where("standing", "=", 1)
      .execute();
    expect(standing).toEqual([
      {
        id: "next-publish",
        name: "Next publish",
        standing: 1,
        made_from: null,
        status: "open",
        review_asked_by: null,
        reviewer: null,
        review_outcome: null,
        review_note: null,
        reviewed_by: null,
        reviewed_at: null,
        recorded_versions: null,
        scheduled_for: null,
        scheduled_by: null,
        claimed_at: null,
        published_by: null,
        published_at: null,
        created_at: "1970-01-01T00:00:00.000Z",
        created_by: "system:migration",
      },
    ]);

    await expectRefused(
      db,
      "INSERT INTO releases (id, name, standing, status, created_at, created_by) VALUES ('r-second', 'Second', 1, 'open', ?, 'user:u1')",
      [T],
      "UNIQUE constraint failed: releases.standing",
    );
    await expectRefused(
      db,
      "UPDATE releases SET standing = 1 WHERE id = 'r1'",
      [],
      "UNIQUE constraint failed: releases.standing",
    );
    for (const status of [
      "in_review",
      "approved",
      "scheduled",
      "publishing",
      "published",
      "failed",
      "closed",
    ]) {
      await expectRefused(
        db,
        "UPDATE releases SET status = ? WHERE id = 'next-publish'",
        [status],
        "CHECK constraint failed: standing_is_open",
      );
    }
    await expectRefused(
      db,
      "UPDATE releases SET standing = 0 WHERE id = 'next-publish'",
      [],
      "the standing release stays",
    );
    await expectRefused(
      db,
      "DELETE FROM releases WHERE id = 'next-publish'",
      [],
      "the standing release stays",
    );

    await expectAccepted(db, "UPDATE releases SET name = 'Renamed' WHERE id = 'next-publish'");
    for (const status of [
      "open",
      "in_review",
      "approved",
      "scheduled",
      "publishing",
      "published",
      "failed",
      "closed",
    ]) {
      await expectAccepted(db, "UPDATE releases SET status = ? WHERE id = 'r1'", [status]);
    }
    await insert(db, "releases", { ...GOOD.releases(), id: "r9", made_from: null, standing: 0 });
    await expectAccepted(db, "DELETE FROM releases WHERE id = 'r9'");
  });

  it("18. runs twice: applied the first time, skipped the second, one standing row", async () => {
    const db = openFile();
    expect(await migrate(db, migrations)).toEqual({
      applied: ["0001_settings", "0002_tables"],
      skipped: [],
    });
    expect(await migrate(db, migrations)).toEqual({
      applied: [],
      skipped: ["0001_settings", "0002_tables"],
    });
    const rows = await db.client.execute("SELECT COUNT(*) AS n FROM releases WHERE standing = 1");
    expect(Number(rows.rows[0]?.n)).toBe(1);
  });

  it("19. migrates a database made by the first entry alone, and keeps its settings", async () => {
    const db = openFile();
    expect(await migrate(db, migrations.slice(0, 1))).toEqual({
      applied: ["0001_settings"],
      skipped: [],
    });
    await db.client.execute("INSERT INTO settings (key, value) VALUES ('k', 'v')");
    expect(await migrate(db, migrations)).toEqual({
      applied: ["0002_tables"],
      skipped: ["0001_settings"],
    });
    const settings = await db.client.execute("SELECT key, value FROM settings");
    expect(settings.rows.map((row) => [row.key, row.value])).toEqual([["k", "v"]]);
  });

  it("20. rolls the whole migration back when one of its tables already exists", async () => {
    const db = openFile();
    await migrate(db, migrations.slice(0, 1));
    await db.client.execute("CREATE TABLE audit (x TEXT)");
    await expect(migrate(db, migrations)).rejects.toThrow(/already exists/);

    const documents = await db.client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'documents'",
    );
    expect(documents.rows).toHaveLength(0);
    const recorded = await db.client.execute("SELECT id FROM cms_migrations ORDER BY id");
    expect(recorded.rows.map((row) => row.id)).toEqual(["0001_settings"]);
  });

  it("21. a publish, in raw SQL, is accepted by the constraints", async () => {
    const db = await migrated();
    await seed(db);
    await db.client.execute(
      "INSERT INTO drafts (document_id, release_id, base_revision, data, uid, version, meta, unpublish, updated_by, updated_at) VALUES ('d1', 'next-publish', 1, '{\"title\":\"Draft\"}', NULL, 1, '{}', 0, 'user:u1', '2026-12-01T00:00:00.000Z')",
    );
    const tx = await db.client.transaction("write");
    try {
      const statements = [
        "INSERT INTO releases (id, name, standing, made_from, status, created_at, created_by) VALUES ('r-pub', 'Publish one', 0, 'next-publish', 'open', '2026-12-01T00:00:00.000Z', 'user:u1')",
        "UPDATE drafts SET release_id = 'r-pub' WHERE document_id = 'd1'",
        "INSERT INTO revisions (document_id, data, meta, uid, reason, release_id, author, created_at) SELECT document_id, data, meta, uid, 'publish', release_id, updated_by, updated_at FROM drafts WHERE document_id = 'd1'",
        "UPDATE documents SET published_revision = (SELECT MAX(id) FROM revisions WHERE document_id = 'd1') WHERE id = 'd1'",
        "DELETE FROM drafts WHERE document_id = 'd1'",
        "UPDATE releases SET status = 'published', published_by = 'user:u1', published_at = '2026-12-01T00:00:00.000Z' WHERE id = 'r-pub'",
        "INSERT INTO deploys (id, release_id, target_revision, requested_at, attempts) VALUES ('dep-pub', 'r-pub', (SELECT MAX(id) FROM revisions WHERE document_id = 'd1'), '2026-12-01T00:00:00.000Z', 0)",
        "INSERT INTO audit (id, at, actor, action, object, detail, result) VALUES ('au-pub', '2026-12-01T00:00:00.000Z', 'user:u1', 'release.publish', 'r-pub', '{}', 'ok')",
      ];
      for (const statement of statements) await tx.execute(statement);
      await tx.commit();
    } finally {
      tx.close();
    }

    const document = await db.client.execute(
      "SELECT published_revision FROM documents WHERE id = 'd1'",
    );
    const revision = await db.client.execute(
      "SELECT id, reason FROM revisions WHERE document_id = 'd1' ORDER BY id DESC LIMIT 1",
    );
    expect(document.rows[0]?.published_revision).toBe(revision.rows[0]?.id);
    expect(revision.rows[0]?.reason).toBe("publish");
    const drafts = await db.client.execute("SELECT COUNT(*) AS n FROM drafts");
    expect(Number(drafts.rows[0]?.n)).toBe(0);
  });
});
