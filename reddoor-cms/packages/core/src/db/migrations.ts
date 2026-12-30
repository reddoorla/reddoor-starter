import { sql } from "kysely";
import type { Migration } from "./migrate.ts";
import { tables } from "./0002-tables.ts";
import { people } from "./0003-people.ts";
import { passkeys } from "./0004-passkeys.ts";
import { emailedLinks } from "./0005-emailed-links.ts";
import { linkMails } from "./0006-link-mails.ts";

// Ids sort in the order they run. Never edit a migration that has shipped;
// add a new one after it.
export const migrations: readonly Migration[] = [
  {
    id: "0001_settings",
    up: async (tx) => {
      await sql`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`.execute(tx);
    },
  },
  tables,
  people,
  passkeys,
  emailedLinks,
  linkMails,
];
