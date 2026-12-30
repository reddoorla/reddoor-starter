// People, as those who look after them see and change them. Rules 5 to 13 of docs/tasks/12-people.md.
import { sql, type Transaction } from "kysely";
import type { Db } from "../db/open.ts";
import type { Database, Flag, Role } from "../db/schema.ts";
import { act, isHigh, mayGrant, notAllowed, otherPerson, refuseOld } from "./actor.ts";
import { writeAudit } from "./audit.ts";
import { linkMail, type LinkMail } from "./invites.ts";
import { endUnusedLinks } from "./links.ts";
import type { Maker } from "./people.ts";
import { endSessionsOf } from "./sessions.ts";

type Tx = Transaction<Database>;

export interface ListedPerson {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  held: boolean;
  created: Maker & { at: string };
  last_sign_in: string | null;
  has_passkey: boolean;
  /** The unused sign-in link that an admin made for them. */
  sign_in_link: { expires_at: string; mail: LinkMail } | null;
}

/** Everybody who is not removed, by address. */
export async function listPeople(db: Db, now: Date = new Date()): Promise<ListedPerson[]> {
  type Row = Pick<ListedPerson, "id" | "email" | "name" | "role" | "last_sign_in"> &
    Record<"held" | "has_passkey", Flag> &
    Record<"at" | "by", string> &
    Record<"by_name" | "expires_at", string | null> & { mail: LinkMail };
  const { rows } = await sql<Row>`
    select p.id, p.email, p.name, p.role, p.held, p.created_at as at, p.created_by as "by",
      coalesce(m.name, m.email) as by_name,
      (select at from audit where actor = p.id
        and action in ('setup_used', 'invite_used', 'link_used', 'signed_in')
        order by at desc limit 1) as last_sign_in,
      exists (select 1 from passkeys where person_id = p.id) as has_passkey,
      i.expires_at, ${linkMail(now)} as mail
    from people as p
      left join people as m on m.id = p.created_by
      left join invites as i on i.user_id = p.id and i.used_at is null
        and i.expires_at > ${now.toISOString()}
    where p.removed_at is null
    order by p.email`.execute(db.kysely);
  return rows.map(({ at, by, by_name, expires_at, mail, held, has_passkey, ...person }) => ({
    ...person,
    held: held !== 0,
    created: { by, name: by_name, at },
    has_passkey: has_passkey !== 0,
    sign_in_link: expires_at === null ? null : { expires_at, mail },
  }));
}

/** Ends the unused links a person made, but those that `may` still be made. A sign-in link is an admin's. */
async function endLinksBy(tx: Tx, personId: string, may: readonly Role[]): Promise<void> {
  await tx
    .deleteFrom("invites")
    .where("created_by", "=", personId)
    .where("used_at", "is", null)
    .where(sql<Role>`coalesce(role, 'admin')`, "not in", may)
    .execute();
}

/** What is left out of `change` stays as it is. */
export function changePerson(
  db: Db,
  id: string,
  change: { name?: string | null; role?: Role },
  cookie: string | null,
  now: Date = new Date(),
): Promise<void> {
  return act(db, cookie, "people", now, async (tx, actor) => {
    const { role: from } = await otherPerson(tx, actor, id);
    const { name, role: to = from } = change;
    if (name !== undefined) {
      await tx.updateTable("people").set({ name }).where("id", "=", id).execute();
    }
    if (to === from) return;
    if (!mayGrant(actor.role).includes(to)) throw notAllowed();
    if (isHigh(from) || isHigh(to)) refuseOld(actor, now);
    await tx.updateTable("people").set({ role: to }).where("id", "=", id).execute();
    await endSessionsOf(tx, id);
    await endLinksBy(tx, id, mayGrant(to));
    await writeAudit(tx, actor.id, "role_changed", id, { from, to }, now);
  });
}

export function changeOwnName(
  db: Db,
  name: string | null,
  cookie: string | null,
  now: Date = new Date(),
): Promise<void> {
  return act(db, cookie, "signedIn", now, async (tx, { id }) => {
    await tx.updateTable("people").set({ name }).where("id", "=", id).execute();
  });
}

/** Whatever could sign them in, or somebody for them, goes. Their row stays: history names them. */
export function removePerson(
  db: Db,
  id: string,
  cookie: string | null,
  now: Date = new Date(),
): Promise<void> {
  return act(db, cookie, "people", now, async (tx, actor) => {
    const { email } = await otherPerson(tx, actor, id);
    refuseOld(actor, now);
    const removed_at = now.toISOString();
    await tx.updateTable("people").set({ removed_at }).where("id", "=", id).execute();
    await endWaysIn(tx, id, now);
    await tx.deleteFrom("emailed_links").where("person_id", "=", id).execute();
    // It was dead while they had an account, and would work again now.
    await tx
      .deleteFrom("invites")
      .where("email", "=", email)
      .where("used_at", "is", null)
      .execute();
    await writeAudit(tx, actor.id, "removed", id, {}, now);
  });
}

/**
 * Every way in that the person has, and the unused links they made for others: a copied passkey
 * made them, so an admin's link or an invite made by them must not outlive it (rule 11).
 */
async function endWaysIn(tx: Tx, id: string, now: Date): Promise<void> {
  await tx.deleteFrom("passkeys").where("person_id", "=", id).execute();
  await endSessionsOf(tx, id);
  await endUnusedLinks(tx, id, now);
  await endLinksBy(tx, id, []);
}

/** For a stolen device, or a passkey that was copied. They need a new link then, or a mail. */
export function removePasskeysOf(
  db: Db,
  id: string,
  cookie: string | null,
  now: Date = new Date(),
): Promise<void> {
  return act(db, cookie, "makeSignInLink", now, async (tx, actor) => {
    await otherPerson(tx, actor, id);
    refuseOld(actor, now);
    await endWaysIn(tx, id, now);
    await writeAudit(tx, actor.id, "passkeys_removed", id, {}, now);
  });
}

/** Lifts what a restore holds somebody by. */
export function confirmPerson(
  db: Db,
  id: string,
  cookie: string | null,
  now: Date = new Date(),
): Promise<void> {
  return act(db, cookie, "confirmHeld", now, async (tx, actor) => {
    const { held } = await otherPerson(tx, actor, id);
    if (held === 0) return;
    await tx.updateTable("people").set({ held: 0 }).where("id", "=", id).execute();
    await writeAudit(tx, actor.id, "confirmed", id, {}, now);
  });
}
