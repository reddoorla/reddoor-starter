import { describe, expect, it } from "vitest";
import { checkRoutes, matchPath, type GateRoute } from "./routes.ts";

const X = "/cms/x/:id";

describe("matchPath", () => {
  it.each([
    ["/cms", "/cms", {}],
    ["/cms", "/cms/", undefined],
    ["/cms", "/CMS", undefined],
    ["/cms", "//cms", undefined],
    ["/cms/x", "/cms/x", {}],
    ["/cms/x", "/cms/x/", undefined],
    ["/cms/x", "/cms//x", undefined],
    ["/cms/x", "/cms/%78", undefined],
    ["/cms/x", "/cms/x/y", undefined],
    [X, "/cms/x/aB_-9", { id: "aB_-9" }],
    [X, `/cms/x/${"a".repeat(64)}`, { id: "a".repeat(64) }],
    [X, `/cms/x/${"a".repeat(65)}`, undefined],
    [X, "/cms/x", undefined],
    [X, "/cms/x/", undefined],
    [X, "/cms/x/a/", undefined],
    [X, "/cms/x/a.b", undefined],
    [X, "/cms/x/a%2Fb", undefined],
    [X, "/cms/x/é", undefined],
    ["/cms/x/:id/y/:n", "/cms/x/a/y/2", { id: "a", n: "2" }],
    ["/preview/*", "/preview/a/b.c%20d/", { rest: "a/b.c%20d/" }],
    ["/preview/*", "/preview", undefined],
    ["/preview/*", "/preview/", undefined],
  ])("%s and %s", (pattern, path, params) => {
    expect(matchPath(pattern, path)).toStrictEqual(params);
  });
});

const row = (line: string): GateRoute => {
  const [method, path] = line.split(" ");
  return { method, path, access: "open", handler: () => new Response() } as unknown as GateRoute;
};
const check = (lines: string[]): string => {
  try {
    checkRoutes(lines.map(row));
  } catch (error) {
    return (error as Error).message;
  }
  return "";
};

describe("checkRoutes", () => {
  it.each([
    [["GET /cms", "GET /cms/*", "GET /preview", "GET /preview/*"]],
    [["GET /cms/x/:id", "PUT /cms/x/:id", "GET /cms/x", "GET /cms/x/:id/y"]],
    [["GET /cms/x/:id/y", "GET /cms/x/:id/z", "GET /cms/xy/a"]],
    [["GET /cms/x.json", "GET /cms/api/v1/sign-in"]],
    // No `:name` takes a dot, or more than 64 characters, on either side.
    [["GET /cms/app/:id", "GET /cms/app/index.html"]],
    [["GET /cms/app/index.html", "GET /cms/app/:id"]],
    // A plain segment may come twice, and names differ by case.
    [["GET /cms/x/y/x", "GET /cms/z/:id/:iD"]],
    [["GET /cms/app/:id", `GET /cms/app/${"a".repeat(65)}`]],
    [["GET /cms/app/:id/versions/:n", "GET /cms/app/:id"]],
  ])("takes %j", (lines) => {
    expect(check(lines)).toBe("");
  });

  it.each([
    ["GET /cms/x", "GET /cms/x"],
    ["GET /cms/x/:id", "GET /cms/x/new"],
    ["GET /cms/x/new", "PUT /cms/x/:id"],
    ["GET /cms/x/:id", "GET /cms/x/:name"],
    ["GET /cms/*", "GET /cms/x"],
    ["GET /cms/*", "GET /cms/x.json"],
    ["GET /cms/x/:id/y", "GET /cms/x/*"],
    ["GET /cms/x/:id/y", "GET /cms/:a/b/y"],
  ])("refuses %s beside %s", (one, two) => {
    expect(check(["GET /preview", one, two])).toBe(
      `Two routes answer one request: ${one} and ${two}`,
    );
  });

  it.each([
    "/",
    "cms",
    "/x",
    "/cmsx",
    "/cms/",
    "/cms//x",
    "/cms/X",
    "/cms/*/x",
    "/cms/x*",
    "/cms/:",
    "/cms/:Id",
    "/cms/a:id",
    "/cms/%78",
    "/cms/..",
    "/cms/media",
    "/cms/media/*",
    "/cms/x/:id/y/:id",
    "/cms/:a/:b/:a",
    "/cms/x/:rest/*",
  ])("refuses the path %s", (path) => {
    expect(check([`GET ${path}`])).toBe(`Not a path the gate can serve: ${path}`);
  });
});
