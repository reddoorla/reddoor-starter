// Every address of the app. The hook makes a row of the gate's table from each, and the app shows a
// screen for each, so the two cannot differ. Rule 4 of docs/tasks/15-editor-app.md.

/** Where somebody who signs in can land. The server and the page both read `to` against this list. */
export const landings = [
  ...["/cms", "/cms/pages/:id", "/cms/help", "/cms/account"],
  ...["/cms/people", "/cms/people/:id"],
] as const;
export const addresses = [...landings, "/cms/sign-in", "/cms/invite", "/cms/setup"] as const;

export type Screen =
  | { name: "pages" | "help" | "account" | "people" | "signIn" | "invite" | "setup" }
  | { name: "page" | "person"; id: string };

const PLAIN: Record<string, Screen> = {
  "/cms": { name: "pages" },
  "/cms/help": { name: "help" },
  "/cms/account": { name: "account" },
  "/cms/people": { name: "people" },
  "/cms/sign-in": { name: "signIn" },
  "/cms/invite": { name: "invite" },
  "/cms/setup": { name: "setup" },
};

/** The screen at a path, or undefined when the path is not the app's. */
export function screenAt(path: string): Screen | undefined {
  if (Object.hasOwn(PLAIN, path)) return PLAIN[path];
  // An id is what the gate takes for one.
  const [, list, id] = /^\/cms\/(pages|people)\/([\w-]{1,64})$/.exec(path) ?? [];
  if (id === undefined) return undefined;
  return { name: list === "pages" ? "page" : "person", id };
}

/** Whether the screen at `path` shows what only somebody signed in may see. */
export const needsSignIn = (path: string): boolean =>
  ["pages", "page", "account", "people", "person"].includes(screenAt(path)?.name ?? "");

/** `path`, if it is one of `landings`. Rule 7 of docs/tasks/18-sign-in-screens.md. */
export function landingAt(path: string | null | undefined): string | undefined {
  if (path === null || path === undefined) return undefined;
  const name = screenAt(path)?.name;
  if (name === undefined) return undefined;
  return landings.some((one) => screenAt(one.replace(":id", "a"))?.name === name)
    ? path
    : undefined;
}

/**
 * Where the preview shows what is at `url`, an address of the site. Only its path and query are used,
 * so that a whole address, or one like "//host/x", stays on this origin. Rule 4 of
 * docs/tasks/17-page-in-frame.md.
 */
export function previewAt(url: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const { protocol, pathname, search } = new URL(url, "http://site");
    if (!/^https?:$/.test(protocol)) return undefined;
    return `/preview${pathname === "/" ? "" : pathname}${search}`;
  } catch {
    return undefined;
  }
}
