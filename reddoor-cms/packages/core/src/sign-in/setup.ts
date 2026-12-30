// Setup: the first admin, or the one who recovers a site. Rules 21 to 27 of
// docs/tasks/10-setup-and-passkeys.md.
import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import type { Db } from "../db/open.ts";
import type { Database } from "../db/schema.ts";
import { arrive } from "./arrive.ts";
import { takeChallenge } from "./challenges.ts";
import { checkNewPasskey, newPasskeyOptions } from "./passkeys.ts";
import type { Answer, Editor, NewPasskeyOptions } from "./passkeys.ts";
import { addPerson, readEmail } from "./people.ts";
import { Refused } from "./refused.ts";
import { readSecret } from "./secret.ts";
import { hashOf, sameHash } from "./sessions.ts";

/** The hash of the site's setup code, or undefined when it has none. It throws for a weak one. */
export function setupCodeHash(given: string | undefined): string | undefined {
  const code = readSecret("setupCode", given);
  return code === undefined ? undefined : hashOf(code);
}

/** Whether what was typed is the code. Two hashes are compared, so the time says nothing. */
export const isSetupCode = (hash: string, given: string): boolean =>
  sameHash(hash, hashOf(given.trim()));

const closed = () => new Refused(404, "not_found", "There is nothing at this address.");
const taken = () =>
  new Refused(409, "address_taken", "Somebody has an account with this address.", "email");

/** Refuses, as if there were no such route, unless there is a code and it was never used. */
export async function refuseClosedSetup(
  db: Kysely<Database>,
  hash: string | undefined,
): Promise<void> {
  if (hash === undefined) throw closed();
  const used = await db
    .selectFrom("setup_codes")
    .select("hash")
    .where("hash", "=", hash)
    .executeTakeFirst();
  if (used !== undefined) throw closed();
}

/** The first step, for somebody who gave the right code. It spends nothing. */
export async function setupOptions(
  db: Db,
  editor: Editor,
  hash: string,
  given: string,
  now: Date = new Date(),
): Promise<NewPasskeyOptions> {
  const email = readEmail(given);
  const somebody = await db.kysely
    .selectFrom("people")
    .select("id")
    .where("email", "=", email)
    .where("removed_at", "is", null)
    .executeTakeFirst();
  if (somebody !== undefined) throw taken();
  const person = { id: randomUUID(), email, name: null };
  const made = { purpose: "setup", subject: hash, email } as const;
  return newPasskeyOptions(db.kysely, editor, person, made, [], now);
}

/** The second: the code used up, the admin, the passkey, the audit row and the session, or none. */
export async function finishSetup(
  db: Db,
  editor: Editor,
  hash: string,
  answer: Answer,
  passkeyName: string | null,
  cookie: string | null,
  now: Date = new Date(),
): Promise<string> {
  const { personId, email } = await takeChallenge(db.kysely, answer.challenge, "setup", hash, now);
  if (personId === null || email === null) throw new Error("A setup challenge without a person.");
  const passkey = await checkNewPasskey(editor, answer);
  return db.kysely.transaction().execute(async (tx) => {
    // A plain insert of a used code is refused by a trigger; this one stores nothing.
    const { rows } = await sql`
      insert into setup_codes (hash, used_at, user_id)
      select ${hash}, ${now.toISOString()}, ${personId}
      where not exists (select 1 from setup_codes where hash = ${hash})
      returning hash`.execute(tx);
    if (rows.length === 0) throw closed();
    const admin = { id: personId, email, name: null, role: "admin", by: "system:setup" } as const;
    if ((await addPerson(tx, admin, now)) === undefined) throw taken();
    return arrive(tx, personId, passkey, passkeyName, "setup_used", null, cookie, now);
  });
}
