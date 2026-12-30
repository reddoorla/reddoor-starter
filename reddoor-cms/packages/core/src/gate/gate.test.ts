import { beforeEach, describe, expect, it } from "vitest";
import {
  createGate,
  errorResponse,
  type Credential,
  type GateOptions,
  type Identity,
} from "./gate.ts";
import type { Role } from "../db/schema.ts";
import { ACTIONS, ROLES, type Access, type Who } from "./roles.ts";
import type { GateContext, GateRoute, Method } from "./routes.ts";

const EDITOR = "https://demo.example.app";
const PUBLIC = "https://www.example.com";
const JSON_TYPE = { "Content-Type": "application/json" };
const WRITE = { ...JSON_TYPE, Origin: EDITOR };

const cmsPolicy =
  "default-src 'none'; script-src 'nonce-N'; style-src 'self' 'nonce-N'; img-src 'self' https://www.example.com; font-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const previewPolicy =
  "default-src 'none'; script-src 'nonce-N'; script-src-attr 'unsafe-hashes' 'sha256-7dQwUgLau1NFCCGjfn9FsYptB6ZtWxJin6VohGIu20I='; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://www.example.com; media-src 'self' https://www.example.com; font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
const headersOf = (policy: string) => ({
  "cache-control": "no-store",
  "content-security-policy": policy,
  "cross-origin-opener-policy": "same-origin",
  "referrer-policy": "same-origin",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
});

let ran: GateContext[];
let asked: Credential[];
let reported: unknown[];

beforeEach(() => {
  ran = [];
  asked = [];
  reported = [];
});

function route(
  method: Method,
  path: string,
  access: Access,
  more: Partial<GateRoute> = {},
): GateRoute {
  const handler = (context: GateContext) => {
    ran.push(context);
    return new Response("done", { headers: { "Content-Type": "text/plain" } });
  };
  return { method, path, access, handler, ...more };
}

// "Bearer admin" is an admin's token and the cookie "s=admin" an admin; others are nobody.
async function identify(credential: Credential): Promise<Identity | null> {
  asked.push(credential);
  const [name, scope = "full"] = (
    credential.kind === "token" ? credential.token : credential.cookie.replace("s=", "")
  ).split(".");
  if (!ROLES.includes(name as Role)) return null;
  const role = name as Role;
  const who: Who =
    credential.kind === "token"
      ? { kind: "token", id: "t1", role, scope: scope as "full" | "export" }
      : { kind: "person", id: "p1", role };
  return { who };
}

const TABLE: GateRoute[] = [
  route("GET", "/cms/open", "open"),
  route("POST", "/cms/open", "open"),
  route("GET", "/cms/mine", "signedIn"),
  route("GET", "/cms/pages/:id", "see"),
  route("PUT", "/cms/pages/:id", "editPage"),
  route("DELETE", "/cms/pages/:id", "publish"),
  route("POST", "/cms/only", "comment"),
  route("PUT", "/cms/parts/:n", "editMedia", { body: "bytes" }),
  route("GET", "/preview/*", "see"),
];

function gateOf(routes: GateRoute[] = TABLE, more: Partial<GateOptions> = {}) {
  const gate = createGate({
    routes,
    editorOrigin: EDITOR,
    publicOrigin: PUBLIC,
    identify,
    report: (error) => reported.push(error),
    ...more,
  });
  return async (line: string, headers: Record<string, string> = {}, host = EDITOR) => {
    const [method, path] = line.split(" ") as [string, string];
    const request = new Request(`${host}${path}`, { method, headers });
    const response = await gate(request, new URL(request.url));
    return { response, status: response.status, text: await response.text() };
  };
}

function plain(response: Response): { headers: Record<string, string>; nonce: string } {
  const headers = Object.fromEntries(response.headers);
  const policy = headers["content-security-policy"] ?? "";
  const nonce = /'nonce-([A-Za-z0-9+/]{22}==)'/.exec(policy)?.[1] ?? "";
  headers["content-security-policy"] = policy.replaceAll(nonce, "N");
  return { headers, nonce };
}

const NOT_FOUND = [404, "not_found", "There is nothing at this address."];
const NOBODY = [401, "not_signed_in", "Sign in to do this."];
const ORIGIN = [403, "bad_origin", "This was not sent from the editor."];
const JSON_ONLY = [415, "content_type", "Send this as application/json."];
const BYTES_ONLY = [415, "content_type", "Send this as application/octet-stream."];
const DONE = [200, "done"];
const needs = (role: string) => [403, "not_allowed", `You need to be ${role} to do this.`];
const NO_TOKEN = [403, "not_allowed", "A token can't do this."];

function short(status: number, text: string): unknown[] {
  if (text === "done") return [status, text];
  const { error, ...rest } = JSON.parse(text) as { error: Record<string, string> };
  expect(rest).toStrictEqual({});
  expect(Object.keys(error)).toStrictEqual(["code", "message"]);
  return [status, error.code, error.message];
}

const cookie = (role: string) => ({ Cookie: `s=${role}` });
const bearer = (name: string) => ({ Authorization: `Bearer ${name}` });

type Row = [string, Record<string, string>, unknown[], number];

describe("the order of the checks", () => {
  // Request, headers, answer, and how often identify was asked.
  it.each<Row>([
    ["GET /cms/open", {}, DONE, 0],
    ["GET /cms/open", bearer("admin"), DONE, 0],
    ["GET /cms/nothing", cookie("admin"), NOT_FOUND, 0],
    ["GET /cms/open/__data.json", {}, NOT_FOUND, 0],
    ["POST /cms/nothing", {}, NOT_FOUND, 0],
    ["POST /cms/mine", {}, [405, "method_not_allowed", "Only GET and HEAD are answered here."], 0],
    ["GET /cms/only", {}, [405, "method_not_allowed", "Only POST is answered here."], 0],
    [
      "OPTIONS /cms/pages/a",
      { Origin: "https://evil.example" },
      [405, "method_not_allowed", "Only GET, HEAD, PUT and DELETE are answered here."],
      0,
    ],
    ["POST /cms/open", {}, JSON_ONLY, 0],
    ["POST /cms/open", JSON_TYPE, ORIGIN, 0],
    ["POST /cms/open", { ...JSON_TYPE, ...bearer("admin") }, ORIGIN, 0],
    ["POST /cms/open", WRITE, DONE, 0],
    ["GET /cms/mine", {}, NOBODY, 0],
    ["GET /cms/mine", cookie("nobody"), NOBODY, 1],
    ["GET /cms/mine", cookie("viewer"), DONE, 1],
    ["GET /cms/mine", bearer("admin"), NO_TOKEN, 1],
    ["PUT /cms/pages/a", WRITE, NOBODY, 0],
    ["PUT /cms/pages/a", { ...WRITE, ...cookie("viewer") }, needs("an editor"), 1],
    ["PUT /cms/pages/a", { ...WRITE, ...cookie("editor") }, DONE, 1],
    ["DELETE /cms/pages/a", { ...WRITE, ...cookie("editor") }, needs("a publisher"), 1],
    ["DELETE /cms/pages/a", { ...cookie("publisher"), Origin: EDITOR }, JSON_ONLY, 0],
    ["DELETE /cms/pages/a", { ...WRITE, ...cookie("publisher") }, DONE, 1],
    ["PUT /cms/pages/a", { ...JSON_TYPE, ...bearer("editor") }, DONE, 1],
    ["PUT /cms/pages/a", { ...JSON_TYPE, ...bearer("viewer") }, needs("an editor"), 1],
    [
      "GET /cms/pages/a",
      bearer("admin.export"),
      [403, "not_allowed", "This token can only export."],
      1,
    ],
  ])("%s %j", async (line, headers, wanted, times) => {
    const { status, text } = await gateOf()(line, headers);
    expect([short(status, text), asked.length]).toStrictEqual([wanted, times]);
    expect(ran.length).toBe(text === "done" ? 1 : 0);
    expect(reported).toStrictEqual([]);
  });

  it("every method on a path with every method", async () => {
    const ask = gateOf(
      (["DELETE", "PATCH", "PUT", "POST", "GET"] as const).map((name) =>
        route(name, "/cms/all", "open"),
      ),
    );
    const { status, text, response } = await ask("OPTIONS /cms/all");
    expect([status, response.headers.get("Allow")]).toStrictEqual([
      405,
      "GET, HEAD, POST, PUT, PATCH, DELETE",
    ]);
    expect(JSON.parse(text).error.message).toBe(
      "Only GET, HEAD, POST, PUT, PATCH and DELETE are answered here.",
    );
  });
});

describe("the host", () => {
  it.each([
    PUBLIC,
    "https://deploy-preview-1--demo.example.app",
    "https://demo.example.app:8443",
    "https://demo.example.app.evil.example",
    "https://x.demo.example.app",
  ])("%s answers 404 to all", async (host) => {
    const forged = { "X-Forwarded-Host": "demo.example.app", ...cookie("admin") };
    for (const line of ["GET /cms/open", "GET /cms/pages/a", "POST /cms/mine", "GET /preview/a"]) {
      const { status, text } = await gateOf()(line, forged, host);
      expect(short(status, text)).toStrictEqual(NOT_FOUND);
    }
    expect([ran, asked]).toStrictEqual([[], []]);
  });

  it("is read from `url`, and a request for another path is 404", async () => {
    const gate = createGate({
      routes: TABLE,
      editorOrigin: EDITOR,
      publicOrigin: PUBLIC,
      identify,
      report: () => undefined,
    });
    const at = async (asked: string, url: string) =>
      (await gate(new Request(asked), new URL(url))).status;
    expect([
      await at(`${PUBLIC}/cms/open`, `${EDITOR}/cms/open`),
      await at(`${EDITOR}/cms/open`, `${PUBLIC}/cms/open`),
      await at(`${EDITOR}/cms/open/__data.json`, `${EDITOR}/cms/open`),
      await at(`${EDITOR}/_app/remote/x/y`, `${EDITOR}/cms/open`),
      await at(`${EDITOR}/cms/open?a=1`, `${EDITOR}/cms/open?a=1`),
    ]).toStrictEqual([200, 404, 404, 404, 200]);
  });

  // G19 of docs/tasks/16-preview.md.
  it("lets a preview's own data through, in that one form, to whoever may see the preview", async () => {
    const asked: string[] = [];
    const seen = (path: string) =>
      route("GET", path, "see", {
        handler: ({ url }) => {
          asked.push(url.pathname);
          return new Response("done");
        },
      });
    const gate = createGate({
      routes: [seen("/preview"), seen("/preview/*"), route("GET", "/cms/pages", "see")],
      editorOrigin: EDITOR,
      publicOrigin: PUBLIC,
      identify,
      report: () => undefined,
    });
    const at = async (path: string, url: string, headers = cookie("viewer"), host = EDITOR) =>
      (await gate(new Request(`${host}${path}`, { headers }), new URL(`${host}${url}`))).status;
    const rows: [string, string, number][] = [
      ["/preview/__data.json", "/preview", 200],
      ["/preview/a/__data.json", "/preview/a", 200],
      ["/preview/a/__data.json?x-sveltekit-invalidated=1", "/preview/a", 200],
      ["/preview/a/__data.json/__data.json", "/preview/a/__data.json", 200],
      // A site whose addresses end in a slash.
      ["/preview/", "/preview/", 200],
      ["/preview/a/", "/preview/a/", 200],
      ["/preview/__data.json", "/preview/", 200],
      ["/preview/a/__data.json", "/preview/a/", 200],
      // Not that form, or not a preview.
      ["/preview/a/__data.json", "/preview/b", 404],
      ["/preview/a/__data.json", "/preview", 404],
      ["/preview/a/__data.json/", "/preview/a", 404],
      ["/preview/a.html__data.json", "/preview/a.html", 404],
      ["/preview/a/__DATA.json", "/preview/a", 404],
      ["/preview/a/__data.jsonx", "/preview/a", 404],
      ["/preview/a/__route.js", "/preview/a", 404],
      ["/preview//__data.json", "/preview/", 404],
      ["/preview//", "/preview//", 404],
      ["/_app/remote/x/y", "/preview/a", 404],
      ["/contact/__data.json", "/preview/contact", 404],
      ["/__data.json", "/preview", 404],
      ["/cms/pages/__data.json", "/cms/pages", 404],
      ["/previews/__data.json", "/previews", 404],
    ];
    const got = [];
    for (const [path, url] of rows) got.push([path, url, await at(path, url)]);
    expect(got).toStrictEqual(rows);
    const passed = rows.filter(([, , status]) => status === 200).map(([, url]) => url);
    expect(asked).toStrictEqual(passed);
    const data = ["/preview/a/__data.json", "/preview/a"] as const;
    expect([
      await at(...data, {} as never),
      await at(...data, bearer("viewer.export") as never),
      await at(...data, cookie("viewer"), PUBLIC),
    ]).toStrictEqual([401, 403, 404]);
  });
});

describe("a write's origin", () => {
  it.each([
    [undefined, false],
    ["null", false],
    ["", false],
    ["https://evil.example", false],
    [PUBLIC, false],
    ["http://demo.example.app", false],
    ["https://demo.example.app:8443", false],
    ["https://demo.example.app/", false],
    ["https://DEMO.example.app", false],
    ["https://demo.example.app.evil.example", false],
    ["https://demo.example.app, https://evil.example", false],
    [EDITOR, true],
  ])("%s", async (origin, passes) => {
    const headers = {
      ...JSON_TYPE,
      ...cookie("admin"),
      Referer: `${EDITOR}/cms`,
      ...(origin === undefined ? {} : { Origin: origin }),
    };
    for (const line of ["POST /cms/open", "PUT /cms/pages/a", "DELETE /cms/pages/a"]) {
      const { status, text } = await gateOf()(line, headers);
      expect(short(status, text)).toStrictEqual(passes ? DONE : ORIGIN);
    }
  });

  it("compares with the parsed origin, however the option is written", async () => {
    const ask = gateOf(TABLE, { editorOrigin: "https://DEMO.example.app:443" });
    expect((await ask("POST /cms/open", WRITE)).status).toBe(200);
  });

  it("does not matter to a GET", async () => {
    const headers = { ...cookie("viewer"), Origin: "https://evil.example" };
    const { status, response } = await gateOf()("GET /cms/pages/a", headers);
    expect([status, plain(response).headers]).toStrictEqual([
      200,
      { ...headersOf(cmsPolicy), "content-type": "text/plain" },
    ]);
  });
});

describe("a write's content type", () => {
  it.each([
    ["application/json", true, false],
    ["Application/JSON", true, false],
    ["application/json; charset=utf-8", true, false],
    ["application/json;charset=UTF-8", true, false],
    ["application/json; charset=utf-16", false, false],
    ["application/jsonp", false, false],
    ["application/json, text/plain", false, false],
    ["text/plain; application/json", false, false],
    ["application/x-www-form-urlencoded", false, false],
    ["multipart/form-data; boundary=x", false, false],
    ["text/plain", false, false],
    ["", false, false],
    ["application/octet-stream", false, true],
    ["application/octet-stream; x=y", false, false],
  ])("%s", async (type, json, bytes) => {
    const headers = { ...cookie("editor"), Origin: EDITOR, "Content-Type": type };
    const one = await gateOf()("PUT /cms/pages/a", headers);
    const two = await gateOf()("PUT /cms/parts/1", headers);
    expect([short(one.status, one.text), short(two.status, two.text)]).toStrictEqual([
      json ? DONE : JSON_ONLY,
      bytes ? DONE : BYTES_ONLY,
    ]);
  });
});

describe("who is asked", () => {
  it.each<[Record<string, string>, Credential[], number]>([
    [{ Cookie: "a=1; s=admin" }, [{ kind: "cookie", cookie: "a=1; s=admin" }], 401],
    [bearer("admin"), [{ kind: "token", token: "admin" }], 200],
    [{ Authorization: "bEARER admin" }, [{ kind: "token", token: "admin" }], 200],
    [{ ...bearer("nobody"), ...cookie("admin") }, [{ kind: "token", token: "nobody" }], 401],
    [{ Authorization: "Basic YTpi", ...cookie("admin") }, [], 401],
    [{ Authorization: "Bearer", ...cookie("admin") }, [], 401],
    [{ Authorization: "Bearer a b", ...cookie("admin") }, [], 401],
    [{ Authorization: "", ...cookie("admin") }, [], 401],
    [{ Authorization: "Bearer admin, Bearer editor" }, [], 401],
  ])("%j", async (headers, wanted, status) => {
    const answer = await gateOf()("GET /cms/pages/a", headers);
    expect([asked, answer.status]).toStrictEqual([wanted, status]);
  });

  it("is nobody when identify answers a cookie with a token, or a token with a person", async () => {
    const swap = async (credential: Credential): Promise<Identity> => ({
      who:
        credential.kind === "cookie"
          ? { kind: "token", id: "t1", role: "admin", scope: "full" }
          : { kind: "person", id: "p1", role: "admin" },
      setCookie: ["s=1"],
    });
    const ask = gateOf(TABLE, { identify: swap });
    for (const headers of [cookie("admin"), bearer("admin")]) {
      const { status, text, response } = await ask("GET /cms/pages/a", headers);
      expect(short(status, text)).toStrictEqual(NOBODY);
      expect(response.headers.getSetCookie()).toStrictEqual([]);
    }
  });

  it("gives the handler the person, the parameters, the url and the nonce", async () => {
    const { response } = await gateOf()("PUT /cms/pages/a-1?x=y", {
      ...WRITE,
      ...cookie("editor"),
    });
    const { who, params, url, nonce, request } = ran[0] as GateContext;
    expect([who, params, url.href, request.method]).toStrictEqual([
      { kind: "person", id: "p1", role: "editor" },
      { id: "a-1" },
      `${EDITOR}/cms/pages/a-1?x=y`,
      "PUT",
    ]);
    expect(nonce).toBe(plain(response).nonce);
    await gateOf()("GET /cms/open", cookie("editor"));
    expect((ran[1] as GateContext).who).toBeNull();
  });
});

describe("every action, one request per cell", () => {
  const actions = Object.keys(ACTIONS) as (keyof typeof ACTIONS)[];
  it("answers 200 or 403 as the matrix says", async () => {
    const ask = gateOf(actions.map((name) => route("GET", `/cms/${name.toLowerCase()}`, name)));
    const people: Record<string, number[]> = {};
    for (const name of actions) {
      const statuses: number[] = [];
      for (const role of ROLES) {
        for (const headers of [cookie(role), bearer(role), bearer(`${role}.export`)]) {
          statuses.push((await ask(`GET /cms/${name.toLowerCase()}`, headers)).status);
        }
      }
      people[name] = statuses;
    }
    // Viewer, Editor, Publisher, Admin; in each a person, a token, an export token.
    const [Y, N] = [200, 403];
    const cells = (first: number, by: string) =>
      [0, 1, 2, 3].flatMap((index) => {
        if (by === "export") return [N, N, index >= first ? Y : N];
        return [index >= first ? Y : N, by === "both" && index >= first ? Y : N, N];
      });
    expect(people).toStrictEqual({
      see: cells(0, "both"),
      comment: cells(0, "both"),
      resolveComment: cells(1, "both"),
      editPage: cells(1, "both"),
      discardDraft: cells(1, "both"),
      restoreVersion: cells(1, "both"),
      takeLock: cells(1, "both"),
      takeOverLock: cells(2, "both"),
      arrangeRelease: cells(1, "both"),
      editMedia: cells(1, "both"),
      approve: cells(2, "both"),
      publish: cells(2, "both"),
      rebuild: cells(2, "both"),
      unpublish: cells(2, "both"),
      people: cells(2, "person"),
      invites: cells(2, "person"),
      cancelAdminInvite: cells(3, "person"),
      managePublishers: cells(3, "person"),
      makeSignInLink: cells(3, "person"),
      confirmHeld: cells(3, "person"),
      uploadSvg: cells(3, "both"),
      administer: cells(3, "person"),
      export: cells(0, "export"),
    });
  });
});

describe("the headers", () => {
  const cases: [string, Record<string, string>, number][] = [
    ["GET /cms/open", {}, 200],
    ["HEAD /cms/open", {}, 200],
    ["GET /cms/nothing", {}, 404],
    ["OPTIONS /cms/open", {}, 405],
    ["POST /cms/open", {}, 415],
    ["POST /cms/open", JSON_TYPE, 403],
    ["GET /cms/mine", {}, 401],
    ["DELETE /cms/pages/a", { ...WRITE, ...cookie("viewer") }, 403],
    ["GET /preview", {}, 404],
    ["GET /preview/a", {}, 401],
    ["GET /preview/a", cookie("viewer"), 200],
    ["GET /preview/a", bearer("viewer.export"), 403],
    ["POST /preview/a", {}, 405],
  ];
  it.each(cases)("%s %j", async (line, headers, status) => {
    const { response, text } = await gateOf()(line, headers);
    const wanted: Record<string, string> = {
      ...headersOf(line.includes(" /preview") ? previewPolicy : cmsPolicy),
      "content-type": status === 200 ? "text/plain" : "application/json",
    };
    if (status === 405) wanted.allow = line.includes("/preview") ? "GET, HEAD" : "GET, HEAD, POST";
    const { headers: got, nonce } = plain(response);
    expect([response.status, got]).toStrictEqual([status, wanted]);
    expect(Buffer.from(nonce, "base64")).toHaveLength(16);
    expect(text === "").toBe(line.startsWith("HEAD"));
  });

  it("the public host's 404 has them too", async () => {
    const one = await gateOf()("GET /cms", {}, PUBLIC);
    const two = await gateOf()("GET /preview/a", {}, PUBLIC);
    expect([plain(one.response).headers, plain(two.response).headers]).toStrictEqual([
      { ...headersOf(cmsPolicy), "content-type": "application/json" },
      { ...headersOf(previewPolicy), "content-type": "application/json" },
    ]);
  });

  it("uses a new nonce for each answer", async () => {
    const ask = gateOf();
    const nonces = new Set<string>();
    for (let count = 0; count < 20; count += 1) {
      nonces.add(plain((await ask("GET /cms/open")).response).nonce);
    }
    expect(nonces.size).toBe(20);
  });

  it("keeps four of a handler's headers and its cookies, and none that loosens ours", async () => {
    const loose = new Headers({
      "Content-Type": "text/html",
      Location: "/cms",
      Allow: "GET",
      "Retry-After": "600",
      "Cache-Control": "public",
      "Content-Security-Policy": "default-src *",
      "Referrer-Policy": "unsafe-url",
      "X-Robots-Tag": "all",
      "X-Content-Type-Options": "x",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Credentials": "true",
      "Netlify-CDN-Cache-Control": "public, max-age=60",
      "X-Anything": "1",
    });
    loose.append("Set-Cookie", "a=1; Path=/");
    loose.append("Set-Cookie", "b=2; Path=/");
    for (const [path, policy] of [
      ["/cms/loose", cmsPolicy],
      ["/preview/loose", previewPolicy],
    ] as const) {
      const handler = () => new Response("x", { status: 303, headers: loose });
      const { response } = await gateOf([route("GET", path, "open", { handler })])(`GET ${path}`);
      const { headers } = plain(response);
      delete headers["set-cookie"];
      expect([response.status, headers]).toStrictEqual([
        303,
        {
          ...headersOf(policy),
          "content-type": "text/html",
          location: "/cms",
          allow: "GET",
          "retry-after": "600",
        },
      ]);
      expect(response.headers.getSetCookie()).toStrictEqual(["a=1; Path=/", "b=2; Path=/"]);
    }
  });

  it("sends identify's cookies first, on a 200, a 403 and a 500", async () => {
    const own = (context: GateContext) => {
      if (context.url.search === "?throw") throw new Error("no");
      return new Response("done", { headers: { "Set-Cookie": "s=; Max-Age=0" } });
    };
    const ask = gateOf(
      [
        route("GET", "/cms/a", "see", { handler: own }),
        route("GET", "/cms/b", "administer", { handler: own }),
      ],
      {
        identify: async () => ({
          who: { kind: "person", id: "p1", role: "viewer" },
          setCookie: ["s=new", "t=new"],
        }),
      },
    );
    const got = [];
    for (const path of ["/cms/a", "/cms/b", "/cms/a?throw"]) {
      const { status, response } = await ask(`GET ${path}`, cookie("viewer"));
      got.push([status, response.headers.getSetCookie()]);
    }
    expect(got).toStrictEqual([
      [200, ["s=new", "t=new", "s=; Max-Age=0"]],
      [403, ["s=new", "t=new"]],
      [500, ["s=new", "t=new"]],
    ]);
  });
});

describe("what throws", () => {
  const boom = new Error("secret detail");
  const FAILED = [500, "server_error", "Something went wrong. Try again."];
  const handlers: [string, GateRoute["handler"]][] = [
    [
      "throws",
      () => {
        throw boom;
      },
    ],
    [
      "rejects",
      async () => {
        throw boom;
      },
    ],
    ["gives no Response", () => undefined as unknown as Response],
    ["gives Response.error()", () => Response.error()],
  ];
  it.each(handlers)(
    "a handler that %s: 500, reported once, nothing said",
    async (_name, handler) => {
      for (const [path, policy] of [
        ["/cms/a", cmsPolicy],
        ["/preview/a", previewPolicy],
      ] as const) {
        reported = [];
        const ask = gateOf([route("GET", path, "open", { handler })]);
        const { status, text, response } = await ask(`GET ${path}`);
        expect(short(status, text)).toStrictEqual(FAILED);
        expect(plain(response).headers).toStrictEqual({
          ...headersOf(policy),
          "content-type": "application/json",
        });
        expect(reported).toHaveLength(1);
      }
    },
  );

  it("identify that rejects: 500, and the handler does not run", async () => {
    const ask = gateOf(TABLE, { identify: () => Promise.reject(boom) });
    const { status, text } = await ask("GET /cms/pages/a", cookie("admin"));
    expect([short(status, text), reported, ran]).toStrictEqual([FAILED, [boom], []]);
    expect((await ask("GET /cms/open", cookie("admin"))).status).toBe(200);
  });

  // Test G of docs/tasks/09-sessions.md.
  it("identify is told of a row that is quiet, for every way to ask, and of no other", async () => {
    const told: [Credential, boolean][] = [];
    const table = [...TABLE, route("GET", "/cms/me", "signedIn", { quiet: true })];
    const ask = gateOf(table, {
      identify: (credential, quiet) => {
        told.push([credential, quiet]);
        return identify(credential);
      },
    });
    for (const line of ["GET /cms/me", "HEAD /cms/me", "GET /cms/mine", "GET /preview/a"]) {
      expect((await ask(line, cookie("viewer"))).status, line).toBe(200);
    }
    const by: Credential = { kind: "cookie", cookie: "s=viewer" };
    expect(told).toStrictEqual([
      ...[
        [by, true],
        [by, true],
        [by, false],
        [by, false],
      ],
    ]);
  });

  it("a table with a clash throws when the gate is made", () => {
    expect(() => gateOf([...TABLE, route("GET", "/cms/open", "administer")])).toThrow(
      "Two routes answer one request: GET /cms/open and GET /cms/open",
    );
  });
});

describe("errorResponse", () => {
  it("has the one shape, with the field only when given", async () => {
    const one = errorResponse(409, "stale", "A newer draft exists.");
    const two = errorResponse(400, "bad_value", "Choose a date.", "data.date");
    expect([one.status, one.headers.get("Content-Type"), await one.text()]).toStrictEqual([
      409,
      "application/json",
      '{"error":{"code":"stale","message":"A newer draft exists."}}',
    ]);
    expect([two.status, await two.text()]).toStrictEqual([
      400,
      '{"error":{"code":"bad_value","message":"Choose a date.","field":"data.date"}}',
    ]);
  });
});

// Review round 1.
describe("what identify and a handler can get wrong", () => {
  it.each(["s=secret\n; Path=/", "s=secret€"])("answers 500 to the cookie %j", async (bad) => {
    const signedIn = async (credential: Credential) => {
      const identity = await identify(credential);
      return identity && { ...identity, setCookie: ["t=1", bad, "u=1"] };
    };
    for (const [line, policy] of [
      ["GET /cms/pages/a", cmsPolicy],
      ["GET /preview/a", previewPolicy],
    ] as const) {
      reported = [];
      const { response, status, text } = await gateOf(TABLE, { identify: signedIn })(line, {
        Cookie: "s=admin",
      });
      expect(short(status, text)).toStrictEqual([
        500,
        "server_error",
        "Something went wrong. Try again.",
      ]);
      expect(plain(response).headers).toStrictEqual({
        ...headersOf(policy),
        "content-type": "application/json",
      });
      expect(reported).toStrictEqual([new Error("identify gave a cookie that cannot be sent.")]);
      expect(reported).not.toHaveProperty("0.cause");
    }
    expect(ran).toStrictEqual([]);
  });

  it.each(["service", undefined, "Person", "token"])("knows no cookie of kind %s", async (kind) => {
    const odd = { who: { kind, id: "x", role: "admin", scope: "full" } } as unknown as Identity;
    const ask = gateOf(TABLE, { identify: async () => odd });
    const { status, text } = await ask("GET /cms/pages/a", { Cookie: "s=admin" });
    expect(short(status, text)).toStrictEqual(NOBODY);
    expect(ran).toStrictEqual([]);
  });

  it("answers a HEAD whose GET has no body", async () => {
    const handler = () => new Response(null, { status: 302, headers: { Location: "/cms/open" } });
    const ask = gateOf([route("GET", "/cms/go", "open", { handler })]);
    expect((await ask("HEAD /cms/go")).status).toBe(302);
    expect(reported).toStrictEqual([]);
  });

  it("lets go of what a HEAD does not read, and reads it for a GET", async () => {
    let cancelled = 0;
    const handler = () => {
      const start = (controller: ReadableStreamDefaultController<Uint8Array>) => {
        controller.enqueue(new TextEncoder().encode("done"));
        if (cancelled === 0) return;
        controller.close();
      };
      const cancel = () => {
        cancelled += 1;
        return Promise.reject(new Error("the source is stuck"));
      };
      return new Response(new ReadableStream({ start, cancel }));
    };
    const ask = gateOf([route("GET", "/cms/file", "open", { handler })]);
    expect(await ask("HEAD /cms/file")).toMatchObject({ status: 200, text: "" });
    expect(cancelled).toBe(1);
    expect(await ask("GET /cms/file")).toMatchObject({ status: 200, text: "done" });
    expect(cancelled).toBe(1);
    expect(reported).toStrictEqual([]);
  });
});

describe("an address under /cms with no route (rule 12 of docs/tasks/15-editor-app.md)", () => {
  const opened = { "Sec-Fetch-Dest": "document" };
  const LOST = [404, "lost"];
  const JSON_404 = [
    404,
    '{"error":{"code":"not_found","message":"There is nothing at this address."}}',
  ];
  it.each<[string, string, RequestInit, unknown[]]>([
    ["opened", "https://demo.example.app/cms/x", { headers: opened }, LOST],
    ["opened, with a last slash", "https://demo.example.app/cms/", { headers: opened }, LOST],
    ["with no such header", "https://demo.example.app/cms/x", {}, JSON_404],
    [
      "in a frame",
      "https://demo.example.app/cms/x",
      { headers: { "Sec-Fetch-Dest": "iframe" } },
      JSON_404,
    ],
    [
      "by a script",
      "https://demo.example.app/cms/x",
      { headers: { "Sec-Fetch-Dest": "empty" } },
      JSON_404,
    ],
    [
      "sent a form",
      "https://demo.example.app/cms/x",
      { method: "POST", headers: opened },
      JSON_404,
    ],
    ["on the public host", "https://www.example.com/cms/x", { headers: opened }, JSON_404],
    ["outside /cms", "https://demo.example.app/preview/x", { headers: opened }, JSON_404],
  ])("%s", async (_name, address, init, wanted) => {
    const gate = createGate({
      routes: [],
      editorOrigin: "https://demo.example.app",
      publicOrigin: "https://www.example.com",
      identify: async () => null,
      lostPage: (nonce) => new Response(nonce === "" ? "" : "lost", { status: 404 }),
      report: () => undefined,
    });
    const response = await gate(new Request(address, init), new URL(address));
    expect([response.status, await response.text()]).toStrictEqual(wanted);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-security-policy")).toContain("'nonce-");
  });
});

// Rule 18 of docs/tasks/09-sessions.md: a write is checked again once its body is here.
describe("stillAllowed, for a write whose body took its time", () => {
  const editor = { kind: "person" as const, id: "p1", role: "editor" as const };
  const summary = async (response: Response | undefined) =>
    response === undefined ? undefined : [response.status, (await response.json()).error.code];

  // Asks once, the first look giving `first`; then the gate's own asking gives `later`.
  async function later(first: Identity | null, after: Identity | null, headers: object) {
    let looks = 0;
    const told: boolean[] = [];
    const contexts: GateContext[] = [];
    const ask = gateOf(
      [
        route("PUT", "/cms/pages/:id", "editPage", {
          handler: (context) => {
            contexts.push(context);
            return new Response("done");
          },
        }),
      ],
      {
        identify: async (_credential, quiet) => {
          told.push(quiet);
          looks += 1;
          return looks === 1 ? first : after;
        },
      },
    );
    const { status } = await ask("PUT /cms/pages/one", { ...WRITE, ...headers });
    expect(status).toBe(200);
    const again = await contexts[0]?.stillAllowed();
    return { told, again: await summary(again) };
  }

  it("is undefined while the person is as they were, and asks identify with quiet set", async () => {
    const { told, again } = await later({ who: editor }, { who: editor }, cookie("editor"));
    expect(again).toBeUndefined();
    expect(told).toStrictEqual([false, true]);
  });

  it("is 401 when they are removed or held, and 403 when their role is lowered", async () => {
    const viewer = { kind: "person" as const, id: "p1", role: "viewer" as const };
    expect((await later({ who: editor }, null, cookie("editor"))).again).toStrictEqual([
      401,
      "not_signed_in",
    ]);
    expect((await later({ who: editor }, { who: viewer }, cookie("editor"))).again).toStrictEqual([
      403,
      "not_allowed",
    ]);
  });

  it("is 401 when a token is now a person, or a person is now someone else", async () => {
    // The same id as the person's, so that only the kind of credential refuses.
    const token = {
      kind: "token" as const,
      id: "p1",
      role: "editor" as const,
      scope: "full" as const,
    };
    expect((await later({ who: token }, { who: editor }, bearer("editor"))).again).toStrictEqual([
      401,
      "not_signed_in",
    ]);
    const other = { kind: "person" as const, id: "p2", role: "editor" as const };
    expect((await later({ who: editor }, { who: other }, cookie("editor"))).again).toStrictEqual([
      401,
      "not_signed_in",
    ]);
  });
});

describe("the second look, more", () => {
  const editor = { kind: "person" as const, id: "p1", role: "editor" as const };
  it("is undefined on an open route, and asks nobody", async () => {
    let asked = 0;
    const again: unknown[] = [];
    const ask = gateOf(
      [
        route("POST", "/cms/open", "open", {
          handler: async ({ stillAllowed }) => {
            again.push(await stillAllowed());
            return new Response("done");
          },
        }),
      ],
      { identify: async () => ((asked += 1), null) },
    );
    expect((await ask("POST /cms/open", WRITE)).status).toBe(200);
    expect([again, asked]).toStrictEqual([[undefined], 0]);
  });
  it("sends the first look's cookies alone", async () => {
    let looks = 0;
    const ask = gateOf(
      [
        route("PUT", "/cms/pages/:id", "editPage", {
          handler: async ({ stillAllowed }) => (await stillAllowed()) ?? new Response("done"),
        }),
      ],
      { identify: async () => ({ who: editor, setCookie: [`s=${(looks += 1)}`] }) },
    );
    const answer = await ask("PUT /cms/pages/one", { ...WRITE, ...cookie("editor") });
    expect(looks).toBe(2);
    expect(answer.response.headers.getSetCookie()).toStrictEqual(["s=1"]);
  });
});

// Rule 22 of docs/tasks/09-sessions.md: a request from another site, or a prefetch, is no sign of work.
describe("quiet, for a request that is no sign that the person is at work", () => {
  it("is told so for each Sec-Fetch-Site, Sec-Fetch-Dest, Sec-Purpose and CMS-Quiet, and for a quiet row, and for no other", async () => {
    const told: boolean[] = [];
    const ask = gateOf(
      [
        route("GET", "/cms/mine", "signedIn"),
        route("GET", "/cms/quiet", "signedIn", { quiet: true }),
      ],
      {
        identify: (credential, quiet) => {
          told.push(quiet);
          return identify(credential);
        },
      },
    );
    const cases: [string, Record<string, string>, boolean][] = [
      ["same-origin", { "Sec-Fetch-Site": "same-origin" }, false],
      ["none", { "Sec-Fetch-Site": "none" }, false],
      ["absent", {}, false],
      ["cross-site", { "Sec-Fetch-Site": "cross-site" }, true],
      ["same-site", { "Sec-Fetch-Site": "same-site" }, true],
      ["prefetch", { "Sec-Purpose": "prefetch" }, true],
      // Task 11: a stored page's animated picture asks again and again, with nobody there.
      ["a script's own", { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "empty" }, false],
      ["a page opened", { "Sec-Fetch-Site": "none", "Sec-Fetch-Dest": "document" }, false],
      ...["image", "style", "font", "iframe", "script", "video", "object", "embed", ""].map(
        (dest): [string, Record<string, string>, boolean] => [
          `dest ${dest}`,
          { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": dest },
          true,
        ],
      ),
      ["prefetch;prerender", { "Sec-Purpose": "prefetch;prerender" }, true],
      // Task 19: what the editor asks for by itself.
      ["on a timer", { "Sec-Fetch-Site": "same-origin", "CMS-Quiet": "1" }, true],
    ];
    for (const [name, headers, quiet] of cases) {
      told.length = 0;
      expect((await ask("GET /cms/mine", { ...cookie("viewer"), ...headers })).status, name).toBe(
        200,
      );
      expect(told, name).toStrictEqual([quiet]);
    }
  });
});
