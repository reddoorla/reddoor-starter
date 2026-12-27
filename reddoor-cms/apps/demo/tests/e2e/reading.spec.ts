// Tests E14 to E16 of docs/tasks/13-reading.md: reading as someone signed in, on the tests' own
// server, and that nothing of that server is in the site's build.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { APP, EDITOR, SIGNED_IN, signIn } from "./helpers.ts";

const API = "/cms/api/v1";

test("E14 a person signed in lists the demo's documents; nobody else does", async ({ page }) => {
  const list = `${SIGNED_IN}${API}/documents`;
  expect((await page.goto(list))?.status()).toBe(401);
  await signIn(page.context(), "viewer");
  const answer = await page.goto(list);
  expect(answer?.status()).toBe(200);
  const { documents, more } = (await answer?.json()) as {
    documents: Record<string, unknown>[];
    more: boolean;
  };
  expect(more).toBe(false);
  expect(documents.map(({ title, url, status }) => [title, url, status])).toEqual([
    ["Home", "/", "live"],
    ["AED Programs", "/aed-programs", "live"],
    ["Grants & Community", "/community", "live"],
    ["Contact Us", "/contact", "live"],
    ["Our Story", "/our-story", "live"],
  ]);
  const token = (scope: string) => ({ Authorization: `Bearer cms-test-${scope}-editor` });
  expect((await page.request.get(list, { headers: token("full") })).status()).toBe(200);
  expect((await page.request.get(list, { headers: token("export") })).status()).toBe(403);
});

test("E15 every picture of every document is shown in a page of the editor's host", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  const ask = async (path: string) => {
    const answer = await page.request.get(`${SIGNED_IN}${API}/${path}`);
    expect(answer.status(), path).toBe(200);
    return answer.json() as Promise<Record<string, unknown>>;
  };
  const { documents } = (await ask("documents")) as { documents: { id: string }[] };
  const stored = new Set<string>();
  const signed: string[] = [];
  for (const { id } of documents) {
    const { live, pictures } = await ask(`documents/${id}`);
    const shown = pictures as Record<string, string>;
    for (const [url] of JSON.stringify(live).matchAll(/\/cms\/media\/[^"]+/g)) {
      stored.add(shown[url] ?? url);
    }
    signed.push(...Object.values(shown));
  }
  expect(stored.size).toBeGreaterThan(20);
  expect(signed.length).toBeGreaterThan(0);
  for (const url of signed) expect(url).toMatch(/&sig=/);
  // A page of that host with no policy of its own, since the editor has no page yet.
  await page.goto(`${SIGNED_IN}/contact`);
  const failed = await page.evaluate(
    (urls) =>
      Promise.all(
        urls.map(async (url) => {
          const image = new Image();
          image.src = url;
          return image.decode().then(
            () => "",
            () => url,
          );
        }),
      ),
    [...stored],
  );
  expect(failed.filter((url) => url !== "")).toEqual([]);
});

test("E16 what signs a test in is in the tests' server alone", async ({ request }) => {
  const holders = (dir: string): string[] => {
    if (!existsSync(dir)) throw new Error(`${dir} was not built`);
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (path === join(APP, ".svelte-kit/signed-in")) return [];
      if (statSync(path).isDirectory()) return holders(path);
      return readFileSync(path, "utf8").includes("cms-test-") ? [path] : [];
    });
  };
  for (const site of ["build", ".netlify", ".svelte-kit"]) {
    expect(holders(join(APP, site)), site).toEqual([]);
  }
  // The search finds it where it is.
  expect(holders(join(APP, ".svelte-kit/signed-in/output/server")).length).toBeGreaterThan(0);

  const admins: Record<string, string>[] = [
    { Cookie: "cms-test-role=admin" },
    { Authorization: "Bearer cms-test-full-admin" },
  ];
  for (const headers of admins) {
    const path = `${API}/schema`;
    expect((await request.get(`${SIGNED_IN}${path}`, { headers })).status()).toBe(200);
    expect((await request.get(`${EDITOR}${path}`, { headers })).status()).toBe(401);
  }
});
