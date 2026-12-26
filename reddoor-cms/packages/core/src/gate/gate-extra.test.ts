import { describe, expect, it } from "vitest";
import { createGate, type Credential, type GateOptions, type Identity } from "./gate.ts";
import { refusal, type Who } from "./roles.ts";
import { checkRoutes, matchPath, type GateContext, type GateRoute } from "./routes.ts";

// Rows beside roles.test.ts, routes.test.ts and gate.test.ts, one for each mutant they let live.
const EDITOR = "https://demo.example.app";
const JSON_TYPE = { "Content-Type": "application/json" };
const ADMIN = { Cookie: "s=admin" };

function setUp(more: Partial<GateRoute> = {}, options: Partial<GateOptions> = {}) {
  const ran: GateContext[] = [];
  const asked: Credential[] = [];
  const handler = (context: GateContext) => {
    ran.push(context);
    return new Response("done");
  };
  const routes: GateRoute[] = [
    { method: "GET", path: "/cms/open", access: "open", handler },
    { method: "GET", path: "/cms/pages/:id", access: "see", handler, ...more },
    { method: "PUT", path: "/cms/pages/:id", access: "editPage", handler },
    { method: "PUT", path: "/cms/parts/:n", access: "editMedia", body: "bytes", handler },
  ];
  const gate = createGate({
    routes,
    editorOrigin: EDITOR,
    publicOrigin: "https://www.example.com",
    identify: async (credential): Promise<Identity | null> => {
      asked.push(credential);
      if (credential.kind === "token") {
        return { who: { kind: "token", id: "t1", role: "admin", scope: "full" } };
      }
      return credential.cookie === "s=admin"
        ? { who: { kind: "person", id: "p1", role: "admin" } }
        : null;
    },
    report: () => undefined,
    ...options,
  });
  const ask = (line: string, headers: Record<string, string> = {}, host = EDITOR) => {
    const [method, path] = line.split(" ") as [string, string];
    const request = new Request(`${host}${path}`, { method, headers });
    return gate(request, new URL(request.url));
  };
  return { ask, asked, ran };
}

describe("refusal", () => {
  it("a person is never an export token, whatever else the object holds", () => {
    const odd = { kind: "person", id: "p1", role: "admin", scope: "export" } as Who;
    expect(refusal(odd, "export")).toBe("Only an export token can do this.");
  });
});

describe("matchPath", () => {
  it.each(["a~b", "a:b", "a\nb"])("does not take %j as an id", (id) => {
    expect(matchPath("/cms/x/:id", `/cms/x/${id}`)).toBeUndefined();
  });
});

const check = (path: string): string => {
  try {
    checkRoutes([{ method: "GET", path, access: "open", handler: () => new Response() }]);
  } catch (error) {
    return (error as Error).message;
  }
  return "";
};

describe("checkRoutes", () => {
  it.each([
    "/cms/2x",
    "/cms/a_b",
    "/cms/:idOf",
    "/cms/mediakit",
    "/cms/api/media",
    "/preview/media",
  ])("takes the path %s", (path) => {
    expect(check(path)).toBe("");
  });

  it.each([
    "x/cms/y",
    "/cms/xY",
    "/cms/x~y",
    "/cms/x\ny",
    "/cms/:id-x",
    "/cms/:id2",
    "/cms/:id\nx",
  ])("refuses the path %j", (path) => {
    expect(check(path)).toBe(`Not a path the gate can serve: ${path}`);
  });
});

describe("the gate", () => {
  it("matches the path as it was sent, and gives an id in its own case", async () => {
    const { ask, asked, ran } = setUp();
    expect((await ask("GET /cms/pages/%61", ADMIN)).status).toBe(404);
    expect((await ask("GET /cms/OPEN")).status).toBe(404);
    expect(asked).toStrictEqual([]);
    expect((await ask("GET /cms/pages/aB", ADMIN)).status).toBe(200);
    expect(ran.map(({ params }) => params)).toStrictEqual([{ id: "aB" }]);
  });

  it("compares the port when the editor's origin has one", async () => {
    const editorOrigin = `${EDITOR}:8443`;
    const { ask } = setUp({}, { editorOrigin });
    const at = async (host: string) => (await ask("GET /cms/open", {}, host)).status;
    expect([await at(editorOrigin), await at(EDITOR)]).toStrictEqual([200, 404]);
  });

  // A write to a row that is not open, with no cookie where it says so: 415, then 403, then 401.
  it.each<[Record<string, string>, number]>([
    [{}, 415],
    [JSON_TYPE, 403],
    [{ ...JSON_TYPE, ...ADMIN, Authorization: "Basic YTpi" }, 401],
    [{ ...JSON_TYPE, ...ADMIN, Authorization: "" }, 401],
  ])("a write with %j is refused before anyone is asked", async (headers, status) => {
    const { ask, asked, ran } = setUp();
    expect((await ask("PUT /cms/pages/a", headers)).status).toBe(status);
    expect([asked, ran]).toStrictEqual([[], []]);
  });

  it.each([
    "application/json charset=utf-8",
    "application/json;  charset=utf-8",
    "application/json;\tcharset=utf-8",
    "application/json ; charset=utf-8",
    "application/json; charset=utf8",
    'application/json; charset="utf-8"',
    "application/json; charset=utf-8; charset=utf-8",
    "application/json;",
    "application-json",
  ])("a JSON write as %j is a 415", async (type) => {
    const headers = { ...ADMIN, Origin: EDITOR, "Content-Type": type };
    expect((await setUp().ask("PUT /cms/pages/a", headers)).status).toBe(415);
  });

  it.each([
    ["application/octet-stream", 200],
    ["Application/Octet-Stream", 200],
    ["text/plain; application/octet-stream", 415],
    ["application/octet-stream; charset=utf-8", 415],
    ["application/octet-stream;", 415],
    ["application/octet_stream", 415],
    ["application-octet-stream", 415],
  ])("parts sent as %j, twice: %i", async (type, status) => {
    const { ask } = setUp();
    const headers = { ...ADMIN, Origin: EDITOR, "Content-Type": type };
    const one = await ask("PUT /cms/parts/1", headers);
    const two = await ask("PUT /cms/parts/2", headers);
    expect([one.status, two.status]).toStrictEqual([status, status]);
  });

  it.each<[Record<string, string>, Credential[], number]>([
    [{ Authorization: "Bearer !a/+=~" }, [{ kind: "token", token: "!a/+=~" }], 200],
    [{ Authorization: "Beareradmin" }, [], 401],
    [{ Authorization: "Bearer  admin" }, [], 401],
    [{ Authorization: "Bearer\tadmin" }, [], 401],
    [{ Authorization: "Bearer a\x7f" }, [], 401],
    [{ Authorization: "Bearer a\xe9" }, [], 401],
    [{ Cookie: "" }, [{ kind: "cookie", cookie: "" }], 401],
  ])("%j", async (headers, wanted, status) => {
    const { ask, asked } = setUp();
    const answer = await ask("GET /cms/pages/a", headers);
    expect([asked, answer.status]).toStrictEqual([wanted, status]);
  });

  it.each([201, 204])("sends a handler's %i as it is", async (status) => {
    const { ask } = setUp({ handler: () => new Response(null, { status }) });
    expect((await ask("GET /cms/pages/a", ADMIN)).status).toBe(status);
  });

  it.each(["/cms/x/preview/y", "/previewer"])(
    "%s does not get the preview's policy",
    async (path) => {
      const { headers } = await setUp().ask(`GET ${path}`);
      expect(headers.get("Content-Security-Policy")).toMatch(/; frame-ancestors 'none'$/);
    },
  );
});
