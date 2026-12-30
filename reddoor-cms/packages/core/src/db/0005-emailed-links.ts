import { sql } from "kysely";
import type { Migration } from "./migrate.ts";

// Mails that sign somebody in. Rules 1 to 4 of docs/tasks/11-mail.md.
const statements: readonly string[] = [
  // One row for one mail: its link and its code. `tries` counts the codes that were tried on it.
  `CREATE TABLE emailed_links (
  id TEXT NOT NULL PRIMARY KEY,
  hash TEXT NOT NULL CHECK (length(hash) = 64),
  code_hash TEXT NOT NULL CHECK (length(code_hash) = 64),
  person_id TEXT NOT NULL REFERENCES people (id),
  ends_at TEXT NOT NULL CHECK (length(ends_at) = 24),
  tries INTEGER NOT NULL DEFAULT 0 CHECK (typeof(tries) = 'integer' AND tries BETWEEN 0 AND 5),
  used_at TEXT CHECK (length(used_at) = 24)
) WITHOUT ROWID`,
  `CREATE UNIQUE INDEX emailed_links_hash ON emailed_links (hash)`,
  `CREATE INDEX emailed_links_by_person ON emailed_links (person_id)`,
  `CREATE INDEX emailed_links_by_end ON emailed_links (ends_at)`,
  // Strangers add rows to it, so each ask for a mail takes away those whose window is over.
  `CREATE INDEX limits_by_end ON limits (window_ends_at)`,
];

export const emailedLinks: Migration = {
  id: "0005_emailed_links",
  up: async (tx) => {
    for (const statement of statements) await sql.raw(statement).execute(tx);
  },
};
