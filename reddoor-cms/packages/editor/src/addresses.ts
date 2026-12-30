// Every address of the app. The hook makes a row of the gate's table from each, and the app shows a
// screen for each, so the two cannot differ. Rule 4 of docs/tasks/15-editor-app.md.
export const addresses = ["/cms", "/cms/pages/:id", "/cms/help"] as const;

export type Screen = { name: "pages" } | { name: "page"; id: string } | { name: "help" };

/** The screen at a path, or undefined when the path is not the app's. */
export function screenAt(path: string): Screen | undefined {
  if (path === "/cms") return { name: "pages" };
  if (path === "/cms/help") return { name: "help" };
  // An id is what the gate takes for one.
  const id = /^\/cms\/pages\/([\w-]{1,64})$/.exec(path)?.[1];
  return id === undefined ? undefined : { name: "page", id };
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
