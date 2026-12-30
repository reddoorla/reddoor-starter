// Making invites and sign-in links, and cancelling invites. Rules 14 to 23 of docs/tasks/12-people.md.
// Using them is in links.ts.
import { randomUUID } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";
import type { Db } from "../db/open.ts";
import type { Database, Role } from "../db/schema.ts";
import { takeLimit, type Limit } from "../limits/limits.ts";
import { act, isHigh, mayGrant, notAllowed, otherPerson, refuseOld, type Actor } from "./actor.ts";
import { writeAudit } from "./audit.ts";
import { endUnusedLinks } from "./links.ts";
import { inviteMail, newLinkMail, sendMail, type Mail, type MailMessage } from "./mail.ts";
import { addressTaken, hasAccount, type Maker } from "./people.ts";
import { Refused } from "./refused.ts";
import { hashOf, newToken } from "./sessions.ts";

type Tx = Transaction<Database>;

const LIVES = 7 * 24 * 60 * 60_000;
const MADE: Limit = { name: "links-made", max: 30, windowMs: 60 * 60_000 };

/** Null: it was handed over. */
export type LinkMail = "sending" | "sent" | "failed" | null;

/**
 * What became of the mail of `i`, a row of `invites`. One still on its way after a minute failed: a
 * function that was stopped tells nobody.
 */
export const linkMail = (now: Date) => sql<LinkMail>`(case
  when i.mail = 'sending' and i.expires_at < ${new Date(now.getTime() + LIVES - 60_000).toISOString()}
  then 'failed' else i.mail end)`;

export interface ListedInvite {
  id: string;
  email: string;
  role: Role;
  sent: Maker;
  expires_at: string;
  mail: LinkMail;
  can_cancel: boolean;
}

interface Pending {
  id: string;
  email: string;
  role: Role;
  by: string;
  by_name: string | null;
  by_role: Role | null;
  expires_at: string;
  mail: LinkMail;
}

/** The invites that work now, the oldest first. One for an address that has an account does not. */
async function pending(db: Kysely<Database>, now: Date): Promise<Pending[]> {
  const { rows } = await sql<Pending>`
    select i.id, i.email, i.role, i.created_by as "by", coalesce(m.name, m.email) as by_name,
      m.role as by_role, i.expires_at, ${linkMail(now)} as mail
    from invites as i left join people as m on m.id = i.created_by
    where i.role is not null and i.used_at is null and i.expires_at > ${now.toISOString()}
      and not exists (select 1 from people where email = i.email and removed_at is null)
    order by i.expires_at, i.id`.execute(db);
  return rows;
}

// A publisher's, for a role a publisher may give, is any publisher's to end. All others are an admin's.
const mayEnd = (role: Role, invite: Pending) =>
  role === "admin" || (invite.by_role === "publisher" && mayGrant(role).includes(invite.role));

/** What `role` sees of the pending invites. Nothing of the link is in it. */
export async function listInvites(
  db: Db,
  role: Role,
  now: Date = new Date(),
): Promise<ListedInvite[]> {
  return (await pending(db.kysely, now)).map((one) => ({
    ...{ id: one.id, email: one.email, role: one.role, sent: { by: one.by, name: one.by_name } },
    ...{ expires_at: one.expires_at, mail: one.mail, can_cancel: mayEnd(role, one) },
  }));
}

async function end(tx: Tx, actor: Actor, { id, role }: Pending, now: Date): Promise<void> {
  await tx.deleteFrom("invites").where("id", "=", id).execute();
  await writeAudit(tx, actor.id, "invite_cancelled", id, { role }, now);
}

export function cancelInvite(
  db: Db,
  id: string,
  cookie: string | null,
  now: Date = new Date(),
): Promise<void> {
  return act(db, cookie, "invites", now, async (tx, actor) => {
    const found = (await pending(tx, now)).find((one) => one.id === id);
    if (found === undefined) {
      throw new Refused(404, "not_found", "There is no pending invite with this id.");
    }
    if (!mayEnd(actor.role, found)) throw notAllowed();
    await end(tx, actor, found, now);
  });
}

/** Where links lead, and what a mail calls the site: its public host. */
export interface LinkPlace {
  editorOrigin: string;
  site: string;
  /** Whether the link is mailed. It is then shown to nobody. */
  hasMail: boolean;
}

export interface MadeLink {
  id: string;
  expires_at: string;
  link: string;
  /** What to send, on a site that has mail. */
  message: MailMessage;
}

const counted = async (tx: Tx, actor: Actor, now: Date) =>
  (await takeLimit({ kysely: tx }, MADE, actor.id, now)) !== undefined;

/** Stores the one kind or the other. The one place that makes a link's address. */
async function store(
  tx: Tx,
  { editorOrigin, hasMail }: LinkPlace,
  actor: Actor,
  whom: { email: string; role: Role | null; user_id: string | null },
  words: (link: string) => { subject: string; text: string },
  now: Date,
): Promise<MadeLink> {
  const [id, token] = [randomUUID(), newToken()];
  const expires_at = new Date(now.getTime() + LIVES).toISOString();
  await tx
    .insertInto("invites")
    .values({
      ...{ id, hash: hashOf(token), ...whom, expires_at, used_at: null, created_by: actor.id },
      ...{ emailed: hasMail ? 1 : 0, mail: hasMail ? "sending" : null },
    })
    .execute();
  const link = `${editorOrigin}/cms/invite#token=${token}`;
  return { id, expires_at, link, message: { to: whom.email, ...words(link), key: id } };
}

/** Invites an address, or undefined when too many links were made. `email` is as `readEmail` gives it. */
export function invite(
  db: Db,
  { email, role }: { email: string; role: Role },
  place: LinkPlace,
  cookie: string | null,
  now: Date = new Date(),
): Promise<MadeLink | undefined> {
  return act(db, cookie, "invites", now, async (tx, actor) => {
    if (!mayGrant(actor.role).includes(role)) throw notAllowed();
    if (isHigh(role)) refuseOld(actor, now);
    if (await hasAccount(tx, email)) throw addressTaken();
    const older = (await pending(tx, now)).filter((one) => one.email === email);
    if (older.some((one) => !mayEnd(actor.role, one))) {
      const message = "An admin has invited this address already.";
      throw new Refused(409, "invited_by_admin", message, "email");
    }
    if (!(await counted(tx, actor, now))) return undefined;
    for (const one of older) await end(tx, actor, one, now);
    const words = (link: string) => inviteMail(place.site, actor.email, role, link);
    const made = await store(tx, place, actor, { email, role, user_id: null }, words, now);
    await writeAudit(tx, actor.id, "invited", made.id, { role }, now);
    return made;
  });
}

/** A sign-in link for somebody who has an account, or undefined when too many links were made. */
export function makeSignInLink(
  db: Db,
  id: string,
  place: LinkPlace,
  cookie: string | null,
  now: Date = new Date(),
): Promise<MadeLink | undefined> {
  return act(db, cookie, "makeSignInLink", now, async (tx, actor) => {
    const { email, held } = await otherPerson(tx, actor, id);
    if (held !== 0) throw new Refused(409, "held", "Confirm this person first.");
    refuseOld(actor, now);
    if (!(await counted(tx, actor, now))) return undefined;
    await endUnusedLinks(tx, id, now);
    const words = (link: string) => newLinkMail(place.site, actor.email, link);
    const made = await store(tx, place, actor, { email, role: null, user_id: id }, words, now);
    await writeAudit(tx, actor.id, "link_made", id, { link: made.id }, now);
    return made;
  });
}

/** Mails a link that was made, after the answer, and keeps what became of it. */
export async function mailLink(
  db: Db,
  mail: Mail,
  { id, message }: MadeLink,
  report: (error: unknown) => void,
): Promise<void> {
  const sent = await sendMail(mail, message, report);
  await db.kysely
    .updateTable("invites")
    .set({ mail: sent ? "sent" : "failed" })
    .where("id", "=", id)
    .execute();
}
