// What every screen shares: where the person is, whether they are signed in, and what is said to a
// screen reader. Rules 5 to 7 of docs/tasks/15-editor-app.md.
import { flushSync } from "svelte";
import { screenAt } from "./addresses.ts";

// "/cms/" is what somebody types for /cms. Before the address is read below.
const path = location.pathname.replace(/\/+$/, "");
if (path !== location.pathname) history.replaceState(null, "", path + location.search);

export const app = $state({
  path: location.pathname,
  search: location.search,
  signedOut: false,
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

function show(): void {
  app.path = location.pathname;
  app.search = location.search;
  // Drawn at once, so that the browser can scroll back to where the person was.
  flushSync();
}

export function go(href: string): void {
  if (href !== location.pathname + location.search) history.pushState(null, "", href);
  show();
  scrollTo(0, 0);
  focusHeading();
}

/** Changes the query of this screen's address. Back leaves the screen, not one search. */
export function setSearch(search: string): void {
  history.replaceState(null, "", location.pathname + search);
  app.search = search;
}

/** Back and Forward. In the list the focus goes to the row of the page that was left. */
export function onpopstate(): void {
  const left = app.path;
  document.querySelector<HTMLElement>("[popover]:popover-open")?.hidePopover();
  show();
  const row = document.querySelector<HTMLElement>(`li a[href="${CSS.escape(left)}"]`);
  if (row === null) focusHeading();
  else row.focus({ preventScroll: true });
}

/** A plain click on a link to a screen of the app shows it with no new page. */
export function onclick(event: MouseEvent): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element).closest("a");
  if (link === null || link.target !== "" || link.origin !== location.origin) return;
  if (screenAt(link.pathname) === undefined) return;
  event.preventDefault();
  go(link.pathname + link.search);
}
