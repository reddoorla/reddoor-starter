// The browser tests in Firefox and WebKit, for where those are installed (docs/tasks/22-tags.md):
//   playwright test --config playwright.browsers.config.ts tags.spec.ts
import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config.ts";

const browsers = { firefox: devices["Desktop Firefox"], webkit: devices["Desktop Safari"] };
export default defineConfig({
  ...base,
  projects: Object.entries(browsers).flatMap(([name, device]) =>
    [1280, 900, 390].map((width) => ({
      name: `${name}-${width}`,
      use: { ...device, viewport: { width, height: 900 } },
    })),
  ),
});
