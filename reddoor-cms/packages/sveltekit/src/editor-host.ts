// Rule 10. Imports nothing: an edge function that Netlify bundles calls it.

// Rule 3: the path is base itself, or starts with base and a slash. The raw pathname is compared.
export function isUnder(path: string, base: string): boolean {
  return path === base || path.startsWith(`${base}/`);
}

const HELD_BACK = ["/cms", "/preview", "/_app", "/.netlify"];

// The address a request on the editor's host is sent to, or undefined to let it through.
export function editorHostRedirect(
  url: URL,
  editorOrigin: string,
  publicOrigin: string,
): string | undefined {
  if (url.host !== new URL(editorOrigin).host) return undefined;
  const path = url.pathname;
  if (HELD_BACK.some((base) => isUnder(path, base))) return undefined;
  return `${publicOrigin}${path}${url.search}`;
}
