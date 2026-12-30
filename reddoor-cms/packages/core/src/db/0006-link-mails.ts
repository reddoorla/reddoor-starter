import { sql } from "kysely";
import type { Migration } from "./migrate.ts";

const COLUMN = `ALTER TABLE invites ADD COLUMN mail TEXT CHECK (mail IN ('sending', 'sent', 'failed'))`;

// What became of a link's mail. Null: it was handed over. Rule 21 of docs/tasks/12-people.md.
export const linkMails: Migration = {
  id: "0006_link_mails",
  up: async (tx) => {
    await sql.raw(COLUMN).execute(tx);
  },
};
