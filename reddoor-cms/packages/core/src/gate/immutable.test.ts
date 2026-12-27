// Tests C of docs/tasks/15-editor-app.md: the one exemption from no-store, and who may ask for it.
import { describe, expect, it } from "vitest";
import { createGate } from "./gate.ts";
import type { GateRoute } from "./routes.ts";

const EDITOR = "https://demo.example.app";
const PATH = "/cms/app/app-0a1b2c3d.js";
const KEPT = "public, max-age=31536000, immutable";

const row = (more: Partial<GateRoute> = {}): GateRoute => ({
  method: "GET",
  path: PATH,
  access: "open",
  immutable: true,
  handler: () => new Response("x", { headers: { "Content-Type": "text/javascript" } }),
  ...more,
});
const make = (routes: GateRoute[]) =>
  createGate({
    routes,
    editorOrigin: EDITOR,
    publicOrigin: "https://www.example.com",
    identify: async () => null,
    report: () => undefined,
  });
async function ask(route: GateRoute, method = "GET", path = PATH, host = EDITOR) {
  const request = new Request(`${host}${path}`, { method });
  const { status, headers } = await make([route])(request, new URL(request.url));
  return [status, headers.get("cache-control")];
}
const answers = (status: number) => row({ handler: () => new Response(null, { status }) });

describe("a row that is immutable", () => {
  it("C1 is kept for good, and loses no other header", async () => {
    const both = await Promise.all(
      [row(), { ...row(), immutable: undefined } as unknown as GateRoute].map(async (route) => {
        const request = new Request(`${EDITOR}${PATH}`);
        const { headers } = await make([route])(request, new URL(request.url));
        const all = Object.fromEntries(headers);
        all["content-security-policy"] = (all["content-security-policy"] ?? "").replaceAll(
          /'nonce-[^']+'/g,
          "N",
        );
        return all;
      }),
    );
    expect(both[0]).toStrictEqual({ ...both[1], "cache-control": KEPT });
    expect(both[1]?.["cache-control"]).toBe("no-store");
    expect(Object.keys(both[0] ?? {}).sort()).toStrictEqual([
      "cache-control",
      "content-security-policy",
      "content-type",
      "referrer-policy",
      "x-content-type-options",
      "x-robots-tag",
    ]);
  });

  it.each<[string, () => Promise<unknown[]>, unknown[]]>([
    ["a HEAD", () => ask(row(), "HEAD"), [200, KEPT]],
    ["another method", () => ask(row(), "POST"), [405, "no-store"]],
    ["another name", () => ask(row(), "GET", "/cms/app/app-0a1b2c3e.js"), [404, "no-store"]],
    [
      "the public host",
      () => ask(row(), "GET", PATH, "https://www.example.com"),
      [404, "no-store"],
    ],
    ["a 404 of its handler", () => ask(answers(404)), [404, "no-store"]],
    ["a 204", () => ask(answers(204)), [204, "no-store"]],
    ["a redirect", () => ask(answers(302)), [302, "no-store"]],
    ["a 500", () => ask(answers(500)), [500, "no-store"]],
    [
      "a handler that throws",
      () => ask(row({ handler: () => Promise.reject(new Error("no")) })),
      [500, "no-store"],
    ],
    [
      "an answer that cannot be sent on",
      async () => {
        const used = new Response("x");
        await used.text();
        return ask(row({ handler: () => used }));
      },
      [500, "no-store"],
    ],
  ])("C2 %s", async (_, run, wanted) => {
    expect(await run()).toStrictEqual(wanted);
  });

  it("C3 is decided by the row: the same address without it is no-store", async () => {
    const plain = row();
    delete plain.immutable;
    expect(await ask(plain)).toStrictEqual([200, "no-store"]);
  });

  it.each<[Partial<GateRoute>, string]>([
    [{ access: "see" }, `GET ${PATH}`],
    [{ access: "signedIn" }, `GET ${PATH}`],
    [{ method: "POST" }, `POST ${PATH}`],
    [{ method: "DELETE" }, `DELETE ${PATH}`],
  ])("C4 is refused when the gate is made: %j", (more, line) => {
    expect(() => make([row(more)])).toThrow(`Only an open GET can be immutable: ${line}`);
  });
});
