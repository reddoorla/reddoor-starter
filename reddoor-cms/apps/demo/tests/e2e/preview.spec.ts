// Tests V of docs/tasks/16-preview.md: the preview in a browser, on the tests' own build of the demo,
// beside the drafts that tests/signed-in/drafts.ts writes.
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { strip } from "@reddoorla/cms-core/tags";
import { BEACONS, PLANTS, SECRET, SWALLOWS, THIRD } from "../signed-in/plants.ts";
import {
  APP,
  DRAFTS,
  DRAFTS_PUBLIC,
  EDITOR,
  expectWords,
  KEY,
  PUBLIC,
  SEEDED,
  SIGNED_IN,
  signIn,
} from "./helpers.ts";

const SIGNED_IN_PUBLIC = "http://localhost:4174";
const PREVIEW = `${DRAFTS}/preview`;
const VIEWER = { Cookie: "cms-test-role=viewer" };
const COMMON = {
  "cache-control": "no-store",
  "cross-origin-opener-policy": "same-origin",
  "referrer-policy": "same-origin",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
};
const policyOf = (publicOrigin: string) =>
  [
    "default-src 'none'",
    "script-src 'nonce-*'",
    "script-src-attr 'unsafe-hashes' 'sha256-7dQwUgLau1NFCCGjfn9FsYptB6ZtWxJin6VohGIu20I='",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: ${publicOrigin}`,
    `media-src 'self' ${publicOrigin}`,
    "font-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join("; ");
const POLICY = policyOf(DRAFTS_PUBLIC);

/** All of an answer's headers but the server's own, with the nonce written as a star. */
function headersOf(headers: Record<string, string>): Record<string, string> {
  const servers =
    /^(connection|content-encoding|content-length|date|keep-alive|transfer-encoding|vary)$/;
  return Object.fromEntries(
    Object.entries(headers)
      .filter(([name]) => !servers.test(name))
      .map(([name, value]) => [name, value.replace(/'nonce-[\w+/]{22}=='/, "'nonce-*'")]),
  );
}

interface Seen {
  page: Page;
  urls: string[];
  blocked: string[];
  errors: string[];
}
/** A page signed in as a viewer that notes what it asks for, what the policy stops, and what fails. */
async function watched(browser: Browser, bypassCSP = false): Promise<Seen> {
  const context = await browser.newContext({
    bypassCSP,
    viewport: test.info().project.use.viewport,
  });
  await signIn(context, "viewer");
  const page = await context.newPage();
  const seen: Seen = { page, urls: [], blocked: [], errors: [] };
  page.on("request", (request) => seen.urls.push(request.url()));
  page.on("pageerror", (error) => seen.errors.push(error.message));
  await page.exposeFunction("sayBlocked", (what: string) => seen.blocked.push(what));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const say = (window as unknown as { sayBlocked: (what: string) => void }).sayBlocked;
      say(`${event.disposition} ${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
  return seen;
}
const apiCalls = ({ urls }: Seen) =>
  urls.filter((url) => new URL(url).pathname.startsWith("/cms/api"));

// On the server with no draft in it: every page as it is live.
const PAGES: [path: string, status: number, heading: string][] = [
  ["", 200, ""],
  ["/aed-programs", 200, "AED Programs"],
  ["/our-story", 200, "Our Story"],
  ["/community", 200, "Grants & Community"],
  ["/contact", 200, "Contact Us"],
  ["/nope", 404, "404"],
];
for (const [path, status, heading] of PAGES) {
  test(`V1 /preview${path} comes alive, and its policy stops nothing of its own`, async ({
    browser,
  }) => {
    const seen = await watched(browser);
    const { page } = seen;
    const answer = await page.goto(`${SIGNED_IN}/preview${path}`, { waitUntil: "load" });
    expect(answer?.status()).toBe(status);
    expect(headersOf((await answer?.allHeaders()) ?? {})).toEqual({
      ...COMMON,
      "content-security-policy": policyOf(SIGNED_IN_PUBLIC),
      "content-type": "text/html",
    });
    // With its tag (docs/tasks/22-tags.md).
    if (heading !== "") await expectWords(page.getByRole("heading", { level: 1 }), heading);
    await page.getByRole("button", { name: "Request Info", exact: true }).first().click();
    await expect(page.getByRole("heading", { level: 3, name: /^Contact / })).toBeVisible();
    await page.getByRole("button", { name: "close" }).last().click();
    await page.getByRole("button", { name: "toggle nav" }).click();
    const menu = page.getByRole("link").filter({ has: page.getByRole("heading", { level: 1 }) });
    await expect(menu).toHaveCount(4);
    expect(seen.blocked).toEqual([]);
    expect(seen.errors).toEqual([]);
    const hosts = new Set(
      seen.urls.filter((url) => !url.startsWith("data:")).map((url) => new URL(url).origin),
    );
    expect([SIGNED_IN, SIGNED_IN_PUBLIC]).toEqual(expect.arrayContaining([...hosts]));
  });
}

for (const name of Object.keys(PLANTS)) {
  test(`V2 raw HTML calls no API: ${name}`, async ({ browser }) => {
    const attack = async (bypassCSP: boolean) => {
      const seen = await watched(browser, bypassCSP);
      const answer = await seen.page.goto(`${PREVIEW}/plant-${name}`, { waitUntil: "load" });
      expect(answer?.status()).toBe(200);
      const press = async (selector: string) => {
        const target = seen.page.locator(selector).first();
        if ((await target.count()) > 0) await target.evaluate((node: HTMLElement) => node.click());
      };
      await press("#plant");
      await press("#again");
      await press("#plant");
      if (bypassCSP) await expect.poll(() => apiCalls(seen).length).toBeGreaterThan(0);
      // Nothing tells us that a call will not come, so it is given the time that one took above.
      else await seen.page.waitForTimeout(500);
      return seen;
    };
    // The control: with the policy off, the same page makes the call.
    await attack(true);
    const seen = await attack(false);
    expect(apiCalls(seen)).toEqual([]);
    expect(seen.blocked.length).toBeGreaterThan(0);
    expect(seen.blocked.filter((line) => !line.startsWith("enforce script-src"))).toEqual([]);
  });
}

test("V3 nothing on a preview tells another site of it", async ({ browser }) => {
  const visit = async (bypassCSP: boolean) => {
    const seen = await watched(browser, bypassCSP);
    await seen.page.context().route(`${THIRD}/**`, (route) => route.abort());
    // A request that the policy stops is still announced, so only the ones that were sent count.
    const sent: string[] = [];
    seen.page.on("requestfailed", (request) => {
      if (request.url().startsWith(THIRD) && !/csp/i.test(request.failure()?.errorText ?? "")) {
        sent.push(new URL(request.url()).pathname);
      }
    });
    await seen.page.goto(`${PREVIEW}/plant-beacons`, { waitUntil: "load" });
    return { page: seen.page, sent };
  };
  const all = [...BEACONS.matchAll(/third\.example(\/[\w./]+)/g)].map((match) => match[1]);
  const control = await visit(true);
  await expect.poll(() => control.sent.sort()).toEqual(all.sort());
  const held = await visit(false);
  await held.page.waitForTimeout(500);
  expect(held.sent).toEqual([]);
});

test("V4 the nonce is on SvelteKit's own script and on no imitation of it", async ({
  browser,
  request,
}) => {
  for (const name of [
    "",
    ...Object.keys({ ...PLANTS, ...SWALLOWS }).map((plant) => `/plant-${plant}`),
  ]) {
    const answer = await request.get(`${PREVIEW}${name}`, { headers: VIEWER });
    const [, nonce = "none"] =
      /'nonce-([^']+)'/.exec(answer.headers()["content-security-policy"] ?? "") ?? [];
    const html = await answer.text();
    const parts = html.split(nonce);
    expect(parts.length, name).toBe(3);
    expect(parts[0]?.endsWith('<meta property="csp-nonce" nonce="'), name).toBe(true);
    expect(parts[1]?.endsWith('<script nonce="'), name).toBe(true);
    expect(parts[2], name).toMatch(/^">\s*\{\s*__sveltekit_\w+ = \{/);
  }
  // As the browser read them: what it gave the nonce to is that script, or nothing.
  const seen = await watched(browser);
  for (const name of Object.keys({ ...PLANTS, ...SWALLOWS })) {
    await seen.page.goto(`${PREVIEW}/plant-${name}`, { waitUntil: "load" });
    const given = await seen.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("script[nonce]")]
        .filter((element) => element.nonce !== "")
        .map((element) => `${element.getAttribute("src")} ${element.textContent.trim()}`),
    );
    const own = /^null \{\s*__sveltekit_/;
    // "guess" has a nonce of its own making, which is not the page's.
    expect(given.filter((text) => !own.test(text)).length, name).toBe(name === "guess" ? 1 : 0);
    expect(given.length, name).toBeLessThanOrEqual(name === "guess" ? 2 : 1);
  }
  expect(apiCalls(seen)).toEqual([]);
});

const PATHS = ["/preview", "/preview/contact", "/preview/fair", "/preview/nope"];
test("V5 each refusal is the right one, for a page and for its data", async ({ request }) => {
  const refused = (code: string, message: string) => ({ error: { code, message } });
  const nothing = refused("not_found", "There is nothing at this address.");
  const stranger = refused("not_signed_in", "Sign in to do this.");
  const cases: [host: string, headers: Record<string, string>, status: number, body: unknown][] = [
    [DRAFTS, {}, 401, stranger],
    [DRAFTS, { Cookie: "cms-test-role=nobody" }, 401, stranger],
    [DRAFTS, { Authorization: "Bearer cms-test-export-admin" }, 403, undefined],
    [DRAFTS_PUBLIC, VIEWER, 404, nothing],
    [DRAFTS_PUBLIC, { ...VIEWER, "X-Forwarded-Host": "127.0.0.1:4175" }, 404, nothing],
  ];
  for (const [host, headers, status, body] of cases) {
    for (const path of PATHS.flatMap((page) => [page, `${page}/__data.json`])) {
      const answer = await request.get(`${host}${path}`, { headers });
      const text = await answer.text();
      expect(answer.status(), `${host}${path}`).toBe(status);
      if (body !== undefined) expect(JSON.parse(text)).toEqual(body);
      else expect(JSON.parse(text)).toMatchObject({ error: { code: "not_allowed" } });
      expect(headersOf(answer.headers())).toEqual({
        ...COMMON,
        "content-security-policy": POLICY,
        "content-type": "application/json",
      });
    }
  }
  const post = await request.post(`${PREVIEW}/contact`, { headers: { ...VIEWER, Origin: DRAFTS } });
  expect([post.status(), post.headers().allow]).toEqual([405, "GET, HEAD"]);
});

test("V6 a page is shown with the drafts of its own release, and no others", async ({
  browser,
}) => {
  const { page } = await watched(browser);
  const visit = async (path: string) => {
    const status = (await page.goto(`${PREVIEW}${path}`))?.status();
    const [heading] = await page.locator("h1").allTextContents();
    await page.getByRole("button", { name: "toggle nav" }).click();
    const menu = page.getByRole("link").filter({ has: page.getByRole("heading", { level: 1 }) });
    await expect(menu.first()).toBeVisible();
    const links = await menu.evaluateAll((all) =>
      all.map((link) => [link.textContent?.trim(), link.getAttribute("href")]),
    );
    // The tags of the words aside (docs/tasks/22-tags.md).
    return [status, strip(heading ?? ""), links.map(([text, href]) => [strip(text ?? ""), href])];
  };
  const fair = [
    [`${SECRET}: new`, "/fair"],
    [`${SECRET}: moved`, "/new-place"],
  ];
  const now = [
    ["AED Programs", "/aed-programs"],
    ["Our Story", "/our-story"],
    ["Grants & Community", "/community"],
    ["Contact Us", "/contact"],
  ];
  expect(await visit("/fair")).toEqual([200, `${SECRET}: the fair`, fair]);
  expect((await visit(""))[2]).toEqual(fair);
  expect(await visit("/new-place")).toEqual([200, `${SECRET}: the new place`, fair]);
  expect(await visit("/old-place")).toEqual([404, "404", fair]);
  // To be taken off the site: its own preview still shows it, with a link to it as well.
  const ends = [...fair, [`${SECRET}: gone`, "/ends"]];
  expect(await visit("/ends")).toEqual([200, `${SECRET}: coming down`, ends]);
  expect(await visit("/contact")).toEqual([200, "Contact Us", now]);
  expect(await visit("/broken")).toEqual([500, "500", now]);
});

test("V7 no public answer holds a draft, whatever is asked for with it", async ({ request }) => {
  const preview = () => request.get(`${PREVIEW}/fair`, { headers: VIEWER });
  expect(await (await preview()).text()).toContain(SECRET);
  const asks: Record<string, string>[] = [
    {},
    VIEWER,
    { ...VIEWER, "X-Forwarded-Host": "127.0.0.1:4175", "X-Sveltekit-Pathname": "/preview/fair" },
    { Cookie: "cms-test-role=admin; preview=1; io.prismic.preview=x; __prerender_bypass=x" },
    { Authorization: "Bearer cms-test-full-admin", Preview: "true" },
  ];
  // Live, never published, the address it will have, no such page.
  const paths = { "/old-place": 200, "/fair": 404, "/new-place": 404, "/nope": 404, "/": 200 };
  for (const [path, status] of Object.entries(paths)) {
    for (const headers of asks) {
      for (const query of ["", "?preview=true&draft=1&release=fair"]) {
        for (const at of [path, `${path === "/" ? "" : path}/__data.json`]) {
          // Beside a preview that is being drawn, in the same process.
          const [answer, beside] = await Promise.all([
            request.get(`${DRAFTS_PUBLIC}${at}${query}`, { headers }),
            preview(),
          ]);
          const text = await answer.text();
          const name = `${at}${query} ${JSON.stringify(headers)}`;
          expect(await beside.text(), name).toContain(SECRET);
          expect(text, name).not.toContain(SECRET);
          expect(text, name).not.toContain("Plant ");
          if (at === path) expect(answer.status(), name).toBe(status);
          expect(answer.headers()["content-security-policy-report-only"], name).toBeUndefined();
        }
      }
    }
  }
  // The same pages on the editor's host, where the cookie is one that the gate would take.
  const local = await request.get(`${DRAFTS}/old-place?preview=true`, { headers: VIEWER });
  expect(await local.text()).toContain("The old place");
});

test("V8 a link on a preview leads to the public page, as a whole page and not before", async ({
  browser,
}) => {
  const seen = await watched(browser);
  const { page } = seen;
  await page.goto(`${PREVIEW}/our-story`, { waitUntil: "load" });
  await page.getByRole("button", { name: "toggle nav" }).click();
  const link = page.getByRole("link", { name: "Contact Us" });
  await expect(link).toHaveAttribute("href", "/contact");
  const before = seen.urls.length;
  await link.hover();
  await page.waitForTimeout(300);
  expect(seen.urls.slice(before).filter((url) => url.includes("__data.json"))).toEqual([]);
  await link.click();
  await page.waitForURL(`${DRAFTS}/contact`);
  expect(seen.urls.slice(before).filter((url) => url.includes("__data.json"))).toEqual([]);
});

test("V9 a preview's own load can run again, and gives the draft", async ({ browser, request }) => {
  const { page } = await watched(browser);
  await page.goto(`${PREVIEW}/plant-script`, { waitUntil: "load" });
  const again = page.waitForResponse((answer) =>
    answer.url().includes("/preview/plant-script/__data.json"),
  );
  await page.locator("#reload").click();
  expect((await again).status()).toBe(200);
  await expectWords(page.getByRole("heading", { level: 1 }), "Plant script");

  const data = await request.get(`${PREVIEW}/fair/__data.json`, { headers: VIEWER });
  expect(await data.text()).toContain(`${SECRET}: the fair`);
  expect(headersOf(data.headers())).toEqual({
    ...COMMON,
    "content-security-policy": POLICY,
    "content-type": "application/json",
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

test("V10 the built public pages hold no nonce and no policy, and nothing of the tests' slice", () => {
  const html = files(join(APP, "build")).filter((file) => file.endsWith(".html"));
  expect(html).toHaveLength(5);
  for (const file of html) {
    expect(readFileSync(file, "utf8"), file).not.toMatch(/nonce|http-equiv|report-to/i);
  }
  const holders = (dir: string) =>
    files(join(APP, dir)).filter((file) =>
      /health\?plant|Draw it again|raw_html/.test(readFileSync(file, "utf8")),
    );
  for (const dir of ["build", ".netlify", ".svelte-kit/output"])
    expect(holders(dir), dir).toEqual([]);
  // The search finds it where it is.
  expect(holders(".svelte-kit/signed-in/output").length).toBeGreaterThan(0);
});

test("V11 PREVIEW_CSP changes no byte of what is built for the public", async () => {
  test.skip(test.info().project.name !== "1280", "It builds the demo, and no width is in it.");
  test.setTimeout(180_000);
  const out = join(APP, ".svelte-kit/csp/output");
  const build = async (more: Record<string, string>) => {
    const args = ["exec", "vite", "build", "--config", "tests/csp/vite.config.ts"];
    const env = {
      ...process.env,
      ...{ CMS_IMAGE_KEY: KEY, CMS_PUBLIC_ORIGIN: PUBLIC, CMS_EDITOR_ORIGIN: EDITOR },
      ...{ CMS_CONTENT_DIR: SEEDED, ...more },
    };
    await promisify(execFile)("pnpm", args, { cwd: APP, env });
    // Each build has a version of its own, the time it was made, and a name made from it.
    const text = readFileSync(join(out, "client/_app/version.json"), "utf8");
    const { version } = JSON.parse(text) as { version: string };
    const all = ["client", "prerendered"].flatMap((part) => files(join(out, part)));
    return Object.fromEntries(
      all.map((file) => {
        const whole = readFileSync(file, "latin1").replaceAll(version, "<version>");
        return [relative(out, file), whole.replaceAll(/__sveltekit_\w+/g, "<name>")];
      }),
    );
  };
  // The hook's own code holds the policy's text once. SvelteKit's options hold it with the line alone.
  const told = () => {
    const server = files(join(out, "server")).map((file) => readFileSync(file, "utf8"));
    return server.join("").match(/"report-to": ?\["cms-preview"\]/g)?.length ?? 0;
  };
  const without = await build({});
  const before = told();
  const withIt = await build({ WITH_CSP: "1" });
  expect(told()).toBeGreaterThan(before);
  expect(Object.keys(withIt).filter((file) => file.endsWith(".html"))).toHaveLength(5);
  expect(Object.keys(withIt)).toEqual(Object.keys(without));
  expect(Object.keys(withIt).filter((file) => withIt[file] !== without[file])).toEqual([]);
});
