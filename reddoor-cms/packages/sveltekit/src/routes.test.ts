import { mkdtemp, readFile, rm } from "node:fs/promises";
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
import { capturedMail } from "@reddoorla/cms-core/testing";
import { files } from "@reddoorla/cms-editor";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCms, type Cms, type CmsOptions } from "./create-cms.ts";
import * as site from "./index.ts";
import { cmsRoutes } from "./routes.ts";

const EDITOR = "https://demo.example.app";

// What each route needs, from spec sections 5.1 and 7. Typed by hand: never build it from
// cmsRoutes. Every task that adds a route adds its line here.
const NAMED: Record<string, string> = {
  "GET /cms/api/v1/health": "open",
  "GET /cms/api/v1/schema": "see",
  "POST /cms/api/v1/setup": "open",
  "POST /cms/api/v1/setup/finish": "open",
  "POST /cms/api/v1/auth/invite": "open",
  "POST /cms/api/v1/auth/invite/passkey": "open",
  "POST /cms/api/v1/auth/invite/finish": "open",
  "POST /cms/api/v1/auth/invite/continue": "open",
  "POST /cms/api/v1/auth/email": "open",
  "POST /cms/api/v1/auth/link": "open",
  "POST /cms/api/v1/auth/link/finish": "open",
  "POST /cms/api/v1/auth/code": "open",
  "POST /cms/api/v1/auth/passkey": "open",
  "POST /cms/api/v1/auth/passkey/finish": "open",
  "GET /cms/api/v1/me/passkeys": "signedIn",
  "POST /cms/api/v1/me/passkeys": "signedIn",
  "POST /cms/api/v1/me/passkeys/new/finish": "signedIn",
  "DELETE /cms/api/v1/me/passkeys/:id": "signedIn",
  "POST /cms/api/v1/auth/stay": "signedIn",
  // Open, so that a cookie whose session is over is cleared too.
  "POST /cms/api/v1/auth/sign-out": "open",
  "POST /cms/api/v1/auth/sign-out-everywhere": "signedIn",
  "GET /cms/api/v1/documents": "see",
  "GET /cms/api/v1/documents/:id": "see",
  "POST /cms/api/v1/documents": "editPage",
  "PUT /cms/api/v1/documents/:id/draft": "editPage",
  "GET /cms/api/v1/users": "people",
  "PATCH /cms/api/v1/users/:id": "people",
  "DELETE /cms/api/v1/users/:id": "people",
  "POST /cms/api/v1/users/:id/sign-in-link": "makeSignInLink",
  "POST /cms/api/v1/users/:id/confirm": "confirmHeld",
  "DELETE /cms/api/v1/users/:id/passkeys": "makeSignInLink",
  "GET /cms/api/v1/invites": "invites",
  "POST /cms/api/v1/invites": "invites",
  "DELETE /cms/api/v1/invites/:id": "invites",
  "GET /cms/api/v1/me": "signedIn",
  "PATCH /cms/api/v1/me": "signedIn",
  "GET /cms": "open",
  "GET /cms/pages/:id": "open",
  "GET /cms/help": "open",
  "GET /cms/account": "open",
  "GET /cms/people": "open",
  "GET /cms/people/:id": "open",
  "GET /cms/sign-in": "open",
  "GET /cms/invite": "open",
  "GET /cms/setup": "open",
  // The editor app's files. Their names change with each build: editor.test.ts looks at each one.
  "GET /cms/app/FILE": "open",
  "GET /preview": "see",
  "GET /preview/*": "see",
};
// The steps of signing in (docs/tasks/10-setup-and-passkeys.md, 11-mail.md).
const NEEDS_BODY = Object.fromEntries(
  Object.entries(NAMED).filter(([key]) =>
    /v1\/(?:setup|auth\/(?:invite|passkey|email|link|code))/.test(key),
  ),
);
const FILES = Object.keys(files).map((name) => `/cms/app/${name}`);
// A path of NAMED as PATHS writes it, with its ids filled in.
const filled = (path: string) =>
  path
    .replace(/:[a-z]+/gi, "a")
    .replace("*", "contact")
    .replace("/cms/app/FILE", FILES[0] ?? "");

// Every path the spec gives the CMS, with ids filled in, and a few beside them. A path that is not
// in NAMED must answer 404 to every method.
const API =
  `health schema setup setup/finish setup/a auth auth/invite auth/invite/a auth/invite/passkey
  auth/invite/finish auth/invite/continue auth/email auth/email/a auth/link auth/link/a auth/link/finish
  auth/code auth/code/a auth/passkey auth/passkey/a auth/passkey/finish me/passkeys me/passkeys/finish/a me/passkeys/new/finish
  me/passkeys/a me/passkeys/a/b
  auth/sign-in auth/stay auth/sign-out auth/sign-out-everywhere documents documents/a documents/a/duplicate
  documents/a/draft documents/a/move documents/a/unpublish documents/a/archive documents/a/unarchive
  documents/a/checks documents/a/revisions documents/a/restore documents/a/lock revisions/1 diff
  releases releases/a releases/a/request-review releases/a/approve releases/a/request-changes
  releases/a/publish releases/a/schedule releases/a/unschedule releases/a/rollback
  releases/a/rebuild releases/a/live assets assets/a assets/a/uses assets/a/replace uploads
  uploads/a/parts/1 uploads/a/finish comments comments/a/resolve users users/a
  users/a/sign-in-link users/a/confirm users/a/passkeys users/a/passkeys/a invites invites/a tokens tokens/a tokens/a/confirm settings
  audit export me`.split(/\s+/);
const PATHS = [
  ...API.map((path) => `/cms/api/v1/${path}`),
  ...[
    "/cms",
    "/cms/pages/a",
    "/cms/help",
    "/cms/account",
    "/cms/people",
    "/cms/people/a",
    "/cms/sign-in",
    "/cms/invite",
    "/cms/setup",
    FILES[0] ?? "",
    "/cms/app",
    "/cms/app/app.js",
  ],
  ...[
    "/cms/app/index.html",
    "/cms/index.html",
    "/cms/help/a",
    "/cms/pages/a/b",
    "/cms/",
    "/cms/setup/a",
    "/cms/sign-in/a",
    "/cms/pages",
    "/cms/people/a/b",
    "/cms/mcp",
  ],
  ...["/cms/api", "/cms/api/v1", "/cms/health", "/preview", "/preview//", "/preview/contact"],
];

let dir: string;
let db: Db;
let options: CmsOptions;
let cms: Cms;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-08-"));
  db = openDb({ url: `file:${join(dir, "cms.db")}` });
  await migrate(db, migrations);
  options = {
    db,
    schema: loadSchema({ customTypes: [], slices: [] }),
    originals: directoryStore(join(dir, "originals")),
    imageKey: "test-image-key-0123456789abcdefghij",
    publicOrigin: "https://www.example.com",
    editorOrigin: EDITOR,
    // Setup is a 404 without one, like a path that is not served.
    setupCode: "0123456789abcdef0123456789abcdef",
    // The four routes of signing in by mail are not there without them.
    mail: capturedMail(),
    secret: "0123456789abcdef0123456789abcdef",
  };
  cms = createCms(options);
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

const line = ({ method, path }: GateRoute) =>
  `${method} ${FILES.includes(path) ? "/cms/app/FILE" : path}`;

/** The rows that NAMED does not have, or has with another access, and NAMED's with no row. */
function wrong(routes: readonly GateRoute[]): string[] {
  const served = new Map(routes.map((route) => [line(route), route.access as string]));
  return [...new Set([...served.keys(), ...Object.keys(NAMED)])].filter(
    (key) => served.get(key) !== NAMED[key],
  );
}

async function ask(method: string, path: string, headers: Record<string, string>) {
  const request = new Request(`${EDITOR}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Origin: EDITOR, ...headers },
  });
  const input = {
    event: { url: new URL(request.url), request },
    resolve: () => Promise.reject(new Error("resolve ran")),
  } as unknown as Parameters<Cms["handle"]>[0];
  return cms.handle(input);
}

describe("the routes the hook serves", () => {
  it("are the ones named, each with what it needs", () => {
    const { mail, secret } = options;
    const parts = { content: options, editorOrigin: EDITOR, report: () => undefined };
    const routes = cmsRoutes({ ...parts, mail, secret });
    expect(wrong(routes)).toStrictEqual([]);
    // The check itself, on a table with one row too many, one too few, and one opened up.
    const [health] = routes as [GateRoute];
    const extra: GateRoute = { ...health, path: "/cms/api/v1/tokens", access: "administer" };
    expect(wrong([...routes, extra])).toStrictEqual(["GET /cms/api/v1/tokens"]);
    expect(wrong(routes.slice(1))).toStrictEqual(["GET /cms/api/v1/health"]);
    expect(wrong([...routes.slice(1), { ...health, access: "see" }])).toStrictEqual([
      "GET /cms/api/v1/health",
    ]);
    // Without mail four are gone, and nothing else.
    expect(wrong(cmsRoutes(parts)).sort()).toStrictEqual(
      ["code", "email", "link", "link/finish"].map((name) => `POST /cms/api/v1/auth/${name}`),
    );
  });

  it("are all that answers: any other path of the spec is 404 to every method", async () => {
    const named = new Set(Object.keys(NAMED).map((key) => filled(key.split(" ")[1] ?? "")));
    const found: string[] = [];
    for (const path of PATHS) {
      for (const method of [...METHODS, "HEAD", "OPTIONS"]) {
        const { status } = await ask(method, path, { Cookie: "a=b" });
        if (status !== 404) found.push(path);
      }
    }
    expect([...new Set(found)]).toStrictEqual([...named]);
    expect(found).toHaveLength(7 * named.size);
  });
  // S4 of docs/tasks/13-reading.md.
  it("can be given to nobody by a site: buildCms is in no export of the package", async () => {
    const file = await readFile(new URL("../package.json", import.meta.url), "utf8");
    expect((JSON.parse(file) as { exports: unknown }).exports).toStrictEqual({
      ".": "./src/index.ts",
      "./kit-config": "./src/kit-config.ts",
    });
    expect(Object.keys(site)).not.toContain("buildCms");
    expect(Object.keys(cms).sort()).toStrictEqual(["createClient", "handle"]);
  });

  // S3 of docs/tasks/13-reading.md. The routes are NAMED's, so each later one is asked too.
  it("answer 401 through createCms to all but a person who is known, unless they are open", async () => {
    const strangers: Record<string, string>[] = [
      {},
      { Cookie: "session=unknown" },
      // What signs a test in on the tests' own server (apps/demo/tests/signed-in).
      { Cookie: "cms-test-role=admin" },
      { Authorization: "Bearer unknown" },
      { Authorization: "Bearer cms-test-full-admin" },
    ];
    // createCms has no such option, and does not look at one either.
    const who = { kind: "person", id: "p", role: "admin" };
    const sneaked = { ...options, identify: async () => ({ who }) };
    const answers: string[] = [];
    for (const given of [options, sneaked]) {
      cms = createCms(given);
      for (const key of Object.keys(NAMED)) {
        const [method = "", path = ""] = key.split(" ");
        for (const headers of strangers) {
          const answer = await ask(method, filled(path), headers);
          if (key in NEEDS_BODY) {
            // Open, but nothing was sent, and a token is refused.
            expect(answer.status).toBe("Authorization" in headers ? 403 : 400);
            continue;
          }
          answers.push(`${key} ${answer.status}`);
          if (NAMED[key] === "open") continue;
          expect(await answer.json()).toStrictEqual({
            error: { code: "not_signed_in", message: "Sign in to do this." },
          });
        }
      }
    }
    const times = (line: string) => Array.from({ length: strangers.length }, () => line);
    const once = Object.entries(NAMED).flatMap(([key, access]) =>
      key in NEEDS_BODY ? [] : times(`${key} ${access === "open" ? 200 : 401}`),
    );
    expect(answers).toStrictEqual([...once, ...once]);
  });
});
