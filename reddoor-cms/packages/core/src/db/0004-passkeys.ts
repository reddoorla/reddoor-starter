import { sql } from "kysely";
import type { Migration } from "./migrate.ts";

// Passkeys, and the challenges they answer. Rules 1 to 8 of docs/tasks/10-setup-and-passkeys.md.
const statements: readonly string[] = [
  // `id` is ours: a credential's own id can be 1,364 characters, and belongs in no address or log.
  `CREATE TABLE passkeys (
  id TEXT NOT NULL PRIMARY KEY,
  credential_id TEXT NOT NULL CHECK (length(credential_id) BETWEEN 1 AND 1364 AND credential_id NOT GLOB '*[^A-Za-z0-9_-]*'),
  person_id TEXT NOT NULL REFERENCES people (id),
  public_key TEXT NOT NULL CHECK (length(public_key) > 0),
  counter INTEGER NOT NULL CHECK (typeof(counter) = 'integer' AND counter >= 0),
  transports TEXT NOT NULL CHECK (json_valid(transports) AND json_type(transports) = 'array'),
  name TEXT CHECK (name = trim(name) AND length(name) BETWEEN 1 AND 60 AND instr(name, char(0)) = 0),
  created_at TEXT NOT NULL CHECK (length(created_at) = 24),
  last_used_at TEXT CHECK (length(last_used_at) = 24)
) WITHOUT ROWID`,
  `CREATE UNIQUE INDEX passkeys_credential ON passkeys (credential_id)`,
  `CREATE INDEX passkeys_by_person ON passkeys (person_id)`,

  // `subject` is what the answer must come with again: the setup code's hash, the link's id, the
  // person's id, or nothing for a sign-in. `person_id` has no foreign key: for setup and an invite
  // it is the id that the person will be given.
  `CREATE TABLE challenges (
  hash TEXT NOT NULL PRIMARY KEY CHECK (length(hash) = 64),
  purpose TEXT NOT NULL CHECK (purpose IN ('setup', 'link', 'add', 'sign_in')),
  subject TEXT NOT NULL,
  person_id TEXT,
  email TEXT,
  ends_at TEXT NOT NULL CHECK (length(ends_at) = 24),
  CONSTRAINT whose CHECK ((purpose = 'sign_in') = (person_id IS NULL) AND (purpose = 'sign_in') = (subject = '')),
  CONSTRAINT setup_has_email CHECK ((purpose = 'setup') = (email IS NOT NULL))
) WITHOUT ROWID`,
  `CREATE INDEX challenges_by_end ON challenges (ends_at)`,
];

export const passkeys: Migration = {
  id: "0004_passkeys",
  up: async (tx) => {
    for (const statement of statements) await sql.raw(statement).execute(tx);
  },
};
