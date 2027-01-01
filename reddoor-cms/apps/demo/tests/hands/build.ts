// The editor's script as it is built for a site, but for copies.ts beside this. It is made in the
// test's own process, and given to the browser in place of the one the server has: no server ever
// holds it, and no option of the real build makes it. Rule 11 of docs/tasks/24-working-copy.md.
import { fileURLToPath } from "node:url";
import { build, type Rolldown } from "vite";
import type { Page } from "@playwright/test";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
let made: Promise<string> | undefined;

async function make(): Promise<string> {
  const before = process.env.NODE_ENV;
  // As packages/editor/build.ts does.
  process.env.NODE_ENV = "production";
  let swapped = 0;
  let output: Rolldown.RolldownOutput;
  try {
    output = (await build({
      root: at("../../../../packages/editor"),
      logLevel: "warn",
      plugins: [
        {
          name: "hands",
          enforce: "pre",
          resolveId(source, importer) {
            if (source !== "./copies.svelte.ts" || !importer?.includes("/Page.svelte")) return;
            swapped += 1;
            return at("./copies.ts");
          },
        },
      ],
    })) as Rolldown.RolldownOutput;
  } finally {
    // As it was, absent included: assigning undefined would leave the text "undefined".
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  }
  const [script, ...more] = output.output.filter((file) => file.type === "chunk");
  if (script === undefined || more.length > 0 || swapped === 0) throw new Error("Not the app.");
  return script.code;
}

export const script = (): Promise<string> => (made ??= make());

/** From here on the app that `page` loads gives its open page's working copy as `cmsHands`. */
export async function giveHands(page: Page): Promise<void> {
  const body = await script();
  await page.route("**/cms/app/app-*.js", (route) =>
    route.fulfill({ body, contentType: "text/javascript; charset=utf-8" }),
  );
}
