import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  directoryStore,
  loadSchema,
  METHODS,
  migrate,
  migrations,
  openDb,
  type Db,
  type GateRoute,
} from "@reddoorla/cms-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCms, type Cms } from "./create-cms.ts";
import { cmsRoutes } from "./routes.ts";

const EDITOR = "https://demo.example.app";

// What each route needs, from spec sections 5.1 and 7. Typed by hand: never build it from
// cmsRoutes. Every task that adds a route adds its line here.
const NAMED: Record<string, string> = {
  "GET /cms/api/v1/health": "open",
};

// Every path the spec gives the CMS, with ids filled in, and a few beside them. A path that is not
// in NAMED must answer 404 to every method.
const API = `health schema setup auth auth/sign-in documents documents/a documents/a/duplicate
  documents/a/draft documents/a/move documents/a/unpublish documents/a/archive documents/a/unarchive
  documents/a/checks documents/a/revisions documents/a/restore documents/a/lock revisions/1 diff
  releases releases/a releases/a/request-review releases/a/approve releases/a/request-changes
  releases/a/publish releases/a/schedule releases/a/unschedule releases/a/rollback
  releases/a/rebuild releases/a/live assets assets/a assets/a/uses assets/a/replace uploads
  uploads/a/parts/1 uploads/a/finish comments comments/a/resolve users users/a
  users/a/sign-in-link users/a/confirm invites invites/a tokens tokens/a tokens/a/confirm settings
  audit export me`.split(/\s+/);
const PATHS = [
  ...API.map((path) => `/cms/api/v1/${path}`),
  ...["/cms", "/cms/", "/cms/setup", "/cms/sign-in", "/cms/pages", "/cms/people", "/cms/mcp"],
  ...["/cms/api", "/cms/api/v1", "/cms/health", "/preview", "/preview/", "/preview/contact"],
];

let dir: string;
let db: Db;
let cms: Cms;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-08-"));
  db = openDb({ url: `file:${join(dir, "cms.db")}` });
  await migrate(db, migrations);
  cms = createCms({
    db,
    schema: loadSchema({ customTypes: [], slices: [] }),
    originals: directoryStore(join(dir, "originals")),
    imageKey: "test-image-key-0123456789abcdefghij",
    publicOrigin: "https://www.example.com",
    editorOrigin: EDITOR,
  });
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

const line = ({ method, path }: GateRoute) => `${method} ${path}`;

/** The rows that NAMED does not have, or has with another access, and NAMED's with no row. */
function wrong(routes: readonly GateRoute[]): string[] {
  const served = new Map(routes.map((route) => [line(route), route.access as string]));
  return [...new Set([...served.keys(), ...Object.keys(NAMED)])].filter(
    (key) => served.get(key) !== NAMED[key],
  );
}

describe("the routes the hook serves", () => {
  it("are the ones named, each with what it needs", () => {
    const routes = cmsRoutes({ db, report: () => undefined });
    expect(wrong(routes)).toStrictEqual([]);
    // The check itself, on a table with one row too many, one too few, and one opened up.
    const [health] = routes as [GateRoute];
    const extra: GateRoute = { ...health, path: "/cms/api/v1/users", access: "people" };
    expect(wrong([...routes, extra])).toStrictEqual(["GET /cms/api/v1/users"]);
    expect(wrong([])).toStrictEqual(["GET /cms/api/v1/health"]);
    expect(wrong([{ ...health, access: "see" }])).toStrictEqual(["GET /cms/api/v1/health"]);
  });

  it("are all that answers: any other path of the spec is 404 to every method", async () => {
    const named = new Set(Object.keys(NAMED).map((key) => key.split(" ")[1]));
    const found: string[] = [];
    for (const path of PATHS) {
      for (const method of [...METHODS, "HEAD", "OPTIONS"]) {
        const request = new Request(`${EDITOR}${path}`, {
          method,
          headers: { "Content-Type": "application/json", Origin: EDITOR, Cookie: "a=b" },
        });
        const input = {
          event: { url: new URL(request.url), request },
          resolve: () => Promise.reject(new Error("resolve ran")),
        } as unknown as Parameters<Cms["handle"]>[0];
        const { status } = await cms.handle(input);
        if (status !== 404) found.push(path);
      }
    }
    expect([...new Set(found)]).toStrictEqual([...named]);
    expect(found).toHaveLength(7 * named.size);
  });
});
