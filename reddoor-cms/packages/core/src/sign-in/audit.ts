// What the log keeps of signing in. Rule 40 of docs/tasks/10-setup-and-passkeys.md.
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

/**
 * One row, in the transaction of what it is about. `object` is an id of ours. No address, token,
 * hash, code or credential's id may go in: nobody can take one out again.
 */
export async function writeSignInAudit(
  tx: Transaction<Database>,
  personId: string,
  action: SignInAction,
  object: string | null,
  now: Date,
  how: "passkey" | "link" | "code" = "passkey",
): Promise<void> {
  const detail = JSON.stringify(action === "signed_in" ? { how } : {});
  await tx
    .insertInto("audit")
    .values({
      ...{ id: randomUUID(), at: now.toISOString(), actor: personId },
      ...{ action, object, detail, result: "ok" },
    })
    .execute();
}
