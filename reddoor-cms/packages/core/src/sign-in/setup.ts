// Setup: the first admin, or the one who recovers a site. Rules 21 to 27 of
// docs/tasks/10-setup-and-passkeys.md.
import { randomUUID, timingSafeEqual } from "node:crypto";
import { sql, type Kysely } from "kysely";
import type { Db } from "../db/open.ts";
import type { Database } from "../db/schema.ts";
import { arrive } from "./arrive.ts";
import { takeChallenge } from "./challenges.ts";
import { checkNewPasskey, newPasskeyOptions } from "./passkeys.ts";
import type { Answer, Editor, NewPasskeyOptions } from "./passkeys.ts";
import { addPerson, normalEmail } from "./people.ts";
import { Refused } from "./refused.ts";
import { hashOf } from "./sessions.ts";

const WEAK =
  "setupCode must be at least 128 random bits in plain characters, such as `openssl rand -hex 32` gives.";

/** Whether 128 bits fit: its length times the bits of the smallest alphabet it could be from. */
export function holds128Bits(code: string): boolean {
  const letters = code.replaceAll("-", "");
  const alphabets: [RegExp, number][] = [
    [/^\d*$/, 10],
    [/^(?:[\da-f]*|[\dA-F]*)$/, 16],
    [/^(?:[\da-z]*|[\dA-Z]*)$/, 36],
    [/^\w*$/, 64],
    [/^[!-~]*$/, 94],
  ];
  const size = alphabets.find(([pattern]) => pattern.test(letters))?.[1] ?? 1;
  return letters.length * Math.log2(size) >= 128;
}

/**
 * The hash of the site's setup code, or undefined when it has none. It throws for a code that
 * cannot hold 128 bits. How random it is, nobody can see from one code.
 */
export function setupCodeHash(given: string | undefined): string | undefined {
  const code = given?.trim() ?? "";
  if (code === "") return undefined;
  if (!holds128Bits(code)) throw new Error(WEAK);
  return hashOf(code);
}

/** Whether what was typed is the code. Two hashes are compared, so the time says nothing. */
export const isSetupCode = (hash: string, given: string): boolean =>
  timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(hashOf(given.trim()), "hex"));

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
  const email = normalEmail(given);
  if (email === undefined) {
    throw new Refused(
      400,
      "bad_email",
      "Give an email address, such as erin@example.com.",
      "email",
    );
  }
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
