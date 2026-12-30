// A link that was handed over: an invite, or a sign-in link for somebody who has an account. Rules
// 28 to 33 of docs/tasks/10-setup-and-passkeys.md. Making and cancelling them is in invites.ts.
import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import type { Db } from "../db/open.ts";
import type { Database, Role } from "../db/schema.ts";
import { arrive } from "./arrive.ts";
import { writeSignInAudit } from "./audit.ts";
import { takeChallenge } from "./challenges.ts";
import { useUpMails } from "./emailed.ts";
import { checkNewPasskey, newPasskeyOptions, passkeyIds, refuseTooMany } from "./passkeys.ts";
import type { Answer, Editor, NewPasskeyOptions } from "./passkeys.ts";
import { addPerson, hasAccount } from "./people.ts";
import { Refused } from "./refused.ts";
import { hashOf, TOKEN } from "./sessions.ts";

/** A link that can be used now. */
export type Link = { id: string; email: string } & (
  | { kind: "invite"; role: Role; by: string; emailed: boolean }
  | { kind: "sign_in"; personId: string; name: string | null }
);

// Expired, cancelled, unknown, for an address that has an account, for somebody held or removed.
const over = () => new Refused(410, "link_over", "Ask the person who invited you for a new link.");

/** What the link with this token is, or a refusal: `link_used`, or `link_over` for all the rest. */
export async function findLink(db: Kysely<Database>, token: string, now: Date): Promise<Link> {
  if (!TOKEN.test(token)) throw over();
  const row = await db
    .selectFrom("invites")
    .select(["id", "email", "emailed", "role", "user_id", "expires_at", "used_at", "created_by"])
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
  if (role !== null) {
    if (await hasAccount(db, email)) throw over();
    return { id, email, kind: "invite", role, by: row.created_by, emailed: row.emailed === 1 };
  }
  const person = await db
    .selectFrom("people")
    .select(["id", "email", "name", "held"])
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
 * Ends the person's unused sign-in links and unused mails. A sign-in link is for one arrival, and so
 * is a passkey's loss (L8, rule 33 of docs/tasks/10-setup-and-passkeys.md). Invites are not theirs.
 * A link's finish marks its own as used first, so that one is not among them.
 */
export async function endUnusedLinks(
  db: Kysely<Database>,
  personId: string,
  now: Date = new Date(),
): Promise<void> {
  await db
    .deleteFrom("invites")
    .where("user_id", "=", personId)
    .where("used_at", "is", null)
    .execute();
  await useUpMails(db, personId, now);
}

/**
 * What a copy of one of the person's passkeys may have made: their unused sign-in links and mails,
 * as `endUnusedLinks` ends them, and the unused invites and links that they made for others. Taking
 * a passkey away, or the person, calls it (rule 11 of docs/tasks/12-people.md, rule 39 of 10).
 */
export async function endUnusedWaysOf(
  db: Kysely<Database>,
  personId: string,
  now: Date = new Date(),
): Promise<void> {
  await endUnusedLinks(db, personId, now);
  await db
    .deleteFrom("invites")
    .where("created_by", "=", personId)
    .where("used_at", "is", null)
    .execute();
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
      await endUnusedLinks(tx, link.personId, now);
    }
    const action = link.kind === "invite" ? "invite_used" : "link_used";
    return arrive(tx, personId, passkey, passkeyName, action, link.id, cookie, now);
  });
}

/** Whether it may be finished with no passkey: its mail has proven the address, and mail lets them in. */
export const canContinue = (
  link: Link,
  hasMail: boolean,
): link is Extract<Link, { kind: "invite" }> => hasMail && link.kind === "invite" && link.emailed;

/**
 * "Continue without a passkey", on a site that has mail: the invite used up, the person and the
 * audit row, or none. It signs nobody in. Rule 34 of docs/tasks/11-mail.md.
 */
export async function continueInvite(
  db: Db,
  token: string,
  hasMail: boolean,
  now: Date = new Date(),
): Promise<void> {
  await db.kysely.transaction().execute(async (tx) => {
    const link = await findLink(tx, token, now);
    if (!canContinue(link, hasMail)) {
      throw new Refused(409, "needs_passkey", "This link needs a passkey.");
    }
    await tx
      .updateTable("invites")
      .set({ used_at: now.toISOString() })
      .where("id", "=", link.id)
      .execute();
    const { email, role, by } = link;
    const personId = await addPerson(tx, { email, name: null, role, by }, now);
    if (personId === undefined) throw over();
    await writeSignInAudit(tx, personId, "invite_continued", link.id, now);
  });
}
