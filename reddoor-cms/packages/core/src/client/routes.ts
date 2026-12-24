import type { Schema } from "../schema/types.ts";

export interface Route {
  type: string;
  path: string;
  uid?: string;
  lang?: string;
}

// Rule 15: plain parts, or :uid, :uid?, :lang and :lang? as a whole part.
const PATH = /^\/(?:(?:[A-Za-z0-9._~-]+|:uid\??|:lang\??)(?:\/|$))*$/;

// Checks each route, in order, with the message naming its index. Refuses by throwing.
export function checkRoutes(routes: readonly Route[], schema: Schema): void {
  routes.forEach((route: unknown, index) => {
    const where = `routes[${index}]`;
    const r = (typeof route === "object" && route !== null ? route : {}) as Record<string, unknown>;
    if (typeof r.type !== "string" || !Object.hasOwn(schema.types, r.type)) {
      throw new Error(`${where}.type must be the id of a custom type.`);
    }
    if (typeof r.path !== "string" || !PATH.test(r.path)) {
      throw new Error(
        `${where}.path must start with / and hold only plain parts, :uid, :uid?, :lang and :lang?.`,
      );
    }
    if (r.uid !== undefined && typeof r.uid !== "string") {
      throw new Error(`${where}.uid must be a string.`);
    }
    if (r.lang !== undefined && typeof r.lang !== "string") {
      throw new Error(`${where}.lang must be a string.`);
    }
    if (Object.hasOwn(r, "resolvers")) {
      throw new Error(`${where}.resolvers is not supported.`);
    }
  });
}

// What a route needs to know of a document.
export interface RouteSubject {
  type: string;
  uid: string | null;
  lang: string;
}

// Rule 16: the route for the document's type whose uid and lang, where given, equal the
// document's; the one that ranks highest wins, and among equals the last listed.
function pickRoute(routes: readonly Route[], doc: RouteSubject): Route | undefined {
  let best: Route | undefined;
  let bestRank = -1;
  for (const route of routes) {
    if (route.type !== doc.type) continue;
    if (route.uid !== undefined && route.uid !== doc.uid) continue;
    if (route.lang !== undefined && route.lang !== doc.lang) continue;
    const rank = (route.lang !== undefined ? 2 : 0) + (route.uid !== undefined ? 1 : 0);
    if (rank >= bestRank) {
      best = route;
      bestRank = rank;
    }
  }
  return best;
}

// Rule 17: fills the chosen route's path. Null when it needs a uid the document lacks, or when a
// stored value would be an empty, "." or ".." part: //host leaves the site, and dots climb it.
export function routeUrl(
  routes: readonly Route[],
  doc: RouteSubject,
  mainLang: string,
): string | null {
  const route = pickRoute(routes, doc);
  if (!route) return null;
  const out: string[] = [];
  const fill = (value: string): boolean => {
    out.push(encodeURIComponent(value));
    return value !== "" && value !== "." && value !== "..";
  };
  for (const part of route.path.slice(1).split("/")) {
    if (part === ":uid") {
      if (doc.uid === null || !fill(doc.uid)) return null;
    } else if (part === ":uid?") {
      if (doc.uid !== null && !fill(doc.uid)) return null;
    } else if (part === ":lang") {
      if (!fill(doc.lang)) return null;
    } else if (part === ":lang?") {
      if (doc.lang !== mainLang && !fill(doc.lang)) return null;
    } else {
      out.push(part);
    }
  }
  return `/${out.join("/")}`;
}
