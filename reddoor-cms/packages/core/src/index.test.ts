import { expect, test } from "vitest";
import { CMS_SCHEMA_VERSION } from "./index.ts";

// Proves the runner finds and runs tests in a package; replaced by real suites.
test("the workspace runs a package's tests", () => {
  expect(CMS_SCHEMA_VERSION).toBe(1);
});
