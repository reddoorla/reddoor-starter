import type { Handle } from "@sveltejs/kit/hooks";
import {
  createClient,
  createGate,
  createMediaHandler,
  createPreviewClient,
  identifyBySession,
  type CmsDocument,
  type ContentClient,
  type Db,
  type Identify,
  type LinkResolver,
  type Locale,
  type Mail,
  type OriginalsStore,
  type Route,
  type Schema,
} from "@reddoorla/cms-core";
import { isUnder } from "./editor-host.ts";
import { lend, outside, previewOf, withoutPreviewPolicy } from "./preview.ts";
import { lostPage } from "./editor.ts";
import { cmsRoutes } from "./routes.ts";

export interface CmsOptions {
  db: Db;
  schema: Schema;
  originals: OriginalsStore;
  variants?: OriginalsStore;
  imageKey: string;
  publicOrigin: string;
  editorOrigin: string;
  /**
   * Opens setup, once, for whoever holds it: the first admin, or the one who recovers the site. At
   * least 128 random bits, from the environment and never from the code. Unset or empty: closed.
   */
  setupCode?: string | undefined;
  /** Sends the mails that sign people in: `resend(key, from)`, or your own. Left out: no mail. It needs `secret`, and a sender. */
  mail?: Mail | undefined;
  /** At least 128 random bits, from the environment. Needed with `mail`. A new one ends the codes that are out. */
  secret?: string | undefined;
  routes?: readonly Route[];
  linkResolver?: LinkResolver;
  locales?: readonly Locale[];
  onError?: (error: unknown) => void;
}

export interface Cms {
  handle: Handle;
  /**
   * Reads what is published. Given the event of a `load` on a preview, for someone signed in, it
   * reads the drafts, and only while that page is drawn. Nothing in a request can ask for them.
   */
  createClient<TDocuments extends CmsDocument = CmsDocument>(event?: {
    request: Request;
  }): ContentClient<TDocuments>;
}

const EDITOR_MESSAGE =
  "editorOrigin must be an https origin with nothing after the host, such as https://example.netlify.app.";
const SAME_HOST = "editorOrigin and publicOrigin must be on different hosts.";
const NETLIFY_VARY = "query=rect|fp-x|fp-y|sig|width|height|w|h|q|dpr|fit|auto|fm,header=Accept";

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

// Task 09. Who a request is from is what the sessions say, and no option changes that.
export function createCms(options: CmsOptions): Cms {
  return buildCms(options, identifyBySession(options.db, reporter(options.onError)));
}

// The hook, given who a request is from. Never exported from index.ts, and no option of createCms
// may stand in for it: a site could then switch sign-in off. The tests' server calls it.
export function buildCms(options: CmsOptions, identify: Identify): Cms {
  const { db, schema, imageKey, publicOrigin, editorOrigin, setupCode, mail, secret } = options;
  const report = reporter(options.onError);
  const media = createMediaHandler(options);
  const client = createPreviewClient(options, () => previewOf(undefined));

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

  const gate = createGate({
    routes: cmsRoutes({ content: options, editorOrigin, setupCode, mail, secret, report }),
    editorOrigin,
    publicOrigin,
    identify,
    lostPage,
    report,
  });

  // Rule 4, in this order.
  const handle: Handle = async ({ event, resolve }) => {
    const { url, request } = event;
    const onMediaHost = url.host === editorHost || url.host === publicHost;
    const path = url.pathname;
    if (isUnder(path, "/cms/media") && onMediaHost) {
      return withNetlifyVary(await media(request), url.search);
    }
    if (isUnder(path, "/cms") || isUnder(path, "/preview")) {
      lend({ event, resolve });
      return gate(request, url);
    }
    return withoutPreviewPolicy(await outside(() => resolve(event)));
  };

  return {
    handle,
    createClient<TDocuments extends CmsDocument = CmsDocument>(event?: {
      request: Request;
    }): ContentClient<TDocuments> {
      if (event === undefined) return client as unknown as ContentClient<TDocuments>;
      return createPreviewClient<TDocuments>(options, () => previewOf(event.request));
    },
  };
}
