// The working copies the app holds, and how they reach the API. Rules 7 to 9 of
// docs/tasks/24-working-copy.md. Imports no `session`, which calls `signedIn` here.
import type { DocumentDetail, Schema } from "@reddoorla/cms-core";
import { untrack } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { send, type Answer } from "./api.ts";
import { app, redraw, type Me } from "./app.svelte.ts";
import { Copy, type Saving, type Wire } from "./copy.ts";
import { readPage, readSchema, type Opened } from "./pages.ts";

/** By page: each copy that is not saved yet, its page open or left, and the open one with a notice. */
export const copies = new SvelteMap<string, Copy>();
/** The pages where somebody else's typing was given up, until the words are closed. */
export const given = $state<{ up: string[] }>({ up: [] });

export interface Editing extends Opened {
  schema: Schema;
  /** None for a page with nothing to change: neither live nor with a draft. */
  copy: Copy | undefined;
}

// The copy of the page on the screen.
let held: Copy | undefined;

const wire = (who: Wire["who"]): Wire => ({
  put: (id, body, person) =>
    send<DocumentDetail>(
      "PUT",
      `documents/${id}/draft`,
      body,
      undefined,
      false,
      person,
    ) as Promise<Saving>,
  me: () => app.me?.person.id,
  who,
});

function tell(copy: Copy): void {
  if (copy.unsaved || (copy.notice !== undefined && copy === held)) copies.set(copy.id, copy);
  else if (copies.get(copy.id) === copy) copies.delete(copy.id);
  // "Try now" goes with its line, and may have the focus.
  void redraw();
}

/** What is not saved yet is the page, not what the server would give. Else the page is read. */
export async function openPage(
  id: string,
  signal: AbortSignal,
  who: () => Promise<Answer<Me>>,
): Promise<Answer<Editing>> {
  const copy = untrack(() => copies.get(id));
  if (copy !== undefined && untrack(() => copy.unsaved)) {
    // Only whoever it is typed by may have it. Nobody known: asked first, and its answer settles it.
    if (untrack(() => app.me?.person.id !== copy.owner)) {
      const answer = await who();
      if (answer.kind !== "ok") return answer;
    }
    // Asked, it may have been given up: then what the server says is read.
    if (untrack(() => copy.unsaved)) {
      const models = await readSchema(signal);
      if (models.kind !== "ok") return models;
      return { kind: "ok", value: { document: copy.document, schema: models.value, copy } };
    }
  }
  const answer = await readPage(id, signal);
  if (answer.kind !== "ok") return answer;
  const { document } = answer.value;
  return {
    kind: "ok",
    value: { ...answer.value, copy: Copy.of(document, wire(who), tell) },
  };
}

/**
 * The page is on the screen, until what comes back is called. What is unsaved then goes at once, and
 * goes on trying.
 */
export function hold(copy: Copy): () => void {
  held = copy;
  return () => {
    if (held === copy) held = undefined;
    copy.now();
    if (!copy.unsaved && copies.get(copy.id) === copy) copies.delete(copy.id);
  };
}

/** For a tab that is hidden, which a phone may end without a word. */
export function saveAll(): void {
  for (const copy of copies.values()) copy.now();
}

/** The session ended, whoever found it out. */
export function signedOut(): void {
  for (const copy of copies.values()) copy.signedOut();
}

export function signedIn(person: string): void {
  for (const copy of [...copies.values()]) {
    // A copy that was saved, and only showed a notice, is dropped in silence. Rule 8.
    const unsaved = copy.unsaved;
    if (copy.signedIn(person) && unsaved) given.up.push(copy.document.title);
  }
}

/** The browser asks before it closes or reloads a tab with something unsaved. */
export function onbeforeunload(event: BeforeUnloadEvent): void {
  if (![...copies.values()].some((copy) => copy.unsaved)) return;
  saveAll();
  event.preventDefault();
}
