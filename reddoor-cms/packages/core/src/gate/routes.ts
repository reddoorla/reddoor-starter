// The table of routes, and how a path finds its rows. Rules 5 to 7 of docs/tasks/08-gate.md.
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
  /**
   * Asks again who this is, for a write whose body took its time: the answer that refuses it, or
   * undefined. On an open route it is always undefined. It asks the database through `db.kysely`, so
   * it must not be called inside a transaction: it would wait for ever. Read the body first, and read
   * the person's role, held and removed_at again on the transaction where the moment matters.
   */
  stillAllowed: () => Promise<Response | undefined>;
}

export interface GateRoute {
  method: Method;
  path: string;
  access: Access;
  /** What a write's body is. Left out: "json". */
  body?: "json" | "bytes";
  /** What is at this path never changes, as its name has a hash of it: a 200 is kept for good. */
  immutable?: true;
  /** A request here is no sign that the person is at work, so it does not prolong their session. */
  quiet?: true;
  /** Gives a new Response each time: a body can be sent once. */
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
    // A `:name` meets another, or a plain segment that it could take: never `a.js`.
    const met = x.startsWith(":")
      ? y.startsWith(":") || VALUE.test(y)
      : y.startsWith(":") && VALUE.test(x);
    if (x !== y && !met) return false;
  }
  return true;
}

function checkPath(path: string): void {
  const [area, ...parts] = segments(path);
  // A name given twice, or `:rest` beside a `*`, would lose the first value without a word.
  const names = parts.flatMap((part) =>
    part === "*" ? ["rest"] : part.startsWith(":") ? [part.slice(1)] : [],
  );
  const ok =
    path.startsWith("/") &&
    (area === "cms" || area === "preview") &&
    !(area === "cms" && parts[0] === "media") &&
    new Set(names).size === names.length &&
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
    // What a shared cache keeps, it gives to anyone.
    if (route.immutable && (route.method !== "GET" || route.access !== "open")) {
      throw new Error(`Only an open GET can be immutable: ${route.method} ${route.path}`);
    }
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
