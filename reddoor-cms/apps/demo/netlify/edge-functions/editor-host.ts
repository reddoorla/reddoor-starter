// Keeps the public pages off the editor's host (rule 23). Netlify serves a prerendered page before
// the site's own handle runs, so this runs first, on every request. The rule is a pure function
// with unit tests in packages/sveltekit; this file only reads the origins and answers.
// It runs on Deno, so it imports by path and with its extension.
import { editorHostRedirect } from "../../../../packages/sveltekit/src/editor-host.ts";

// No onError: if this fails, the request fails, and no public page appears on the editor's host.
export default async (request: Request): Promise<Response | undefined> => {
  const editorOrigin = Netlify.env.get("CMS_EDITOR_ORIGIN");
  const publicOrigin = Netlify.env.get("CMS_PUBLIC_ORIGIN");
  if (!editorOrigin || !publicOrigin) {
    throw new Error("CMS_EDITOR_ORIGIN and CMS_PUBLIC_ORIGIN must both be set.");
  }
  const location = editorHostRedirect(new URL(request.url), editorOrigin, publicOrigin);
  if (location === undefined) return undefined;
  return new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
};

export const config = { path: "/*" };
