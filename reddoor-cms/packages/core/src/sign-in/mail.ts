// The mail adapter, and the words of the sign-in mail. Rules 8 to 13 of docs/tasks/11-mail.md.
import { normalEmail, normalName } from "./people.ts";

export interface MailMessage {
  /** One address. */
  to: string;
  subject: string;
  /** Plain text, and there is no HTML: a service that counts clicks rewrites HTML links. */
  text: string;
  /** The same for the same mail, so that a service that got it twice sends it once. */
  key: string;
}

export interface Mail {
  /** An address, or `Name <address>`. */
  from: string;
  /**
   * Rejects when the mail was not taken. `onError` is told that a mail failed and not why, as your
   * error may name the address: throw a `MailFailed` from @reddoorla/cms-core to say why.
   */
  send: (message: MailMessage) => Promise<unknown>;
}

/** Why a mail was not sent, in words of ours. No other error of an adapter is repeated. */
export class MailFailed extends Error {}

const BAD_KEY =
  "The Resend key holds a character that no key has, such as a space or a line break.";
const TIME_LIMIT = 10_000;

/** Mail through Resend, or undefined when there is no key: the site then has no mail. */
export function resend(key: string | undefined, from: string | undefined): Mail | undefined {
  const secret = key?.trim() ?? "";
  if (secret === "") return undefined;
  // `fetch` would refuse it at the first mail, with an error that repeats the key.
  if (!/^[!-~]+$/.test(secret)) throw new Error(BAD_KEY);
  const sender = from?.trim() ?? "";
  return {
    from: sender,
    send: async ({ to, subject, text, key: once }) => {
      let answer: Response;
      try {
        answer = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${secret}`,
            "Content-Type": "application/json",
            "Idempotency-Key": once,
            // Resend answers 403 without one.
            "User-Agent": "reddoor-cms",
          },
          body: JSON.stringify({ from: sender, to: [to], subject, text }),
          redirect: "manual",
          signal: AbortSignal.timeout(TIME_LIMIT),
        });
      } catch (error) {
        const late = error instanceof Error && error.name === "TimeoutError";
        throw new MailFailed(
          late ? "Resend took over 10 seconds." : "Resend could not be reached.",
        );
      }
      // What it says may repeat the address, so only the number is kept.
      answer.body?.cancel().catch(() => undefined);
      if (answer.status === 429) {
        throw new MailFailed("Resend refused a mail: 429. Its limit on mails is reached.");
      }
      if (!answer.ok) throw new MailFailed(`Resend refused a mail: ${answer.status}.`);
    },
  };
}

/** Whether mail can be from this: an address, or a plain name and an address in angle brackets. */
export function isSender(from: string): boolean {
  const [, name, inside] = /^([^<>()[\]",:;@\\]+) <([^<>]+)>$/.exec(from) ?? [];
  if (name !== undefined && normalName(name) !== name) return false;
  const address = inside ?? from;
  return normalEmail(address) === address.toLowerCase();
}

/** The mail that signs somebody in. Nothing in it is from a request but the link's fragment. */
export function signInMail(site: string, link: string, code: string) {
  return {
    subject: `Sign in to ${site}`,
    text: `Open this link to sign in to the editor of ${site}. It shows a button to press.

${link}

Or type this code where you asked for this mail:

${code}

Each works for 10 minutes, and using one uses up both.

If you did not ask for this mail, ignore it. It signs nobody in unless you give them the link or the code. Nobody from Reddoor will ever ask you for the code or the link.
`,
  };
}
