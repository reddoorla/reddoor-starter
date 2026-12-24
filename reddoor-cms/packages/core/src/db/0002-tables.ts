import { sql } from "kysely";
import type { Migration } from "./migrate.ts";

// The content tables: spec section 3, with the columns and constraints of
// docs/tasks/03-tables.md. One statement per string, in this order. No
// IF NOT EXISTS: a table that is already there fails the migration.
const statements: readonly string[] = [
  `CREATE TABLE documents (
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
)`,

  `CREATE TABLE revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT CHECK (id > 0),
  document_id TEXT NOT NULL REFERENCES documents (id),
  data TEXT NOT NULL CHECK (json_valid(data)),
  meta TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(meta)),
  uid TEXT,
  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags) AND json_type(tags) = 'array'),
  reason TEXT NOT NULL CHECK (reason IN ('import', 'edit', 'review', 'approve', 'schedule', 'publish', 'unpublish', 'restore', 'conflict')),
  release_id TEXT REFERENCES releases (id),
  author TEXT NOT NULL,
  created_at TEXT NOT NULL
)`,

  `CREATE TABLE drafts (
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
)`,

  `CREATE TABLE releases (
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
)`,

  `CREATE TABLE deploys (
  id TEXT NOT NULL PRIMARY KEY,
  release_id TEXT NOT NULL REFERENCES releases (id),
  target_revision INTEGER NOT NULL REFERENCES revisions (id),
  requested_at TEXT NOT NULL,
  hook_sent_at TEXT,
  hook_status INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  live_at TEXT
)`,

  `CREATE TABLE assets (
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
  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags) AND json_type(tags) = 'array'),
  store_key TEXT NOT NULL,
  replaced_by TEXT REFERENCES assets (id),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  hidden_at TEXT
) WITHOUT ROWID`,

  `CREATE TABLE asset_variants (
  asset_id TEXT NOT NULL REFERENCES assets (id),
  variant TEXT NOT NULL,
  signed INTEGER NOT NULL CHECK (signed IN (0, 1)),
  store_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (asset_id, variant)
)`,

  `CREATE TABLE uploads (
  id TEXT NOT NULL PRIMARY KEY,
  filename TEXT NOT NULL,
  declared_size INTEGER NOT NULL,
  parts_received INTEGER NOT NULL DEFAULT 0,
  bytes_received INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  expires_at TEXT NOT NULL
)`,

  `CREATE TABLE comments (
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
)`,

  `CREATE TABLE locks (
  document_id TEXT NOT NULL PRIMARY KEY REFERENCES documents (id),
  holder TEXT NOT NULL,
  tab TEXT NOT NULL,
  expires_at TEXT NOT NULL
)`,

  `CREATE TABLE tokens (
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
)`,

  `CREATE TABLE invites (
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
)`,

  `CREATE TABLE setup_codes (
  hash TEXT NOT NULL PRIMARY KEY,
  used_at TEXT NOT NULL,
  user_id TEXT
) WITHOUT ROWID`,

  `CREATE TABLE limits (
  key TEXT NOT NULL PRIMARY KEY,
  count INTEGER NOT NULL,
  window_ends_at TEXT NOT NULL
)`,

  `CREATE TABLE audit (
  id TEXT NOT NULL PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  object TEXT,
  detail TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail)),
  result TEXT NOT NULL
) WITHOUT ROWID`,

  `CREATE UNIQUE INDEX documents_address ON documents (type, uid, lang) WHERE uid IS NOT NULL`,
  `CREATE INDEX documents_by_type ON documents (type, lang)`,
  `CREATE INDEX documents_by_locale_group ON documents (locale_group)`,
  `CREATE INDEX revisions_by_document ON revisions (document_id, id)`,
  `CREATE INDEX revisions_by_release ON revisions (release_id)`,
  `CREATE INDEX drafts_by_release ON drafts (release_id)`,
  `CREATE UNIQUE INDEX releases_one_standing ON releases (standing) WHERE standing = 1`,
  `CREATE INDEX releases_by_status ON releases (status, scheduled_for)`,
  `CREATE INDEX deploys_by_release ON deploys (release_id)`,
  `CREATE INDEX comments_by_document ON comments (document_id)`,
  `CREATE INDEX comments_by_release ON comments (release_id)`,
  `CREATE UNIQUE INDEX tokens_hash ON tokens (hash)`,
  `CREATE INDEX tokens_by_prefix ON tokens (prefix)`,
  `CREATE UNIQUE INDEX invites_hash ON invites (hash)`,
  `CREATE INDEX invites_by_email ON invites (email)`,
  `CREATE INDEX audit_by_time ON audit (at)`,
  `CREATE INDEX audit_by_actor ON audit (actor, at)`,
  `CREATE INDEX audit_by_action ON audit (action, at)`,

  `CREATE TRIGGER revisions_no_update BEFORE UPDATE ON revisions
BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
  `CREATE TRIGGER revisions_no_delete BEFORE DELETE ON revisions
BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
  `CREATE TRIGGER revisions_no_replace BEFORE INSERT ON revisions
WHEN EXISTS (SELECT 1 FROM revisions WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
  `CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit
BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
  `CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit
BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
  `CREATE TRIGGER audit_no_replace BEFORE INSERT ON audit
WHEN EXISTS (SELECT 1 FROM audit WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
  `CREATE TRIGGER assets_no_delete BEFORE DELETE ON assets
BEGIN SELECT RAISE(ABORT, 'assets are never removed'); END`,
  `CREATE TRIGGER assets_id_stays BEFORE UPDATE OF id ON assets
WHEN NEW.id IS NOT OLD.id
BEGIN SELECT RAISE(ABORT, 'assets are never removed'); END`,
  `CREATE TRIGGER setup_codes_no_update BEFORE UPDATE ON setup_codes
BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
  `CREATE TRIGGER setup_codes_no_delete BEFORE DELETE ON setup_codes
BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
  `CREATE TRIGGER setup_codes_no_replace BEFORE INSERT ON setup_codes
WHEN EXISTS (SELECT 1 FROM setup_codes WHERE hash = NEW.hash)
BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
  `CREATE TRIGGER releases_standing_stays BEFORE UPDATE ON releases
WHEN OLD.standing = 1 AND NEW.standing = 0
BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END`,
  `CREATE TRIGGER releases_standing_no_delete BEFORE DELETE ON releases
WHEN OLD.standing = 1
BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END`,
  `CREATE TRIGGER releases_standing_after_insert AFTER INSERT ON releases
WHEN (SELECT count(*) FROM releases WHERE standing = 1 AND id = 'next-publish') <> 1
BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END`,
  `CREATE TRIGGER releases_standing_after_update AFTER UPDATE ON releases
WHEN (SELECT count(*) FROM releases WHERE standing = 1 AND id = 'next-publish') <> 1
BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END`,

  `INSERT INTO releases (id, name, standing, status, created_at, created_by) VALUES ('next-publish', 'Next publish', 1, 'open', '1970-01-01T00:00:00.000Z', 'system:migration')`,
];

export const tables: Migration = {
  id: "0002_tables",
  up: async (tx) => {
    for (const statement of statements) await sql.raw(statement).execute(tx);
  },
};
