import * as core from "@reddoorla/cms-core";
import { describe, expect, it } from "vitest";
import * as site from "./index.ts";

describe("@reddoorla/cms-sveltekit exports", () => {
  it("exports exactly NotFoundError, QueryError and createClient at runtime", () => {
    expect(Object.keys(site).sort()).toStrictEqual([
      "NotFoundError",
      "QueryError",
      "createClient",
      "createCms",
      "createMediaHandler",
      "editorHostRedirect",
      "resend",
    ]);
  });

  it("hands out the same objects as @reddoorla/cms-core", () => {
    expect(site.createClient).toBe(core.createClient);
    expect(site.NotFoundError).toBe(core.NotFoundError);
    expect(site.QueryError).toBe(core.QueryError);
  });
});
