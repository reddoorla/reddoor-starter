// Tests P of docs/tasks/17-page-in-frame.md: a page in its frame beside its outline, in a browser.
import { expect, test, type Page, type Route } from "@playwright/test";
import {
  axe,
  doc,
  documents,
  DRAFTS,
  expectWords,
  SIGNED_IN,
  signIn,
  tabSeen,
  watchPolicy,
  wrongBoxes,
} from "./helpers.ts";

const ONE = "**/cms/api/v1/documents/*";
const FRAME = "**/preview/contact";
const LOADING = "Loading the page…";
const FAILED = "The preview couldn't load. Its blocks and fields are still in the outline.";
const CONTACT = doc("page", "contact").id;
const HOME = doc("home").id;

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 900;
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const said = (page: Page) => page.getByRole("status");
const panel = (page: Page) => page.getByRole("region", { name: "Outline" });
const row = (page: Page, name: string | RegExp) =>
  panel(page).locator("summary").filter({ hasText: name });
const view = (page: Page, name: "Page" | "Outline") =>
  page.getByRole("button", { name, exact: true });
const retry = (page: Page) => page.getByRole("button", { name: "Reload preview" });

async function outline(page: Page): Promise<void> {
  if (isPhone(page)) await view(page, "Outline").click();
}
/** The page in the frame, once the app shows it. */
async function framed(page: Page) {
  await expect(page.locator("iframe:not([inert])")).toBeAttached({ timeout: 15_000 });
  const frame = page.frames()[1];
  if (frame === undefined) throw new Error("There is no frame.");
  return frame;
}
/** Where the editor is and what its frame shows: what a leaving link or a refresh would change. */
async function where(page: Page) {
  const inside = page.frames().find((one) => one !== page.mainFrame());
  return {
    address: page.url(),
    title: await page.title(),
    steps: await page.evaluate(() => history.length),
    pages: page.context().pages().length,
    frame: inside?.url(),
  };
}
/** The real answer for a document, changed on its way. */
type Json = Record<string, unknown> & { live: { data: Record<string, unknown> } | null };
const change = (page: Page, edit: (document: Json) => void) =>
  page.route(ONE, async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as Json;
    edit(json);
    await route.fulfill({ response, json });
  });
/** Everything the live region says, in order. */
async function spoken(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    if (top !== window) return;
    const all: string[] = [];
    let last = "";
    Object.assign(window, { all });
    addEventListener("DOMContentLoaded", () =>
      new MutationObserver(() => {
        // The same words said twice differ by a space that is not seen.
        const now = document.querySelector("[role=status]")?.textContent ?? "";
        if (now.trim() !== "" && now !== last) all.push(now.trim());
        last = now;
      }).observe(document, { childList: true, characterData: true, subtree: true }),
    );
  });
  return () => page.evaluate(() => (window as unknown as { all: string[] }).all);
}

test.beforeEach(({ page }) => signIn(page.context(), "viewer"));

test("P1 each page of the site is in its frame, live, beside its outline", async ({ page }) => {
  const stopped = await watchPolicy(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  for (const one of documents) {
    const path = one.type === "home" ? "/preview" : `/preview/${one.uid}`;
    await page.goto(`${SIGNED_IN}/cms/pages/${one.id}`);
    const frame = await framed(page);
    expect(frame.url()).toBe(SIGNED_IN + path);
    const title = String(await page.locator("h1").textContent());
    await expect(page.locator("iframe")).toHaveAttribute("title", `${title}, page preview`);
    await expect(page).toHaveTitle(`${title} · Reddoor CMS`);
    await expect(said(page)).toHaveText(new RegExp(`^${title}`));
    await outline(page);
    const blocks = panel(page).locator(".rows").first().locator(":scope > li");
    await expect(blocks).toHaveCount(one.data.slices?.length ?? 0);
    expect(await stopped()).toEqual([]);
    // The policy reports to the window that broke it: the frame's own, not the editor's.
    const stoppedInFrame = await frame.evaluate(
      () => (window as unknown as { stopped: string[] }).stopped,
    );
    expect(stoppedInFrame).toEqual([]);
  }
  expect(errors).toEqual([]);
});

test("P2 a block opens to its fields, a group to its rows, and a row to its fields", async ({
  page,
}) => {
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  await outline(page);
  await expect(panel(page).getByRole("heading")).toHaveText(["Blocks", "Page fields"]);
  // An open row is as large a target as a closed one, and its mark turns.
  const opener = panel(page).locator("summary").first();
  const mark = () =>
    opener.evaluate((one) => {
      const before = getComputedStyle(one, "::before");
      return [one.getBoundingClientRect().height >= 44, before.display !== "none", before.rotate];
    });
  expect(await mark()).toEqual([true, true, "-45deg"]);
  await opener.click();
  expect(await mark()).toEqual([true, true, "45deg"]);
  await opener.click();
  await row(page, "Contact Details").click();
  const first = panel(page).locator(".rows .rows").first();
  await expect(first.locator(".label")).toHaveText(["Image", "Heading", "Body"]);
  await expect(first.locator(".value").first()).toHaveText("Picture, no alt text");
  await expect(row(page, "Image and text, Contact Details")).toBeVisible();
  await row(page, "SEO").click();
  await expect(panel(page).getByText("Empty", { exact: true })).toHaveCount(3);
  await page.goto(`${SIGNED_IN}/cms/pages/${HOME}`);
  await outline(page);
  await row(page, /^\s*Main\s*$/).click();
  await row(page, "s2 icons").click();
  await row(page, "Row 5").click();
  await expect(
    row(page, "Row 5").locator("..").locator(".rows .label").filter({ hasText: "label" }),
  ).toBeVisible();
  await expect(row(page, "s2 icons").locator(".value")).toHaveText("5 rows");
  // Closed again, it holds nothing.
  await row(page, /^\s*Main\s*$/).click();
  await expect(row(page, "s2 icons")).toHaveCount(0);
});

test("P2 a block with no fields has no row to open", async ({ page }) => {
  await page.route("**/cms/api/v1/schema", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    for (const slice of Object.values<{ variations: Record<string, object> }>(json.slices)) {
      for (const variation of Object.values(slice.variations)) {
        Object.assign(variation, { primary: {}, items: {} });
      }
    }
    await route.fulfill({ response, json });
  });
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  await outline(page);
  const first = panel(page).locator(".rows").first().locator(":scope > li").first();
  await expect(first).toBeVisible();
  await expect(panel(page).locator(".rows").first().locator("summary")).toHaveCount(0);
});

test("P3 the draft is shown, in the frame and in the outline, at the address it will have", async ({
  page,
}) => {
  const answer = await page.request.get(`${DRAFTS}/cms/api/v1/documents/fair-moves`);
  const secret = String(((await answer.json()) as { title: string }).title);
  expect(secret).toMatch(/: the new place$/);
  await page.goto(`${DRAFTS}/cms/pages/fair-moves`);
  const frame = await framed(page);
  expect(frame.url()).toBe(`${DRAFTS}/preview/new-place`);
  // With its tag (docs/tasks/22-tags.md).
  await expectWords(frame.locator("h1").first(), secret);
  await outline(page);
  await row(page, /^\s*Main\s*$/).click();
  await expect(panel(page).getByText(secret)).toBeVisible();
  await expect(panel(page).getByText("new-place", { exact: true })).toBeVisible();
  await expect(panel(page).getByText("This page has no blocks yet.")).toBeVisible();
  await expect(page.locator("main").getByText("In 'fair'")).toBeVisible();
  // Never published, and to be taken off the site: each has a preview.
  for (const id of ["fair-new", "fair-ends"]) {
    await page.goto(`${DRAFTS}/cms/pages/${id}`);
    await framed(page);
  }
});

test("P4 a page with no frame says why, has its panel, and asks the preview for nothing", async ({
  page,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/preview")) asked.push(request.url());
  });
  const why = page.locator(".frame .note");
  const KEPT = "Its blocks and fields are kept, but can't be listed here yet.";
  for (const [id, words] of [
    ["taken-off", "This page is not on the site and has no draft, so it has no preview."],
    ["put-away", "This page is archived, so it has no preview."],
  ]) {
    await page.goto(`${DRAFTS}/cms/pages/${id}`);
    await expect(why).toHaveText(words as string);
    await outline(page);
    await expect(panel(page)).toHaveText(KEPT);
  }
  for (const url of [null, "", "javascript:alert(1)"]) {
    await change(page, (json) => (json.url = url));
    await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
    await expect(why).toHaveText("This page has no address, so it has no preview.");
    await outline(page);
    await expect(row(page, "Contact Details")).toBeVisible();
    await page.unroute(ONE);
  }
  // Put away with something still in it: what it holds is listed, and it has no frame.
  await change(page, (json) => (json.archived = true));
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  await expect(why).toHaveText("This page is archived, so it has no preview.");
  await outline(page);
  await expect(row(page, "Contact Details")).toBeVisible();
  expect(asked).toEqual([]);
});

test("P5 what is stored in any shape hides nothing beside it, and is text", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const html = `<img src=x onerror="planted=1"><b>Bold</b>`;
  await change(page, (json) => {
    const data = json.live?.data ?? {};
    const [block] = data.slices as Record<string, unknown>[];
    data.slices = [
      { ...block, primary: { heading: html, body: 4 } },
      null,
      { slice_type: html },
      { ...block, variation: "gone" },
      // The same id twice.
      { ...block, primary: { heading: "Last" } },
    ];
    data.title = { a: 1 };
    data.meta_title = html;
  });
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  await outline(page);
  const blocks = panel(page).locator(".rows").first().locator(":scope > li");
  await expect(blocks.locator(".value")).toHaveText([
    html,
    "This block can't be read.",
    "The site has no block of this kind.",
    "The site doesn't have this block's layout.",
    "Last",
  ]);
  await expect(blocks.nth(2).locator(".label")).toHaveText(html);
  await row(page, "SEO").click();
  await expect(panel(page).getByText(html).last()).toBeVisible();
  expect(await panel(page).locator("img, b").count()).toBe(0);
  await change(page, (json) => (json.type = "constructor"));
  await page.reload();
  await outline(page);
  await expect(panel(page)).toHaveText(
    "The site has no page type of this kind, so its blocks and fields can't be listed.",
  );
  expect(errors).toEqual([]);
});

// How the frame can end, and what is then shown.
const failures: Record<string, (route: Route) => Promise<void>> = {
  "a 500 that is a page": (route) =>
    route.fulfill({ status: 500, contentType: "text/html", body: "<h1>Broken</h1>" }),
  "a 404": (route) => route.fulfill({ status: 404, contentType: "text/html", body: "Gone" }),
  "a 403": (route) => route.fulfill({ status: 403, json: { error: {} } }),
  "no connection": (route) => route.abort(),
  "a page that may not be framed": (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: { "content-security-policy": "frame-ancestors 'none'" },
      body: "Page",
    }),
};
for (const [name, fail] of Object.entries(failures)) {
  test(`P6 ${name} is a preview that could not load, and can be asked for again`, async ({
    page,
  }) => {
    let failing = true;
    const heard = await spoken(page);
    await page.route(FRAME, (route) => (failing ? fail(route) : route.continue()));
    await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
    await expect(page.locator(".frame").getByText(FAILED)).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(said(page)).toHaveText(FAILED);
    const steps = await page.evaluate(() => history.length);
    await retry(page).click();
    // The button is gone for a moment, so the focus is where the screen begins.
    await expect(page.locator(".frame").getByText(FAILED)).toBeVisible();
    await expect(heading(page, "Contact Us")).toBeFocused();
    failing = false;
    await retry(page).click();
    await framed(page);
    await expect(retry(page)).toHaveCount(0);
    expect(await page.evaluate(() => history.length)).toBe(steps);
    expect((await heard()).filter((text) => text === FAILED).length).toBeGreaterThan(0);
    await outline(page);
    await expect(row(page, "Contact Details")).toBeVisible();
  });
}

test("P7 a session that ended before the frame was asked for is the signed-out screen", async ({
  page,
}) => {
  await page.goto(`${SIGNED_IN}/cms`);
  await page.route(ONE, async (route) => {
    const response = await route.fetch();
    await page.context().clearCookies();
    await route.fulfill({ response });
  });
  await page.locator("main li").getByRole("link", { name: "Contact Us" }).click();
  await expect(heading(page, "Sign in")).toBeFocused();
  await expect(said(page)).toHaveText("You're not signed in");
  expect(new URL(page.url()).pathname).toBe(`/cms/pages/${CONTACT}`);
  // Nothing of that session is kept: neither its lists nor its models.
  await page.route(/\/cms\/api\/v1\/(?!me$)/, () => undefined);
  await signIn(page.context(), "viewer");
  await tabSeen(page);
  await expect(said(page)).toHaveText(LOADING);
  await expect(page.locator("main")).not.toContainText("Contact Us");
});

test("P8 a browser that does not tell the status goes by the kind of content", async ({ page }) => {
  await page.addInitScript(() => {
    // It is the entry's of any resource.
    Reflect.deleteProperty(PerformanceResourceTiming.prototype, "responseStatus");
  });
  let answer = (route: Route) => route.continue();
  await page.route(FRAME, (route) => answer(route));
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  const frame = await framed(page);
  expect(
    await frame.evaluate(() => "responseStatus" in PerformanceNavigationTiming.prototype),
  ).toBe(false);
  answer = (route) => route.fulfill({ status: 401, json: { error: {} } });
  await page.reload();
  await expect(page.locator(".frame").getByText(FAILED)).toBeVisible();
});

test("P9 a slow preview says so after half a second, once, and then that it has come", async ({
  page,
}) => {
  const heard = await spoken(page);
  let answer = (): void => undefined;
  const held = new Promise<void>((done) => (answer = done));
  await page.route(FRAME, async (route) => {
    await held;
    await route.continue();
  });
  await page.clock.install();
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`, { waitUntil: "commit" });
  await expect(page.locator("iframe")).toBeAttached();
  await expect(said(page)).toHaveText("Contact Us");
  await page.clock.runFor(1000);
  await expect(page.locator(".frame").getByText(LOADING)).toBeVisible();
  // The panel can be used already.
  await outline(page);
  await row(page, "Contact Details").click();
  await expect(panel(page).getByText("Heading", { exact: true })).toBeVisible();
  // However long it takes, no clock calls it a failure.
  await page.clock.runFor(600_000);
  await expect(page.locator(".frame").getByText(LOADING)).toHaveCount(1);
  await expect(page.locator(".frame").getByText(FAILED)).toHaveCount(0);
  answer();
  await framed(page);
  await expect(page.locator(".frame").getByText(LOADING)).toHaveCount(0);
  expect((await heard()).filter((text) => text !== LOADING)).toEqual([
    "Contact Us",
    "Contact Us, page preview",
  ]);
  expect((await heard()).filter((text) => text === LOADING)).toHaveLength(1);
});

test("P24 a preview that hangs can be asked for again, by keyboard, as often as it takes", async ({
  page,
}) => {
  const heard = await spoken(page);
  let asked = 0;
  // The first two never answer, and the third is held until the test has looked.
  let answer = (): void => undefined;
  const held = new Promise<void>((done) => (answer = done));
  await page.route(FRAME, async (route) => {
    asked += 1;
    if (asked < 3) return;
    await held;
    await route.continue();
  });
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`, { waitUntil: "commit" });
  const wait = page.locator(".frame").getByText(LOADING);
  await expect(wait).toBeVisible();
  const steps = await page.evaluate(() => history.length);
  await retry(page).focus();
  for (const count of [2, 3]) {
    await page.keyboard.press("Enter");
    await expect.poll(() => asked).toBe(count);
    // The words and the button never went, and the button can be pressed again.
    await expect(retry(page)).toBeFocused();
    await expect(wait).toBeVisible();
    // Said again, since it is another load.
    await expect
      .poll(async () => (await heard()).filter((text) => text === LOADING).length)
      .toBe(count);
  }
  expect(await heard()).not.toContain(FAILED);
  answer();
  await framed(page);
  await expect(wait).toHaveCount(0);
  await expect(retry(page)).toHaveCount(0);
  await expect(heading(page, "Contact Us")).toBeFocused();
  await expect(said(page)).toHaveText("Contact Us, page preview");
  expect([await page.evaluate(() => history.length), asked]).toEqual([steps, 3]);
});

test("P25 a slow preview's words and button fit, at 320 and with text at 200% too", async ({
  page,
}) => {
  await page.route(FRAME, () => undefined);
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`, { waitUntil: "commit" });
  await expect(retry(page)).toBeVisible();
  const wide = page.viewportSize()?.width ?? 0;
  // Nothing hides the button, and its box and the words' are inside the frame's place.
  const covered = () =>
    page.evaluate(() => {
      const place = document.querySelector(".frame")?.getBoundingClientRect() as DOMRect;
      return [...document.querySelectorAll(".wait, .wait p, .wait button")].flatMap((one) => {
        const box = one.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        const inside =
          box.left >= place.left && box.right <= place.right && box.bottom <= place.bottom;
        return inside && top?.closest(".wait") ? [] : [one.localName];
      });
    });
  for (const width of isPhone(page) ? [390, 320] : [wide]) {
    await page.setViewportSize({ width, height: 700 });
    for (const size of ["", "200%"]) {
      await page.evaluate((given) => (document.documentElement.style.fontSize = given), size);
      const at = `${width}, text ${size || "100%"}`;
      expect(await misplaced(page), at).toEqual([]);
      expect(await wrongBoxes(page), at).toEqual([]);
      expect(await covered(), at).toEqual([]);
    }
  }
  await page.evaluate(() => {
    const button = document.querySelector<HTMLElement>(".wait button");
    if (button) button.style.cssText = "min-height:0;height:20px;padding:0;margin-left:-3000px";
  });
  expect((await wrongBoxes(page)).join()).toContain("small");
  expect(await covered()).toContain("button");
});

test("P10 a quick preview says nothing", async ({ page }) => {
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  let answer = (): void => undefined;
  const held = new Promise<void>((done) => (answer = done));
  await page.route(FRAME, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`, { waitUntil: "commit" });
  await expect(page.locator("iframe")).toBeAttached();
  await page.clock.runFor(490);
  await expect(page.locator(".wait")).toHaveCount(0);
  answer();
  await framed(page);
  await page.clock.runFor(5000);
  await expect(said(page)).toHaveText("Contact Us");
  await expect(page.locator(".wait")).toHaveCount(0);
});

test("P10 a page left at once says nothing of its preview", async ({ page }) => {
  await page.route(FRAME, () => undefined);
  await page.goto(`${SIGNED_IN}/cms`);
  await page.locator("main li").getByRole("link", { name: "Contact Us" }).click();
  await expect(page.locator("iframe")).toBeAttached();
  await page.goBack();
  await page.waitForTimeout(900);
  await expect(said(page)).not.toHaveText(LOADING);
});

test("P11 the frame waits for the page's own answer, whatever the list said", async ({ page }) => {
  await page.goto(`${SIGNED_IN}/cms`);
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/preview")) asked.push(new URL(request.url()).pathname);
  });
  let answer = (): void => undefined;
  const held = new Promise<void>((done) => (answer = done));
  await page.route(ONE, async (route) => {
    await held;
    await route.continue();
  });
  await page.locator("main li").getByRole("link", { name: "Contact Us" }).click();
  await expect(page.locator(".frame").getByText(LOADING)).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(page.locator(".frame .note")).toHaveCount(0);
  expect(asked).toEqual([]);
  answer();
  await framed(page);
  expect(asked).toContain("/preview/contact");
  await expect(heading(page, "Contact Us")).toBeFocused();
});

test("P12 in the frame a link leads nowhere and a form sends nothing; menus work", async ({
  page,
}) => {
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  const frame = await framed(page);
  const url = page.url();
  const steps = await page.evaluate(() => history.length);
  await frame.evaluate(() => {
    const planted = document.createElement("div");
    planted.innerHTML = `
      <a id="top" href="/cms/help" target="_top"><b>Top</b></a>
      <a id="new" href="/contact" target="_blank">New</a>
      <a id="hash" href="#there">Hash</a>
      <svg width="50" height="20"><a id="svg" href="/contact"><text y="15">Svg</text></a></svg>
      <map name="m"><area id="area" href="/contact" shape="rect" coords="0,0,9,9" /></map>
      <details><summary id="more">More</summary><p>There</p></details>
      <a id="own" href="/cms/help">Own</a>
      <form id="form" action="/contact"><button id="send">Send</button></form>`;
    planted.style.cssText = "position:relative;z-index:99;background:#fff";
    planted.id = "planted";
    document.body.prepend(planted);
    const seen: string[] = [];
    Object.assign(window, { seen });
    planted.querySelector("form")?.addEventListener("submit", () => seen.push("sent"));
    planted.querySelector("#hash")?.addEventListener("click", () => seen.push("opened"));
    // A link's own listener may stop the click; the app's listener is before it all the same.
    planted.querySelector("#own")?.addEventListener("click", (event) => event.stopPropagation());
  });
  const asked: string[] = [];
  page.context().on("request", (request) => {
    if (request.isNavigationRequest()) asked.push(request.url());
  });
  for (const id of ["top", "new", "hash", "svg", "area", "own", "send", "more"]) {
    await frame.locator(`#${id}`).evaluate((one) => {
      one.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
  }
  await frame.locator("#top b").click();
  await frame.locator("#new").click({ button: "middle" });
  await frame.locator("#new").click({ modifiers: ["ControlOrMeta"] });
  await frame.locator("#top").press("Enter");
  await expect(frame.getByText("There", { exact: true })).toBeVisible();
  // The preview's own policy stops a form as well, so this asks what the app did with it.
  const held = await frame.locator("#form").evaluate((form) => {
    return !form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
  });
  expect(held).toBe(true);
  await frame.evaluate(() => document.querySelector("#planted")?.remove());
  await frame.getByRole("button", { name: "toggle nav" }).click();
  const link = frame.getByRole("link").filter({ has: frame.getByRole("heading", { level: 1 }) });
  await link.first().click();
  // The menu's own script ran, and closed it.
  await expect(link).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(asked).toEqual([]);
  expect([page.url(), frame.url(), page.context().pages().length]).toEqual([
    url,
    `${SIGNED_IN}/preview/contact`,
    1,
  ]);
  expect(await page.evaluate(() => history.length)).toBe(steps);
  expect(await frame.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([
    "opened",
  ]);
});

test("P12 the site's own script cannot take the frame to another page either", async ({ page }) => {
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  const frame = await framed(page);
  const before = await where(page);
  await frame.evaluate(() => location.assign("/preview"));
  await page.waitForTimeout(1000);
  expect(await where(page)).toEqual(before);
});

test("P12 with no Navigation API, what comes into the frame is judged at its load, and held", async ({
  page,
}) => {
  await page.addInitScript(() => Object.defineProperty(window, "navigation", { value: undefined }));
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  const frame = await framed(page);
  await frame.evaluate(() => location.assign("/preview"));
  await expect.poll(() => page.frames()[1]?.url()).toBe(`${SIGNED_IN}/preview`);
  await page.waitForTimeout(500);
  const held = await page.frames()[1]!.evaluate(() => {
    const a = document.createElement("a");
    a.href = "#x";
    document.body.append(a);
    return !a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  expect(held).toBe(true);
  await page.route(FRAME, (route) =>
    route.fulfill({ status: 500, contentType: "text/html", body: "x" }),
  );
  await page.frames()[1]!.evaluate(() => location.assign("/preview/contact"));
  await expect(retry(page)).toBeVisible();
});

test("P12 a link in a closed shadow root, or in a frame, leads nowhere, whatever its target, button or key", async ({
  page,
}) => {
  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.suggestedFilename()));
  // Each link is a box of 180 pixels, 200 apart, from the frame's top left.
  for (const [id, places] of [
    ["reach-shadow", [20, 220, 420]],
    ["reach-frame-link", [20]],
  ] as const) {
    await page.goto(`${DRAFTS}/cms/pages/${id}`);
    await framed(page);
    const before = await where(page);
    expect(before.frame).toBe(`${DRAFTS}/preview/${id}`);
    const box = await page.locator("iframe").boundingBox();
    const press = async (button: "left" | "middle" = "left") => {
      for (const left of places) {
        if (left > (box?.width ?? 0)) continue;
        await page.mouse.click((box?.x ?? 0) + left, (box?.y ?? 0) + 20, { button });
      }
    };
    await press();
    // With these the browser itself opens a tab, a window or a download, whatever the sandbox says.
    await press("middle");
    for (const key of ["Control", "Shift", "Alt"]) {
      await page.keyboard.down(key);
      await press();
      await page.keyboard.up(key);
    }
    await page.waitForTimeout(900);
    expect(await where(page), id).toEqual(before);
    expect(downloads, id).toEqual([]);
  }
});

test("P12 a page that refreshes itself to another page at once stays where it is", async ({
  page,
}) => {
  await page.route("**/cms/media/slow", () => undefined);
  await page.goto(`${DRAFTS}/cms/pages/reach-refresh-second`);
  await framed(page);
  const before = await where(page);
  expect(before.frame).toBe(`${DRAFTS}/preview/reach-refresh-second`);
  await page.waitForTimeout(1000);
  expect(await where(page)).toEqual(before);
});

test("P12 a page, or a frame in it, that refreshes itself after some seconds stays where it is", async ({
  page,
}) => {
  for (const id of ["reach-refresh-late", "reach-refresh-hash", "reach-frames"]) {
    await page.goto(`${DRAFTS}/cms/pages/${id}`);
    await framed(page);
    const before = await where(page);
    expect(before.frame).toBe(`${DRAFTS}/preview/${id}`);
    // Its refresh comes three seconds after it was read: four is past it.
    await page.waitForTimeout(4000);
    expect(await where(page), id).toEqual(before);
  }
});

test("P13 until the frame has loaded, a click and a key in it do nothing", async ({ page }) => {
  // Its pictures never come, so its load does not either.
  await page.route("**/cms/media/**", () => undefined);
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`, { waitUntil: "commit" });
  const inside = page.frameLocator("iframe");
  const link = inside.locator('a[href="/"]').first();
  await expect(link).toBeVisible();
  const box = await link.boundingBox();
  if (box === null) throw new Error("The link has no box.");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  for (let press = 0; press < 12; press += 1) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.localName)).not.toBe("iframe");
  }
  await page.waitForTimeout(300);
  expect(page.frames()[1]?.url()).toBe(`${SIGNED_IN}/preview/contact`);
});

test("P14 opening a page, its frame and what is done there add no step to Back", async ({
  page,
}) => {
  await page.goto(`${SIGNED_IN}/cms?q=contact`);
  const link = page.locator("main li").getByRole("link", { name: "Contact Us" });
  await link.click();
  const frame = await framed(page);
  await frame.locator("a").first().click();
  await frame.getByRole("button", { name: "toggle nav" }).click();
  if (isPhone(page)) {
    await view(page, "Outline").click();
    await view(page, "Page").click();
  }
  await page.goBack();
  await expect(link).toBeFocused();
  expect(new URL(page.url()).search).toBe("?q=contact");
  await page.goForward();
  await framed(page);
  await expect(heading(page, "Contact Us")).toBeFocused();
});

test("P15 on a phone Page and Outline change places, and the frame is loaded once", async ({
  page,
}) => {
  test.skip(!isPhone(page), "Both are there from 900 up.");
  let loads = 0;
  await page.route(FRAME, (route) => {
    loads += 1;
    return route.continue();
  });
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  const frame = await framed(page);
  await frame.evaluate(() => {
    scrollTo(0, 200);
    Object.assign(window, { same: true });
  });
  await expect(panel(page)).toBeHidden();
  const pressed = async () => [
    await view(page, "Page").getAttribute("aria-pressed"),
    await view(page, "Outline").getAttribute("aria-pressed"),
  ];
  expect(await pressed()).toEqual(["true", "false"]);
  const underlined = (name: "Page" | "Outline") =>
    view(page, name).evaluate((one) => getComputedStyle(one).textDecorationLine);
  expect([await underlined("Page"), await underlined("Outline")]).toEqual(["underline", "none"]);
  await view(page, "Outline").click();
  expect(await pressed()).toEqual(["false", "true"]);
  await expect(panel(page)).toBeVisible();
  await expect(page.locator("iframe")).toBeHidden();
  // Hidden, and laid out as it was.
  expect(await frame.evaluate(() => [scrollY, innerWidth])).toEqual([200, 390]);
  await expect(view(page, "Outline")).toBeFocused();
  // What is hidden is no stop for the keyboard.
  for (let press = 0; press < 9; press += 1) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.localName)).not.toBe("iframe");
  }
  await view(page, "Page").click();
  await expect(page.locator("iframe")).toBeVisible();
  expect(await frame.evaluate(() => [scrollY, "same" in window])).toEqual([200, true]);
  // Nor is it loaded again when the screen is turned.
  await page.setViewportSize({ width: 1000, height: 600 });
  await expect(panel(page)).toBeVisible();
  await expect(view(page, "Page")).toBeHidden();
  expect(await frame.evaluate(() => "same" in window)).toBe(true);
  expect(loads).toBe(1);
});

test("P16 the menu that is open closes when the page in the frame is tapped", async ({ page }) => {
  test.skip(!isPhone(page), "The links are in a row from 900 up.");
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  const frame = await framed(page);
  const button = await page.getByRole("button", { name: "Menu" }).boundingBox();
  await page.getByRole("button", { name: "Menu" }).click();
  const menu = page.getByRole("navigation", { name: "Reddoor CMS" });
  await expect(menu.getByRole("link")).toHaveText(["Pages", "Help", "Account"]);
  // It opens under its button, not over it.
  const box = await menu.boundingBox();
  expect(box?.y ?? 0).toBeGreaterThanOrEqual((button?.y ?? 0) + (button?.height ?? 0) - 1);
  await frame.locator("h1").first().click();
  await expect(menu).toBeHidden();
});

// The parts of the screen: each whole, in the window, and none over another.
async function misplaced(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const wrong: string[] = [];
    const root = document.documentElement;
    if (root.scrollHeight > innerHeight || document.body.scrollHeight > innerHeight) {
      wrong.push("the screen scrolls");
    }
    for (const one of document.querySelectorAll(".side, .panel, .frame")) {
      if (one.scrollWidth > one.clientWidth) wrong.push(`${one.className} scrolls sideways`);
    }
    const shown = ["header", ".back", "h1", ".facts", ".frame", ".switch"].flatMap((name) => {
      const one = document.querySelector<HTMLElement>(name);
      const there = one?.checkVisibility({ visibilityProperty: true });
      if (!one || !there) return [];
      const { left, top, right, bottom, width, height } = one.getBoundingClientRect();
      // On a phone Facts is in the part that scrolls, which shows no more than its own box.
      const side = name === ".facts" ? one.closest(".side") : null;
      const end = side?.checkVisibility() ? side.getBoundingClientRect().bottom : bottom;
      return [{ name, box: { left, top, right, bottom: Math.min(bottom, end), width, height } }];
    });
    for (const [index, { name, box }] of shown.entries()) {
      if (box.width < 1 || box.height < 1) wrong.push(`${name} is empty`);
      if (box.left < 0 || box.top < 0 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1)
        wrong.push(`${name} is cut off`);
      for (const other of shown.slice(index + 1)) {
        if (
          box.left < other.box.right - 1 &&
          other.box.left < box.right - 1 &&
          box.top < other.box.bottom - 1 &&
          other.box.top < box.bottom - 1
        )
          wrong.push(`${name} is over ${other.name}`);
      }
    }
    return wrong;
  });
}

/** The room the title's text has, in rems: its box less its padding. */
async function titleRoom(page: Page): Promise<number> {
  return page.evaluate(() => {
    const title = document.querySelector("h1") as HTMLElement;
    const style = getComputedStyle(title);
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const padding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
    return (title.clientWidth - padding) / rem;
  });
}

// A long title, a long release and author, and one of each thing that a panel can hold.
async function crowded(page: Page, release = "R".repeat(160)): Promise<void> {
  await change(page, (json) => {
    json.title = "A title that is much too long for the strip it stands in ".repeat(4);
    json.release = { id: "long", name: release };
    json.changed = { ...(json.changed as object), by: `${"a".repeat(40)}@example.org` };
    const data = json.live?.data ?? {};
    const [block] = data.slices as Record<string, unknown>[];
    data.slices = [
      ...Array.from({ length: 12 }, () => block),
      { slice_type: "x".repeat(300) },
      null,
      { ...block, primary: { heading: "y".repeat(400) } },
    ];
  });
}

test("P17 the layout: nothing over another, no sideways scroll, no target too small, at 200% too", async ({
  page,
}) => {
  const wide = page.viewportSize()?.width ?? 0;
  // A release of 46 characters, then of 160; each is the title's room that is checked.
  for (const release of ["Spring fundraiser and grant announcements 2027", "R".repeat(160)]) {
    await page.unroute(ONE);
    await crowded(page, release);
    await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
    await framed(page);
    for (const view of isPhone(page) ? ["Page", "Outline"] : ["both"]) {
      if (view === "Outline") await outline(page);
      if (view !== "Page") await panel(page).locator("summary").first().click();
      for (const [width, height] of [
        [wide, 900],
        [wide === 390 ? 320 : wide, 480],
      ] as const) {
        await page.setViewportSize({ width, height });
        for (const size of ["", "200%"]) {
          await page.evaluate((given) => (document.documentElement.style.fontSize = given), size);
          const at = `${view}, ${width}x${height}, text ${size || "100%"}, release ${release.length}`;
          expect(await misplaced(page), at).toEqual([]);
          expect(await wrongBoxes(page), at).toEqual([]);
          // On a phone the title shares the strip with the menu, so its room is not asked for.
          if (width >= 900) expect(await titleRoom(page), at).toBeGreaterThanOrEqual(8);
        }
        await page.evaluate(() => (document.documentElement.style.fontSize = ""));
      }
    }
  }
  // Each check finds its own fault when there is one.
  await page.evaluate(() => {
    const frame = document.querySelector(".frame") as HTMLElement;
    frame.style.cssText = "margin-top:-60px;visibility:visible";
    for (const one of document.querySelectorAll<HTMLElement>(".side, .panel")) {
      one.style.scrollbarWidth = "auto";
    }
    for (const one of document.querySelectorAll<HTMLElement>("summary")) {
      one.style.cssText = "min-height:0;height:20px;width:3000px";
    }
  });
  expect((await misplaced(page)).join()).toMatch(/scrolls sideways.*is over/);
  expect(new Set((await wrongBoxes(page)).map((line) => line.split(":")[0]))).toEqual(
    new Set(["scrollbar", "small"]),
  );
});

test("P17 the status word is whole in the wide bar, however long the author is", async ({
  page,
}) => {
  test.skip(isPhone(page), "On a phone Facts wraps.");
  for (const release of [null, { id: "a", name: "A" }]) {
    await page.unroute(ONE);
    await change(page, (json) => {
      json.status = "unpublished";
      json.release = release;
      json.changed = { ...(json.changed as object), by: `${"a".repeat(80)}@example.org` };
    });
    await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
    await framed(page);
    const seen = await page.locator(".facts .status").evaluate((status) => {
      const word = [...status.childNodes].find(
        (one) => one.nodeType === 3 && one.nodeValue?.trim(),
      );
      const range = document.createRange();
      range.selectNode(word as Node);
      return {
        word: word?.nodeValue?.trim(),
        whole: range.getBoundingClientRect().right <= status.getBoundingClientRect().right + 0.5,
        // What is too long is cut, and not drawn over its neighbour.
        cut: [...(status.parentElement as Element).children].every(
          (one) =>
            one.scrollWidth <= one.clientWidth || getComputedStyle(one).overflow === "hidden",
        ),
      };
    });
    expect(seen).toEqual({ word: "Unpublished", whole: true, cut: true });
  }
});

test("P18 a page with names of its own that the app reads is still shown", async ({ page }) => {
  await page.goto(`${DRAFTS}/cms/pages/reach-names`);
  // The app judges the page at its load: before that nothing has failed yet.
  await framed(page);
  await expect(page.frameLocator("iframe").getByText("Still shown")).toBeVisible();
  await expect(page.getByText(FAILED)).toHaveCount(0);
});

test("P18 the frame has the space the panel leaves, at its real width; its scrollbar is quiet", async ({
  page,
}) => {
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  const frame = await framed(page);
  const box = await page.locator("iframe").boundingBox();
  const wide = page.viewportSize()?.width ?? 0;
  const inside = await frame.evaluate(() => {
    const { scrollbarWidth, scrollbarColor } = getComputedStyle(document.documentElement);
    return [innerWidth, scrollbarWidth, scrollbarColor !== "auto"];
  });
  expect(inside).toEqual([Math.round(box?.width ?? 0), "thin", true]);
  const beside = isPhone(page) ? 0 : ((await panel(page).boundingBox())?.width ?? 0);
  expect(Math.abs((box?.width ?? 0) + beside - wide)).toBeLessThan(2);
});

test("P19 by keyboard alone: every stop in the panel shows, with its ring", async ({ page }) => {
  await crowded(page);
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  await framed(page);
  await outline(page);
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height: 400 });
  const first = panel(page).locator("summary").first();
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(first.locator("..")).toHaveAttribute("open");
  await page.keyboard.press("Space");
  await expect(first.locator("..")).not.toHaveAttribute("open");
  const count = await panel(page).locator("summary").count();
  expect(count).toBeGreaterThan(12);
  for (let stop = 1; stop < count; stop += 1) {
    await page.keyboard.press("Tab");
    const seen = await page.evaluate(() => {
      const one = document.activeElement as HTMLElement;
      const box = one.getBoundingClientRect();
      const around = document.querySelector(".panel")?.getBoundingClientRect() as DOMRect;
      const { outlineStyle, outlineWidth } = getComputedStyle(one);
      return [
        one.localName,
        box.top >= around.top - 1 && box.bottom <= around.bottom + 1,
        outlineStyle !== "none" && Number.parseFloat(outlineWidth) > 0,
      ];
    });
    expect(seen, `stop ${stop}`).toEqual(["summary", true, true]);
  }
});

const STATES: Record<string, (page: Page) => Promise<unknown>> = {
  shown: framed,
  open: async (page) => {
    await framed(page);
    await outline(page);
    await row(page, "Contact Details").click();
    await row(page, "SEO").click();
  },
  loading: async (page) => {
    await page.route(FRAME, () => undefined);
    await page.reload({ waitUntil: "commit" });
    await expect(page.locator(".wait")).toBeVisible();
  },
  failed: async (page) => {
    await page.route(FRAME, (route) => route.fulfill({ status: 500, body: "" }));
    await page.reload();
    await expect(page.locator(".frame").getByText(FAILED)).toBeVisible();
  },
  "no address": async (page) => {
    await change(page, (json) => (json.url = null));
    await page.reload();
    await expect(page.locator(".frame .note")).toBeVisible();
  },
};
for (const [name, come] of Object.entries(STATES)) {
  test(`P20 axe finds nothing in the editor: ${name}`, async ({ page }) => {
    await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
    await come(page);
    expect(await axe(page)).toEqual([]);
  });
}

// The site's own faults, which the CMS does not mend: its orange titles, and text on its orange.
const THE_SITES = ["color-contrast"];
test("P21 axe finds nothing inside the frame but what is the site's own", async ({ page }) => {
  for (const { id } of documents) {
    await page.goto(`${SIGNED_IN}/cms/pages/${id}`);
    const frame = await framed(page);
    // Its footer fades in, and what is half there has half its contrast.
    await expect(frame.locator("footer")).toHaveCSS("opacity", "1");
    const found = await axe(page, "frame");
    expect(found.filter((line) => !THE_SITES.includes(String(line.split(":")[0])))).toEqual([]);
  }
});

test("P22 forced colors keep the borders, the marks and what is pressed; nothing moves", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.goto(`${SIGNED_IN}/cms/pages/${CONTACT}`);
  await framed(page);
  await outline(page);
  expect(await axe(page)).toEqual([]);
  const shown = await page.evaluate(() => {
    const ground = getComputedStyle(document.body).backgroundColor;
    const mark = getComputedStyle(document.querySelector("summary") as Element, "::before");
    const line = getComputedStyle(document.querySelector(".work") as Element);
    return [mark.borderBottomColor !== ground, line.borderTopColor !== ground];
  });
  expect(shown).toEqual([true, true]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const moving = await page.evaluate(
    () =>
      [...document.querySelectorAll("*")]
        .flatMap((one) => [getComputedStyle(one), getComputedStyle(one, "::before")])
        .filter(
          ({ transitionDuration, animationName, scrollBehavior }) =>
            transitionDuration !== "0s" || animationName !== "none" || scrollBehavior !== "auto",
        ).length,
  );
  expect(moving).toBe(0);
});

test("P23 a page the list knows is on its way at once, and one that is gone says so", async ({
  page,
}) => {
  await page.goto(`${SIGNED_IN}/cms`);
  await page.route(ONE, (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: "not_found", message: "No such page." } },
    }),
  );
  await page.locator("main li").getByRole("link", { name: "Contact Us" }).click();
  await expect(heading(page, "Page not found")).toBeFocused();
  await expect(page.locator(".work, .switch, .facts")).toHaveCount(0);
  await expect(page.locator("main").getByText("There is no page at this address.")).toBeVisible();
  // The list behind it is asked for again, and scrolls as before.
  await page.unroute(ONE);
  await page.goBack();
  await expect(page.locator("main li")).toHaveCount(5);
  expect(await page.evaluate(() => getComputedStyle(document.body).overflowY)).toBe("visible");
});
