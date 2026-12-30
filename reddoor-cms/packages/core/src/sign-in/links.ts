// A link that was handed over: an invite, or a sign-in link for somebody who has an account. Rules
// 28 to 33 of docs/tasks/10-setup-and-passkeys.md. Making and cancelling them is task 12's.
import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import type { Db } from "../db/open.ts";
import type { Database, Role } from "../db/schema.ts";
import { arrive } from "./arrive.ts";
import { takeChallenge } from "./challenges.ts";
import { checkNewPasskey, newPasskeyOptions, passkeyIds, refuseTooMany } from "./passkeys.ts";
import type { Answer, Editor, NewPasskeyOptions } from "./passkeys.ts";
import { addPerson } from "./people.ts";
import { Refused } from "./refused.ts";
import { hashOf } from "./sessions.ts";

const TOKEN = /^[\w-]{43}$/;

/** A link that can be used now. */
export type Link = { id: string; email: string } & (
  | { kind: "invite"; role: Role; by: string }
  | { kind: "sign_in"; personId: string; name: string | null }
);

// Expired, cancelled, unknown, for an address that has an account, for somebody held or removed.
const over = () => new Refused(410, "link_over", "Ask the person who invited you for a new link.");

/** What the link with this token is, or a refusal: `link_used`, or `link_over` for all the rest. */
export async function findLink(db: Kysely<Database>, token: string, now: Date): Promise<Link> {
  if (!TOKEN.test(token)) throw over();
  const row = await db
    .selectFrom("invites")
    .select(["id", "email", "role", "user_id", "expires_at", "used_at", "created_by"])
    .where("hash", "=", hashOf(token))
    .executeTakeFirst();
  if (row === undefined) throw over();
  const { id, email, role, user_id: personId } = row;
  if (row.used_at !== null) {
    const what = role === null ? "link" : "invite";
    throw new Refused(410, "link_used", `This ${what} has been used. Sign in.`);
  }
  // A time that is none is NaN, and is over.
  if (!(Date.parse(row.expires_at) > now.getTime())) throw over();
  const people = db.selectFrom("people").select(["id", "email", "name", "held"]);
  if (role !== null) {
    const somebody = await people
      .where("email", "=", email)
      .where("removed_at", "is", null)
      .executeTakeFirst();
    if (somebody !== undefined) throw over();
    return { id, email, kind: "invite", role, by: row.created_by };
  }
  const person = await people
    .where("id", "=", personId)
    .where("removed_at", "is", null)
    .executeTakeFirst();
  if (person === undefined || person.held !== 0) throw over();
  return { id, email: person.email, kind: "sign_in", personId: person.id, name: person.name };
}

/** The first step: what the browser is asked. It spends nothing. */
export async function linkOptions(
  db: Db,
  editor: Editor,
  token: string,
  now: Date = new Date(),
): Promise<NewPasskeyOptions> {
  const link = await findLink(db.kysely, token, now);
  const isNew = link.kind === "invite";
  const person = {
    id: isNew ? randomUUID() : link.personId,
    email: link.email,
    name: isNew ? null : link.name,
  };
  if (!isNew) await refuseTooMany(db.kysely, person.id);
  // A sign-in link's device may hold one of the person's passkeys already: it is told which, and makes no other.
  const exclude = isNew ? [] : await passkeyIds(db.kysely, person.id);
  const made = { purpose: "link", subject: link.id, email: null } as const;
  return newPasskeyOptions(db.kysely, editor, person, made, exclude, now);
}

/**
 * Ends the person's unused sign-in links, but `keep`: a sign-in link is for one arrival, and so is
 * a passkey's loss (A3, rule 33 of docs/tasks/10-setup-and-passkeys.md). Invites are not theirs.
 */
export async function endUnusedLinks(
  db: Kysely<Database>,
  personId: string,
  keep?: string,
): Promise<void> {
  const unused = db
    .deleteFrom("invites")
    .where("user_id", "=", personId)
    .where("used_at", "is", null);
  await (keep === undefined ? unused : unused.where("id", "!=", keep)).execute();
}

/** The second: the link used up, the person, the passkey, the audit row and the session, or none. */
export async function finishLink(
  db: Db,
  editor: Editor,
  token: string,
  answer: Answer,
  passkeyName: string | null,
  cookie: string | null,
  now: Date = new Date(),
): Promise<string> {
  const seen = await findLink(db.kysely, token, now);
  const { personId } = await takeChallenge(db.kysely, answer.challenge, "link", seen.id, now);
  if (personId === null) throw new Error("A link's challenge without a person.");
  const passkey = await checkNewPasskey(editor, answer);
  return db.kysely.transaction().execute(async (tx) => {
    // Read again here: it may have been used, cancelled, or its person removed since.
    const link = await findLink(tx, token, now);
    await tx
      .updateTable("invites")
      .set({ used_at: now.toISOString() })
      .where("id", "=", link.id)
      .execute();
    if (link.kind === "invite") {
      const { email, role, by } = link;
      const added = await addPerson(tx, { id: personId, email, name: null, role, by }, now);
      if (added === undefined) throw over();
    } else {
      await endUnusedLinks(tx, link.personId, link.id);
    }
    const action = link.kind === "invite" ? "invite_used" : "link_used";
    return arrive(tx, personId, passkey, passkeyName, action, link.id, cookie, now);
  });
}
