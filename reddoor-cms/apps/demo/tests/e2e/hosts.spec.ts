// Tests E6 (its build check), E9, E10 and E11: the two hosts, what the built files hold, and the
// sitemap.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { APP, documents, EDITOR, PUBLIC } from "./helpers.ts";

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

test("E9 the health answer is on the editor's host alone; /cms and /preview are 404 on both", async ({
  request,
}) => {
  const health = `/cms/api/v1/health`;
  expect((await request.get(`${EDITOR}${health}`)).status()).toBe(200);
  expect((await request.get(`${PUBLIC}${health}`)).status()).toBe(404);
  expect(
    (
      await request.get(`${PUBLIC}${health}`, {
        headers: { "X-Forwarded-Host": "127.0.0.1:4173" },
      })
    ).status(),
  ).toBe(404);
  for (const host of [EDITOR, PUBLIC]) {
    expect((await request.get(`${host}/cms`)).status(), `${host}/cms`).toBe(404);
    expect((await request.get(`${host}/preview/contact`)).status(), `${host}/preview`).toBe(404);
  }
});

test("E10 no page's data holds the legacy field of home nobody renders", () => {
  const holders = built(join(APP, "build"))
    .filter((file) => /\.html$|__data\.json$/.test(file))
    .filter((file) =>
      readFileSync(file, "utf8").includes("Caltex Medical transformed our emergency preparedness"),
    )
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
});
