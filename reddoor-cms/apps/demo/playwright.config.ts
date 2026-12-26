import { defineConfig } from "@playwright/test";

// Rule 25. The tests run against the production build, served on two hosts of one server: the
// public one and the editor's. The key is a test key; the endpoint checks its signatures with it.
const IMAGE_KEY = "test-image-key-0123456789abcdefghij";
const PUBLIC_ORIGIN = "http://localhost:4173";
const EDITOR_ORIGIN = "http://127.0.0.1:4173";

// DEMO_CONTENT=content runs the same tests on the lead's real seeded folder, without seeding.
const CONTENT = process.env.DEMO_CONTENT;
const SEEDED_FOLDER = CONTENT ?? ".content-e2e";

const commands = [
  ...(CONTENT === undefined ? [`node scripts/seed.ts ${SEEDED_FOLDER} made`] : []),
  "vite build",
  "vite preview --host 0.0.0.0 --port 4173 --strictPort",
];

export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: !!process.env.CI,
  retries: 0,
  use: { baseURL: PUBLIC_ORIGIN },
  projects: [1280, 900, 390].map((width) => ({
    name: `${width}`,
    use: { viewport: { width, height: 900 } },
  })),
  webServer: {
    command: commands.join(" && "),
    url: EDITOR_ORIGIN,
    reuseExistingServer: false,
    env: {
      CMS_IMAGE_KEY: IMAGE_KEY,
      CMS_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
      CMS_EDITOR_ORIGIN: EDITOR_ORIGIN,
      CMS_CONTENT_DIR: SEEDED_FOLDER,
    },
  },
});
