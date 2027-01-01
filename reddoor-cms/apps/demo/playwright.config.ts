import { defineConfig } from "@playwright/test";

// Rule 25. The tests run against the production build, served on two hosts of one server: the
// public one and the editor's. The key is a test key; the endpoint checks its signatures with it.
const IMAGE_KEY = "test-image-key-0123456789abcdefghij";
// All that is started here gets the variables of this shell, and one may hold a real key.
process.env.RESEND_API_KEY = "";
const PUBLIC_ORIGIN = "http://localhost:4173";
const EDITOR_ORIGIN = "http://127.0.0.1:4173";

// DEMO_CONTENT=content runs the same tests on the lead's real seeded folder, without seeding.
const CONTENT = process.env.DEMO_CONTENT;
const SEEDED_FOLDER = CONTENT ?? ".content-e2e";

// The editor app first: the hook serves what it was last built to. The second server starts after
// the first one answers, so it finds the same build.
const commands = [
  "pnpm --filter @reddoorla/cms-editor build",
  ...(CONTENT === undefined ? [`node scripts/seed.ts ${SEEDED_FOLDER} made`] : []),
  "vite build",
  "vite preview --host 0.0.0.0 --port 4173 --strictPort",
];

// The same demo on two hosts more, built so that a test can sign in (tests/signed-in). It has a
// folder and a build of its own: what a test writes there is seen by no other test's server.
const SIGNED_IN_PUBLIC = "http://localhost:4174";
const SIGNED_IN_EDITOR = "http://127.0.0.1:4174";
const SIGNED_IN_FOLDER = ".content-signed-in";
// The same build once more, on a folder that holds drafts (tests/signed-in/drafts.ts).
const DRAFTS_PUBLIC = "http://localhost:4175";
const DRAFTS_EDITOR = "http://127.0.0.1:4175";
const DRAFTS_FOLDER = ".content-drafts";
const SIGNED_IN_VITE = "--config tests/signed-in/vite.config.ts";

export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: !!process.env.CI,
  retries: 0,
  // CI keeps what a red test leaves: the page as it was, in words and as a picture. Every open window
  // gets a picture, so the lower numbers may be of earlier tests; the last one is the red test.
  use: { baseURL: PUBLIC_ORIGIN, screenshot: "only-on-failure" },
  projects: [1280, 900, 390].map((width) => ({
    name: `${width}`,
    use: { viewport: { width, height: 900 } },
  })),
  webServer: [
    {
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
    {
      command: [
        `node scripts/seed.ts ${SIGNED_IN_FOLDER} made`,
        `vite build ${SIGNED_IN_VITE}`,
        // To this machine alone: it signs in whoever asks.
        `vite preview ${SIGNED_IN_VITE} --host 127.0.0.1 --port 4174 --strictPort`,
      ].join(" && "),
      url: SIGNED_IN_EDITOR,
      reuseExistingServer: false,
      env: {
        CMS_IMAGE_KEY: IMAGE_KEY,
        CMS_PUBLIC_ORIGIN: SIGNED_IN_PUBLIC,
        CMS_EDITOR_ORIGIN: SIGNED_IN_EDITOR,
        CMS_CONTENT_DIR: SIGNED_IN_FOLDER,
      },
    },
    {
      // Playwright starts these one after another, so the build above is there.
      command: [
        `node scripts/seed.ts ${DRAFTS_FOLDER} made`,
        `node tests/signed-in/drafts.ts ${DRAFTS_FOLDER}`,
        // To this machine alone: it signs in whoever asks. Vite would refuse a second server of one
        // config without --bypass-lock.
        `vite preview ${SIGNED_IN_VITE} --host 127.0.0.1 --port 4175 --strictPort --bypass-lock`,
      ].join(" && "),
      url: DRAFTS_EDITOR,
      reuseExistingServer: false,
      env: {
        CMS_IMAGE_KEY: IMAGE_KEY,
        CMS_PUBLIC_ORIGIN: DRAFTS_PUBLIC,
        CMS_EDITOR_ORIGIN: DRAFTS_EDITOR,
        CMS_CONTENT_DIR: DRAFTS_FOLDER,
      },
    },
    {
      // The real createCms, over a database that can be written (docs/tasks/09-sessions.md, tests B).
      command: "node tests/sessions/server.ts 4176",
      url: "http://127.0.0.1:4176/start",
      reuseExistingServer: false,
    },
  ],
});
