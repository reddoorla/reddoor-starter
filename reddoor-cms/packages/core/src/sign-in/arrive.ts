// The end of setup, of an invite and of a sign-in link: the passkey, the audit row and the session.
import type { Transaction } from "kysely";
import type { Database } from "../db/schema.ts";
import { writeSignInAudit, type SignInAction } from "./audit.ts";
import { savePasskey, type NewPasskey } from "./passkeys.ts";
import { startSession } from "./sessions.ts";

/** Gives the Set-Cookie. The caller has read, on `tx`, that the person may come in. */
export async function arrive(
  tx: Transaction<Database>,
  personId: string,
  passkey: NewPasskey,
  passkeyName: string | null,
  action: SignInAction,
  object: string | null,
  cookie: string | null,
  now: Date,
): Promise<string> {
  await savePasskey(tx, personId, passkey, passkeyName, now);
  await writeSignInAudit(tx, personId, action, object, now);
  const set = await startSession(tx, personId, cookie, now);
  if (set === undefined) throw new Error("Somebody who may not sign in got this far.");
  return set;
}
