// The table of routes, and how a path finds its rows. Rules 10 to 13 of docs/tasks/08-gate.md.
import type { Access, Who } from "./roles.ts";

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type Method = (typeof METHODS)[number];

export interface GateContext {
  request: Request;
  url: URL;
  /** The parts of the path that the row names; `rest` is what a last `*` matched. */
  params: Readonly<Record<string, string>>;
  /** Null on an open route, which never asks. */
  who: Who | null;
  /** The nonce of this answer's Content-Security-Policy. */
  nonce: string;
}

export interface GateRoute {
  method: Method;
  path: string;
  access: Access;
  /** What a write's body is. Left out: "json". */
  body?: "json" | "bytes";
  handler: (context: GateContext) => Response | Promise<Response>;
}

const LITERAL = /^[a-z\d][a-z\d._-]*$/;
const NAME = /^:[a-z][a-zA-Z]*$/;
// An id of ours, or one kept from Prismic. Nothing is decoded, so an encoded one does not match.
const VALUE = /^[\w-]{1,64}$/;

function segments(path: string): string[] {
  return path.split("/").slice(1);
}

/** The parameters of `path` under `pattern`, or undefined when it does not match. */
export function matchPath(pattern: string, path: string): Record<string, string> | undefined {
  const wanted = segments(pattern);
  const given = segments(path);
  const params: Record<string, string> = {};
  for (const [index, part] of wanted.entries()) {
    if (part === "*") {
      const rest = given.slice(index).join("/");
      if (rest === "") return undefined;
      params.rest = rest;
      return params;
    }
    const value = given[index];
    if (value === undefined) return undefined;
    if (part.startsWith(":")) {
      if (!VALUE.test(value)) return undefined;
      params[part.slice(1)] = value;
    } else if (part !== value) return undefined;
  }
  return given.length === wanted.length ? params : undefined;
}

function overlap(one: string, two: string): boolean {
  const [a, b] = [segments(one), segments(two)];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const [x, y] = [a[index], b[index]];
    if (x === undefined || y === undefined) return false;
    if (x === "*" || y === "*") return true;
    if (x !== y && !x.startsWith(":") && !y.startsWith(":")) return false;
  }
  return true;
}

function checkPath(path: string): void {
  const [area, ...parts] = segments(path);
  const ok =
    path.startsWith("/") &&
    (area === "cms" || area === "preview") &&
    !(area === "cms" && parts[0] === "media") &&
    parts.every(
      (part, index) =>
        LITERAL.test(part) || NAME.test(part) || (part === "*" && index === parts.length - 1),
    );
  if (!ok) throw new Error(`Not a path the gate can serve: ${path}`);
}

/** Refuses a table in which one request could find two rows. */
export function checkRoutes(routes: readonly GateRoute[]): void {
  for (const [index, route] of routes.entries()) {
    checkPath(route.path);
    for (const earlier of routes.slice(0, index)) {
      const same = earlier.path === route.path;
      if (same ? earlier.method === route.method : overlap(earlier.path, route.path)) {
        throw new Error(
          `Two routes answer one request: ${earlier.method} ${earlier.path} and ${route.method} ${route.path}`,
        );
      }
    }
  }
}
