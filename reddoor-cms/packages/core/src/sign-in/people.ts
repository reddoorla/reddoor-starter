// People: the one form of an address, and adding somebody. Rules 6 to 8 of docs/tasks/09-sessions.md.
import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import type { Database, Role } from "../db/schema.ts";
import { Refused } from "./refused.ts";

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

/** The same for an address that somebody typed: a refusal when it is none. */
export function readEmail(given: string): string {
  const email = normalEmail(given);
  if (email !== undefined) return email;
  const message = "Give an email address, such as erin@example.com.";
  throw new Refused(400, "bad_email", message, "email");
}

/** Who made something: `name` is the person's, or their email. Null when `by` is no person. */
export interface Maker {
  by: string;
  name: string | null;
}

export interface NewPerson {
  email: string;
  name: string | null;
  role: Role;
  /** Who made them: a person's id, or `system:` and what it was. */
  by: string;
  /** The id they were promised, as a passkey was made for it. Left out: a new one. */
  id?: string;
}

// What a name may not hold: a control character (a NUL and a line break among them), half of a
// surrogate pair, a line or paragraph separator, and a bidi control, which turns the text round.
// `isWellFormed()` is not in this compiler's library, so the surrogates are named here.
const CONTROL = /\p{Cc}|\p{Surrogate}|\p{Zl}|\p{Zp}|[\u202a-\u202e\u2066-\u2069]/u;
// A character that shows something: not one that is ignorable, a space, a control or a blank Braille cell. A name with
// none of these looks blank in a list, and is refused.
const VISIBLE = /[^\p{Default_Ignorable_Code_Point}\p{Z}\p{C}\u2800]/u;

/**
 * The name as it is stored: trimmed, null when blank, and undefined when it can't be used. A name
 * with a control character, a separator, a bidi control, or no visible character, or with more than
 * `max` code points, can't be used. The caller refuses it with one fixed error that repeats none of
 * it: a line break in a name would be a mail header in one that is sent. Quotes, commas and angle
 * brackets are kept; whoever writes a name into a header quotes it.
 */
export function normalName(given: string | null, max = 200): string | null | undefined {
  const text = given?.trim() ?? "";
  if (text === "") return null;
  if (CONTROL.test(text) || !VISIBLE.test(text) || [...text].length > max) return undefined;
  return text;
}

/** The same for a name that somebody typed: null is none. */
export function readName(given: unknown, max?: number): string | null {
  const name = given === null || typeof given === "string" ? normalName(given, max) : undefined;
  if (name === undefined) throw new Refused(400, "bad_name", "This name can't be used.", "name");
  return name;
}

export const addressTaken = () =>
  new Refused(409, "address_taken", "Somebody has an account with this address.", "email");

/** Whether somebody who is not removed has it. `email` is in the form `normalEmail` gives. */
export async function hasAccount(db: Kysely<Database>, email: string): Promise<boolean> {
  const people = db.selectFrom("people").select("id").where("email", "=", email);
  return (await people.where("removed_at", "is", null).executeTakeFirst()) !== undefined;
}

/**
 * Adds a person and gives their id, or undefined when somebody has the address already. It throws
 * when the address is none, when the name is refused (see `normalName`), and when the database does.
 */
export async function addPerson(
  db: Kysely<Database>,
  { email, name, role, by, id = randomUUID() }: NewPerson,
  now: Date = new Date(),
): Promise<string | undefined> {
  const address = normalEmail(email);
  if (address === undefined) throw new Error("This is not an email address.");
  const named = normalName(name);
  if (named === undefined) throw new Error("This name can't be used.");
  // One statement, so that two at once cannot both find the address free.
  const { rows } = await sql`
    INSERT INTO people (id, email, name, role, created_at, created_by)
    SELECT ${id}, ${address}, ${named}, ${role}, ${now.toISOString()}, ${by}
    WHERE NOT EXISTS (SELECT 1 FROM people WHERE email = ${address} AND removed_at IS NULL)
    RETURNING id`.execute(db);
  return rows.length === 0 ? undefined : id;
}
