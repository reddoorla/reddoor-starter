import { error } from "@sveltejs/kit";
import { NotFoundError, ParsingError, RepositoryNotFoundError } from "@prismicio/client";

import type { PageDocument } from "../../prismicio-types";
import { withDocumentLinks } from "$lib/cms-href";
import { pageMeta } from "$lib/page-meta";
import { linkResolver } from "$lib/prismicio";

/** The minimal client surface the loader needs — method syntax keeps the real
 *  `createClient()` return type assignable, and lets tests pass a stub. */
export type PageClient = {
  getByUID(type: "page", uid: string): Promise<PageDocument>;
};

/** Load one `page` document and the layout's head payload for it, with its
 *  document links resolved (see withDocumentLinks).
 *
 *  Only a genuine miss (Prismic's NotFoundError: no document with that uid)
 *  becomes a 404. Everything else — an outage, a bad access token, a wrong
 *  repository name, a malformed response — is rethrown so it surfaces as a
 *  5xx at runtime and fails a prerender loudly instead of baking a false
 *  "Page not found" into the build.
 *
 *  One more miss: a repository that has never published a `page` document.
 *  Prismic's Content API only knows a type's fields once a document of that
 *  type is published, so until then `getByUID("page", …)` fails with a
 *  ParsingError "unexpected field 'my.page.uid'", even though the model has
 *  a uid. (It says the same when the type was never pushed at all.) No
 *  document can match, so that is a 404 too. The match is on that
 *  exact field, so any other malformed query stays loud. (Found on
 *  reddoorla/the-pointe-burbank, which has no `page` documents, 2026-12-15.)
 *
 *  A uid holding a backslash or a control character is a 404 before any
 *  query: no Prismic uid can hold one, and @prismicio/client does not escape
 *  `\` when it builds the query, so `/foo%5C` (uid `foo\`) would otherwise
 *  throw a ParsingError and answer 500. (Ported from
 *  reddoorla/reddoor-starter-blux#75, 2026-12-16.)
 *
 *  (The route loaders answer 404 themselves on the placeholder repo before
 *  calling this, so an unconfigured clone still builds.) */
export async function loadPage(client: PageClient, uid: string) {
  if (/[\\\p{Cc}]/u.test(uid)) error(404, "Page not found");
  try {
    const page = withDocumentLinks(await client.getByUID("page", uid), linkResolver);
    return { page, ...pageMeta(page) };
  } catch (err) {
    // RepositoryNotFoundError extends NotFoundError but means "wrong repository
    // name", not "no such page" — that must stay loud.
    if (err instanceof NotFoundError && !(err instanceof RepositoryNotFoundError)) {
      error(404, "Page not found");
    }
    if (err instanceof ParsingError && err.message.includes("unexpected field 'my.page.uid'")) {
      error(404, "Page not found");
    }
    throw err;
  }
}
