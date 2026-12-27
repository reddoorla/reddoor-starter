// Tests B of docs/tasks/15-editor-app.md: the editor app in a browser, on the tests' own server.
// Most answers of the API are made here, so that each state can be had; B1 and B2 use the real one.
import { expect, test, type Page, type Route } from "@playwright/test";
import { axe, EDITOR, SIGNED_IN, signIn } from "./helpers.ts";

const CMS = `${SIGNED_IN}/cms`;
const LIST = /\/cms\/api\/v1\/documents(?:\?|$)/;
const ONE = "**/cms/api/v1/documents/*";
const FAILED = "We couldn't load this. Check your connection.";
const HOSTILE = `<img src=x onerror="planted=1"><b>Bold</b> & co`;

type Doc = Record<string, unknown>;
const doc = (id: string, more: Doc = {}): Doc => ({
  id,
  type: "page",
  lang: "en-us",
  title: `Title ${id}`,
  uid: id,
  url: `/${id}`,
  status: "live",
  on_site: true,
  archived: false,
  release: null,
  changed: { by: "Erik", at: "2026-01-02T12:00:00.000Z" },
  ...more,
});
const MIXED = [
  doc("home", { type: "home", title: "Home", url: "/", status: "changed" }),
  doc("a", { status: "changed", release: { id: "r1", name: "Contact fixes" } }),
  doc("b", { status: "draft", release: { id: "next-publish", name: "Next publish" } }),
  doc("c", { status: "unpublished", archived: true, changed: { by: "system:import", at: "no" } }),
  doc("d", { title: "Every ".repeat(33), url: null }),
  doc("e", { title: "x".repeat(200), url: `/${"y".repeat(300)}` }),
  doc("f", { title: HOSTILE, url: `/${HOSTILE}`, release: { id: "r2", name: HOSTILE } }),
];
const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});
const listOf = (documents: Doc[], more = false) => json({ documents, more });
const refused = (status: number, message: string) =>
  json({ error: { code: "x", message } }, status);

const answerList =
  (...answer: Parameters<typeof listOf>) =>
  (page: Page) =>
    page.route(LIST, (route) => route.fulfill(listOf(...answer)));
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const row = (page: Page, name: string) => page.locator("main li").getByRole("link", { name });
const field = (page: Page) => page.getByRole("searchbox", { name: "Search by title or text" });
const said = (page: Page) => page.getByRole("status");

// Every screen and every state it can be in: how to come there, and what then shows.
interface State {
  at?: string;
  prepare?: (page: Page) => Promise<unknown>;
  act?: (page: Page) => Promise<unknown>;
  shows: string;
}
const STATES: Record<string, State> = {
  "the list": { prepare: answerList(MIXED), shows: "7 pages" },
  "a list that is not whole": {
    prepare: answerList(MIXED, true),
    shows: "Showing the 7 pages changed last. Search to find the others.",
  },
  loading: { prepare: (page) => page.route(LIST, () => undefined), shows: "Loading pages…" },
  empty: { prepare: answerList([]), shows: "No pages to show." },
  "no results": {
    at: "?q=aed&archived=true",
    prepare: answerList([]),
    shows: "Nothing matches 'aed'.",
  },
  failed: { prepare: (page) => page.route(LIST, (route) => route.abort()), shows: FAILED },
  refused: {
    prepare: (page) =>
      page.route(LIST, (route) =>
        route.fulfill(refused(403, "You need to be a publisher to do this.")),
      ),
    shows: "You need to be a publisher to do this.",
  },
  "signed out": {
    prepare: (page) => page.context().clearCookies(),
    shows: "You're not signed in",
  },
  "a page": {
    at: "/pages/f",
    prepare: (page) => page.route(ONE, (route) => route.fulfill(json(MIXED[6]))),
    shows: "Its blocks and fields can't be edited here yet.",
  },
  "a page loading": {
    at: "/pages/f",
    prepare: (page) => page.route(ONE, () => undefined),
    shows: "Loading the page…",
  },
  "a page failed": {
    at: "/pages/f",
    prepare: (page) => page.route(ONE, (route) => route.fulfill({ status: 500 })),
    shows: FAILED,
  },
  "a page that is not there": { at: "/pages/nope", shows: "There is no page at this address." },
  "a mistyped address": { at: "/people", shows: "There is no page at this address." },
  help: { at: "/help", shows: "Help" },
};

async function open(page: Page, { at = "", prepare, act, shows }: State): Promise<void> {
  await signIn(page.context(), "viewer");
  await prepare?.(page);
  await page.goto(CMS + at);
  await expect(page.locator("main").getByText(shows, { exact: true })).toBeVisible();
  await act?.(page);
}
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 900;
async function openMenu(page: Page): Promise<void> {
  if (isPhone(page)) await page.getByRole("button", { name: "Menu" }).click();
}

// The browser's own report of everything a policy stopped.
async function watchPolicy(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const stopped: string[] = [];
    Object.assign(window, { stopped });
    addEventListener("securitypolicyviolation", ({ violatedDirective, blockedURI }) =>
      stopped.push(`${violatedDirective} ${blockedURI}`),
    );
  });
  return () => page.evaluate(() => (window as unknown as { stopped: string[] }).stopped);
}

test("B1 a person signed in sees the site's pages by type, with nothing stopped by the policy", async ({
  page,
}) => {
  const stopped = await watchPolicy(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await signIn(page.context(), "viewer");
  await page.goto(CMS);
  await expect(page.locator("main li")).toHaveCount(5);
  await expect(page).toHaveTitle("Pages · Reddoor CMS");
  const groups = await page
    .getByRole("region")
    .evaluateAll((all) =>
      all.map((one) => [
        one.querySelector("h2")?.textContent,
        [...one.querySelectorAll("a")].map((link) => link.textContent),
      ]),
    );
  expect(groups).toEqual([
    ["Home", ["Home"]],
    ["Page", ["AED Programs", "Grants & Community", "Contact Us", "Our Story"]],
  ]);
  await expect(page.locator("main li").nth(1)).toHaveText(
    /^\s*AED Programs\s*\/aed-programs\s*Live\s*Edited .+ by Reddoor\s*$/,
  );
  await expect(said(page)).toHaveText("5 pages");
  const door = page.getByRole("img", { name: "Reddoor CMS" });
  expect(await door.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  expect(
    await page.evaluate(async () => {
      await document.fonts.ready;
      return [...new Set([...document.fonts].map(({ status }) => status))];
    }),
  ).toEqual(["loaded"]);
  expect([await stopped(), errors]).toEqual([[], []]);
});

test("B2 every address answers a reload and a deep link; an unknown one is a 404", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  await page.goto(CMS);
  await row(page, "Contact Us").click();
  await expect(heading(page, "Contact Us")).toBeVisible();
  const path = new URL(page.url()).pathname;
  expect(path).toMatch(/^\/cms\/pages\/[\w-]+$/);
  expect((await page.reload())?.status()).toBe(200);
  await expect(heading(page, "Contact Us")).toBeVisible();
  await expect(page).toHaveTitle("Contact Us · Reddoor CMS");
  expect((await page.goto(`${CMS}?q=grants`))?.status()).toBe(200);
  await expect(field(page)).toHaveValue("grants");
  await expect(row(page, "Grants & Community")).toBeVisible();
  expect((await page.goto(`${CMS}/help`))?.status()).toBe(200);
  await expect(heading(page, "Help")).toBeVisible();
  for (const unknown of ["/pages", "/people", "/help/x", "/app/app-00000000.js", "/pages/a.b"]) {
    expect((await page.goto(CMS + unknown))?.status(), unknown).toBe(404);
    await expect(heading(page, "Page not found")).toBeVisible();
  }
  await page.getByRole("link", { name: "All pages" }).click();
  await expect(row(page, "Contact Us")).toBeVisible();
  // What somebody types for /cms, and a script's own question, which gets JSON. Two slashes, since
  // the demo's own route sends one slash on before the hook sees it.
  await page.goto(`${CMS}//?q=grants`);
  await expect(row(page, "Grants & Community")).toBeVisible();
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/cms?q=grants");
  const asked = await page.evaluate(async () => {
    const response = await fetch("/cms/people");
    return [response.status, ((await response.json()) as { error: { code: string } }).error.code];
  });
  expect(asked).toEqual([404, "not_found"]);
});

test("B3 the files are kept for good, the page never is, and a second opening asks for no file", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  const seen: [string, string | null][] = [];
  page.on("response", async (response) => {
    const { pathname } = new URL(response.url());
    if (!pathname.startsWith("/cms") || pathname.includes("/api/")) return;
    const kept = (await response.allHeaders())["cache-control"] ?? null;
    seen.push([pathname.replace(/-[\da-f]{8}/, ""), kept]);
  });
  await page.goto(CMS);
  await expect(page.locator("main li")).toHaveCount(5);
  await page.goto(`${CMS}/help`);
  await expect(heading(page, "Help")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const sent = await page.evaluate(() =>
    (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
      .filter(({ name }) => name.includes("/cms/app/"))
      .map(({ transferSize }) => transferSize),
  );
  expect(sent.length).toBeGreaterThanOrEqual(3);
  expect(new Set(sent)).toEqual(new Set([0]));
  const forGood = "public, max-age=31536000, immutable";
  const files = seen.filter(([path]) => path.startsWith("/cms/app/"));
  expect(files.length).toBeGreaterThanOrEqual(4);
  expect(new Set(files.map(([, kept]) => kept))).toEqual(new Set([forGood]));
  expect(new Map(seen.filter((one) => !files.includes(one)))).toEqual(
    new Map([
      ["/cms", "no-store"],
      ["/cms/help", "no-store"],
    ]),
  );
});

// Threat row 16.
test("B4 a page on another origin cannot frame /cms", async ({ page }) => {
  const other = "http://localhost:4174/other";
  const frame = async (path: string) => {
    await page.route(other, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<h1>Other</h1><iframe src="${SIGNED_IN}${path}" onload="loaded=1"></iframe>`,
      }),
    );
    await page.goto(other);
    await page.waitForFunction(() => "loaded" in window);
    return page.frames()[1]?.evaluate(() => [location.href, document.title]);
  };
  for (const path of ["/cms", "/cms/help", "/cms/pages/a", "/cms/nothing", "/cms/api/v1/health"]) {
    expect((await frame(path))?.[0], path).toBe("chrome-error://chromewebdata/");
  }
  // The same frame shows the same answer once that one line of the policy is gone.
  await page.route(`${SIGNED_IN}/cms/help`, async (route) => {
    const response = await route.fetch();
    const headers = response.headers();
    const policy = headers["content-security-policy"] ?? "";
    expect(policy).toContain("; frame-ancestors 'none'");
    headers["content-security-policy"] = policy.replace("; frame-ancestors 'none'", "");
    await route.fulfill({ response, headers });
  });
  expect((await frame("/cms/help"))?.[0]).toBe(`${SIGNED_IN}/cms/help`);
});

test("B5 the browser enforces the policy: what is planted in the page does not run", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  const stopped = await watchPolicy(page);
  const plant = async (nonce: boolean) => {
    await page.unroute(CMS);
    await page.route(CMS, async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      const given = /<script[^>]*nonce="([^"]+)"/.exec(body)?.[1];
      const script = `<script${nonce ? ` nonce="${given}"` : ""}>planted = 1</script>`;
      const image = `<img src="/cms/nothing.png" onerror="broke = 1">`;
      await route.fulfill({ response, body: body.replace("</body>", `${script}${image}</body>`) });
    });
    await page.goto(CMS);
    await expect(page.locator("main li")).toHaveCount(5);
    return page.evaluate(() => ["planted" in window, "broke" in window]);
  };
  expect(await plant(false)).toEqual([false, false]);
  expect((await stopped()).sort()).toEqual(["script-src-attr inline", "script-src-elem inline"]);
  // With the answer's own nonce the same script runs, so it is the policy that stopped it.
  expect(await plant(true)).toEqual([true, false]);
});

test("B6 a file loaded later, its styles and its preload work under the policy", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  const stopped = await watchPolicy(page);
  // The page and its policy are the real ones. The script is one that Vite could have built: it
  // imports, and it puts the nonce of the page's own tag on what it adds, as Vite's loader does.
  await page.route("**/cms/app/app-*.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `import "/cms/app/still-1.js";
        const nonce = document.querySelector("meta[property=csp-nonce]").nonce;
        const add = (rel, href, own) => new Promise((done) => {
          const link = Object.assign(document.createElement("link"), { rel, href });
          if (own) link.nonce = nonce;
          link.onload = () => done(true);
          link.onerror = () => done(false);
          document.head.append(link);
        });
        const without = await add("modulepreload", "/cms/app/late-0.js", false);
        const preload = await add("modulepreload", "/cms/app/late-1.js", true);
        const styles = await add("stylesheet", "/cms/app/late-1.css", true);
        const { late } = await import("/cms/app/late-1.js");
        window.got = [still, late, preload, styles, without];`,
    }),
  );
  const script = (body: string) => (route: Route) =>
    route.fulfill({ contentType: "text/javascript", body });
  await page.route("**/cms/app/still-1.js", script("window.still = 'still'"));
  await page.route("**/cms/app/late-*.js", script("export const late = 'late'"));
  await page.route("**/cms/app/late-1.css", (route) =>
    route.fulfill({ contentType: "text/css", body: "body { color: red }" }),
  );
  await page.goto(CMS);
  await page.waitForFunction(() => "got" in window);
  // The preload with no nonce is stopped, so the policy was looking.
  expect(await page.evaluate(() => (window as unknown as { got: unknown }).got)).toEqual([
    "still",
    "late",
    true,
    true,
    false,
  ]);
  expect(await stopped()).toEqual([`script-src-elem ${SIGNED_IN}/cms/app/late-0.js`]);
});

for (const [name, state] of Object.entries(STATES)) {
  test(`B7 ${name}: axe, sideways scroll, scrollbars, sizes and text at 200%`, async ({ page }) => {
    const stopped = await watchPolicy(page);
    await open(page, state);
    expect(await axe(page)).toEqual([]);

    const width = page.viewportSize()?.width ?? 0;
    // 320 is looked at once, in the narrowest of the three runs.
    for (const wide of width === 390 ? [390, 320] : [width]) {
      await page.setViewportSize({ width: wide, height: 900 });
      for (const size of ["", "200%"]) {
        await page.evaluate((given) => (document.documentElement.style.fontSize = given), size);
        expect(await wrongBoxes(page), `${wide} wide, text ${size || "100%"}`).toEqual([]);
      }
      await page.evaluate(() => (document.documentElement.style.fontSize = ""));
    }
    // Each check finds its own fault when there is one.
    await page.evaluate(() => {
      const box = document.createElement("div");
      box.id = "planted";
      const tall = document.createElement("button");
      tall.textContent = "x";
      tall.style.cssText = "min-height:0;height:20px;display:block";
      const deep = document.createElement("p");
      deep.style.height = "200px";
      box.append(tall, deep);
      box.style.cssText = "width:2000px;height:50px;overflow-y:scroll";
      document.querySelector("main")?.append(box);
    });
    expect((await wrongBoxes(page)).map((line) => line.split(":")[0])).toEqual([
      "sideways",
      "scrollbar",
      "small",
    ]);
    // Setting styles through the DOM is not the policy's business, so nothing was stopped.
    expect(await stopped()).toEqual([]);
  });
}

// What a person could not use: a page that scrolls sideways, a box inside it with the browser's own
// scrollbar, a target under 44 by 44 (24 is the floor; 44 is what touch gets, and here all get it).
async function wrongBoxes(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const wrong: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) wrong.push(`sideways: ${root.scrollWidth}`);
    for (const one of document.querySelectorAll<HTMLElement>("body *")) {
      const { overflowX, overflowY, scrollbarWidth } = getComputedStyle(one);
      const over =
        (/auto|scroll/.test(overflowY) && one.scrollHeight > one.clientHeight) ||
        (/auto|scroll/.test(overflowX) && one.scrollWidth > one.clientWidth);
      if (over && scrollbarWidth === "auto") wrong.push(`scrollbar: ${one.outerHTML.slice(0, 80)}`);
    }
    for (const one of document.querySelectorAll<HTMLElement>("a, button, input")) {
      if (!one.checkVisibility()) continue;
      // The whole row is its link's target, and the whole label its field's. A link in a line of
      // text has the line's height, which the rule allows.
      const target = one.closest("li, label, .field") ?? one;
      if (one.matches(".prose p a")) continue;
      const { width, height } = target.getBoundingClientRect();
      if (height < 44 || (width < 44 && !one.matches("nav a"))) {
        wrong.push(`small: ${one.outerHTML.slice(0, 80)} ${width}x${height}`);
      }
    }
    return wrong;
  });
}

test("B8 titles, addresses and release names are shown as text", async ({ page }) => {
  await open(page, STATES["the list"] as State);
  const last = page.locator("main li").last();
  await expect(last.getByRole("link")).toHaveText(HOSTILE);
  await expect(last.locator(".address")).toHaveText(`/${HOSTILE}`);
  await expect(last.locator(".release")).toHaveText(`In '${HOSTILE}'`);
  await page.route(ONE, (route) => route.fulfill(json(MIXED[6])));
  await last.getByRole("link").click();
  await expect(heading(page, HOSTILE)).toBeVisible();
  await expect(page).toHaveTitle(`${HOSTILE} · Reddoor CMS`);
  await page.unroute(LIST);
  await page.route(LIST, (route) => route.fulfill(listOf([])));
  await page.goto(`${CMS}?q=${encodeURIComponent(HOSTILE)}`);
  await expect(page.locator("main").getByText(`Nothing matches '${HOSTILE}'.`)).toBeVisible();
  expect(await page.locator("main").locator("img, b").count()).toBe(0);
  expect(await page.evaluate(() => "planted" in window)).toBe(false);
});

test("B9 the list tells each page's status, release, time and person, and a bad row hides none", async ({
  page,
}) => {
  await open(page, STATES["the list"] as State);
  const rows = page.locator("main li");
  const facts = async (index: number) =>
    (await rows.nth(index).locator(".status, .edited").allInnerTexts()).map((text) =>
      text.replace(/\s+/g, " ").trim(),
    );
  expect(await facts(0)).toEqual(["Changed", "Edited Jan 2, 2026 by Erik"]);
  expect(await facts(1)).toEqual(["Changed In 'Contact fixes'", "Edited Jan 2, 2026 by Erik"]);
  expect(await facts(2)).toEqual(["Draft", "Edited Jan 2, 2026 by Erik"]);
  expect(await facts(3)).toEqual(["Archived", "Edited by Reddoor"]);
  await expect(rows).toHaveCount(7);
});

test("B10 a slow answer to an older search never replaces a newer one", async ({ page }) => {
  await signIn(page.context(), "viewer");
  const held: Route[] = [];
  await page.route(LIST, async (route) => {
    const q = new URL(route.request().url()).searchParams.get("q");
    if (q === "old") held.push(route);
    else await route.fulfill(listOf([doc(q ?? "all")]));
  });
  await page.goto(CMS);
  await expect(row(page, "Title all")).toBeVisible();
  await field(page).fill("old");
  await expect.poll(() => held.length).toBe(1);
  // What was there stays until the answer comes, and after half a second the screen says why.
  await expect(page.locator(".count")).toHaveText("Loading pages…");
  await expect(row(page, "Title all")).toBeVisible();
  await field(page).fill("new");
  await expect(row(page, "Title new")).toBeVisible();
  // The browser may have let the request go already. What matters is what the list shows.
  await held[0]?.fulfill(listOf([doc("old")])).catch(() => undefined);
  await page.waitForTimeout(300);
  await expect(page.locator("main li")).toHaveCount(1);
  await expect(row(page, "Title new")).toBeVisible();
  await expect(page.locator(".count")).toHaveText("1 page");
  expect(new URL(page.url()).search).toBe("?q=new");
});

test("B11 an answer that ignores the abort is dropped all the same", async ({ page }) => {
  await signIn(page.context(), "viewer");
  // A fetch that never listens to its signal, whose answers come in the opposite order.
  await page.addInitScript(() => {
    const real = window.fetch;
    window.fetch = async (input) => {
      const url = new URL(String(input), location.href);
      const q = url.searchParams.get("q");
      const answer = await real(input);
      if (q === "old") await new Promise((done) => setTimeout(done, 1200));
      return answer;
    };
  });
  await page.route(LIST, (route) => {
    const q = new URL(route.request().url()).searchParams.get("q");
    return route.fulfill(listOf([doc(q ?? "all")]));
  });
  await page.goto(`${CMS}?q=old`);
  await field(page).fill("new");
  await expect(row(page, "Title new")).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(row(page, "Title new")).toBeVisible();
  await expect(row(page, "Title old")).toHaveCount(0);
});

test("B12 search and Show archived ask the API, and stay in the address", async ({ page }) => {
  await signIn(page.context(), "viewer");
  const asked: string[] = [];
  await page.route(LIST, (route) => {
    const { search } = new URL(route.request().url());
    asked.push(search);
    return route.fulfill(listOf(search.includes("zebra") ? [] : [doc("a")]));
  });
  await page.clock.install();
  await page.goto(CMS);
  await expect(row(page, "Title a")).toBeVisible();
  // One question for a word, not one for each letter. The clock stands still while the word is typed,
  // so a slow machine cannot make a pause between two letters.
  await page.clock.pauseAt(Date.now() + 60_000);
  await field(page).pressSequentially("aed kit ");
  expect(await page.evaluate(() => location.search)).toBe("");
  await page.clock.runFor(1000);
  await page.clock.resume();
  await expect.poll(() => new URL(page.url()).search).toBe("?q=aed+kit");
  await expect(field(page)).toHaveValue("aed kit ");
  await page.getByRole("checkbox", { name: "Show archived" }).check();
  await expect.poll(() => new URL(page.url()).search).toBe("?q=aed+kit&archived=true");
  // Enter asks at once, and sends no form.
  await field(page).fill("zebra & co");
  await field(page).press("Enter");
  expect(new URL(page.url()).search).toBe("?q=zebra+%26+co&archived=true");
  await expect(said(page)).toHaveText("Nothing matches 'zebra & co'.");
  await page.getByRole("button", { name: "Clear the search" }).click();
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toBeFocused();
  await expect(row(page, "Title a")).toBeVisible();
  expect(new URL(page.url()).search).toBe("?archived=true");
  await page.getByRole("checkbox", { name: "Show archived" }).uncheck();
  await expect.poll(() => new URL(page.url()).search).toBe("");
  await expect
    .poll(() => asked)
    .toEqual([
      "",
      "?q=aed+kit",
      "?q=aed+kit&archived=true",
      "?q=zebra+%26+co&archived=true",
      "?archived=true",
      "",
    ]);
  // The field takes no more than the API does.
  await field(page).fill("");
  await field(page).pressSequentially("a".repeat(205));
  await expect(field(page)).toHaveValue("a".repeat(200));
});

test("B13 a search still to be sent does not follow the person to the next screen", async ({
  page,
}) => {
  await open(page, STATES["the list"] as State);
  await field(page).fill("aed");
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('nav a[href="/cms/help"]')?.click(),
  );
  await expect(heading(page, "Help")).toBeVisible();
  await page.waitForTimeout(400);
  expect(page.url()).toBe(`${CMS}/help`);
  // And the menu's link to the screen one is on empties the search.
  await page.goto(`${CMS}?q=aed`);
  await expect(field(page)).toHaveValue("aed");
  await openMenu(page);
  await page.getByRole("navigation").getByRole("link", { name: "Pages" }).click();
  await expect(field(page)).toHaveValue("");
  expect(page.url()).toBe(CMS);
});

test("B14 Back goes to the search, the place and the row that were left", async ({ page }) => {
  const many = Array.from({ length: 1000 }, (_, index) => doc(`n${index}`));
  await answerList(many, true)(page);
  await page.route(ONE, (route) => route.fulfill(json(doc("n700"))));
  await signIn(page.context(), "viewer");
  await page.goto(`${CMS}?q=title`);
  await expect(page.locator("main li")).toHaveCount(1000);
  await expect(page.locator(".count")).toHaveText(
    "Showing the 1,000 pages changed last. Search to find the others.",
  );
  const link = row(page, "Title n700");
  await link.scrollIntoViewIfNeeded();
  const left = await page.evaluate(() => scrollY);
  expect(left).toBeGreaterThan(10_000);
  await link.click();
  await expect(heading(page, "Title n700")).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.goBack();
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
  expect(Math.abs((await page.evaluate(() => scrollY)) - left)).toBeLessThan(5);
  await expect(field(page)).toHaveValue("title");
  await page.goForward();
  await expect(heading(page, "Title n700")).toBeFocused();
  // From a little way down too, where the next heading is in view and focus alone scrolls nothing.
  await page.goBack();
  await expect(link).toBeFocused();
  await page.setViewportSize({ width: 390, height: 300 });
  await page.evaluate(() => scrollTo(0, 40));
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('nav a[href="/cms/help"]')?.click(),
  );
  await expect(heading(page, "Help")).toBeFocused();
  expect(await page.evaluate(() => [scrollY, document.body.scrollHeight > 900])).toEqual([0, true]);
});

test("B15 a session that ends in the middle: a plain screen, the same address, and the way back", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  await page.goto(CMS);
  await expect(page.locator("main li")).toHaveCount(5);
  await page.context().clearCookies();
  await field(page).fill("grants");
  await expect(heading(page, "You're not signed in")).toBeFocused();
  await expect(page).toHaveTitle("Not signed in · Reddoor CMS");
  await expect(page.locator("main li")).toHaveCount(0);
  expect(new URL(page.url()).search).toBe("?q=grants");
  // Help can still be read, and coming back does not pretend to be signed in.
  await openMenu(page);
  await page.getByRole("navigation").getByRole("link", { name: "Help" }).click();
  await expect(heading(page, "Help")).toBeFocused();
  await page.goBack();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(heading(page, "You're not signed in")).toBeFocused();
  await signIn(page.context(), "viewer");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(row(page, "Grants & Community")).toBeVisible();
  await expect(field(page)).toHaveValue("grants");
  await expect(heading(page, "Pages")).toBeFocused();
});

test("B16 a list that failed can be tried again, and says so each time", async ({ page }) => {
  await signIn(page.context(), "viewer");
  let answers = 0;
  await page.route(LIST, (route) => {
    answers += 1;
    return answers < 3 ? route.fulfill({ status: 502 }) : route.fulfill(listOf([doc("a")]));
  });
  await page.goto(CMS);
  const again = page.getByRole("button", { name: "Try again" });
  await expect(again).toBeVisible();
  await page.evaluate(() => {
    const region = document.querySelector("[role=status]") as HTMLElement;
    const spoken: string[] = [];
    Object.assign(window, { spoken });
    new MutationObserver(() => spoken.push(region.textContent.trim())).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  await again.click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { spoken: string[] }).spoken.at(-1)))
    .toBe(FAILED);
  await again.click();
  await expect(row(page, "Title a")).toBeVisible();
  await expect(heading(page, "Pages")).toBeFocused();
});

test("B17 the menu and every screen by keyboard alone, with Help last in one place", async ({
  page,
}) => {
  await open(page, STATES["the list"] as State);
  await page.route(ONE, (route) => route.fulfill(json(MIXED[1])));
  const focused = () =>
    page.evaluate(() => {
      const one = document.activeElement as HTMLElement;
      const ring = getComputedStyle(one.matches("li a") ? one : (one.closest(".field") ?? one));
      const after = one.matches("li a") ? getComputedStyle(one, "::after") : ring;
      const seen = after.outlineStyle !== "none" && Number.parseFloat(after.outlineWidth) > 0;
      return [one.id || one.textContent?.trim(), seen ? "ring" : "no ring"];
    });
  const phone = isPhone(page);
  const menu = page.getByRole("navigation", { name: "Reddoor CMS" });
  await page.keyboard.press("Tab");
  if (phone) {
    expect(await focused()).toEqual(["Menu", "ring"]);
    await expect(menu).toBeHidden();
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    expect(await focused()).toEqual(["Menu", "ring"]);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
  }
  expect(await focused()).toEqual(["Pages", "ring"]);
  await page.keyboard.press("Tab");
  expect(await focused()).toEqual(["Help", "ring"]);
  await page.keyboard.press("Enter");
  await expect(heading(page, "Help")).toBeFocused();
  if (phone) await expect(menu).toBeHidden();

  await page.goto(CMS);
  await expect(row(page, "Home")).toBeVisible();
  await page.keyboard.press("Tab");
  if (!phone) await page.keyboard.press("Tab");
  const order: string[] = [];
  while (order.length < 20 && order.at(-1) !== "Title a ring") {
    await page.keyboard.press("Tab");
    order.push((await focused()).join(" "));
  }
  // Every stop shows where the focus is, and these come in this order. "" is the checkbox.
  const stops = ["q ring", " ring", "Home ring", "Title a ring"];
  expect(order.filter((stop) => stops.includes(stop))).toEqual(stops);
  expect(order.filter((stop) => stop.endsWith("no ring"))).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(heading(page, "Title a")).toBeFocused();

  // Help is the last thing in the menu, wherever the person is, and the menu says where that is.
  for (const [at, current] of [
    ["", "Pages page"],
    ["/pages/a", "Pages true"],
    ["/help", "Help page"],
  ]) {
    await page.goto(CMS + at);
    await openMenu(page);
    await expect(menu.getByRole("link")).toHaveText(["Pages", "Help"]);
    const marked = menu.locator("[aria-current]");
    expect(`${await marked.textContent()} ${await marked.getAttribute("aria-current")}`).toBe(
      current,
    );
  }
});

test("B18 the open menu: axe, sizes, and a click beside it closes it", async ({ page }) => {
  test.skip(!isPhone(page), "The links are in a row from 900 up.");
  await open(page, STATES["the list"] as State);
  await openMenu(page);
  expect(await axe(page)).toEqual([]);
  for (const size of ["", "200%"]) {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate((given) => (document.documentElement.style.fontSize = given), size);
    expect(await wrongBoxes(page)).toEqual([]);
  }
  await page.mouse.click(20, 630);
  await expect(page.getByRole("navigation")).toBeHidden();
  expect(page.url()).toBe(CMS);
});

test("B19 forced colors keep the marks, the borders and the focus; nothing moves", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await open(page, STATES["the list"] as State);
  expect(await axe(page)).toEqual([]);
  expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
  const shown = await page.evaluate(() => {
    const style = (selector: string, pseudo?: string) => {
      const one = document.querySelector(selector);
      if (one === null) throw new Error(selector);
      return getComputedStyle(one, pseudo);
    };
    const ground = style("body").backgroundColor;
    return [".mark", ".field", "li"].map((one) => style(one).borderTopColor !== ground);
  });
  expect(shown).toEqual([true, true, true]);
  await row(page, "Home").focus();
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(() => {
      const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(
        document.activeElement as Element,
        "::after",
      );
      return [
        outlineStyle,
        Number.parseFloat(outlineWidth) > 0,
        outlineColor !== getComputedStyle(document.body).backgroundColor,
      ];
    }),
  ).toEqual(["solid", true, true]);
  // Nothing in the app is animated, with or without the setting.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const moving = await page.evaluate(
    () =>
      [...document.querySelectorAll("*")].filter((one) => {
        const { transitionDuration, animationName, scrollBehavior } = getComputedStyle(one);
        return transitionDuration !== "0s" || animationName !== "none" || scrollBehavior !== "auto";
      }).length,
  );
  expect(moving).toBe(0);
});

test("B21 through createCms itself, where nobody can sign in, /cms says so", async ({ page }) => {
  await page.goto(`${EDITOR}/cms`);
  await expect(heading(page, "You're not signed in")).toBeVisible();
  await expect(page.locator("main li")).toHaveCount(0);
});

test("B22 nothing of an ended session comes back with Try again, and its end is said", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  await page.goto(CMS);
  await expect(page.locator("main li")).toHaveCount(5);
  await page.context().clearCookies();
  await row(page, "Contact Us").click();
  await expect(heading(page, "You're not signed in")).toBeVisible();
  await expect(said(page)).toHaveText("You're not signed in");
  // The API answers no more, so whatever shows now was kept.
  await page.route(/\/cms\/api\//, () => undefined);
  const again = page.getByRole("button", { name: "Try again" });
  await again.click();
  await expect(said(page)).toHaveText("Loading the page…");
  await expect(page.locator("main")).not.toContainText("Contact Us");
  await page.goBack();
  await expect(said(page)).toHaveText("Loading pages…");
  await expect(page.locator("main li")).toHaveCount(0);
});

test("B23 the focus goes to the heading when the row that had it is gone", async ({ page }) => {
  await signIn(page.context(), "viewer");
  let answer = listOf([doc("a"), doc("b")]);
  await page.route(LIST, (route) => route.fulfill(answer));
  await page.route(ONE, (route) => route.fulfill({ status: 404 }));
  await page.goto(CMS);
  // The page is gone from the list, then the list itself is.
  for (const next of [listOf([doc("a")]), { status: 502 } as ReturnType<typeof listOf>]) {
    answer = listOf([doc("a"), doc("b")]);
    await page.goto(CMS);
    await row(page, "Title b").click();
    await expect(heading(page, "Page not found")).toBeFocused();
    answer = next;
    await page.goBack();
    await expect(row(page, "Title b")).toHaveCount(0);
    await expect(heading(page, "Pages")).toBeFocused();
  }
});

test("B24 Back past a second list shows the first as it was; Back closes the menu", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  const many = Array.from({ length: 100 }, (_, index) => doc(`n${index}`));
  let open = true;
  await page.route(LIST, (route) => (open ? route.fulfill(listOf(many)) : undefined));
  await page.route(ONE, (route) => route.fulfill(json(doc("n50"))));
  await page.goto(`${CMS}?q=title`);
  await row(page, "Title n50").scrollIntoViewIfNeeded();
  await row(page, "Title n50").click();
  await expect(heading(page, "Title n50")).toBeFocused();
  await page.getByRole("link", { name: "All pages" }).click();
  await expect(row(page, "Title n50")).toBeVisible();
  // From here the API is silent: what shows was kept.
  open = false;
  await page.goBack();
  await openMenu(page);
  await page.goBack();
  await expect(row(page, "Title n50")).toBeFocused();
  await expect(row(page, "Title n50")).toBeInViewport();
  await expect(page.locator("nav:popover-open")).toHaveCount(0);
});

test("B25 Back leaves the list and not one search, and a link to where one is adds no step", async ({
  page,
}) => {
  await answerList([doc("a")])(page);
  await signIn(page.context(), "viewer");
  await page.goto(`${CMS}/help`);
  const menu = page.getByRole("navigation");
  await openMenu(page);
  await menu.getByRole("link", { name: "Pages" }).click();
  await field(page).fill("aed");
  await expect.poll(() => new URL(page.url()).search).toBe("?q=aed");
  await page.getByRole("checkbox", { name: "Show archived" }).check();
  await expect.poll(() => new URL(page.url()).search).toBe("?q=aed&archived=true");
  await page.goBack();
  await expect(heading(page, "Help")).toBeVisible();
  await openMenu(page);
  await menu.getByRole("link", { name: "Help" }).click();
  await page.goForward();
  expect(new URL(page.url()).search).toBe("?q=aed&archived=true");
});

test("B26 a click with any key held is the browser's", async ({ page }) => {
  await open(page, STATES["the list"] as State);
  const taken = await row(page, "Title a").evaluate((link) => {
    const seen: boolean[] = [];
    addEventListener("click", (event) => {
      seen.push(event.defaultPrevented);
      event.preventDefault();
    });
    for (const key of ["metaKey", "ctrlKey", "shiftKey", "altKey"]) {
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, [key]: true }));
    }
    return seen;
  });
  expect(taken).toEqual([false, false, false, false]);
});

test("B27 Show archived follows the address, and Clear empties the field", async ({ page }) => {
  await answerList([doc("a")])(page);
  await signIn(page.context(), "viewer");
  await page.goto(`${CMS}?q=aed&archived=true`);
  await expect(page.getByRole("checkbox", { name: "Show archived" })).toBeChecked();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(field(page)).toHaveValue("");
  await expect.poll(() => new URL(page.url()).search).toBe("?archived=true");
  await field(page).fill("kit");
  await expect.poll(() => new URL(page.url()).search).toBe("?q=kit&archived=true");
});

test("B28 a page shows what the list said until its own answer comes, which is then said", async ({
  page,
}) => {
  await open(page, STATES["the list"] as State);
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  await page.route(ONE, async (route) => {
    await held;
    await route.fulfill(json(doc("a", { title: "Newer" })));
  });
  await row(page, "Title a").click();
  await expect(heading(page, "Title a")).toBeVisible();
  await expect(page.locator("main").getByText("In 'Contact fixes'")).toBeVisible();
  answer();
  await expect(heading(page, "Newer")).toBeVisible();
  await expect(said(page)).toHaveText("Newer");
});

test("B29 each screen has its own title, and a page that is not there says so in its heading", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  await page.goto(`${CMS}/help`);
  // Nothing has been said yet, and the region is there for when it is.
  await expect(said(page)).toHaveText("");
  for (const [at, title] of [
    ["/help", "Help"],
    ["/people", "Page not found"],
    ["/pages/nope", "Page not found"],
  ]) {
    await page.goto(CMS + at);
    await expect(heading(page, title as string)).toBeVisible();
    await expect(page).toHaveTitle(`${title} · Reddoor CMS`);
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  }
});

test("B30 a question let go of never says that it is loading", async ({ page }) => {
  await signIn(page.context(), "viewer");
  await page.route(LIST, (route) =>
    new URL(route.request().url()).searchParams.get("q") === "old"
      ? undefined
      : route.fulfill(listOf([doc("new")])),
  );
  await page.clock.install();
  await page.goto(`${CMS}?q=old`);
  await expect(field(page)).toHaveValue("old");
  await field(page).fill("new");
  await field(page).press("Enter");
  await expect(row(page, "Title new")).toBeVisible();
  await page.clock.runFor(5000);
  await expect(page.locator(".count")).toHaveText("1 page");
});

test("B31 an empty list says that archived pages are left out only when they are", async ({
  page,
}) => {
  const note = page.getByText("Archived pages are not included.");
  await open(page, STATES.empty as State);
  await expect(note).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear the search" })).toHaveCount(0);
  await page.goto(`${CMS}?archived=true`);
  await expect(page.locator("main").getByText("No pages to show.")).toBeVisible();
  await expect(note).toHaveCount(0);
});

test("B32 the opened row that has moved up keeps the focus, and the page its place", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  const docs = Array.from({ length: 100 }, (_, index) => doc(`n${index}`));
  let answer = listOf(docs);
  await page.route(LIST, (route) => route.fulfill(answer));
  await page.route(ONE, (route) => route.fulfill(json(doc("n50"))));
  await page.goto(CMS);
  await row(page, "Title n50").scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(0);
  await row(page, "Title n50").click();
  await expect(heading(page, "Title n50")).toBeFocused();
  answer = listOf([docs[50]!, ...docs.filter((_, index) => index !== 50)]);
  await page.goBack();
  await expect(page.locator("main li").first()).toContainText("Title n50");
  await expect(row(page, "Title n50")).toBeFocused();
  // The browser holds the place by a row beside it, so it may differ by a row's height.
  expect(Math.abs((await page.evaluate(() => scrollY)) - before)).toBeLessThan(300);
});

test("B33 Back from one list straight to another shows that one at once", async ({ page }) => {
  await signIn(page.context(), "viewer");
  let open = true;
  await page.route(LIST, (route) => {
    if (!open) return;
    const found = new URL(route.request().url()).searchParams.get("q") === "aed";
    return route.fulfill(listOf(found ? [doc("a")] : [doc("a"), doc("b"), doc("c")]));
  });
  await page.goto(`${CMS}?q=aed`);
  await expect(page.locator("main li")).toHaveCount(1);
  await openMenu(page);
  await page.getByRole("link", { name: "Pages", exact: true }).click();
  await expect(page.locator("main li")).toHaveCount(3);
  open = false;
  await page.goBack();
  await expect(page.locator("main li")).toHaveCount(1);
});

test("B34 the end of a session leaves the focus on what is still there", async ({ page }) => {
  await signIn(page.context(), "viewer");
  let answered = (): void => undefined;
  const wait = new Promise<void>((resolve) => (answered = resolve));
  await page.route(/\/cms\/api\//, async (route) => {
    await wait;
    await route.fulfill({ status: 401 });
  });
  await page.goto(CMS);
  await openMenu(page);
  const help = page.getByRole("link", { name: "Help" });
  await help.focus();
  answered();
  await expect(heading(page, "You're not signed in")).toBeVisible();
  await expect(said(page)).toHaveText("You're not signed in");
  await expect(help).toBeFocused();
});

test("B35 a page reached from another page with no list between shows its own", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  await page.route(LIST, (route) => route.fulfill(listOf([doc("a"), doc("b")])));
  let silent = false;
  await page.route(ONE, (route) =>
    silent ? undefined : route.fulfill(json(doc(route.request().url().at(-1) as string))),
  );
  await page.goto(CMS);
  for (const id of ["a", "b"]) {
    await row(page, `Title ${id}`).click();
    await expect(said(page)).toHaveText(`Title ${id}`);
    if (id === "a") await page.getByRole("link", { name: "All pages" }).click();
  }
  silent = true;
  await page.evaluate(() => history.go(-2));
  await expect(heading(page, "Title a")).toBeVisible();
});

test("B36 a list says that it is loading once it is slow, and not before", async ({ page }) => {
  await signIn(page.context(), "viewer");
  await page.route(LIST, () => undefined);
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  await page.goto(CMS);
  await expect(page.locator(".count")).toHaveText("");
  await page.clock.runFor(1000);
  await expect(page.locator(".count")).toHaveText("Loading pages…");
});

test("B37 a link to write a mail is the browser's", async ({ page }) => {
  await page.goto(`${CMS}/help`);
  const taken = await page.locator('a[href^="mailto:"]').evaluate((link: HTMLElement) => {
    let prevented = true;
    addEventListener("click", (event) => {
      prevented = event.defaultPrevented;
      event.preventDefault();
    });
    link.click();
    return prevented;
  });
  expect(taken).toBe(false);
});

test("B38 a page that is not there is said, and Clear is there only when there is text", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  await page.goto(`${CMS}/pages/nope`);
  await expect(said(page)).toHaveText("There is no page at this address.");
  await page.goto(CMS);
  await expect(field(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear", exact: true })).toHaveCount(0);
});

test("B39 signed out from the start: the focus is left where the browser put it", async ({
  page,
}) => {
  await page.goto(CMS);
  await expect(said(page)).toHaveText("You're not signed in");
  await expect(page.locator(":focus")).toHaveCount(0);
});

test("B40 a kept list that replaces the focused row gives the focus to the heading", async ({
  page,
}) => {
  await signIn(page.context(), "viewer");
  await page.route(LIST, (route) => {
    const q = new URL(route.request().url()).searchParams.get("q");
    return route.fulfill(listOf([doc(q ?? "a")]));
  });
  await page.goto(CMS);
  await expect(row(page, "Title a")).toBeVisible();
  await field(page).fill("x");
  await expect(row(page, "Title x")).toBeVisible();
  await field(page).press("Backspace");
  await row(page, "Title x").focus();
  await expect(row(page, "Title a")).toBeVisible();
  await expect(heading(page, "Pages")).toBeFocused();
});
