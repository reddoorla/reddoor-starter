// A person's own passkeys. Rules 34 to 39 of docs/tasks/10-setup-and-passkeys.md.
import type { Kysely, Transaction } from "kysely";
import type { Db } from "../db/open.ts";
import type { Database } from "../db/schema.ts";
import { writeSignInAudit } from "./audit.ts";
import { takeChallenge } from "./challenges.ts";
import { endUnusedLinks } from "./links.ts";
import {
  checkNewPasskey,
  countPasskeys,
  newPasskeyOptions,
  passkeyIds,
  refuseTooMany,
  savePasskey,
} from "./passkeys.ts";
import type { Answer, Editor, NewPasskeyOptions } from "./passkeys.ts";
import { Refused } from "./refused.ts";
import { sessionOn } from "./sessions.ts";

const RECENT = 15 * 60_000;

export interface OwnPasskey {
  id: string;
  name: string | null;
  created_at: string;
  last_used_at: string | null;
}

/** A person's passkeys, oldest first. */
export function listPasskeys(db: Db, personId: string): Promise<OwnPasskey[]> {
  return db.kysely
    .selectFrom("passkeys")
    .select(["id", "name", "created_at", "last_used_at"])
    .where("person_id", "=", personId)
    .orderBy("created_at")
    .orderBy("id")
    .execute();
}

/** The session, if it started in the last 15 minutes. Somebody at an open laptop has an older one. */
async function recentSession(db: Kysely<Database>, cookie: string | null, now: Date) {
  const session = await sessionOn(db, cookie, now);
  if (session === undefined) throw new Refused(401, "not_signed_in", "Sign in to do this.");
  if (Date.parse(session.started_at) <= now.getTime() - RECENT) {
    throw new Refused(403, "sign_in_again", "Sign in again to change your passkeys.");
  }
  return session;
}

export async function addPasskeyOptions(
  db: Db,
  editor: Editor,
  cookie: string | null,
  now: Date = new Date(),
): Promise<NewPasskeyOptions> {
  const person = await recentSession(db.kysely, cookie, now);
  await refuseTooMany(db.kysely, person.id);
  const rows = await passkeyIds(db.kysely, person.id);
  const made = { purpose: "add", subject: person.id, email: null } as const;
  return newPasskeyOptions(db.kysely, editor, person, made, rows, now);
}

/** Saves the new passkey and gives its id. The session stays as it is. */
export async function finishAddPasskey(
  db: Db,
  editor: Editor,
  answer: Answer,
  name: string | null,
  cookie: string | null,
  now: Date = new Date(),
): Promise<string> {
  const { id: personId } = await recentSession(db.kysely, cookie, now);
  await takeChallenge(db.kysely, answer.challenge, "add", personId, now);
  const passkey = await checkNewPasskey(editor, answer);
  return db.kysely.transaction().execute(async (tx) => {
    const again = await recentSession(tx, cookie, now);
    const id = await savePasskey(tx, again.id, passkey, name, now);
    await writeSignInAudit(tx, again.id, "passkey_added", id, now);
    return id;
  });
}

/**
 * Removes one, and ends the person's other sessions. The last one stays where there is no mail to
 * come back by: rule 38, and rule 35 of docs/tasks/11-mail.md.
 */
export async function removePasskey(
  db: Db,
  id: string,
  cookie: string | null,
  hasMail: boolean,
  now: Date = new Date(),
): Promise<void> {
  await db.kysely.transaction().execute(async (tx: Transaction<Database>) => {
    const { id: personId, hash } = await recentSession(tx, cookie, now);
    const gone = await tx
      .deleteFrom("passkeys")
      .where("id", "=", id)
      .where("person_id", "=", personId)
      .returning("id")
      .executeTakeFirst();
    if (gone === undefined) {
      throw new Refused(404, "not_found", "You have no such passkey.");
    }
    if (!hasMail && (await countPasskeys(tx, personId)) === 0) {
      throw new Refused(
        409,
        "only_passkey",
        "This is the only passkey you have. Add another before you remove it.",
      );
    }
    await tx
      .deleteFrom("sessions")
      .where("person_id", "=", personId)
      .where("hash", "!=", hash)
      .execute();
    await endUnusedLinks(tx, personId, now);
    await writeSignInAudit(tx, personId, "passkey_removed", id, now);
  });
}
