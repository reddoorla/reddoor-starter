// Builds the app and writes all of it, the page and its files, into one module, dist/index.js. The
// hook imports that module, so a site's bundler takes it along like any other code. A folder that
// is read when a request comes would have to be named in each site's Netlify settings.
// Rules 1 to 3 of docs/tasks/15-editor-app.md.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build, type Rolldown } from "vite";
import { addresses, landings } from "./src/addresses.ts";
import { NONCE } from "./vite.config.ts";

const TYPES: Record<string, string> = {
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  png: "image/png",
  woff2: "font/woff2",
};

const root = import.meta.dirname;
// Whatever the caller's says: "development" or "test" would build Svelte's slower, larger code.
process.env.NODE_ENV = "production";
const { output } = (await build({ root, logLevel: "warn" })) as Rolldown.RolldownOutput;

let html = "";
const files: Record<string, { type: string; encoding: string; body: string }> = {};
for (const file of output) {
  const { fileName } = file;
  const content = file.type === "chunk" ? file.code : file.source;
  if (fileName === "index.html") {
    html = String(content);
    continue;
  }
  const type = TYPES[fileName.split(".").at(-1) ?? ""];
  if (type === undefined) throw new Error(`build.ts has no content type for ${fileName}`);
  files[fileName] =
    typeof content === "string"
      ? { type, encoding: "utf8", body: content }
      : { type, encoding: "base64", body: Buffer.from(content).toString("base64") };
}

const parts = html.split(NONCE);
if (parts.length < 3) throw new Error("The built page has no place for the nonce.");
await mkdir(join(root, "dist"), { recursive: true });
await writeFile(
  join(root, "dist/index.js"),
  `export const files = ${JSON.stringify(files, null, 1)};
export const addresses = ${JSON.stringify(addresses)};
export const landings = ${JSON.stringify(landings)};
const parts = ${JSON.stringify(parts)};
export const page = (nonce) => parts.join(nonce);
`,
);
