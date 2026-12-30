// For tests alone: a mail adapter that sends nothing and keeps what it was given.
import type { Mail, MailMessage } from "./mail.ts";

export function capturedMail(): Mail & { sent: MailMessage[] } {
  const sent: MailMessage[] = [];
  return {
    from: "Reddoor CMS <cms@example.com>",
    sent,
    send: async (message) => {
      sent.push(message);
    },
  };
}

/** The token, the page it goes on to and the code of a sign-in mail, as a person finds them. */
export function readMail({ text }: MailMessage) {
  const address = new URL(/^https?:\S+$/m.exec(text)?.[0] ?? "");
  const fragment = new URLSearchParams(address.hash.slice(1));
  const code = /^[\dA-Z]{4}-[\dA-Z]{4}$/m.exec(text)?.[0] ?? "";
  return { address, token: fragment.get("token") ?? "", to: fragment.get("to"), code };
}
