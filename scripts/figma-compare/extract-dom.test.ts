import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { routeProblem } from "./extract-dom.mjs";

const SCRIPT = join(import.meta.dirname, "extract-dom.mjs");

describe("routeProblem", () => {
  it("passes a route that answered 2xx and rendered at least one slice section", () => {
    expect(routeProblem({ route: "/", status: 200, sections: 3 })).toBeNull();
    expect(routeProblem({ route: "/about", status: 299, sections: 1 })).toBeNull();
  });

  it("fails a 404, naming the route and the status", () => {
    // The roalson-interests case: a 404 page still has nav and footer, so it
    // reported a success-shaped line before this check existed.
    const problem = routeProblem({ route: "/", status: 404, sections: 0 });
    expect(problem).toContain("/");
    expect(problem).toContain("404");
  });

  it("fails a navigation that returned no response, naming the route", () => {
    const problem = routeProblem({ route: "/donate", status: null, sections: 0 });
    expect(problem).toContain("/donate");
  });

  it("fails a 2xx page with no slice section, naming the route", () => {
    // A page that answered 200 but rendered no slices is not the comp; the
    // section count is the positive artifact only a rendering page produces.
    const problem = routeProblem({ route: "/about", status: 200, sections: 0 });
    expect(problem).toContain("/about");
    expect(problem).toContain("section[data-slice-type]");
  });
});

describe("ROUTES", () => {
  it("is required: unset, the script exits 2 naming ROUTES, before any browser", () => {
    // No default list: a default measures some other site's routes.
    const { ROUTES: _unset, ...env } = process.env;
    const r = spawnSync(process.execPath, [SCRIPT], { env, encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("ROUTES");
  });

  it("is required: empty, the script exits 2 naming ROUTES", () => {
    const r = spawnSync(process.execPath, [SCRIPT], {
      env: { ...process.env, ROUTES: " , " },
      encoding: "utf8",
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("ROUTES");
  });
});
