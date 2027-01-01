// The one way into /cms and /preview. Rules 8 to 18 of docs/tasks/08-gate.md.
import { randomBytes } from "node:crypto";
import { gateHeaders, type Area } from "./headers.ts";
import { refusal, type Access, type Who } from "./roles.ts";
import { checkRoutes, matchPath, METHODS, type GateContext, type GateRoute } from "./routes.ts";

/** What a request shows of who sent it: the Cookie header, or a bearer token. Never both. */
export type Credential = { kind: "cookie"; cookie: string } | { kind: "token"; token: string };

export interface Identity {
  who: Who;
  /** Whole Set-Cookie values to send with the answer, such as a session's new expiry. */
  setCookie?: readonly string[];
}

/**
 * Null is nobody: unknown, expired, removed or held. `quiet` is the row's: asking must then leave
 * the session as it is.
 */
export type Identify = (credential: Credential, quiet: boolean) => Promise<Identity | null>;

export interface GateOptions {
  routes: readonly GateRoute[];
  editorOrigin: string;
  publicOrigin: string;
  identify: Identify;
  /** What a person sees at an address under /cms that has no route. A program gets JSON. */
  lostPage?: (nonce: string) => Response;
  /** Told of every error a handler or `identify` throws. It must not throw. */
  report: (error: unknown) => void;
}

const BEARER = /^bearer ([\x21-\x7e]+)$/i;
const TYPES = {
  json: { pattern: /^application\/json(?:; ?charset=utf-8)?$/i, name: "application/json" },
  bytes: { pattern: /^application\/octet-stream$/i, name: "application/octet-stream" },
};

/** The error body of every route. JSON leaves `field` out when it is not given. */
export function errorResponse(
  status: number,
  code: string,
  message: string,
  field?: string,
): Response {
  return Response.json({ error: { code, message, field } }, { status });
}

const isPreview = (path: string) => path === "/preview" || path.startsWith("/preview/");

const notFound = () => errorResponse(404, "not_found", "There is nothing at this address.");
const notSignedIn = () => errorResponse(401, "not_signed_in", "Sign in to do this.");

// "GET and HEAD are", "POST is", "GET, HEAD and PUT are".
function listed(names: readonly string[]): string {
  const last = names.at(-1) ?? "";
  if (names.length === 1) return `${last} is`;
  return `${names.slice(0, -1).join(", ")} and ${last} are`;
}

function credentialOf(headers: Headers): Credential | undefined {
  const authorization = headers.get("authorization");
  if (authorization !== null) {
    const token = BEARER.exec(authorization)?.[1];
    return token === undefined ? undefined : { kind: "token", token };
  }
  const cookie = headers.get("cookie");
  return cookie === null ? undefined : { kind: "cookie", cookie };
}

// A value no header can hold would otherwise stop the 500 as well. The error does not repeat it.
function sendable(cookies: readonly string[]): readonly string[] {
  try {
    const headers = new Headers();
    for (const cookie of cookies) headers.append("Set-Cookie", cookie);
    return headers.getSetCookie();
  } catch {
    throw new Error("identify gave a cookie that cannot be sent.");
  }
}

/** A look at who a request is from: who, the cookies to send, and the refusal of its role if any. */
interface Judged {
  who: Who;
  setCookie: readonly string[];
  refused: Response | undefined;
}

/** What an answer is sent with that its handler does not say. */
interface Sent {
  cookies: string[];
  immutable: boolean;
}

/** Answers one request. `url` is SvelteKit's `event.url`, and it never rejects. */
export type Gate = (request: Request, url: URL) => Promise<Response>;

export function createGate(options: GateOptions): Gate {
  const { routes, identify, report } = options;
  const editor = new URL(options.editorOrigin);
  const publicOrigin = new URL(options.publicOrigin).origin;
  checkRoutes(routes);

  async function answer(request: Request, url: URL, nonce: string, sent: Sent): Promise<Response> {
    const { method, headers } = request;
    if (url.host !== editor.host) return notFound();
    // SvelteKit rewrites event.url for its data and remote requests, the latter from a header.
    // A preview's own data, asked for when its load runs again, is let through like the preview.
    // A site may end its addresses in a slash, which is no other preview.
    const asked = new URL(request.url).pathname;
    const preview = isPreview(url.pathname);
    const place = preview ? url.pathname.replace(/\/$/, "") : url.pathname;
    const data = preview && asked === `${place}/__data.json`;
    if (asked !== url.pathname && !data) return notFound();

    const rows = routes.flatMap((route) => {
      const params = matchPath(route.path, place);
      return params === undefined ? [] : [{ route, params }];
    });
    if (rows.length === 0) {
      // The browser says it of an address that somebody opened, and no page's script can.
      const opened = method === "GET" && headers.get("sec-fetch-dest") === "document";
      const lost =
        opened && url.pathname.startsWith("/cms/") ? options.lostPage?.(nonce) : undefined;
      return lost ?? notFound();
    }

    const row = rows.find(({ route }) => route.method === (method === "HEAD" ? "GET" : method));
    if (row === undefined) {
      const allowed = METHODS.filter((name) => rows.some(({ route }) => route.method === name));
      const names = allowed.flatMap((name) => (name === "GET" ? ["GET", "HEAD"] : [name]));
      const message = `Only ${listed(names)} answered here.`;
      const refused = errorResponse(405, "method_not_allowed", message);
      refused.headers.set("Allow", names.join(", "));
      return refused;
    }
    const { route, params } = row;

    if (route.method !== "GET") {
      const type = TYPES[route.body ?? "json"];
      if (!type.pattern.test(headers.get("content-type") ?? "")) {
        return errorResponse(415, "content_type", `Send this as ${type.name}.`);
      }
      const byToken = route.access !== "open" && headers.has("authorization");
      if (!byToken && headers.get("origin") !== editor.origin) {
        return errorResponse(403, "bad_origin", "This was not sent from the editor.");
      }
    }

    const context: GateContext = {
      request,
      url,
      params,
      who: null,
      nonce,
      stillAllowed: async () => undefined,
    };
    sent.immutable = route.immutable === true;
    if (route.access === "open") return route.handler(context);

    const credential = credentialOf(headers);
    if (credential === undefined) return notSignedIn();
    const access = route.access;
    const first = await judge(access, credential, quietOf(route, headers));
    if (first instanceof Response) return first;
    sent.cookies.push(...sendable(first.setCookie));
    if (first.refused !== undefined) return first.refused;
    const { who } = first;
    // The second asking's cookies are not sent: the first look's were.
    const stillAllowed = async () => {
      const again = await judge(access, credential, true, who.id);
      return again instanceof Response ? again : again.refused;
    };
    return route.handler({ ...context, who, stillAllowed });
  }

  // The one set of checks, for the first look and for the write's second. Nobody, a credential of
  // the other kind, and a different person than the first look's are 401; a role that may not is
  // refused with a 403 that still carries the cookies of the look.
  async function judge(
    access: Exclude<Access, "open">,
    credential: Credential,
    quiet: boolean,
    firstId?: string,
  ): Promise<Judged | Response> {
    const identity = await identify(credential, quiet);
    if (identity === null) return notSignedIn();
    const { who } = identity;
    if (who.kind !== (credential.kind === "token" ? "token" : "person")) return notSignedIn();
    if (firstId !== undefined && who.id !== firstId) return notSignedIn();
    const refused = refusal(who, access);
    return {
      who,
      setCookie: identity.setCookie ?? [],
      refused: refused === undefined ? undefined : errorResponse(403, "not_allowed", refused),
    };
  }

  // A row may be quiet; so may a request that a page elsewhere, or the browser ahead of a click or
  // for a part of a page, makes. What such a request asks for is no sign that the person is at work.
  // The editor says it itself of what it asks for on a timer (rule 5 of docs/tasks/19-people-screen.md).
  function quietOf(route: GateRoute, headers: Headers): boolean {
    const site = headers.get("sec-fetch-site");
    // For a script's own request it is "empty". A picture, a style or a font in a stored page can be
    // asked for again and again with nobody there.
    const what = headers.get("sec-fetch-dest") ?? "empty";
    return (
      route.quiet === true ||
      site === "cross-site" ||
      site === "same-site" ||
      (what !== "empty" && what !== "document") ||
      headers.has("sec-purpose") ||
      headers.has("cms-quiet")
    );
  }

  return async (request, url) => {
    const { pathname } = url;
    const area: Area = isPreview(pathname) ? "preview" : "cms";
    const nonce = randomBytes(16).toString("base64");
    const sent: Sent = { cookies: [], immutable: false };
    const finish = (from: Response): Response => {
      // The handler's cookies come last, so that signing out beats a session's new expiry.
      const all = [...sent.cookies, ...from.headers.getSetCookie()];
      const head = request.method === "HEAD";
      // Nobody will read it, so what it streams from is let go.
      if (head) from.body?.cancel().catch(() => undefined);
      const immutable = sent.immutable && from.status === 200;
      return new Response(head ? null : from.body, {
        status: from.status,
        headers: gateHeaders(area, nonce, publicOrigin, from.headers, all, immutable),
      });
    };
    try {
      return finish(await answer(request, url, nonce, sent));
    } catch (error) {
      report(error);
      return finish(errorResponse(500, "server_error", "Something went wrong. Try again."));
    }
  };
}
