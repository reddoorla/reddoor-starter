// Passkeys: what the browser is asked, how its answer is checked, and the rows. Rules 9 to 20 of
// docs/tasks/10-setup-and-passkeys.md. The library's errors repeat what was sent, so none leaves
// this file.
import { randomBytes, randomUUID } from "node:crypto";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";
import { sql, type Kysely, type Transaction } from "kysely";
import type { Db } from "../db/open.ts";
import type { Database } from "../db/schema.ts";
import { writeSignInAudit } from "./audit.ts";
import { CHALLENGE_MS, newChallenge, takeChallenge, type Challenge } from "./challenges.ts";
import { Refused } from "./refused.ts";
import { startSession } from "./sessions.ts";

/** At most so many a person. */
const PASSKEYS_MAX = 20;

export type NewPasskeyOptions = PublicKeyCredentialCreationOptionsJSON;
export type SignInOptions = PublicKeyCredentialRequestOptionsJSON;

// Loaded when a passkey is first asked for: no public page pays for it at a cold start.
const library = () => import("@simplewebauthn/server");
const helpers = () => import("@simplewebauthn/server/helpers");

// ES256, EdDSA and RS256. Named here, so that what is asked is what is taken, on any machine.
const ALGORITHMS = [-7, -8, -257];
const TRANSPORTS = ["ble", "cable", "hybrid", "internal", "nfc", "smart-card", "usb"];
// The longest honest part is an attestation with a key of 4,096 bits: under 2,000 characters.
const PART = /^[\w-]{1,10000}$/;
const CREDENTIAL_ID = /^[\w-]{1,1364}$/;
const CHALLENGE = /^[\w-]{43}$/;

/** The editor, as a passkey knows it. */
export interface Editor {
  origin: string;
  /** Its host name, without the port: what a passkey belongs to. */
  id: string;
}

export function editorOf(editorOrigin: string): Editor {
  const { origin, hostname } = new URL(editorOrigin);
  return { origin, id: hostname };
}

type Dict = Record<string, unknown>;
const isDict = (value: unknown): value is Dict =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What the browser gave, looked at by its shape alone. */
export interface Answer {
  id: string;
  challenge: string;
  /** The page that asked was inside another site's. */
  framed: boolean;
  /** The parts of its `response` that are read. */
  parts: { clientDataJSON: string } & Record<string, string>;
  transports: string[];
}

function clientDataOf(text: string): Dict | undefined {
  try {
    const data: unknown = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
    return isDict(data) ? data : undefined;
  } catch {
    return undefined;
  }
}

/** The browser's `toJSON()` of a new passkey, or of a passkey that signed. It asks nothing. */
export function readAnswer(given: unknown, kind: "new" | "signed"): Answer {
  const bad = new Refused(400, "bad_answer", "This is not a browser's answer.", "answer");
  if (!isDict(given) || !isDict(given.response)) throw bad;
  const { id, rawId, type, response } = given;
  if (typeof id !== "string" || !CREDENTIAL_ID.test(id) || rawId !== id || type !== "public-key") {
    throw bad;
  }
  const part = (name: string): string => {
    const value = response[name];
    if (typeof value !== "string" || !PART.test(value)) throw bad;
    return value;
  };
  const parts: Answer["parts"] = { clientDataJSON: part("clientDataJSON") };
  if (kind === "new") parts.attestationObject = part("attestationObject");
  else {
    parts.authenticatorData = part("authenticatorData");
    parts.signature = part("signature");
    // A browser says null, or leaves it out, when the passkey keeps none.
    // Any text is read here and refused at sign-in, as a 401, so an empty one or a junk one is not a 400.
    if (response.userHandle !== undefined && response.userHandle !== null) {
      const handle = response.userHandle;
      if (typeof handle !== "string" || handle.length > 10_000) throw bad;
      parts.userHandle = handle;
    }
  }
  const data = clientDataOf(parts.clientDataJSON);
  if (typeof data?.challenge !== "string" || !CHALLENGE.test(data.challenge)) throw bad;
  const named = Array.isArray(response.transports) ? response.transports : [];
  return {
    id,
    challenge: data.challenge,
    framed: data.crossOrigin === true,
    parts,
    transports: TRANSPORTS.filter((name) => named.includes(name)),
  };
}

export interface NewPasskey {
  credentialId: string;
  publicKey: string;
  counter: number;
  transports: string[];
}

/**
 * The user handle is the person's id, a dot, and 12 random bytes in base64url: 53 bytes, at most 64.
 * It differs for each options. A browser keeps one passkey per handle, so a handle that were the id
 * alone would let options made before, and listed for the old passkey, replace it (rule 6 as amended).
 * Sign-in reads the part before the dot, so the random part is free to change.
 */
function handleOf(personId: string) {
  return new TextEncoder().encode(`${personId}.${randomBytes(12).toString("base64url")}`);
}

/** Whether a handle the browser sent is the person's: the part before its first dot is their id. */
function handleIsOf(handle: string, personId: string): boolean {
  const text = Buffer.from(handle, "base64url").toString("utf8");
  const dot = text.indexOf(".");
  return dot >= 0 && text.slice(0, dot) === personId;
}

/** What to give `navigator.credentials.create()`, for `person`, with a challenge of its own. */
export async function newPasskeyOptions(
  db: Kysely<Database>,
  editor: Editor,
  person: { id: string; email: string; name: string | null },
  made: { purpose: Challenge["purpose"]; subject: string; email: string | null },
  exclude: { id: string }[],
  now: Date,
): Promise<NewPasskeyOptions> {
  const { generateRegistrationOptions } = await library();
  const challenge = await newChallenge(db, { ...made, personId: person.id }, now);
  return generateRegistrationOptions({
    rpName: "Reddoor CMS",
    rpID: editor.id,
    userID: handleOf(person.id),
    userName: person.email,
    userDisplayName: person.name ?? person.email,
    challenge,
    timeout: CHALLENGE_MS,
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    supportedAlgorithmIDs: ALGORITHMS,
    excludeCredentials: exclude,
  });
}

// The statement a device makes about itself may carry certificates, and the library may fetch the
// addresses that a certificate names. We ask for none. A browser may still leave "packed" with a
// signature by the passkey itself. Nothing else goes on, and no key but these two.
function carriesNothing(
  { decodeAttestationObject, isoBase64URL }: Awaited<ReturnType<typeof helpers>>,
  attestationObject: string,
): boolean {
  const decoded = decodeAttestationObject(isoBase64URL.toBuffer(attestationObject));
  const format: unknown = decoded.get("fmt");
  const statement: unknown = decoded.get("attStmt");
  if (!(statement instanceof Map)) return false;
  if (format === "none") return statement.size === 0;
  return (
    format === "packed" && [...statement.keys()].every((key) => key === "alg" || key === "sig")
  );
}

/** Checks the answer that makes a passkey. Its challenge has been used up already. */
export async function checkNewPasskey(editor: Editor, answer: Answer): Promise<NewPasskey> {
  // Outside the try below: a library that is not there is our fault, and is reported.
  const [{ verifyRegistrationResponse }, tools] = await Promise.all([library(), helpers()]);
  const refused = new Refused(400, "passkey_refused", "This passkey couldn't be saved. Try again.");
  if (answer.framed) throw refused;
  const { clientDataJSON, attestationObject = "" } = answer.parts;
  let checked: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
  try {
    if (!carriesNothing(tools, attestationObject)) throw refused;
    checked = await verifyRegistrationResponse({
      response: {
        id: answer.id,
        rawId: answer.id,
        type: "public-key",
        response: { clientDataJSON, attestationObject },
        clientExtensionResults: {},
      },
      expectedChallenge: answer.challenge,
      expectedOrigin: editor.origin,
      expectedRPID: editor.id,
      requireUserVerification: true,
      supportedAlgorithmIDs: ALGORITHMS,
    });
  } catch {
    throw refused;
  }
  if (!checked.verified) throw refused;
  const { id, publicKey, counter } = checked.registrationInfo.credential;
  if (id !== answer.id) throw refused;
  return {
    credentialId: id,
    publicKey: Buffer.from(publicKey).toString("base64url"),
    counter,
    transports: answer.transports,
  };
}

/** The ids a person's passkeys have, for `excludeCredentials`: a device that has one says so, and makes no other. */
export function passkeyIds(db: Kysely<Database>, personId: string): Promise<{ id: string }[]> {
  return db
    .selectFrom("passkeys")
    .select("credential_id as id")
    .where("person_id", "=", personId)
    .execute();
}

export async function countPasskeys(db: Kysely<Database>, personId: string): Promise<number> {
  const row = await db
    .selectFrom("passkeys")
    .select(({ fn }) => fn.countAll<number>().as("count"))
    .where("person_id", "=", personId)
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

export async function refuseTooMany(db: Kysely<Database>, personId: string): Promise<void> {
  if ((await countPasskeys(db, personId)) < PASSKEYS_MAX) return;
  const message = `Nobody can have more than ${PASSKEYS_MAX} passkeys. Remove one first.`;
  throw new Refused(409, "too_many_passkeys", message);
}

/** Saves a checked passkey and gives its id, inside the transaction that says whose it is. */
export async function savePasskey(
  tx: Transaction<Database>,
  personId: string,
  { credentialId, publicKey, counter, transports }: NewPasskey,
  name: string | null,
  now: Date,
): Promise<string> {
  await refuseTooMany(tx, personId);
  const id = randomUUID();
  // Another person's passkey, or this one's again. One statement, for the same reason as addPerson.
  const { rows } = await sql`
    insert into passkeys (id, credential_id, person_id, public_key, counter, transports, name, created_at)
    select ${id}, ${credentialId}, ${personId}, ${publicKey}, ${counter},
      ${JSON.stringify(transports)}, ${name}, ${now.toISOString()}
    where not exists (select 1 from passkeys where credential_id = ${credentialId})
    returning id`.execute(tx);
  if (rows.length === 0) {
    throw new Refused(409, "passkey_known", "This passkey is saved already. Use it to sign in.");
  }
  return id;
}

/** What to give `navigator.credentials.get()`. It names nobody. */
export async function signInOptions(
  db: Db,
  editor: Editor,
  now: Date = new Date(),
): Promise<SignInOptions> {
  const { generateAuthenticationOptions } = await library();
  const made = { purpose: "sign_in", subject: "", personId: null, email: null } as const;
  const challenge = await newChallenge(db.kysely, made, now);
  return generateAuthenticationOptions({
    rpID: editor.id,
    challenge,
    timeout: CHALLENGE_MS,
    userVerification: "required",
  });
}

/** Signs in whoever's passkey this is, and gives the Set-Cookie. All that fails is one 401. */
export async function signInByPasskey(
  db: Db,
  editor: Editor,
  answer: Answer,
  cookie: string | null,
  now: Date = new Date(),
): Promise<string> {
  const { verifyAuthenticationResponse } = await library();
  await takeChallenge(db.kysely, answer.challenge, "sign_in", "", now);
  const refused = new Refused(401, "passkey_refused", "This passkey can't sign you in.");
  if (answer.framed) throw refused;
  const row = await db.kysely
    .selectFrom("passkeys")
    .select(["id", "person_id", "public_key", "counter"])
    .where("credential_id", "=", answer.id)
    .executeTakeFirst();
  if (row === undefined) throw refused;
  const { clientDataJSON, authenticatorData = "", signature = "", userHandle } = answer.parts;
  if (userHandle !== undefined && !handleIsOf(userHandle, row.person_id)) throw refused;
  let counter: number;
  try {
    const checked = await verifyAuthenticationResponse({
      response: {
        id: answer.id,
        rawId: answer.id,
        type: "public-key",
        response: { clientDataJSON, authenticatorData, signature },
        clientExtensionResults: {},
      },
      expectedChallenge: answer.challenge,
      expectedOrigin: editor.origin,
      expectedRPID: editor.id,
      requireUserVerification: true,
      credential: {
        id: answer.id,
        publicKey: new Uint8Array(Buffer.from(row.public_key, "base64url")),
        counter: row.counter,
      },
    });
    if (!checked.verified) throw refused;
    counter = checked.authenticationInfo.newCounter;
  } catch {
    throw refused;
  }
  return db.kysely.transaction().execute(async (tx) => {
    // Another sign-in may have moved the counter since it was read, and the passkey may be gone.
    // 0 and 0 is a passkey that does not count.
    const { rows } = await sql`
      update passkeys set counter = ${counter}, last_used_at = ${now.toISOString()}
      where id = ${row.id} and (counter < ${counter} or (counter = 0 and ${counter} = 0))
      returning id`.execute(tx);
    if (rows.length === 0) throw refused;
    // It looks at `held` and `removed_at` on this transaction.
    const set = await startSession(tx, row.person_id, cookie, now);
    if (set === undefined) throw refused;
    await writeSignInAudit(tx, row.person_id, "signed_in", row.id, now);
    return set;
  });
}
