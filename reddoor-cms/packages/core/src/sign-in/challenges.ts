// What a passkey signs: 32 random bytes that are good once. Rules 5 to 8 of
// docs/tasks/10-setup-and-passkeys.md.
import { randomBytes } from "node:crypto";
import type { Kysely } from "kysely";
import type { ChallengePurpose, Database } from "../db/schema.ts";
import { Refused } from "./refused.ts";
import { hashOf } from "./sessions.ts";

/** How long a browser's prompt may stay open. */
export const CHALLENGE_MS = 5 * 60_000;

export interface Challenge {
  purpose: ChallengePurpose;
  /** What the answer must come with again: the code's hash, the link's id, the person's id. */
  subject: string;
  /** Whom the passkey is for. For setup and an invite, the id they will be given. */
  personId: string | null;
  /** Setup's address: it is asked for once. */
  email: string | null;
}

/** Makes one, and takes away all that are over. */
export async function newChallenge(
  db: Kysely<Database>,
  { purpose, subject, personId, email }: Challenge,
  now: Date,
): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = new Uint8Array(randomBytes(32));
  await db.deleteFrom("challenges").where("ends_at", "<=", now.toISOString()).execute();
  await db
    .insertInto("challenges")
    .values({
      ...{ hash: hashOf(Buffer.from(bytes).toString("base64url")), purpose, subject, email },
      person_id: personId,
      ends_at: new Date(now.getTime() + CHALLENGE_MS).toISOString(),
    })
    .execute();
  return bytes;
}

/**
 * Uses one up, by one statement, before anything of the answer is checked: an answer works once,
 * right or wrong. One that was made for something else is used up too, and refused.
 */
export async function takeChallenge(
  db: Kysely<Database>,
  challenge: string,
  purpose: ChallengePurpose,
  subject: string,
  now: Date,
): Promise<Challenge> {
  const row = await db
    .deleteFrom("challenges")
    .where("hash", "=", hashOf(challenge))
    .returningAll()
    .executeTakeFirst();
  if (
    row === undefined ||
    row.purpose !== purpose ||
    row.subject !== subject ||
    row.ends_at <= now.toISOString()
  ) {
    throw new Refused(400, "challenge_over", "This took too long. Try again.");
  }
  return { purpose, subject, personId: row.person_id, email: row.email };
}
