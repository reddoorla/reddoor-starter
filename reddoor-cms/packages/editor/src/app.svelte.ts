// What every screen shares: where the person is, whether they are signed in, and what is said to a
// screen reader. Rules 5 to 7 of docs/tasks/15-editor-app.md.
import { flushSync, tick } from "svelte";
import { landingAt, screenAt } from "./addresses.ts";

/** Who is signed in, and until when, as `GET /me` says it. */
export interface Me {
  person: { id: string; name: string | null; email: string; role: string };
  session: { ends_at: string; can_stay: boolean };
}

/** What a link brought, for the page at `path`. It is kept here and nowhere else. */
export interface Link {
  path: string;
  token: string;
  to: string | undefined;
}

// "/cms/" is what somebody types for /cms. Before the address is read below.
const path = location.pathname.replace(/\/+$/, "");
// The fragment stays: it may be a link's token, which is taken out below.
if (path !== location.pathname) {
  history.replaceState(null, "", path + location.search + location.hash);
}

/**
 * Takes a link's token out of the address bar, before anything is asked. The entry of history keeps
 * that there was one, so that a reload can say so. Rule 2 of docs/tasks/18-sign-in-screens.md.
 */
function takeLink(): Link | undefined {
  if (location.hash === "") return undefined;
  const given = new URLSearchParams(location.hash.slice(1));
  const token = given.get("token");
  const { pathname, search } = location;
  history.replaceState(token === null ? null : { link: true }, "", pathname + search);
  if (token === null) return undefined;
  return { path: pathname, token, to: landingAt(given.get("to")) };
}

export const app = $state({
  link: takeLink(),
  path: location.pathname,
  search: location.search,
  /** Undefined until it is known, and while nobody is. */
  me: undefined as Me | undefined,
  /** Goes up when somebody else is signed in, so that no screen of the one before stays. */
  people: 0,
  signedOut: false,
  /** Said at the top of the screen when somebody else is signed in here: until the address changes. */
  changed: undefined as string | undefined,
  /** When the session ends, by the device's own clock, once that is two minutes away. */
  ending: undefined as Date | undefined,
  /** Where they were when they pressed "Sign in" in the menu. */
  wanted: undefined as string | undefined,
  said: "",
});

/** Says it through the one live region. The same words twice are said twice. */
export function say(text: string): void {
  app.said = app.said === text ? `${text}\u00a0` : text;
}

/** For when what had the focus is gone. */
export function focusHeading(): void {
  document.querySelector("h1")?.focus();
}

/**
 * Draws a change that was just made. A new answer takes the focus with what it replaces, and from a
 * row it only moves. The row takes it again, where the person is; for what is gone the heading does.
 */
export async function redraw(): Promise<void> {
  const had = document.activeElement as HTMLElement;
  await tick();
  if (had === document.body || document.activeElement !== document.body) return;
  if (had.isConnected) had.focus({ preventScroll: true });
  else focusHeading();
}

function show(): void {
  // A change of person is said at the top of the screen until the address changes: going to another
  // screen takes the sentence away.
  app.changed = undefined;
  app.path = location.pathname;
  app.search = location.search;
  // Drawn at once, so that the browser can scroll back to where the person was.
  flushSync();
}

export function go(href: string): void {
  if (href === "/cms/sign-in") app.wanted = landingAt(location.pathname);
  if (href !== location.pathname + location.search) history.pushState(null, "", href);
  arrive();
}

function arrive(): void {
  show();
  scrollTo(0, 0);
  focusHeading();
}

/** Leaves a page that is done with, such as a used link's: Back does not come to it again. */
export function land(href: string): void {
  app.link = app.wanted = undefined;
  history.replaceState(null, "", href);
  arrive();
}

/** Changes the query of this screen's address. Back leaves the screen, not one search. */
export function setSearch(search: string): void {
  history.replaceState(null, "", location.pathname + search);
  app.search = search;
}

export function closeMenu(): void {
  document.querySelector<HTMLElement>("[popover]:popover-open")?.hidePopover();
}

/** Back and Forward. In the list the focus goes to the row of the page that was left. */
export function onpopstate(): void {
  const left = app.path;
  // A link opened in a tab that is at its page already only changes the fragment.
  app.link = takeLink() ?? app.link;
  closeMenu();
  show();
  const row = document.querySelector<HTMLElement>(`li a[href="${left}"]`);
  if (row === null) focusHeading();
  else row.focus({ preventScroll: true });
}

/** A plain click on a link to a screen of the app shows it with no new page. */
export function onclick(event: MouseEvent): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element).closest("a");
  if (link === null || link.origin !== location.origin) return;
  if (screenAt(link.pathname) === undefined) return;
  event.preventDefault();
  go(link.pathname);
}
