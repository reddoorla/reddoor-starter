import type { Cms } from "@reddoorla/cms-sveltekit";
import { cms } from "./lib/server/cms";

// Rule 15. Everything under /cms and /preview is the CMS's; the rest is the site's. Netlify puts
// the noindex header of netlify.toml on static files only, and a picture has no meta tag, so what
// passes through here gets the header too: this is a client's content on a second address.
export const handle: Cms["handle"] = async (input) => {
  const answer = await cms.handle(input);
  const marked = new Response(answer.body, answer);
  marked.headers.set("X-Robots-Tag", "noindex");
  return marked;
};
