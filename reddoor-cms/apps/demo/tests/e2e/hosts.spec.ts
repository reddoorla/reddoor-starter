// Tests E6 (its build check), E9, E10 and E11: the two hosts, what the built files hold, and the
// sitemap.
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { APP, documents, EDITOR, KEY, PUBLIC, SEEDED } from "./helpers.ts";

function built(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? built(path) : [path];
  });
}

test("E6 no file under build/ holds prismic.io", () => {
  const holders = built(join(APP, "build"))
    .filter((file) => readFileSync(file, "utf8").includes("prismic.io"))
    .map((file) => file.slice(APP.length + 1));
  expect(holders).toEqual([]);
});

test("E9 the health answer is on the editor's host alone; /cms is 404 on both, and /preview asks who is there on the editor's", async ({
  request,
}) => {
  const health = `/cms/api/v1/health`;
  expect((await request.get(`${EDITOR}${health}`)).status()).toBe(200);
  expect((await request.get(`${PUBLIC}${health}`)).status()).toBe(404);
  // A 404, and no picture: the header is on what the function answers, not on pictures alone.
  const missing = await request.get(`${PUBLIC}/nope`);
  expect(missing.status()).toBe(404);
  expect(missing.headers()["x-robots-tag"]).toBe("noindex");
  expect(
    (
      await request.get(`${PUBLIC}${health}`, {
        headers: { "X-Forwarded-Host": "127.0.0.1:4173" },
      })
    ).status(),
  ).toBe(404);
  for (const host of [EDITOR, PUBLIC]) {
    expect((await request.get(`${host}/cms`)).status(), `${host}/cms`).toBe(404);
  }
  expect((await request.get(`${EDITOR}/preview/contact`)).status()).toBe(401);
  expect((await request.get(`${PUBLIC}/preview/contact`)).status()).toBe(404);
});

test("E10 the five pages are built, and no page's data holds what nobody renders", () => {
  const pages = built(join(APP, "build"))
    .filter((file) => file.endsWith(".html"))
    .map((file) => file.slice(join(APP, "build").length + 1));
  expect(pages.sort()).toEqual([
    "aed-programs.html",
    "community.html",
    "contact.html",
    "index.html",
    "our-story.html",
  ]);
  const holders = built(join(APP, "build"))
    .filter((file) => /\.html$|__data\.json$/.test(file))
    .filter((file) => {
      const text = readFileSync(file, "utf8");
      return (
        text.includes("Caltex Medical transformed our emergency preparedness") ||
        text.includes("alternate_languages")
      );
    })
    .map((file) => file.slice(APP.length + 1));
  expect(holders).toEqual([]);
});

test("E11 the sitemap holds exactly the five addresses, each with its lastmod; every page is noindex and has no canonical", async ({
  page,
  request,
}) => {
  for (const path of ["/", "/aed-programs", "/our-story", "/community", "/contact"]) {
    await page.goto(path);
    await expect(page.locator('meta[name="robots"][content="noindex"]'), path).toHaveCount(1);
    await expect(page.locator('link[rel="canonical"]'), path).toHaveCount(0);
  }

  const response = await request.get(`${PUBLIC}/sitemap.xml`);
  expect(response.status()).toBe(200);
  const body = await response.text();
  const found = [...body.matchAll(/<loc>([^<]*)<\/loc>\s*<lastmod>([^<]*)<\/lastmod>/g)].map(
    (match) => [match[1], match[2]],
  );
  const expected = documents
    .map((item) => [
      `${PUBLIC}${item.type === "home" ? "/" : `/${item.uid ?? ""}`}`,
      (item.last_publication_date ?? "").slice(0, 10),
    ])
    .sort();
  expect(found.sort()).toEqual(expected);
  expect(found).toHaveLength(5);
  expect(body.match(/<loc>/g)).toHaveLength(5);
});

test("E13 the built function finds apps/demo/content from its bundle's root, with no CMS_CONTENT_DIR", () => {
  const root = mkdtempSync(join(tmpdir(), "demo-bundle-"));
  try {
    mkdirSync(join(root, "apps/demo"), { recursive: true });
    symlinkSync(SEEDED, join(root, "apps/demo/content"));
    const entry = join(APP, ".netlify/v1/functions/sveltekit-render.mjs");
    const script = `const { default: run } = await import(${JSON.stringify(entry)});
      const answer = await run(new Request("${EDITOR}/cms/api/v1/health"), {});
      console.log(answer.status, await answer.text());
      process.exit(0);`;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: root,
      encoding: "utf8",
      env: { CMS_IMAGE_KEY: KEY, CMS_PUBLIC_ORIGIN: PUBLIC, CMS_EDITOR_ORIGIN: EDITOR },
    });
    expect(out.trim()).toBe('200 {"database":true}');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V12 only the word preview is the preview, and the site's own build has its config line", async ({
  request,
}) => {
  for (const word of ["previews", "Preview", "x"]) {
    expect((await request.get(`${PUBLIC}/${word}/contact`)).status(), word).toBe(404);
  }
  expect(await (await request.get(`${PUBLIC}/nope`)).text()).toMatch(/<script nonce="[^"]{24}">/);
});
