// What the log keeps of signing in, and of people. Rule 40 of docs/tasks/10-setup-and-passkeys.md,
// and rule 24 of docs/tasks/12-people.md.
import { randomUUID } from "node:crypto";
import type { Transaction } from "kysely";
import type { Database } from "../db/schema.ts";

export type SignInAction =
  | "setup_used"
  | "invite_used"
  // The account was made, and nobody was signed in.
  | "invite_continued"
  | "link_used"
  | "signed_in"
  | "passkey_added"
  | "passkey_removed";

/** What is done to people and their links. `object` is the invite's id, or the person's. */
export type PeopleAction =
  | "invited"
  | "invite_cancelled"
  | "role_changed"
  | "removed"
  | "confirmed"
  | "link_made"
  | "passkeys_removed";

/**
 * One row, in the transaction of what it is about. `object` is an id of ours. No address, token,
 * hash, code or credential's id may go in: nobody can take one out again.
 */
export async function writeAudit(
  tx: Transaction<Database>,
  actor: string,
  action: SignInAction | PeopleAction,
  object: string | null,
  detail: Record<string, string>,
  now: Date,
): Promise<void> {
  await tx
    .insertInto("audit")
    .values({
      ...{ id: randomUUID(), at: now.toISOString(), actor },
      ...{ action, object, detail: JSON.stringify(detail), result: "ok" },
    })
    .execute();
}

export const writeSignInAudit = (
  tx: Transaction<Database>,
  personId: string,
  action: SignInAction,
  object: string | null,
  now: Date,
  how: "passkey" | "link" | "code" = "passkey",
): Promise<void> =>
  writeAudit(tx, personId, action, object, action === "signed_in" ? { how } : {}, now);
