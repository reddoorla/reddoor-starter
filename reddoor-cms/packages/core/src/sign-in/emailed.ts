// Signing in by mail: one row for one mail, with its link and its code. Rules 1 to 4 and 14 to 29 of
// docs/tasks/11-mail.md.
import { randomBytes, randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import type { Db } from "../db/open.ts";
import type { Database } from "../db/schema.ts";
import { matchPath } from "../gate/routes.ts";
import { writeSignInAudit } from "./audit.ts";
import { MailFailed, signInMail, type Mail } from "./mail.ts";
import { Refused } from "./refused.ts";
import type { KeyedHash } from "./secret.ts";
import { hashOf, newToken, sameHash, startSession, TOKEN } from "./sessions.ts";

const LIVES = 10 * 60_000;
/** How long an expired link can still say whose it is. */
const KEPT = 24 * 60 * 60_000;
const TRIES = 5;

// 32 characters: every digit, and the letters but I, L, O and U. 256 is eight times 32, so each is as
// likely as any other.
const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LIKE: Record<string, string> = { I: "1", L: "1", O: "0", U: "V" };

const newCode = () => [...randomBytes(8)].map((byte) => LETTERS[byte % 32]).join("");

/** The code in what was typed, or undefined when it can hold none. */
export function readCode(given: string): string | undefined {
  // toUpperCase makes an I of a dotless i, so this look comes first and takes ASCII alone.
  const typed = given.replace(/[\s\p{Pd}\p{Cf}\u2212]/gu, "");
  if (!/^[\da-zA-Z]{8}$/.test(typed)) return undefined;
  return typed.toUpperCase().replace(/[ILOU]/g, (letter) => LIKE[letter] ?? letter);
}

/** `to`, if it is the path of one of `landings`: the editor's screens, as the gate writes a path. */
export function readTo(given: unknown, landings: readonly string[]): string | undefined {
  if (typeof given !== "string" || given.length > 300) return undefined;
  // `matchPath` takes a path from a URL, which has its slash.
  if (!given.startsWith("/")) return undefined;
  return landings.some((path) => matchPath(path, given) !== undefined) ? given : undefined;
}

export interface SignInMailing {
  db: Db;
  mail: Mail;
  codeHash: KeyedHash;
  editorOrigin: string;
  /** What the mail calls the site: its public host. */
  site: string;
  report: (error: unknown) => void;
}

/**
 * Mails a link and a code to `email`, in the form `normalEmail` gives, if somebody who may sign in
 * has it. Runs after the answer: no statement before the mail depends on whether there is one.
 */
export async function mailSignIn(
  { db, mail, codeHash, editorOrigin, site, report }: SignInMailing,
  email: string,
  to: string | undefined,
  now: Date = new Date(),
): Promise<void> {
  const at = now.toISOString();
  const long = new Date(now.getTime() - KEPT).toISOString();
  await db.kysely.deleteFrom("emailed_links").where("ends_at", "<=", long).execute();
  await db.kysely.deleteFrom("limits").where("window_ends_at", "<=", at).execute();
  const [id, token, code] = [randomUUID(), newToken(), newCode()];
  // One statement looks for the person and stores the row, so both kinds of address cost the same.
  const { rows } = await sql`
    insert into emailed_links (id, hash, code_hash, person_id, ends_at)
    select ${id}, ${hashOf(token)}, ${codeHash(`${id} ${code}`)}, id,
      ${new Date(now.getTime() + LIVES).toISOString()}
    from people where email = ${email} and held = 0 and removed_at is null
    returning id`.execute(db.kysely);
  if (rows.length === 0) return;
  const fragment = new URLSearchParams({ token, ...(to === undefined ? {} : { to }) });
  const link = `${editorOrigin}/cms/sign-in#${fragment}`;
  const words = signInMail(site, link, `${code.slice(0, 4)}-${code.slice(4)}`);
  try {
    await mail.send({ to: email, ...words, key: id });
  } catch (error) {
    // Told first: the delete can fail too. An adapter's own error may name the address.
    report(error instanceof MailFailed ? error : new Error("The mail adapter failed to send."));
    await db.kysely.deleteFrom("emailed_links").where("id", "=", id).execute();
  }
}

const gone = () =>
  new Refused(
    410,
    "link_used",
    "This link has been used, or is not one of ours. Ask for a new one.",
  );

export interface EmailedLink {
  id: string;
  /** Whom it signs in. */
  email: string;
  expired: boolean;
}

/** What the link with this token is. It spends nothing. One refusal for used and unknown. */
export async function findEmailedLink(
  db: Kysely<Database>,
  token: string,
  now: Date = new Date(),
): Promise<EmailedLink> {
  if (!TOKEN.test(token)) throw gone();
  const row = await db
    .selectFrom("emailed_links as l")
    .innerJoin("people as p", "p.id", "l.person_id")
    .select(["l.id", "l.ends_at", "p.email"])
    .where("l.hash", "=", hashOf(token))
    .where("l.used_at", "is", null)
    .where("p.held", "=", 0)
    .where("p.removed_at", "is", null)
    .executeTakeFirst();
  if (row === undefined) throw gone();
  return { id: row.id, email: row.email, expired: row.ends_at <= now.toISOString() };
}

// Wrong, expired, used, no account, held: one answer.
const noCode = () =>
  new Refused(401, "code_refused", "This code can't sign you in. Check it, or ask for a new one.");

/**
 * Counts one try of a code on every live mail of the person, then compares it: gives the id of the
 * mail it was in, or a refusal. One statement counts, so of many at once five are compared.
 */
export async function tryCode(
  db: Db,
  codeHash: KeyedHash,
  email: string,
  code: string,
  now: Date = new Date(),
): Promise<string> {
  const { rows } = await sql<{ id: string; code_hash: string }>`
    update emailed_links set tries = tries + 1
    where person_id = (
      select id from people where email = ${email} and held = 0 and removed_at is null)
      and used_at is null and ends_at > ${now.toISOString()} and tries < ${TRIES}
    returning id, code_hash`.execute(db.kysely);
  const right = rows.find((row) => sameHash(row.code_hash, codeHash(`${row.id} ${code}`)));
  if (right === undefined) throw noCode();
  return right.id;
}

/** Ends every unused mail of a person, its link and its code. */
export async function useUpMails(db: Kysely<Database>, personId: string, now: Date): Promise<void> {
  await db
    .updateTable("emailed_links")
    .set({ used_at: now.toISOString() })
    .where("person_id", "=", personId)
    .where("used_at", "is", null)
    .execute();
}

/**
 * Uses a mail up and signs its person in, and gives the Set-Cookie: all of it or none. Refused when
 * it was used or ended since it was looked at, or its person is held or removed.
 */
export async function signInByMail(
  db: Db,
  id: string,
  how: "link" | "code",
  cookie: string | null,
  now: Date = new Date(),
): Promise<string> {
  const refused = how === "link" ? gone() : noCode();
  return db.kysely.transaction().execute(async (tx) => {
    const at = now.toISOString();
    const row = await tx
      .updateTable("emailed_links")
      .set({ used_at: at })
      .where("id", "=", id)
      .where("used_at", "is", null)
      .where("ends_at", ">", at)
      .returning("person_id")
      .executeTakeFirst();
    if (row === undefined) throw refused;
    // The person's other mails end with this one: a sign-in by mail is for one arrival.
    await useUpMails(tx, row.person_id, now);
    // It looks at `held` and `removed_at` on this transaction.
    const set = await startSession(tx, row.person_id, cookie, now);
    if (set === undefined) throw refused;
    await writeSignInAudit(tx, row.person_id, "signed_in", id, now, how);
    return set;
  });
}
