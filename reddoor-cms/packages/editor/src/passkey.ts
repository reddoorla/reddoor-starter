// The browser's half of a passkey. Rules 10 and 11 of docs/tasks/18-sign-in-screens.md.
import { send, type Answer } from "./api.ts";

export const canPasskey = "PublicKeyCredential" in window && "credentials" in navigator;

const HAS_ONE = "This device has a passkey already. Sign in with it.";
const NOT_SAVED = "Nothing was saved. Try again when you're ready.";
const NOT_IN = "You're not signed in yet. Try again when you're ready.";
const CANT = "This browser couldn't use a passkey. Try another one, such as Safari or Chrome.";
const NOT_THIS_ONE =
  "That passkey can't sign you in. If your device shows two, try the other one, or ask your site's admin for a new link.";
/** For a prompt whose options name another address than the one signed in here. Rule 10. */
export const SOMEBODY =
  "Somebody else is signed in here now. Look whose account this is, then try again.";

/** Whether a device's prompt is open. The live region says nothing about the wait while it is. */
export const prompting = { open: false };

// The server forgets a prompt after 5 minutes. This leaves the person half a minute to answer.
const KEPT = 4.5 * 60_000;

type Json = Record<string, unknown>;
interface Named {
  id: string;
}

// Our own, where newer browsers have parse…FromJSON and toJSON: an iPhone with iOS 16 or 17 has
// passkeys and neither of those.
const bytes = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (one) => one.charCodeAt(0));
const base64url = (buffer: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const named = (list: Named[] = []) => list.map((one) => ({ ...one, id: bytes(one.id) }));

async function prompt(how: "create" | "get", options: Json): Promise<Json> {
  const { challenge, user, excludeCredentials, allowCredentials } = options as {
    challenge: string;
    user: Named;
    excludeCredentials?: Named[];
    allowCredentials?: Named[];
  };
  const publicKey = {
    ...options,
    challenge: bytes(challenge),
    ...(how === "create"
      ? {
          user: { ...user, id: bytes(user.id) },
          excludeCredentials: named(excludeCredentials),
        }
      : { allowCredentials: named(allowCredentials) }),
  };
  prompting.open = true;
  let credential: PublicKeyCredential;
  try {
    credential = (await navigator.credentials[how]({
      publicKey,
    } as unknown as CredentialCreationOptions)) as PublicKeyCredential;
  } finally {
    prompting.open = false;
  }
  const { response } = credential;
  const parts: Json = {};
  for (const name of [
    "clientDataJSON",
    "attestationObject",
    "authenticatorData",
    "signature",
    "userHandle",
  ]) {
    const part = (response as unknown as Record<string, unknown>)[name];
    if (part instanceof ArrayBuffer) parts[name] = base64url(part);
  }
  if ("getTransports" in response) {
    parts.transports = (response as AuthenticatorAttestationResponse).getTransports();
  }
  return { id: credential.id, rawId: credential.id, type: credential.type, response: parts };
}

/** Both steps of one button, and what a second press can use again of the first. */
export class Ceremony {
  // For the same question alone: setup's options hold the address that was typed.
  #options: { key: string; value: Json; until: number } | undefined;
  #made: { key: string; answer: Json; until: number } | undefined;
  readonly #how: "create" | "get";

  constructor(how: "create" | "get") {
    this.#how = how;
  }

  /**
   * `same` says whether the options are for the address that is signed in now; when they are not,
   * nothing is prompted, and the options go.
   */
  async run(
    first: string,
    last: string,
    body: Json = {},
    same?: (options: Json) => boolean,
  ): Promise<Answer<unknown>> {
    const key = JSON.stringify(body);
    const fresh = (kept: { key: string; until: number } | undefined) =>
      kept !== undefined && kept.key === key && kept.until > Date.now();
    // A passkey the device made and the server never heard of is sent again. Another prompt would
    // leave this one on the device, dead.
    let answer = fresh(this.#made) ? this.#made?.answer : undefined;
    if (answer === undefined) {
      if (!fresh(this.#options)) {
        const asked = await send<{ options: Json }>("POST", first, body);
        if (asked.kind !== "ok") return asked;
        this.#options = { key, value: asked.value.options, until: Date.now() + KEPT };
      }
      // Fetched or kept, the options are checked before any prompt.
      if (same !== undefined && !same(this.#options?.value ?? {})) {
        this.#options = undefined;
        return { kind: "refused", code: "someone_else", message: SOMEBODY };
      }
      try {
        // With options that were kept nothing is waited for, so the press still counts for Safari.
        answer = await prompt(this.#how, this.#options?.value ?? {});
      } catch (error) {
        // A passkey the device already has: the options that named it are no use again.
        if (error instanceof Error && error.name === "InvalidStateError") this.#options = undefined;
        return this.#stopped(error);
      }
      this.#options = undefined;
    }
    const done = await send("POST", last, { ...body, answer });
    // Kept only for an add: a sign-in whose answer was lost prompts again, and gets in.
    const kept =
      this.#how === "create" &&
      (done.kind === "failed" || (done.kind === "refused" && done.code === "sign_in_again"));
    this.#made = kept ? { key, answer, until: Date.now() + KEPT } : undefined;
    if (this.#how === "get" && done.kind === "refused" && done.code === "passkey_refused") {
      return { ...done, message: NOT_THIS_ONE };
    }
    return done;
  }

  #stopped(error: unknown): Answer<never> {
    const name = error instanceof Error ? error.name : "";
    if (name === "InvalidStateError") {
      return { kind: "refused", code: "has_passkey", message: HAS_ONE };
    }
    const cancelled = name === "NotAllowedError" || name === "AbortError";
    const again = this.#how === "create" ? NOT_SAVED : NOT_IN;
    return { kind: "refused", message: cancelled ? again : CANT };
  }
}
