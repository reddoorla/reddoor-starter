import type { Handle } from "@sveltejs/kit/hooks";
import {
  createClient,
  createMediaHandler,
  type CmsDocument,
  type ContentClient,
  type Db,
  type LinkResolver,
  type Locale,
  type OriginalsStore,
  type Route,
  type Schema,
} from "@reddoorla/cms-core";
import { isUnder } from "./editor-host.ts";

export interface CmsOptions {
  db: Db;
  schema: Schema;
  originals: OriginalsStore;
  variants?: OriginalsStore;
  imageKey: string;
  publicOrigin: string;
  editorOrigin: string;
  routes?: readonly Route[];
  linkResolver?: LinkResolver;
  locales?: readonly Locale[];
  onError?: (error: unknown) => void;
}

export interface Cms {
  handle: Handle;
  createClient<TDocuments extends CmsDocument = CmsDocument>(): ContentClient<TDocuments>;
}

const EDITOR_MESSAGE =
  "editorOrigin must be an https origin with nothing after the host, such as https://example.netlify.app.";
const SAME_HOST = "editorOrigin and publicOrigin must be on different hosts.";
const HEALTH = "/cms/api/v1/health";
const NETLIFY_VARY = "query=rect|fp-x|fp-y|sig|width|height|w|h|q|dpr|fit|auto|fm,header=Accept";
const NOT_FOUND_BODY = JSON.stringify({
  error: { code: "not_found", message: "There is nothing at this address." },
});
const METHOD_BODY = JSON.stringify({
  error: { code: "method_not_allowed", message: "Only GET and HEAD are answered here." },
});

// Rule 8: the headers of the health and not-found answers.
function plainHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex",
    ...extra,
  };
}

// Rule 9: an onError that throws, or returns a rejecting promise, is ignored.
function reporter(onError: ((error: unknown) => void) | undefined): (error: unknown) => void {
  return (error) => {
    try {
      const returned: unknown = onError?.(error);
      Promise.resolve(returned).catch(() => undefined);
    } catch {
      // ignored
    }
  };
}

// Rule 6: true when any parser reads the query as the media handler does. Each pair is a lower-case
// name, one "=" and a value of letters, digits and "_ . , -" (a comma may be encoded, as Prismic's
// helpers write it), and no name comes twice. For any other query the edge cache might keep one
// picture, or a redirect, under another's address.
const PLAIN_PAIR = /^[a-z\d_-]+=(?:[\w.,-]|%2[Cc])+$/;
function plainQuery(search: string): boolean {
  if (search === "") return true;
  const pairs = search.slice(1).split("&");
  const names = new Set(pairs.map((pair) => pair.split("=", 1)[0]));
  return names.size === pairs.length && pairs.every((pair) => PLAIN_PAIR.test(pair));
}

// Rule 6: a media answer of 200 or 302 gains the cache key, on a new Response around the same body.
function withNetlifyVary(response: Response, search: string): Response {
  if (response.status !== 200 && response.status !== 302) return response;
  const keyed = new Response(response.body, response);
  if (plainQuery(search)) keyed.headers.set("Netlify-Vary", NETLIFY_VARY);
  else keyed.headers.set("Cache-Control", "no-store");
  return keyed;
}

export function createCms(options: CmsOptions): Cms {
  const { db, schema, imageKey, publicOrigin, editorOrigin } = options;
  const report = reporter(options.onError);
  const media = createMediaHandler(options);
  const client = createClient(options);

  // Rule 1: task 05's origin check (its rule 9) is private to packages/core, so the editor's
  // origin goes through createClient. The other options have just passed, so only it can fail.
  try {
    createClient({ db, schema, imageKey, publicOrigin: editorOrigin });
  } catch (cause) {
    throw new Error(EDITOR_MESSAGE, { cause });
  }
  const publicHost = new URL(publicOrigin).host;
  const editorHost = new URL(editorOrigin).host;
  if (editorHost === publicHost) throw new Error(SAME_HOST);

  // Rule 5: one row of documents is read; the answer says only whether that worked.
  async function health(method: string): Promise<Response> {
    if (method !== "GET" && method !== "HEAD") {
      return new Response(METHOD_BODY, {
        status: 405,
        headers: plainHeaders({ Allow: "GET, HEAD" }),
      });
    }
    let database = true;
    try {
      await db.kysely.selectFrom("documents").select("id").limit(1).execute();
    } catch (error) {
      database = false;
      report(error);
    }
    return new Response(method === "HEAD" ? null : JSON.stringify({ database }), {
      status: database ? 200 : 503,
      headers: plainHeaders(),
    });
  }

  // Rule 7.
  function notFound(method: string): Response {
    return new Response(method === "HEAD" ? null : NOT_FOUND_BODY, {
      status: 404,
      headers: plainHeaders(),
    });
  }

  // Rule 4, in this order.
  const handle: Handle = async ({ event, resolve }) => {
    const { url, request } = event;
    const onEditor = url.host === editorHost;
    const onMediaHost = onEditor || url.host === publicHost;
    const path = url.pathname;
    if (isUnder(path, "/cms/media")) {
      return onMediaHost
        ? withNetlifyVary(await media(request), url.search)
        : notFound(request.method);
    }
    if (path === HEALTH && onEditor) return health(request.method);
    if (isUnder(path, "/cms") || isUnder(path, "/preview")) return notFound(request.method);
    return resolve(event);
  };

  return {
    handle,
    createClient<TDocuments extends CmsDocument = CmsDocument>(): ContentClient<TDocuments> {
      return client as unknown as ContentClient<TDocuments>;
    },
  };
}
