// The one place that opens the seeded database and calls createCms (rule 14 of docs/tasks/07-demo.md).
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { directoryStore, loadSchema, openDb } from "@reddoorla/cms-core";
import { createCms, resend, type Route } from "@reddoorla/cms-sveltekit";
import {
  CMS_CONTENT_DIR,
  CMS_EDITOR_ORIGIN,
  CMS_IMAGE_KEY,
  CMS_MAIL_FROM,
  CMS_PUBLIC_ORIGIN,
  CMS_SECRET,
  CMS_SETUP_CODE,
  RESEND_API_KEY,
} from "$app/env/private";

const SITE_FILE = "site.db";
// Netlify's function runs from the bundle's root, where apps/demo/content is.
const DEFAULT_FOLDERS = ["content", "apps/demo/content"];

// The folder that holds the seeded site. Its file is checked here: libSQL makes an empty file
// when only the folder exists, and the build would then fail with "no such table".
function seededFolder(): string {
  const folders = CMS_CONTENT_DIR ? [CMS_CONTENT_DIR] : DEFAULT_FOLDERS;
  const found = folders.find((folder) => existsSync(join(folder, SITE_FILE)));
  if (found === undefined) {
    throw new Error(`No seeded site at ${folders.join(" or ")}. Run pnpm seed.`);
  }
  return resolve(found);
}

const folder = seededFolder();
const db = openDb({ url: `file:${join(folder, SITE_FILE)}`, readOnly: true });

const schema = loadSchema({
  customTypes: Object.values(
    import.meta.glob("../../../customtypes/*/index.json", { eager: true, import: "default" }),
  ),
  slices: Object.values(
    import.meta.glob("../slices/*/model.json", { eager: true, import: "default" }),
  ),
});

const routes: Route[] = [
  { type: "home", path: "/" },
  { type: "page", path: "/:uid" },
];

export const cms = createCms({
  db,
  schema,
  originals: directoryStore(join(folder, "media")),
  imageKey: CMS_IMAGE_KEY,
  publicOrigin: CMS_PUBLIC_ORIGIN,
  editorOrigin: CMS_EDITOR_ORIGIN,
  setupCode: CMS_SETUP_CODE,
  mail: resend(RESEND_API_KEY, CMS_MAIL_FROM),
  secret: CMS_SECRET,
  routes,
  onError: (error) => console.error(error),
});
