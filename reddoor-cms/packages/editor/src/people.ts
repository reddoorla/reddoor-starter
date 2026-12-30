import type { ListedInvite, ListedPerson, Role } from "@reddoorla/cms-core";
import { when } from "./when.ts";

// What the People screens say, and whom somebody may touch. Rules 3, 4, 6 and 8 of
// docs/tasks/19-people-screen.md. The server decides: this only leaves out what it would refuse.

export interface Everybody {
  people: ListedPerson[];
  invites: ListedInvite[];
}

/** Lowest first. Each sentence is read of oneself under Account, and of others here. */
export const ROLES: readonly { role: Role; label: string; a: string; may: string }[] = [
  {
    ...{ role: "viewer", label: "Viewer", a: "a viewer" },
    may: "can see every page and its drafts.",
  },
  {
    ...{ role: "editor", label: "Editor", a: "an editor" },
    may: "can change pages. A publisher puts the changes on the site.",
  },
  {
    ...{ role: "publisher", label: "Publisher", a: "a publisher" },
    may: "can change pages, put the changes on the site, and let viewers and editors in.",
  },
  {
    ...{ role: "admin", label: "Admin", a: "an admin" },
    may: "can do everything, and say who else may sign in.",
  },
];
const at = (role: string | undefined) => ROLES.findIndex((one) => one.role === role);
/** A role that a later version adds is shown as it comes. */
export const roleWord = (role: string): string => ROLES[at(role)]?.label ?? role;
export const aRole = (role: string): string => ROLES[at(role)]?.a ?? role;
export const isLower = (to: string, from: string): boolean => at(to) < at(from);

/** The roles that somebody of this one may give, and whose people they may touch. */
export function mayGive(role: string | undefined): readonly Role[] {
  const all = ROLES.map((one) => one.role);
  if (role === "admin") return all;
  return role === "publisher" ? all.slice(0, 2) : [];
}

const LONG = 40;
/** What our sentences call somebody. The whole name is at the top of their screen. */
export function called({ name, email }: { name: string | null; email: string }): string {
  const letters = [...(name ?? email)];
  return letters.length > LONG ? `${letters.slice(0, LONG).join("")}…` : letters.join("");
}

/** Who made something, as the person at the screen reads it. A name that is one of our words is their address. */
export function maker(
  { by, name }: { by: string; name: string | null },
  me: string,
  people: ListedPerson[] = [],
): string {
  if (by === me) return "you";
  if (name !== null && /^(you|reddoor)$/i.test(name)) {
    return people.find((one) => one.id === by)?.email ?? `somebody called "${name}"`;
  }
  return name ?? (by.startsWith("system:") ? "Reddoor" : by);
}

/** What became of an invite's mail. */
export function mailOf({ mail, can_cancel }: ListedInvite): string {
  if (mail === null) {
    // Only where one may cancel is there a new one to make: where not, the sentence would be a lie.
    const lost = " If it's lost, make a new one: the old one stops working.";
    return `Its link was shown once, to whoever made it.${can_cancel ? lost : ""}`;
  }
  if (mail === "sending") return "The email is on its way.";
  return mail === "sent" ? "The email was sent." : "The email couldn't be sent.";
}

/** The unused sign-in link that an admin made for somebody. */
export function linkOf({ sign_in_link: link }: ListedPerson): string {
  if (link === null) return "";
  if (link.mail === "sending") return "A sign-in link is on its way.";
  if (link.mail === "failed") return "The email with a sign-in link couldn't be sent.";
  return `A sign-in link is out until ${when(link.expires_at)}.`;
}

const counted = (count: number, one: string, more: string) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : more}`;

export function howMany({ people, invites }: Everybody): string {
  const some = counted(people.length, "person", "people");
  return invites.length === 0
    ? some
    : `${some}, ${counted(invites.length, "invite", "invites")} waiting`;
}

/** Whether a mail is still on its way: then the lists are worth another look. */
export const isSending = ({ people, invites }: Everybody): boolean =>
  invites.some(({ mail }) => mail === "sending") ||
  people.some(({ sign_in_link: link }) => link?.mail === "sending");

/** Whether the mail that was sent to `email` just now failed: "on its way" is not true any more. */
export const hasFailed = (email: string, { people, invites }: Everybody): boolean =>
  invites.some((one) => one.email === email && one.mail === "failed") ||
  people.some((one) => one.email === email && one.sign_in_link?.mail === "failed");
export const failedWords = (email: string): string => `The email to ${email} couldn't be sent.`;

/** What is worth saying of a look that nobody asked for: each mail that arrived at its end. */
export function news(before: Everybody, now: Everybody): string {
  const mails = ({ people, invites }: Everybody) => [
    ...invites.map(({ id, email, mail }) => ({ id, email, mail })),
    ...people.map(({ id, email, sign_in_link: link }) => ({ id, email, mail: link?.mail })),
  ];
  const sending = new Set(
    mails(before)
      .filter(({ mail }) => mail === "sending")
      .map(({ id }) => id),
  );
  return mails(now)
    .filter(({ id, mail }) => sending.has(id) && (mail === "sent" || mail === "failed"))
    .map(({ email, mail }) =>
      mail === "sent" ? `The email to ${email} was sent.` : failedWords(email),
    )
    .join(" ");
}

/** Who came in by an invite of one of these, but the one who looks. */
export const cameBy = (ids: string[], people: ListedPerson[], me: string): ListedPerson[] =>
  people.filter(({ id, created }) => ids.includes(created.by) && id !== me);
