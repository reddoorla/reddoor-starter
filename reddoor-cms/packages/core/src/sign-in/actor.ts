// Who does something, read again inside the write's own transaction. Rules 1 to 4 of
// docs/tasks/12-people.md.
import type { Kysely, Transaction } from "kysely";
import type { Db } from "../db/open.ts";
import type { Database, Role } from "../db/schema.ts";
import { refusal, ROLES, type Action } from "../gate/roles.ts";
import { Refused } from "./refused.ts";
import { sessionOn } from "./sessions.ts";

const RECENT = 15 * 60_000;

/** Somebody signed in, and their session. */
export interface Actor {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  hash: string;
  started_at: string;
}

export async function sessionHere(
  db: Kysely<Database>,
  cookie: string | null,
  now: Date,
): Promise<Actor> {
  const session = await sessionOn(db, cookie, now);
  if (session === undefined) throw new Refused(401, "not_signed_in", "Sign in to do this.");
  return session;
}

/** Refuses a session older than 15 minutes. Somebody at an open laptop has one. */
export function refuseOld(actor: Actor, now: Date, message = "Sign in again to do this."): void {
  if (Date.parse(actor.started_at) <= now.getTime() - RECENT) {
    throw new Refused(403, "sign_in_again", message);
  }
}

export const notAllowed = (message = "You need to be an admin to do this.") =>
  new Refused(403, "not_allowed", message);

/**
 * Runs a write in one transaction, for whoever the cookie signs in then. The gate has asked before,
 * and since then they may have been removed, held, signed out or given another role.
 */
export function act<T>(
  db: Db,
  cookie: string | null,
  need: Action | "signedIn",
  now: Date,
  run: (tx: Transaction<Database>, actor: Actor) => Promise<T>,
): Promise<T> {
  return db.kysely.transaction().execute(async (tx) => {
    const actor = await sessionHere(tx, cookie, now);
    const refused = refusal({ kind: "person", id: actor.id, role: actor.role }, need);
    if (refused !== undefined) throw notAllowed(refused);
    return run(tx, actor);
  });
}

/** The roles that this one may give, and whose people it may touch. */
export function mayGrant(role: Role): readonly Role[] {
  if (role === "admin") return ROLES;
  return role === "publisher" ? ["viewer", "editor"] : [];
}

/** Making one of these needs a sign-in from the last 15 minutes. */
export const isHigh = (role: Role) => role === "publisher" || role === "admin";

/**
 * The person with this id, if the actor may touch them. Nobody may touch their own
 * account here, so whoever does is an admin that is left when another one goes (rule 8).
 */
export async function otherPerson(tx: Transaction<Database>, actor: Actor, id: string) {
  const person = await tx
    .selectFrom("people")
    .select(["email", "role", "held"])
    .where("id", "=", id)
    .where("removed_at", "is", null)
    .executeTakeFirst();
  if (person === undefined) throw new Refused(404, "not_found", "There is nobody with this id.");
  if (id === actor.id) {
    throw new Refused(403, "yourself", "This is your own account. Another admin can change it.");
  }
  if (!mayGrant(actor.role).includes(person.role)) throw notAllowed();
  return person;
}
