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
const PUBLIC_MESSAGE_START = "publicOrigin must be";
const HEALTH = "/cms/api/v1/health";
const NETLIFY_VARY = "query=rect|fp-x|fp-y|sig|width|height|w|h|q|dpr|fit|auto|fm,header=Accept";
const NOT_FOUND_BODY = JSON.stringify({
  error: { code: "not_found", message: "There is nothing at this address." },
});
const METHOD_BODY = JSON.stringify({
  error: { code: "method_not_allowed", message: "Only GET and HEAD are answered here." },
});

// Rule 8: the headers of the health and not-found answers.
function plainHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex",
    ...extra,
  });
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

// Rule 6: each media answer of 200 or 302 gains the cache key, on a new Response around the same body.
async function withNetlifyVary(response: Response): Promise<Response> {
  if (response.status !== 200 && response.status !== 302) return response;
  const headers = new Headers(response.headers);
  headers.set("Netlify-Vary", NETLIFY_VARY);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function createCms(options: CmsOptions): Cms {
  const {
    db,
    schema,
    originals,
    variants,
    imageKey,
    publicOrigin,
    editorOrigin,
    routes,
    linkResolver,
    locales,
    onError,
  } = options;
  const report = reporter(onError);

  const media = createMediaHandler({
    db,
    imageKey,
    originals,
    ...(variants !== undefined ? { variants } : {}),
    ...(onError !== undefined ? { onError } : {}),
  });

  const clientOptions = {
    db,
    schema,
    publicOrigin,
    imageKey,
    ...(routes !== undefined ? { routes } : {}),
    ...(linkResolver !== undefined ? { linkResolver } : {}),
    ...(locales !== undefined ? { locales } : {}),
  };
  const client = createClient(clientOptions);

  // Rule 1: task 05's origin check (its rule 9) is private to packages/core, so the editor's
  // origin goes through createClient, which runs it. Its own message is replaced by this one.
  try {
    createClient({ ...clientOptions, publicOrigin: editorOrigin });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(PUBLIC_MESSAGE_START)) {
      throw new Error(EDITOR_MESSAGE, { cause: error });
    }
    throw error;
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
    const body = JSON.stringify({ database });
    return new Response(method === "HEAD" ? null : body, {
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
      return onMediaHost ? withNetlifyVary(await media(request)) : notFound(request.method);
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
