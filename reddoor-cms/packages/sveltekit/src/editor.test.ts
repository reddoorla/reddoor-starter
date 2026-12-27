// Tests A of docs/tasks/15-editor-app.md: the app's page and files, as rows of the gate's table.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import type { GateContext } from "@reddoorla/cms-core";
import { files, page } from "@reddoorla/cms-editor";
import { describe, expect, it } from "vitest";
import { editorRoutes, lostPage } from "./editor.ts";

const EDITOR = new URL("../../editor/", import.meta.url);
const names = Object.keys(files);
const run = (path: string) => {
  const route = editorRoutes().find((one) => one.path === path);
  if (route === undefined) throw new Error(`No row for ${path}`);
  return route.handler({ nonce: "N0+/==" } as GateContext);
};

describe("the editor app's rows", () => {
  it("A1 are the page at each address of the app, then each file, all open", () => {
    const shown = editorRoutes().map(({ method, path, access, immutable }) => [
      `${method} ${path}`,
      access,
      immutable,
    ]);
    expect(shown).toStrictEqual([
      ["GET /cms", "open", undefined],
      ["GET /cms/pages/:id", "open", undefined],
      ["GET /cms/help", "open", undefined],
      ...names.map((name) => [`GET /cms/app/${name}`, "open", true]),
    ]);
  });

  it("A2 has a hash in the name of every file, and the script, the styles, the font and two pictures", () => {
    expect(names.map((name) => name.replace(/-[\da-f]{8}\./, "-HASH.")).sort()).toStrictEqual([
      "app-HASH.js",
      "besley-latin-400-normal-HASH.woff2",
      "door-HASH.png",
      "favicon-HASH.png",
      "index-HASH.css",
    ]);
  });

  it("A3 answers every address with the same page, as HTML, holding the answer's nonce", async () => {
    const answers = await Promise.all(
      ["/cms", "/cms/pages/:id", "/cms/help"].map(async (path) => {
        const response = await run(path);
        return [response.status, response.headers.get("content-type"), await response.text()];
      }),
    );
    const wanted = [200, "text/html; charset=utf-8", page("N0+/==")];
    expect(answers).toStrictEqual([wanted, wanted, wanted]);
  });

  it("A9 answers a lost address with that page too, as a 404", async () => {
    const response = lostPage("N0+/==");
    expect([
      response.status,
      response.headers.get("content-type"),
      await response.text(),
    ]).toStrictEqual([404, "text/html; charset=utf-8", page("N0+/==")]);
  });

  it("A4 names only its own files, and puts the nonce on all that the policy asks one of", () => {
    const html = page("N0+/==");
    const tags = html.match(/<(?:script|link|meta property|style)[^>]*>/g) ?? [];
    expect(tags).toHaveLength(4);
    for (const tag of tags) {
      if (!tag.includes('rel="icon"')) expect(tag).toContain('nonce="N0+/=="');
    }
    const asked = [...html.matchAll(/(?:src|href)="([^"]*)"/g)].map((match) => match[1]);
    expect(asked).toHaveLength(3);
    for (const path of asked) expect(names.map((name) => `/cms/app/${name}`)).toContain(path);
    // No script or style in the page itself, and nothing left where a nonce goes.
    expect(html).not.toMatch(/<script[^>]*>[^<]|<style|\sstyle=|\son[a-z]+=|__NONCE__/);
  });

  it("A5 sends each file whole, with its type", async () => {
    const got = await Promise.all(
      names.map(async (name) => {
        const response = await run(`/cms/app/${name}`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        const sha = createHash("sha256").update(bytes).digest("hex");
        return [name.split(".").at(-1), response.headers.get("content-type"), sha];
      }),
    );
    const source = async (path: string) =>
      createHash("sha256")
        .update(await readFile(new URL(path, EDITOR)))
        .digest("hex");
    const text = (type: string) => {
      const file = Object.values(files).find((one) => one.type === type);
      return createHash("sha256")
        .update(file?.body ?? "")
        .digest("hex");
    };
    const [js, css] = ["text/javascript; charset=utf-8", "text/css; charset=utf-8"];
    const besley = "node_modules/@fontsource/besley/files/besley-latin-400-normal.woff2";
    expect(got.sort()).toStrictEqual(
      [
        ["js", js, text(js)],
        ["css", css, text(css)],
        ["png", "image/png", await source("src/door.png")],
        ["png", "image/png", await source("src/favicon.png")],
        ["woff2", "font/woff2", await source(besley)],
      ].sort(),
    );
  });

  it("A6 gives a new answer each time: a body can be sent once", async () => {
    for (const path of ["/cms", `/cms/app/${names[0]}`]) {
      const [one, two] = [await run(path), await run(path)];
      expect(await one.text()).toBe(await two.text());
    }
  });

  it("A7 needs nothing at a site: the built module imports nothing, and the package depends on nothing", async () => {
    const built = await readFile(new URL("dist/index.js", EDITOR), "utf8");
    expect(
      built.split("\n").filter((line) => /^\s*(?:import|export .* from)\b/.test(line)),
    ).toEqual([]);
    const manifest = JSON.parse(await readFile(new URL("package.json", EDITOR), "utf8")) as object;
    expect(manifest).not.toHaveProperty("dependencies");
    expect(manifest).toHaveProperty("files", ["dist", "index.d.ts", "OFL.txt"]);
  });

  it("A8 nothing in the app writes HTML from a string", async () => {
    const src = new URL("src/", EDITOR);
    const found: string[] = [];
    for (const name of await readdir(src)) {
      if (!/\.(?:svelte|ts)$/.test(name)) continue;
      const text = await readFile(new URL(name, src), "utf8");
      if (/\{@html|innerHTML|outerHTML|insertAdjacent|document\.write/.test(text)) found.push(name);
    }
    expect(found).toStrictEqual([]);
  });
});
