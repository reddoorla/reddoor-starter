// What the app knows of the people, and every write to them. Rules 5, 7, 12 and 19 of
// docs/tasks/19-people-screen.md. session.svelte.ts empties it, so nothing here may import that.
import type { ListedInvite, ListedPerson } from "@reddoorla/cms-core";
import { ask, send, type Answer } from "./api.ts";
import { focusHeading } from "./app.svelte.ts";
import type { Everybody } from "./people.ts";

export interface Known {
  id: string;
  name: string;
}
/** What a link is made of: `link` only where the site has no mail. */
export interface Made {
  id: string;
  expires_at: string;
  link?: string;
}

// The lists as they were seen last, so that Back shows them at once. They are read again all the same.
let last: Everybody | undefined;
// The paths of the deletes that got no answer. A 404 to the next try of one may be our own first try.
let unsure = new Set<string>();

/**
 * Whose invites are to be looked at: whoever was removed, or had their passkeys taken away, since
 * the person came to People. Rule 12. Whoever adds to one takes it at the press: it is another list by
 * the time the answer comes, when the person has left or is somebody else.
 */
export const after = $state({ removed: [] as Known[], lost: [] as Known[] });

/** For when a session ends, and for whoever comes next. */
export function forgetPeople(): void {
  last = undefined;
  unsure = new Set();
  leavePeople();
}
/** Puts one person in a list of `after`, once: seen gone at a look and at the press, it is one removal. */
export function leftOut(list: Known[], one: Known): void {
  if (!list.some(({ id }) => id === one.id)) list.push(one);
}
export function leavePeople(): void {
  after.removed = [];
  after.lost = [];
}
/** The lists as the last screen of People had them. */
export const lastSeen = (): Everybody | undefined => last;
/** For a screen that is still here alone: an answer that comes later may be another person's. */
export function keep(lists: Everybody): void {
  last = lists;
}
/** Moves the focus to the button with these words, else to the heading: what was pressed may be gone. */
export function focusButton(label: string): void {
  const one = [...document.querySelectorAll<HTMLElement>("main button")].find(
    (button) => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === label,
  );
  if (one) one.focus();
  else focusHeading();
}
/** By the browser's own address: while a screen is taken down, `app.path` still reads as it was. */
export const inPeople = (): boolean => /^\/cms\/people(?:$|\/)/.test(location.pathname);

export async function read(signal: AbortSignal, quiet = false): Promise<Answer<Everybody>> {
  const [people, invites] = await Promise.all([
    ask<{ users: ListedPerson[] }>("users", signal, quiet),
    ask<{ invites: ListedInvite[] }>("invites", signal, quiet),
  ]);
  if (people.kind !== "ok") return people;
  if (invites.kind !== "ok") return invites;
  return { kind: "ok", value: { people: people.value.users, invites: invites.value.invites } };
}

/** Everybody as they are now. After a write that got no answer, and before one that must not be blind. */
export const readNow = (): Promise<Answer<Everybody>> => read(AbortSignal.timeout(10_000));

/** For a write whose answer was lost: said once, here and under Account. Rule 19. */
export const UNSURE = "We don't know if that went through. Check your connection, then try again.";

/**
 * Sends a write. When no answer came, or a 404 came to a delete that had none, the lists are asked
 * whether it was done: `seen` finds what it would have made. A 404 that the lists do not explain is
 * somebody else's change, and is returned as it is. Rule 19.
 */
export async function write<T>(
  method: "POST" | "PATCH" | "DELETE",
  path: string,
  body: unknown,
  seen: (now: Everybody) => T | undefined,
): Promise<Answer<T | undefined>> {
  // Taken at the press: another person's are other ones, by the time the answer comes.
  const tries = unsure;
  const answer = await send<T>(method, path, body);
  if (answer.kind === "ok") {
    last = undefined;
    tries.delete(path);
    return answer;
  }
  // A 404 to a path that had no answer before may be our own first try, done.
  const again = answer.kind === "refused" && answer.code === "not_found" && tries.has(path);
  // The server's own words come with a code, and then it did nothing.
  if (answer.kind === "refused" && !again) return answer;
  if (answer.kind === "failed" && answer.code !== undefined) return answer;
  const now = await readNow();
  if (now.kind === "signedOut") return now;
  const value = now.kind === "ok" ? seen(now.value) : undefined;
  if (value !== undefined) {
    last = undefined;
    tries.delete(path);
    return { kind: "ok", value };
  }
  if (again && now.kind === "ok") {
    tries.delete(path);
    return answer;
  }
  if (method === "DELETE") tries.add(path);
  return { kind: "failed", message: UNSURE };
}

/**
 * An act on an invite seen a while ago: it is sent only while the invite is still there, found by its
 * id. An invite made again has a new id, and an invite's role does not change, so no role is asked for:
 * the id is enough. Gone is somebody else's change. Rules 5 and 17. A press may take it over, as
 * `refused` does.
 */
export async function lookFirst(find: (now: Everybody) => unknown): Promise<Answer<undefined>> {
  const now = await readNow();
  if (now.kind !== "ok") return now;
  if (find(now.value) === undefined) return { kind: "refused", code: "not_found", message: "" };
  return { kind: "ok", value: undefined };
}
