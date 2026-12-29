import { sql } from "kysely";
import type { Migration } from "./migrate.ts";

// People and their sessions. Rules 1 to 5 of docs/tasks/09-sessions.md. One statement per string.
const statements: readonly string[] = [
  `CREATE TABLE people (
  id TEXT NOT NULL PRIMARY KEY,
  email TEXT NOT NULL CHECK (email GLOB '?*@?*' AND email NOT GLOB '*[^!-~]*' AND email = lower(email) AND length(email) <= 254 AND instr(email, char(0)) = 0),
  name TEXT CHECK (name = trim(name) AND length(name) BETWEEN 1 AND 200 AND instr(name, char(0)) = 0),
  role TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'publisher', 'admin')),
  held INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0, 1)),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  removed_at TEXT
) WITHOUT ROWID`,

  // A time is compared as text, so one that is not written in full would be compared wrongly.
  `CREATE TABLE sessions (
  hash TEXT NOT NULL PRIMARY KEY CHECK (length(hash) = 64),
  person_id TEXT NOT NULL REFERENCES people (id),
  started_at TEXT NOT NULL CHECK (length(started_at) = 24),
  seen_at TEXT NOT NULL CHECK (length(seen_at) = 24),
  CONSTRAINT seen_after_start CHECK (seen_at >= started_at)
) WITHOUT ROWID`,

  `CREATE UNIQUE INDEX people_email ON people (email) WHERE removed_at IS NULL`,
  `CREATE INDEX sessions_by_person ON sessions (person_id)`,

  `CREATE TRIGGER people_no_delete BEFORE DELETE ON people
BEGIN SELECT RAISE(ABORT, 'people are never deleted'); END`,
  `CREATE TRIGGER people_id_stays BEFORE UPDATE OF id ON people
WHEN NEW.id IS NOT OLD.id
BEGIN SELECT RAISE(ABORT, 'people are never deleted'); END`,
  // A REPLACE deletes the row it meets, and runs no delete trigger.
  `CREATE TRIGGER people_no_replace BEFORE INSERT ON people
WHEN EXISTS (SELECT 1 FROM people WHERE id = NEW.id
  OR (email = NEW.email AND removed_at IS NULL AND NEW.removed_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'this person is there already'); END`,
  `CREATE TRIGGER people_no_replace_by_update BEFORE UPDATE ON people
WHEN NEW.removed_at IS NULL AND EXISTS (SELECT 1 FROM people
  WHERE email = NEW.email AND removed_at IS NULL AND id <> OLD.id)
BEGIN SELECT RAISE(ABORT, 'this person is there already'); END`,
];

export const people: Migration = {
  id: "0003_people",
  up: async (tx) => {
    for (const statement of statements) await sql.raw(statement).execute(tx);
  },
};
