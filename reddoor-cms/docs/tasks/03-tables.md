# Task 03: the tables migration

Phase 0, item 3 of the plan (reddoorla/reddoor-workspace
`plans/2026-12-23-reddoor-cms/`; spec section 3; decisions D2, D17, D18, D20,
D26 and D32). Package: `packages/core`, under `src/db/`. Test-first.

One new migration, `0002_tables`, creates these fifteen tables, and
`schema.ts` gains their Kysely types: `documents`, `revisions`, `drafts`,
`releases`, `deploys`, `assets`, `asset_variants`, `uploads`, `comments`,
`locks`, `tokens`, `invites`, `setup_codes`, `limits`, `audit`.

Before you start, check that `packages/core/src/db/dialect.ts` exports
`healAfterBusy`. If it does not, task 02's fix 1 is not in your branch: stop
and say so.

Naming: spec section 3 says `migrations` and `migration_claim`. The code's
tables are `cms_migrations` and `cms_migration_claim`. Keep the code's names.

## What to build

### Files

| File                                      | Change                                                                                  |
| ----------------------------------------- | --------------------------------------------------------------------------------------- |
| `packages/core/src/db/0002-tables.ts`     | New. Exports `tables: Migration` with the id `0002_tables`                              |
| `packages/core/src/db/migrations.ts`      | Import `tables` and add it after `0001_settings`. Do not edit `0001_settings`           |
| `packages/core/src/db/schema.ts`          | Add the types below. Keep the three existing interfaces                                 |
| `packages/core/src/index.ts`              | Replace the `export type { Database }` line with `export type * from "./db/schema.ts";` |
| `packages/core/src/db/tables.test.ts`     | New. The gate tests                                                                     |
| Existing `packages/core/src/db/*.test.ts` | Only the changes under "Existing tests that must change"                                |
| `docs/tasks/03-tables.md`                 | This file, with the mutation table filled in                                            |

### Running the statements

`0002-tables.ts` holds the SQL below as an array of strings, one statement per
string, in the order given here. `up` runs them one at a time on the `tx` it is
given:

```ts
up: async (tx) => {
  for (const statement of statements) await sql.raw(statement).execute(tx);
};
```

- One statement per `execute`. The client runs only the first statement of a
  string that holds several, and reports no error for the rest.
- No `IF NOT EXISTS` anywhere. A table that is already there is a fault, and
  the migration must fail and roll back.
- No `STRICT`, no `WITHOUT ROWID`, no `PRAGMA`.
- In the blocks below, a blank line separates two statements. Leave out the
  final `;` of each statement. Keep the `;` inside a trigger's body.

### Rules the SQL follows

- Every primary key that is not an integer says `NOT NULL`. SQLite lets a
  `TEXT PRIMARY KEY` hold null otherwise.
- A `CHECK` passes when its result is null, so a column that must have a value
  says `NOT NULL` as well as `CHECK`.
- Foreign keys name no action. The default, `NO ACTION`, refuses to delete a
  row that another row points at.
- Some tables point at tables made later in the list (`documents` at
  `revisions`). SQLite allows this. Keep the order.
- Times are TEXT, ISO 8601 UTC, as `new Date().toISOString()` writes them.
- JSON is TEXT with `CHECK (json_valid(column))`.
- Booleans are INTEGER, 0 or 1.
- A column that names a person or a token is plain TEXT with no foreign key.
  The actor can be either, and the `user` table does not exist yet.

### The tables

```sql
CREATE TABLE documents (
  id TEXT NOT NULL PRIMARY KEY,
  type TEXT NOT NULL,
  uid TEXT,
  lang TEXT NOT NULL,
  locale_group TEXT NOT NULL,
  published_revision INTEGER REFERENCES revisions (id),
  last_draft_version INTEGER NOT NULL DEFAULT 0,
  first_published_at TEXT,
  last_published_at TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);

CREATE TABLE revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL REFERENCES documents (id),
  data TEXT NOT NULL CHECK (json_valid(data)),
  meta TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(meta)),
  uid TEXT,
  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
  reason TEXT NOT NULL CHECK (reason IN ('import', 'edit', 'review', 'approve', 'schedule', 'publish', 'unpublish', 'restore', 'conflict')),
  release_id TEXT REFERENCES releases (id),
  author TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE drafts (
  document_id TEXT NOT NULL PRIMARY KEY REFERENCES documents (id),
  release_id TEXT NOT NULL REFERENCES releases (id),
  base_revision INTEGER REFERENCES revisions (id),
  data TEXT NOT NULL CHECK (json_valid(data)),
  uid TEXT,
  version INTEGER NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(meta)),
  unpublish INTEGER NOT NULL DEFAULT 0 CHECK (unpublish IN (0, 1)),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE releases (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  standing INTEGER NOT NULL DEFAULT 0 CHECK (standing IN (0, 1)),
  made_from TEXT REFERENCES releases (id),
  status TEXT NOT NULL CHECK (status IN ('open', 'in_review', 'approved', 'scheduled', 'publishing', 'published', 'failed', 'closed')),
  review_asked_by TEXT,
  reviewer TEXT,
  review_outcome TEXT CHECK (review_outcome IN ('approved', 'changes_asked')),
  review_note TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  recorded_versions TEXT CHECK (json_valid(recorded_versions)),
  scheduled_for TEXT,
  scheduled_by TEXT,
  claimed_at TEXT,
  published_by TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT,
  CONSTRAINT standing_is_open CHECK (standing = 0 OR status = 'open')
);

CREATE TABLE deploys (
  id TEXT NOT NULL PRIMARY KEY,
  release_id TEXT NOT NULL REFERENCES releases (id),
  target_revision INTEGER NOT NULL REFERENCES revisions (id),
  requested_at TEXT NOT NULL,
  hook_sent_at TEXT,
  hook_status INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  live_at TEXT
);

CREATE TABLE assets (
  id TEXT NOT NULL PRIMARY KEY,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  sha256 TEXT NOT NULL,
  alt TEXT,
  decorative INTEGER NOT NULL DEFAULT 0 CHECK (decorative IN (0, 1)),
  credit TEXT,
  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
  store_key TEXT NOT NULL,
  replaced_by TEXT REFERENCES assets (id),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  hidden_at TEXT
);

CREATE TABLE asset_variants (
  asset_id TEXT NOT NULL REFERENCES assets (id),
  variant TEXT NOT NULL,
  signed INTEGER NOT NULL CHECK (signed IN (0, 1)),
  store_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (asset_id, variant)
);

CREATE TABLE uploads (
  id TEXT NOT NULL PRIMARY KEY,
  filename TEXT NOT NULL,
  declared_size INTEGER NOT NULL,
  parts_received INTEGER NOT NULL DEFAULT 0,
  bytes_received INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE comments (
  id TEXT NOT NULL PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents (id),
  release_id TEXT REFERENCES releases (id),
  slice_id TEXT,
  field_path TEXT,
  body TEXT NOT NULL,
  author TEXT NOT NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT,
  parent_id TEXT REFERENCES comments (id)
);

CREATE TABLE locks (
  document_id TEXT NOT NULL PRIMARY KEY REFERENCES documents (id),
  holder TEXT NOT NULL,
  tab TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE tokens (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  hash TEXT NOT NULL,
  prefix TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('full', 'export')),
  role TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'publisher', 'admin')),
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT,
  held INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0, 1)),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CONSTRAINT expires_after_created CHECK (expires_at > created_at)
);

CREATE TABLE invites (
  id TEXT NOT NULL PRIMARY KEY,
  hash TEXT NOT NULL,
  email TEXT NOT NULL,
  emailed INTEGER NOT NULL CHECK (emailed IN (0, 1)),
  role TEXT CHECK (role IN ('viewer', 'editor', 'publisher', 'admin')),
  user_id TEXT,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_by TEXT NOT NULL,
  CONSTRAINT role_or_user CHECK ((role IS NULL) <> (user_id IS NULL))
);

CREATE TABLE setup_codes (
  hash TEXT NOT NULL PRIMARY KEY,
  used_at TEXT NOT NULL,
  user_id TEXT
);

CREATE TABLE limits (
  key TEXT NOT NULL PRIMARY KEY,
  count INTEGER NOT NULL,
  window_ends_at TEXT NOT NULL
);

CREATE TABLE audit (
  id TEXT NOT NULL PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  object TEXT,
  detail TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail)),
  result TEXT NOT NULL
);
```

### The indexes

```sql
CREATE UNIQUE INDEX documents_address ON documents (type, uid, lang) WHERE uid IS NOT NULL;

CREATE INDEX documents_by_type ON documents (type, lang);

CREATE INDEX documents_by_locale_group ON documents (locale_group);

CREATE INDEX revisions_by_document ON revisions (document_id, id);

CREATE INDEX revisions_by_release ON revisions (release_id);

CREATE INDEX drafts_by_release ON drafts (release_id);

CREATE UNIQUE INDEX releases_one_standing ON releases (standing) WHERE standing = 1;

CREATE INDEX releases_by_status ON releases (status, scheduled_for);

CREATE INDEX deploys_by_release ON deploys (release_id);

CREATE INDEX comments_by_document ON comments (document_id);

CREATE INDEX comments_by_release ON comments (release_id);

CREATE UNIQUE INDEX tokens_hash ON tokens (hash);

CREATE INDEX tokens_by_prefix ON tokens (prefix);

CREATE UNIQUE INDEX invites_hash ON invites (hash);

CREATE INDEX invites_by_email ON invites (email);

CREATE INDEX audit_by_time ON audit (at);

CREATE INDEX audit_by_actor ON audit (actor, at);

CREATE INDEX audit_by_action ON audit (action, at);
```

### The triggers

```sql
CREATE TRIGGER revisions_no_update BEFORE UPDATE ON revisions
BEGIN SELECT RAISE(ABORT, 'append-only'); END;

CREATE TRIGGER revisions_no_delete BEFORE DELETE ON revisions
BEGIN SELECT RAISE(ABORT, 'append-only'); END;

CREATE TRIGGER revisions_no_replace BEFORE INSERT ON revisions
WHEN EXISTS (SELECT 1 FROM revisions WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'append-only'); END;

CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit
BEGIN SELECT RAISE(ABORT, 'append-only'); END;

CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit
BEGIN SELECT RAISE(ABORT, 'append-only'); END;

CREATE TRIGGER audit_no_replace BEFORE INSERT ON audit
WHEN EXISTS (SELECT 1 FROM audit WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'append-only'); END;

CREATE TRIGGER assets_no_delete BEFORE DELETE ON assets
BEGIN SELECT RAISE(ABORT, 'assets are never removed'); END;

CREATE TRIGGER releases_standing_stays BEFORE UPDATE ON releases
WHEN OLD.standing = 1 AND NEW.standing = 0
BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END;

CREATE TRIGGER releases_standing_no_delete BEFORE DELETE ON releases
WHEN OLD.standing = 1
BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END;
```

**Why triggers.** The spec asks that no update or delete statement for
`revisions` exists in the code, with a test that asserts it. Such a test reads
source text: it misses a statement built at run time, one sent from a console,
and one in another package. The triggers refuse the statement itself, whoever
sends it, so they are stronger. The spec's rule still holds; this task adds no
source-text test.

**Why `no_replace`.** `INSERT OR REPLACE` on an existing id deletes the old
row, and SQLite does not run delete triggers for that delete. Without the two
`no_replace` triggers it would rewrite history. `assets` does not need one:
replacing an asset's row under its own id is an update, which is allowed.

### The standing release

```sql
INSERT INTO releases (id, name, standing, status, created_at, created_by) VALUES ('next-publish', 'Next publish', 1, 'open', '1970-01-01T00:00:00.000Z', 'system:migration');
```

This is the last statement of the migration. Its `created_at` is a fixed string,
so the migration writes the same row in every database. Three things together keep
exactly one standing row, always open:

- `releases_one_standing` refuses a second one.
- `standing_is_open` refuses any status but `open` on it.
- The two `releases_standing_*` triggers refuse clearing its `standing` or
  deleting it.

## The Kysely types

Add this to `schema.ts`, and replace the comment at the top of that file with
one that says it holds the types of every table but Better Auth's. JSON columns
are `string`: the caller parses and stringifies.

```ts
import type { Generated } from "kysely";

export type Flag = 0 | 1;
export type Role = "viewer" | "editor" | "publisher" | "admin";
export type TokenScope = "full" | "export";
export type RevisionReason =
  | "import"
  | "edit"
  | "review"
  | "approve"
  | "schedule"
  | "publish"
  | "unpublish"
  | "restore"
  | "conflict";
export type ReleaseStatus =
  | "open"
  | "in_review"
  | "approved"
  | "scheduled"
  | "publishing"
  | "published"
  | "failed"
  | "closed";
export type ReviewOutcome = "approved" | "changes_asked";

export interface DocumentsTable {
  id: string;
  type: string;
  uid: string | null;
  lang: string;
  locale_group: string;
  published_revision: number | null;
  last_draft_version: Generated<number>;
  first_published_at: string | null;
  last_published_at: string | null;
  archived_at: string | null;
  created_at: string;
  created_by: string;
}

export interface RevisionsTable {
  id: Generated<number>;
  document_id: string;
  data: string;
  meta: Generated<string>;
  uid: string | null;
  tags: Generated<string>;
  reason: RevisionReason;
  release_id: string | null;
  author: string;
  created_at: string;
}

export interface DraftsTable {
  document_id: string;
  release_id: string;
  base_revision: number | null;
  data: string;
  uid: string | null;
  version: number;
  meta: Generated<string>;
  unpublish: Generated<Flag>;
  updated_by: string;
  updated_at: string;
}

export interface ReleasesTable {
  id: string;
  name: string;
  standing: Generated<Flag>;
  made_from: string | null;
  status: ReleaseStatus;
  review_asked_by: string | null;
  reviewer: string | null;
  review_outcome: ReviewOutcome | null;
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  recorded_versions: string | null;
  scheduled_for: string | null;
  scheduled_by: string | null;
  claimed_at: string | null;
  published_by: string | null;
  published_at: string | null;
  created_at: string;
  created_by: string | null;
}

export interface DeploysTable {
  id: string;
  release_id: string;
  target_revision: number;
  requested_at: string;
  hook_sent_at: string | null;
  hook_status: number | null;
  attempts: Generated<number>;
  live_at: string | null;
}

export interface AssetsTable {
  id: string;
  filename: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  sha256: string;
  alt: string | null;
  decorative: Generated<Flag>;
  credit: string | null;
  tags: Generated<string>;
  store_key: string;
  replaced_by: string | null;
  created_by: string;
  created_at: string;
  hidden_at: string | null;
}

export interface AssetVariantsTable {
  asset_id: string;
  variant: string;
  signed: Flag;
  store_key: string;
  created_at: string;
}

export interface UploadsTable {
  id: string;
  filename: string;
  declared_size: number;
  parts_received: Generated<number>;
  bytes_received: Generated<number>;
  created_by: string;
  expires_at: string;
}

export interface CommentsTable {
  id: string;
  document_id: string;
  release_id: string | null;
  slice_id: string | null;
  field_path: string | null;
  body: string;
  author: string;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  parent_id: string | null;
}

export interface LocksTable {
  document_id: string;
  holder: string;
  tab: string;
  expires_at: string;
}

export interface TokensTable {
  id: string;
  name: string;
  hash: string;
  prefix: string;
  scope: TokenScope;
  role: Role;
  expires_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  held: Generated<Flag>;
  created_by: string;
  created_at: string;
}

export interface InvitesTable {
  id: string;
  hash: string;
  email: string;
  emailed: Flag;
  role: Role | null;
  user_id: string | null;
  expires_at: string;
  used_at: string | null;
  created_by: string;
}

export interface SetupCodesTable {
  hash: string;
  used_at: string;
  user_id: string | null;
}

export interface LimitsTable {
  key: string;
  count: number;
  window_ends_at: string;
}

export interface AuditTable {
  id: string;
  at: string;
  actor: string;
  action: string;
  object: string | null;
  detail: Generated<string>;
  result: string;
}
```

`Database` becomes:

```ts
export interface Database {
  settings: SettingsTable;
  cms_migrations: MigrationsTable;
  cms_migration_claim: MigrationClaimTable;
  documents: DocumentsTable;
  revisions: RevisionsTable;
  drafts: DraftsTable;
  releases: ReleasesTable;
  deploys: DeploysTable;
  assets: AssetsTable;
  asset_variants: AssetVariantsTable;
  uploads: UploadsTable;
  comments: CommentsTable;
  locks: LocksTable;
  tokens: TokensTable;
  invites: InvitesTable;
  setup_codes: SetupCodesTable;
  limits: LimitsTable;
  audit: AuditTable;
}
```

## Decisions taken in this task

Three columns are added to spec section 3's list: `releases.created_at`,
`releases.created_by` and `tokens.created_at`. None is renamed or left out.
Spec section 3 will be brought in step by a later document change.

The rule behind these: SQLite cannot loosen a `NOT NULL` or a `CHECK` without
rebuilding the table, and can always add a nullable column. So where the spec
is silent the column is left loose, unless a null would be unsafe.

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                 | Reads       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| 1   | Values of two words are stored with an underscore: `in_review`, `changes_asked`, as the API's codes are                                                                                                                                                                                                                                                                                  | 3, 5.1      |
| 2   | Actor columns (`created_by`, `updated_by`, `author`, `holder`, `actor`, `reviewer`, `review_asked_by`, `reviewed_by`, `scheduled_by`, `published_by`, `resolved_by`) hold `user:<id>`, `token:<id>` or `system:<what>` (`system:import`, `system:scheduler`, `system:migration`). This is a convention for the later code; no CHECK enforces it. `user_id` columns hold the bare user id | 3, 8, 12    |
| 3   | `documents.uid` can be null on a published document, since a single page such as Home has none. No CHECK ties `uid` to `published_revision`                                                                                                                                                                                                                                              | 3, 4        |
| 4   | `documents.locale_group` is required. A document with no other locale has a group of its own. That a group holds one document per language is left to the code                                                                                                                                                                                                                           | 11          |
| 5   | `revisions.tags` and `assets.tags` are JSON arrays, `[]` by default. `documents` and `drafts` have no tags in the spec, so the publish code must carry a document's tags forward from its base revision                                                                                                                                                                                  | 3, 8, 2.4   |
| 6   | `revisions.release_id` is nullable: an import has no release                                                                                                                                                                                                                                                                                                                             | 12          |
| 7   | `revisions.reason` has no value of its own for the point saved when a draft is discarded or rolled back over. The later code uses `edit`                                                                                                                                                                                                                                                 | 2.6, 8      |
| 8   | `drafts.base_revision` is null for a page that is not on the site                                                                                                                                                                                                                                                                                                                        | 3           |
| 9   | `releases.recorded_versions` is null until approval or scheduling                                                                                                                                                                                                                                                                                                                        | 3, 8        |
| 10  | `releases` gains `created_at` (required) and `created_by` (nullable), because every later screen lists releases by age. The standing row has `1970-01-01T00:00:00.000Z` and `system:migration`. A mark for a roll back is still not added; the task that needs one adds a nullable column                                                                                                | 3, 2.5, 5.1 |
| 11  | `deploys.hook_status` is the HTTP status as an integer, and null means no reply. `release_id` and `target_revision` are required. The index on `release_id` is not unique                                                                                                                                                                                                                | 3, 8        |
| 12  | `assets.width` and `height` are null for a file that is not a picture. `alt` is null until answered. An asset nobody has answered for has null `alt` and `decorative` 0                                                                                                                                                                                                                  | 2.4, 3, 9   |
| 13  | `assets.sha256` is not unique: the same file may be uploaded twice                                                                                                                                                                                                                                                                                                                       | 9           |
| 14  | `asset_variants` has the primary key (`asset_id`, `variant`). `variant` is the whole snapped description of the picture, its crop and format included                                                                                                                                                                                                                                    | 3, 9        |
| 15  | `uploads.parts_received` is a count, not a list. Telling a part sent twice from a new one is for the upload code                                                                                                                                                                                                                                                                         | D18, 9      |
| 16  | `comments.release_id` is null for a comment on a page with no draft                                                                                                                                                                                                                                                                                                                      | 2.5, 3      |
| 17  | `locks.tab` is required. A token's call, which has no tab, writes a random value of its own, so two calls with one token do not share a lock                                                                                                                                                                                                                                             | 3, 8        |
| 18  | `tokens.role` and `invites.role` accept the four roles of section 7. `tokens.role` is required even with the scope `export`, where the code stores `viewer`                                                                                                                                                                                                                              | 3, 7        |
| 19  | `tokens` gains `created_at` (required), and a CHECK that `expires_at` is later. The 90-day limit itself stays with the code that makes tokens, since SQLite date arithmetic in a CHECK on ISO strings is not worth it, but the column it needs now exists                                                                                                                                | 3, 7        |
| 20  | An invite has a role or a `user_id`, never both and never neither, and a CHECK says so                                                                                                                                                                                                                                                                                                   | 3, 7        |
| 21  | `invites.email` is always set, for a new sign-in link too. The code stores it in lower case                                                                                                                                                                                                                                                                                              | 2.1, 7      |
| 22  | `setup_codes.used_at` is required, because only used codes are stored                                                                                                                                                                                                                                                                                                                    | 3, 7, 15    |
| 23  | `audit.id` is a random string, as section 3 says of ids in general. Only `revisions.id` is said to increase                                                                                                                                                                                                                                                                              | 3           |
| 24  | `audit.detail` is JSON, `{}` by default. `audit.object` is nullable. `audit.result` has no CHECK, because the spec does not list its values                                                                                                                                                                                                                                              | 3           |
| 25  | Counts, sizes and versions have no range CHECK, and times have no format CHECK                                                                                                                                                                                                                                                                                                           | 3           |

**Not decided by this task.** The plan's review left three points unruled. No
table's shape depends on any of them:

- (a) A roll back by a publisher token names no release, since it makes a new one.
- (b) An asset Replace is refused whole when one of its switches names the
  wrong release.
- (c) No call renames a release yet. `releases.name` is an ordinary column that
  can be updated.

## Decisions taken in fix 1

Review round 1 found that a `REPLACE` could remove the standing release, an
audit row and an asset. The fix is in `docs/tasks/03-tables-fix-1.md`, and where
it differs from the SQL above, it is the one in force: `audit`, `assets` and
`setup_codes` are `WITHOUT ROWID` (the rule "no `WITHOUT ROWID`" stands for the
other twelve tables); six triggers are added, so there are fifteen;
`setup_codes` is append-only; `revisions.id` is above 0; and the two `tags`
columns hold arrays.

## Existing tests that must change

The real list now has two entries, so tests that name its ids go red. In the
existing `packages/core/src/db/*.test.ts` files, `remote.test.ts` included,
make only these changes:

- Where a test runs the real `migrations` list and expects `["0001_settings"]`,
  expect `["0001_settings", "0002_tables"]`. Write the ids out; do not compute
  them from the list.
- Where a test adds its own migration after the real list, its id must sort
  after `0002_tables`. `0002_halfway` does not. Rename such ids to start with
  `9`, for example `9001_halfway`.
- Leave a test that uses only its own migrations alone.

If a test fails for any other reason, stop and say so.

## Tests that are the gate

`packages/core/src/db/tables.test.ts`, with the harness of `migrate.test.ts`:
each test has its own `file:` database in a fresh `mkdtemp` directory, every
handle is closed and the directory removed afterwards. A table-driven check may
use one database per table under test, not one per row, as long as each refused
statement leaves nothing behind for the next.

**Two helpers.** `good(table)` returns a new object holding one valid row with
every column present. `seed(db)` inserts the rows the others point at: a
document `d1`, a release `r1` (`standing` 0, `status` `open`), a revision 1 of
`d1`, an asset `a1` and a comment `c1`. The rows from `good` point at those and
have ids and hashes of their own, so inserting `good(table)` after `seed` always
works. Write that as the first check of every table: a refusal only counts
when the unchanged row is accepted.

**Undoing an attempt.** To try a statement and leave nothing behind, open
`db.client.transaction("write")`, run it there, and roll back and close in a
`finally`. Do not send `BEGIN` and `ROLLBACK` through `db.client.execute`: the
rows stay (measured on the local client).

Test 10 uses Kysely with types. The others insert with `db.client.execute` and
`?` arguments, so that a bad value is not a type error. Every refusal asserts
its message, never a bare `toThrow()`.

1. **The tables.** After `migrate`, the tables in `sqlite_master`, less those
   whose name starts with `sqlite_`, are exactly the fifteen plus `settings`,
   `cms_migrations` and `cms_migration_claim`.
2. **The columns.** For each of the fifteen, `PRAGMA table_info` equals the
   table in "Expected columns" below, in order: name, type, not null, default
   and primary key position.
3. **The indexes.** The rows of `sqlite_master` with type `index` and `sql` not
   null are exactly the eighteen above. For each, compare the `sql`, with runs of
   white space made one space, to the statement written out in the test.
4. **NOT NULL.** For each column marked `NOTNULL` in "Expected columns",
   `good(table)` with that column null is refused with
   `NOT NULL constraint failed: <table>.<column>`.
5. **Nullable columns.** For each table, a row with every nullable column null
   is accepted. `invites` needs two rows: role null with a `user_id`, and a role
   with `user_id` null. `revisions.id` null gives the next number.
6. **Defaults.** For each table with a default, insert a row that leaves out
   every column with one, and read the defaults back.
7. **CHECK, listed values.** For each column in this table, every good value is
   accepted and every bad one refused with `CHECK constraint failed`:

   | Column                                                                                                                  | Good                              | Bad                                         |
   | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------- |
   | `revisions.reason`                                                                                                      | the nine reasons                  | `discard`, `Publish`, `extra`, empty string |
   | `releases.status`                                                                                                       | the eight statuses                | `in review`, `draft`, `extra`, empty string |
   | `releases.review_outcome`                                                                                               | `approved`, `changes_asked`, null | `changes asked`, `extra`, empty string      |
   | `tokens.scope`                                                                                                          | `full`, `export`                  | `read`, `extra`, empty string               |
   | `tokens.role`                                                                                                           | the four roles                    | `owner`, `Admin`, `extra`, empty string     |
   | `invites.role`                                                                                                          | the four roles                    | `owner`, `Admin`, `extra`, empty string     |
   | `drafts.unpublish`, `releases.standing`, `assets.decorative`, `asset_variants.signed`, `tokens.held`, `invites.emailed` | 0, 1                              | 2, -1, `yes`                                |

   For `releases.standing`, 1 is shown good by the standing row the migration
   made; do not insert another. In the test, take each good list from the keys
   of an object typed `Record<RevisionReason, true>` (and the same for
   `ReleaseStatus`, `ReviewOutcome`, `TokenScope` and `Role`). `tsc` then fails
   when a type gains or loses a value and the test does not.

8. **CHECK, JSON.** For `revisions.data`, `revisions.meta`, `revisions.tags`,
   `drafts.data`, `drafts.meta`, `releases.recorded_versions`, `assets.tags` and
   `audit.detail`: `{` and the empty string are refused with
   `CHECK constraint failed`, and `{"a":[1]}` is accepted.
9. **CHECK, two columns.** On `invites`, a role and a `user_id` together are
   refused, and so are neither, each with
   `CHECK constraint failed: role_or_user`. On `tokens`, an `expires_at` equal to
   `created_at` and one a millisecond earlier are each refused with
   `CHECK constraint failed: expires_after_created`, and one a millisecond later
   is accepted.
10. **The types match the tables.** Write a full row for each of the fifteen
    tables, typed `Selectable<Database["documents"]>` and so on, with every
    column present. For each: insert it with `db.kysely.insertInto(…)`, read it
    back with `selectFrom(…).selectAll()`, expect an equal row, and expect
    `Object.keys` of the row, sorted, to equal the names from
    `PRAGMA table_info`, sorted. Write the fifteen calls out; do not loop with a
    cast, and use no `any`.
11. **Unique indexes and primary keys.** Refused with
    `UNIQUE constraint failed`: two documents with the same type, uid and lang;
    two tokens with one hash; two invites with one hash; a second row with the
    same primary key in every table except `revisions` and `audit` (test 14
    covers those), and for `asset_variants` the same `asset_id` and `variant`.
    In the primary key cases give the second row another `hash` or `uid`, and
    assert the key's own column in the message (for example
    `UNIQUE constraint failed: tokens.id`), so that a different index is not what refused it.
12. **What the unique indexes allow.** Two documents with null `uid`, the same
    type and lang; the same type and uid in two langs; the same uid and lang in
    two types; two tokens with one `prefix`; two assets with one `sha256`; two
    deploys of one release; two variants of one asset; one `variant` on two
    assets; a second and a third release with `standing` 0.
13. **Foreign keys.** An orphan in each of these fifteen columns is refused with
    `FOREIGN KEY constraint failed`: `documents.published_revision`,
    `revisions.document_id`, `revisions.release_id`, `drafts.document_id`,
    `drafts.release_id`, `drafts.base_revision`, `releases.made_from`,
    `deploys.release_id`, `deploys.target_revision`, `assets.replaced_by`,
    `asset_variants.asset_id`, `comments.document_id`, `comments.release_id`,
    `comments.parent_id`, `locks.document_id`. Also: `PRAGMA foreign_key_list`
    over the fifteen tables gives exactly those columns with their parent table,
    and `NO ACTION` for both actions. Also: deleting a release that a draft is in
    is refused, and deleting that draft first makes it work.
14. **Append-only.** For `revisions` and for `audit`, with a row present: an
    `UPDATE` of one column, an `UPDATE` that sets a column to the value it has, a
    `DELETE` with a `WHERE`, a `DELETE` without one, and an `INSERT OR REPLACE`
    on the existing id are each refused with `append-only`. After each, the row
    reads as before. A plain `INSERT` of a new row still works, for `revisions`
    both with no id and with an explicit new id.
15. **Revision ids only go up.** Three inserts with no id give 1, 2, 3. After an
    insert with the explicit id 50, the next gets 51. `sqlite_sequence` has a row
    for `revisions`, which shows `AUTOINCREMENT` is there.
16. **Assets.** `DELETE` is refused with `assets are never removed` and the row
    is still there. An `UPDATE` of `alt`, `hidden_at` and `replaced_by` works.
17. **The standing release.** After `migrate` exactly one row has `standing` 1,
    and it is `next-publish`, `Next publish`, `open`, with `created_at`
    `1970-01-01T00:00:00.000Z`, `created_by` `system:migration` and every other
    column null. Refused: inserting a second standing row (`UNIQUE constraint failed`);
    updating `r1` to `standing` 1 (the same); each of the seven other statuses on
    the standing row (`CHECK constraint failed: standing_is_open`); setting its
    `standing` to 0, and deleting it (`the standing release stays`). Allowed:
    renaming it; on `r1`, each of the eight statuses; deleting a release with
    `standing` 0 that nothing points at.
18. **Run twice.** The first `migrate` returns `applied` with both ids and the
    second returns `skipped` with both. The standing row is still one row.
19. **From an older database.** Migrate with only the first entry of the real
    list, insert a settings row, then migrate with the whole list: `applied` is
    `["0002_tables"]`, `skipped` is `["0001_settings"]`, and the settings row is
    unchanged.
20. **All or nothing.** Migrate with only the first entry, create a table named
    `audit` by hand, then migrate with the whole list: it rejects with
    `/already exists/`, `documents` does not exist, and `cms_migrations` holds
    only `0001_settings`.
21. **A publish, in raw SQL.** In one `db.client.transaction("write")`, with a
    draft of `d1` in `next-publish`: insert a new release with `made_from`
    `next-publish`, move the draft to it, copy the draft into `revisions` with
    `INSERT … SELECT` and the reason `publish`, point `d1` at the new revision,
    delete the draft, set the release to `published`, insert a `deploys` row and
    an `audit` row, commit. Every statement is accepted, and afterwards `d1` has
    the new `published_revision` and no draft. This shows that the constraints do
    not block section 8's publish. It is a test only; add no publish code.

### Expected columns

Each string is the name, the type, `NOTNULL` where it applies, `DEFAULT` with
the value as `PRAGMA table_info` gives it, and `PK` with the position. Copy this
into the test and build the same strings from the pragma. Do not generate it
from the migration.

```ts
const EXPECTED: Record<string, readonly string[]> = {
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
```

## Mutations to run before reporting

Apply each by hand to `0002-tables.ts` (or the file named), run
`tables.test.ts`, record red or green, restore. Where a row says "each", do them
one at a time and record how many went red out of how many. A mutation that
stays green needs a new test, or a one-line reason why it changes nothing.

| #   | Mutation                                                                                                                                                              | Test that must go red                    | Result                                                                                                                                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T1  | Remove each of the 8 `json_valid` CHECKs                                                                                                                              | 8                                        | Red 8 of 8: test 8                                                                                                                                                             |
| T2  | Remove each of the 6 CHECKs on 0 or 1                                                                                                                                 | 7                                        | Red 6 of 6: test 7                                                                                                                                                             |
| T3  | Remove each of the 6 CHECKs on listed text values                                                                                                                     | 7                                        | Red 6 of 6: test 7                                                                                                                                                             |
| T4  | In each of those 6 CHECKs, remove the last value                                                                                                                      | 7                                        | Red 6 of 6: test 7 in each; also 17 for the status list (`closed` is refused on the standing row), and 10 for `review_outcome` and `scope`                                     |
| T5  | In each of those 6 CHECKs, add the value `extra`                                                                                                                      | 7                                        | Red 6 of 6: test 7                                                                                                                                                             |
| T6  | Remove `role_or_user`                                                                                                                                                 | 9                                        | Red: test 9                                                                                                                                                                    |
| T7  | Change `role_or_user` to `role IS NOT NULL OR user_id IS NOT NULL`                                                                                                    | 9                                        | Red: test 9                                                                                                                                                                    |
| T8  | Remove `standing_is_open`                                                                                                                                             | 17                                       | Red: test 17                                                                                                                                                                   |
| T9  | Remove `NOT NULL` from one ordinary column of each of the 15 tables (`revisions`: `author`; `asset_variants`: `store_key`)                                            | 2 and 4                                  | Red 15 of 15: tests 2 and 4 in each                                                                                                                                            |
| T10 | Remove `NOT NULL` from each of the 9 TEXT primary keys named `id` and from the 4 others (`drafts.document_id`, `locks.document_id`, `setup_codes.hash`, `limits.key`) | 2 and 4                                  | Red 13 of 13: tests 2 and 4 in each                                                                                                                                            |
| T11 | Add `NOT NULL` to `documents.uid`, `revisions.release_id`, `drafts.base_revision`, `comments.release_id`, `assets.alt`, each                                          | 2 and 5                                  | Red 5 of 5. `drafts.base_revision`: tests 2 and 5, as predicted. The other four: the seed inserts null there, so the seed fails and most tests go red with it (2, 4 to 17, 21) |
| T12 | Remove each of the 13 `DEFAULT`s                                                                                                                                      | 2 and 6                                  | Red 13 of 13: tests 2 and 6 in each; also 15 for `revisions.meta` and `tags`, and 21 for `revisions.tags`                                                                      |
| T13 | Remove each of the 15 `REFERENCES`                                                                                                                                    | 13                                       | Red 15 of 15: test 13                                                                                                                                                          |
| T14 | Add `ON DELETE CASCADE` to `drafts.release_id`                                                                                                                        | 13                                       | Red: test 13                                                                                                                                                                   |
| T15 | Make each of the 4 unique indexes not unique                                                                                                                          | 3, and 11 or 17                          | Red 4 of 4: `documents_address` 3 and 11; `releases_one_standing` 3 and 17; `tokens_hash` 3 and 11; `invites_hash` 3 and 11                                                    |
| T16 | Remove `WHERE standing = 1` from `releases_one_standing`                                                                                                              | 3 and 12                                 | Red: 3 and 12, and every test that inserts a second standing-0 release (4 to 13, 17, 21)                                                                                       |
| T17 | Remove `WHERE uid IS NOT NULL` from `documents_address`                                                                                                               | 3 only: SQLite treats nulls as different | Red: test 3 only, as predicted (SQLite treats nulls as distinct)                                                                                                               |
| T18 | Drop `lang` from `documents_address`                                                                                                                                  | 3 and 12                                 | Red: tests 3, 11 and 12                                                                                                                                                        |
| T19 | Make `tokens_by_prefix` unique; make `deploys_by_release` unique                                                                                                      | 3 and 12                                 | Red 2 of 2: tests 3, 11 and 12 in each. Test 11 also, because the duplicate's refusal names the other index                                                                    |
| T20 | Remove each of the 14 other indexes                                                                                                                                   | 3                                        | Red 14 of 14: test 3                                                                                                                                                           |
| T21 | Make the primary key of `asset_variants` `asset_id` alone                                                                                                             | 2 and 12                                 | Red: tests 2, 11 and 12 (11: the duplicate's message names only `asset_id`)                                                                                                    |
| T22 | Remove `AUTOINCREMENT`                                                                                                                                                | 15                                       | Red: test 15                                                                                                                                                                   |
| T23 | Remove each of the 9 triggers                                                                                                                                         | 14, 16 or 17                             | Red 9 of 9: 14 for the six append-only triggers; 16 for `assets_no_delete`; 17 for the two standing-release triggers                                                           |
| T24 | Change `BEFORE UPDATE ON revisions` to `BEFORE UPDATE OF data ON revisions`                                                                                           | 14                                       | Red: test 14                                                                                                                                                                   |
| T25 | Change the message of `revisions_no_delete`                                                                                                                           | 14                                       | Red: test 14                                                                                                                                                                   |
| T26 | Remove the `WHEN` from `releases_standing_no_delete`                                                                                                                  | 13 and 17                                | Red: tests 13 and 17                                                                                                                                                           |
| T27 | Remove the `INSERT` of the standing row                                                                                                                               | 17                                       | Red: tests 7, 17, 18 and 21                                                                                                                                                    |
| T28 | Give that `INSERT` the id `standing`                                                                                                                                  | 17                                       | Red: tests 7, 17 and 21                                                                                                                                                        |
| T29 | Use `CREATE TABLE IF NOT EXISTS` for `audit`                                                                                                                          | 20                                       | Red: test 20                                                                                                                                                                   |
| T30 | In `schema.ts`, remove `drafts.unpublish`; then, apart, add `documents.extra: string`                                                                                 | `pnpm check`                             | Red 2 of 2 under `pnpm check`: removing `unpublish` (TS2353 at tables.test.ts line 831); adding `extra` (TS2741 at line 797)                                                   |
| T31 | Remove `expires_after_created`; then, apart, change its `>` to `>=`                                                                                                   | 9                                        | Red 2 of 2: test 9 in both halves                                                                                                                                              |
| T32 | In the `INSERT` of the standing row, change the `created_at`; then, apart, leave out `created_by`                                                                     | 17                                       | Red 2 of 2: test 17 in both halves                                                                                                                                             |

For T24, the `UPDATE` of one column in test 14 must be on a column other than
`data`, such as `author`.

## Not in this task

- Any query, helper or rule over these tables outside the tests: no saving,
  publishing, locking, limits or audit writing.
- Better Auth's tables (`user`, `session`, `account`, `verification`,
  `passkey`). They arrive with sign-in in phase 1.
- `settings`, `cms_migrations` and `cms_migration_claim`, which exist.
- Any change to `migrate.ts`, `open.ts` or `dialect.ts`.
- Hosted Turso. Never read the environment's `TURSO_DATABASE_URL`,
  `TURSO_AUTH_TOKEN` or `TURSO_FLEET_USAGE`, and contact no host but 127.0.0.1.
- Anything outside `packages/core/src/db/`, `packages/core/src/index.ts` and
  `docs/tasks/`.
- Two things left open by task 02 (reddoorla/reddoor-starter#268), recorded here
  so they are not lost: `libsql://localhost?tls=0` with no port passes
  `canonicalDbUrl` and is then refused by the client's own message; and CI
  installs no `sqld`, so `remote.test.ts`'s server block is skipped there and
  runs only on a machine that has the binary.

## Done when

- `pnpm format && pnpm verify` passes in `reddoor-cms/`.
- `remote.test.ts` passes with `SQLD_BIN` set to the path in
  `docs/tasks/02-db-fix-1.md`, rule 20. It runs the real list, so it shows that
  a libSQL server accepts the same tables and triggers. If the binary is not
  there, say so in the report and go on.
- The mutation table in `docs/tasks/03-tables.md` is filled in.
- The work is one commit on the task branch, not pushed, with the trailer lines
  given in your instructions.
- The report is a short table: test counts, mutation results, and every place
  you departed from this file with the reason.

If SQLite or the libSQL client cannot do something this file asks for, stop and
say so with the evidence instead of bending a test.
