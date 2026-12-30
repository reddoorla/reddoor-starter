// Our own sessions: a random token in a cookie, and its hash in a row. Rules 9 to 24 of
// docs/tasks/09-sessions.md. No token goes into an error, a log or the body of an answer.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";
import type { Db } from "../db/open.ts";
import type { Database, Role } from "../db/schema.ts";
import type { Identify } from "../gate/gate.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const LONGEST = 30 * DAY;
const IDLE = 7 * DAY;
const IDLE_HIGH = DAY;
// A session is marked as seen at most this often.
const MARK_EVERY = 5 * MINUTE;
// How far ahead of ours the clock may be that wrote a time.
const CLOCK_SLACK = 5 * MINUTE;

const COOKIE = "__Host-cms-session";
const ATTRIBUTES = "Path=/; HttpOnly; Secure; SameSite=Lax";
/** What `newToken` makes. */
export const TOKEN = /^[\w-]{43}$/;

/** The Set-Cookie that takes the session's cookie away. */
export const NO_SESSION_COOKIE = `${COOKIE}=; Max-Age=0; ${ATTRIBUTES}`;

/** Who is signed in, and until when. */
export interface SignedIn {
  person: { id: string; name: string | null; email: string; role: Role };
  /** When the session ends if nothing is done. */
  endsAt: string;
  /** Whether staying signed in can move that: never past 30 days from the start. */
  canStay: boolean;
}

const iso = (ms: number) => new Date(ms).toISOString();
/** For a cookie or a link: 32 random bytes. Only `hashOf` it is stored. */
export const newToken = () => randomBytes(32).toString("base64url");
export const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
/** Whether two hashes are the same. The time it takes says nothing. */
export const sameHash = (a: string, b: string) =>
  timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

/**
 * Every value the header has under the cookie's name. Only spaces and tabs are cut, and only before
 * the pair: `trim()` also cuts U+00A0, U+FEFF and the other spaces, and a browser reads
 * `\u00a0__Host-cms-session` as another name, which any host of the same domain may set.
 */
function valuesIn(cookie: string | null): string[] {
  return (cookie ?? "")
    .split(";")
    .map((pair) => pair.replace(/^[ \t]+/, ""))
    .filter((pair) => pair.startsWith(`${COOKIE}=`))
    .map((pair) => pair.slice(COOKIE.length + 1));
}

// A browser sends one. Of two, nobody can say which is the person's own.
function hashIn(cookie: string | null): string | undefined {
  const [value, ...more] = valuesIn(cookie);
  return value !== undefined && more.length === 0 && TOKEN.test(value) ? hashOf(value) : undefined;
}

// The one place that says which sessions are good, for `s` and its person `p`.
const good = (now: number) => sql<boolean>`(p.held = 0 and p.removed_at is null
  and s.started_at > ${iso(now - LONGEST)}
  and s.seen_at > case when p.role in ('viewer', 'editor')
    then ${iso(now - IDLE)} else ${iso(now - IDLE_HIGH)} end
  and s.seen_at <= ${iso(now + CLOCK_SLACK)})`;

interface Row {
  id: string;
  name: string | null;
  email: string;
  role: Role;
  started_at: string;
  seen_at: string;
}

async function find(db: Kysely<Database>, hash: string, now: number): Promise<Row | undefined> {
  const { rows } = await sql<Row>`
    select p.id, p.name, p.email, p.role, s.started_at, s.seen_at
    from sessions as s join people as p on p.id = s.person_id
    where s.hash = ${hash} and ${good(now)}`.execute(db);
  return rows[0];
}

// Marks a good session as seen now, if it was last seen before `before`. A session that ended since
// it was read has no row, or is no longer good, and nothing is written.
async function mark(db: Db, hash: string, now: number, before: number): Promise<void> {
  await sql`update sessions set seen_at = ${iso(now)}
    where hash = ${hash} and seen_at < ${iso(before)} and exists (
      select 1 from sessions as s join people as p on p.id = s.person_id
      where s.hash = ${hash} and ${good(now)})`.execute(db.kysely);
}

/** The good session the cookie holds, with its hash, read on whatever transaction is given. */
export async function sessionOn(
  db: Kysely<Database>,
  cookie: string | null,
  now: Date,
): Promise<(Row & { hash: string }) | undefined> {
  const hash = hashIn(cookie);
  const row = hash === undefined ? undefined : await find(db, hash, now.getTime());
  return hash === undefined || row === undefined ? undefined : { ...row, hash };
}

/** Who the cookie signs in, without prolonging it. Undefined is nobody. */
export async function readSession(
  db: Db,
  cookie: string | null,
  now: Date = new Date(),
): Promise<SignedIn | undefined> {
  const hash = hashIn(cookie);
  const row = hash === undefined ? undefined : await find(db.kysely, hash, now.getTime());
  if (row === undefined) return undefined;
  const { id, name, email, role, started_at, seen_at } = row;
  const last = Date.parse(started_at) + LONGEST;
  const idle = role === "viewer" || role === "editor" ? IDLE : IDLE_HIGH;
  const idleEnd = Date.parse(seen_at) + idle;
  return {
    person: { id, name, email, role },
    endsAt: iso(Math.min(last, idleEnd)),
    canStay: idleEnd < last,
  };
}

/** Prolongs the session at once, then says the same as readSession. It throws when it cannot. */
export async function staySignedIn(
  db: Db,
  cookie: string | null,
  now: Date = new Date(),
): Promise<SignedIn | undefined> {
  const hash = hashIn(cookie);
  if (hash !== undefined) await mark(db, hash, now.getTime(), now.getTime());
  return readSession(db, cookie, now);
}

/**
 * Starts a session for a person, inside the transaction its caller opened, and gives the Set-Cookie
 * to answer with. Undefined, with nothing written, when the person is held, removed or unknown: the
 * caller must refuse. `cookie` is the request's Cookie header: the session it holds ends.
 */
export async function startSession(
  tx: Transaction<Database>,
  personId: string,
  cookie: string | null,
  now: Date = new Date(),
): Promise<string | undefined> {
  const token = newToken();
  const at = now.toISOString();
  const { rows } = await sql`
    insert into sessions (hash, person_id, started_at, seen_at)
    select ${hashOf(token)}, id, ${at}, ${at} from people
    where id = ${personId} and held = 0 and removed_at is null
    returning person_id`.execute(tx);
  if (rows.length === 0) return undefined;
  await endSession(tx, cookie);
  await sql`delete from sessions where person_id = ${personId} and hash not in (
    select s.hash from sessions as s join people as p on p.id = s.person_id
    where p.id = ${personId} and ${good(now.getTime())})`.execute(tx);
  return `${COOKIE}=${token}; Max-Age=${LONGEST / 1000}; ${ATTRIBUTES}`;
}

/**
 * Ends every session the Cookie header holds a token of. To hold one is to be allowed to. It looks
 * first, and writes only when one is there: a sign out with a token nobody has needs no write lock,
 * so it is not made to wait for one (rule 20, gap 8).
 */
export async function endSession(db: Kysely<Database>, cookie: string | null): Promise<void> {
  const hashes = valuesIn(cookie)
    .filter((value) => TOKEN.test(value))
    .map(hashOf);
  if (hashes.length === 0) return;
  const found = await db
    .selectFrom("sessions")
    .select("hash")
    .where("hash", "in", hashes)
    .execute();
  if (found.length > 0) {
    await db.deleteFrom("sessions").where("hash", "in", hashes).execute();
  }
}

/** Ends every session of a person: their own wish, or because they are removed or held. */
export async function endSessionsOf(db: Kysely<Database>, personId: string): Promise<void> {
  await db.deleteFrom("sessions").where("person_id", "=", personId).execute();
}

// Migrations have not run on this database.
const NO_TABLE = /no such table: sessions\b/;

/** The gate's question, answered from the sessions. A bearer token is nobody until phase 5. */
export function identifyBySession(db: Db, report: (error: unknown) => void): Identify {
  // The marks, one after another. Everything on `db` waits behind a mark that waits for a locked
  // database, so a request that came before one failed does not try again: the next one does. The
  // count is taken before a request's `find`, which waits behind a mark too, so a request that
  // began before the failure is the one that skips. `turn` never rejects: `report` does not throw.
  let turn: Promise<void> = Promise.resolve();
  let failures = 0;
  // A database without the tables is reported once, not once for each request (rule 23, gap 11).
  let noTableReported = false;
  return async (credential, quiet) => {
    // A copy opened for reading holds the sessions of the one it was made from, and can end none.
    if (credential.kind !== "cookie" || db.readOnly) return null;
    const hash = hashIn(credential.cookie);
    if (hash === undefined) return null;
    const now = Date.now();
    const failuresBefore = failures;
    let row: Row | undefined;
    try {
      row = await find(db.kysely, hash, now);
    } catch (error) {
      if (!NO_TABLE.test(String(error))) throw error;
      if (!noTableReported) report(error);
      noTableReported = true;
    }
    if (row === undefined) return null;
    if (!quiet && row.seen_at < iso(now - MARK_EVERY)) {
      turn = turn.then(async () => {
        if (failures !== failuresBefore) return;
        try {
          await mark(db, hash, now, now - MARK_EVERY);
        } catch (error) {
          failures += 1;
          report(error);
        }
      });
      await turn;
    }
    return { who: { kind: "person", id: row.id, role: row.role } };
  };
}
