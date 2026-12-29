// People: the one form of an address, and adding somebody. Rules 6 to 8 of docs/tasks/09-sessions.md.
import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import type { Database, Role } from "../db/schema.ts";

// What a browser's own email field takes, with a dot in the domain.
const LABEL = "[a-z\\d](?:[a-z\\d-]{0,61}[a-z\\d])?";
const EMAIL = new RegExp(`^[\\w.!#$%&'*+/=?^\`{|}~-]{1,64}@${LABEL}(?:\\.${LABEL})+$`);
const PRINTABLE = /^[!-~]{1,254}$/;

/**
 * The one form an address is stored and looked up in, or undefined when it is none. Only printable
 * ASCII is taken: a letter that looks like another, or that becomes one in lower case, would make
 * two addresses of one, or one of two.
 */
export function normalEmail(given: string): string | undefined {
  const text = given.trim();
  if (!PRINTABLE.test(text)) return undefined;
  const email = text.toLowerCase();
  return EMAIL.test(email) ? email : undefined;
}

export interface NewPerson {
  email: string;
  name: string | null;
  role: Role;
  /** Who made them: a person's id, or `system:` and what it was. */
  by: string;
}

// What a name may not hold: a control character, which includes a NUL and a line break, and half of a
// surrogate pair (the check body.ts makes too: `isWellFormed()` is not in this compiler's library).
const CONTROL = /\p{Cc}|\p{Surrogate}/u;

/**
 * The name as it is stored, or null when blank. A name with a control character, half of a
 * surrogate pair, or more than 200 code points is refused with one fixed error, which repeats none of
 * it: a line break in a name would be a mail header in one that is sent.
 */
function nameOf(name: string | null): string | null {
  const text = name?.trim() ?? "";
  if (text === "") return null;
  if (CONTROL.test(text) || [...text].length > 200) {
    throw new Error("This name can't be used.");
  }
  return text;
}

/**
 * Adds a person and gives their id, or undefined when somebody has the address already. It throws
 * when the address is none, when the name is refused (see `nameOf`), and when the database does.
 */
export async function addPerson(
  db: Kysely<Database>,
  { email, name, role, by }: NewPerson,
  now: Date = new Date(),
): Promise<string | undefined> {
  const address = normalEmail(email);
  if (address === undefined) throw new Error("This is not an email address.");
  const named = nameOf(name);
  const id = randomUUID();
  // One statement, so that two at once cannot both find the address free.
  const { rows } = await sql`
    INSERT INTO people (id, email, name, role, created_at, created_by)
    SELECT ${id}, ${address}, ${named}, ${role}, ${now.toISOString()}, ${by}
    WHERE NOT EXISTS (SELECT 1 FROM people WHERE email = ${address} AND removed_at IS NULL)
    RETURNING id`.execute(db);
  return rows.length === 0 ? undefined : id;
}
