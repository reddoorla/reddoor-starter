// The mail adapter, and the words of the sign-in mail. Rules 8 to 13 of docs/tasks/11-mail.md.
import type { Role } from "../db/schema.ts";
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

/** Sends one, and says whether it was taken. A failure is reported here, without the address. */
export async function sendMail(
  mail: Mail,
  message: MailMessage,
  report: (error: unknown) => void,
): Promise<boolean> {
  try {
    await mail.send(message);
    return true;
  } catch (error) {
    // An adapter's own error may name the address.
    report(error instanceof MailFailed ? error : new Error("The mail adapter failed to send."));
    return false;
  }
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

const MAY: Record<Role, string> = {
  viewer: "a viewer: you can see pages before they are published, and comment on them",
  editor: "an editor: you can change pages, and ask for them to be published",
  publisher: "a publisher: you can change pages and publish them",
  admin: "an admin: you can do everything, and decide who else may",
};
const HANDED = `It works for seven days, and once. Whoever has it can use it, so do not pass it on. Nobody from Reddoor will ever ask you for it.`;

/**
 * The mail of an invite. `by` is the address of who sent it, as we have it, and never their name:
 * a name is anything somebody typed. Rule 22 of docs/tasks/12-people.md.
 */
export function inviteMail(site: string, by: string, role: Role, link: string) {
  return {
    subject: `Your invite to the editor of ${site}`,
    text: `${by} invites you to the editor of ${site}, as ${MAY[role]}.

Open this link to make your account. It shows a button to press.

${link}

${HANDED}

If you did not expect this mail, ignore it.
`,
  };
}

/** The mail of a sign-in link that an admin made for somebody who has an account. */
export function newLinkMail(site: string, by: string, link: string) {
  return {
    subject: `A new link to sign in to ${site}`,
    text: `${by} made you a new link to sign in to the editor of ${site}. It saves a new passkey on the device you open it on.

${link}

${HANDED}

If you did not expect this mail, do not open the link, and tell your site's admin.
`,
  };
}
