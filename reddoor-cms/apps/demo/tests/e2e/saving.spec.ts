// Tests S of docs/tasks/24-working-copy.md: a page's working copy, and saving it, in a browser and
// over the real API. One server and one page for each test. No control changes a page yet, so the
// tests do it by the copy's own function (tests/hands). SHOTS=<folder> keeps a picture of each state.
import { join } from "node:path";
import { expect, type Page, type Request } from "@playwright/test";
import { giveHands, script } from "../hands/build.ts";
import { axe, misplaced, titleRoom, wrongBoxes } from "./helpers.ts";
import { API, hold, listen, look, test, type Site } from "./site.ts";

const ADA = "ada@company.example";
const ERIN = "erin@company.example";
const FAILED = "Not saved yet. Trying again.";
const DRAFT = "/documents/*/draft";
const STOPPED =
  "What you typed since isn't saved. Copy what you need, then reload to see the page as it is now.";

interface Shown {
  title: string;
  live: { revision: number; data: unknown };
  draft: { version: number; data: unknown } | null;
}
type Hands = { cmsHands: { change(edit: (page: { data: object }) => object): void } };

/** Changes the open page, as a control will. */
const type = (page: Page, title: string) =>
  page.evaluate(
    (given) =>
      (window as unknown as Hands).cmsHands.change((now) => ({
        ...now,
        data: { ...now.data, title: given },
      })),
    title,
  );
/** The title may be the list's. This is there once the page itself has come, and its copy with it. */
const opened = (page: Page) => expect(page.locator(".panel summary").first()).toBeAttached();
const word = (page: Page) => page.locator(".word");
const notices = (page: Page) => page.locator(".notices p");
const tryNow = (page: Page) => page.getByRole("button", { name: "Try now" });
const heading = (page: Page, name: string | RegExp) =>
  page.getByRole("heading", { level: 1, name });
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 900;
/** The outline, open at the page's own fields. */
const outline = async (page: Page) => {
  if (isPhone(page)) await page.getByRole("button", { name: "Outline", exact: true }).click();
  const panel = page.getByRole("region", { name: "Outline" });
  if (!(await panel.getByText("Note").isVisible())) await panel.locator("summary").click();
  return panel;
};

/** The page's screen in one state: a picture of it, axe, and each part in its place. */
async function stands(page: Page, name: string): Promise<void> {
  const wide = page.viewportSize()?.width ?? 0;
  const { SHOTS } = process.env;
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `${name}-${wide}.png`) });
  expect(await axe(page), name).toEqual([]);
  for (const [width, height] of [
    [wide, 900],
    [wide === 390 ? 320 : wide, 480],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const size of ["", "200%"]) {
      await page.evaluate((given) => (document.documentElement.style.fontSize = given), size);
      const at = `${name}, ${width}x${height}, text ${size || "100%"}`;
      expect([...(await misplaced(page)), ...(await wrongBoxes(page))], at).toEqual([]);
      if (width >= 900) expect(await titleRoom(page), at).toBeGreaterThanOrEqual(8);
      // The page has room left.
      const frame = await page.locator(".frame").boundingBox();
      expect(frame?.height, at).toBeGreaterThan(90);
    }
    await page.evaluate(() => (document.documentElement.style.fontSize = ""));
  }
  await page.setViewportSize({ width: wide, height: 900 });
}

/** Each save the browser sends, as its body. */
function saves(page: Page): object[] {
  const seen: object[] = [];
  const see = (request: Request) => {
    if (request.method() === "PUT") seen.push(request.postDataJSON() as object);
  };
  page.on("request", see);
  return seen;
}
/** From now on a save gets this, and the server hears nothing of it. */
const answers = (page: Page, status: number, code: string, message: string) =>
  page.route(`**${API}${DRAFT}`, (route) =>
    route.fulfill({ status, json: { error: { code, message } } }),
  );
const heal = (page: Page) => page.unroute(`**${API}${DRAFT}`);

/** No wait of the app ends by itself from here on. */
async function stopClock(page: Page): Promise<void> {
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1_000);
}

/** Ada, signed in, at a live page named Contact. */
async function start(page: Page, site: Site, title: string | RegExp = "Contact") {
  const id = await site.get("/page", { title: "Contact" });
  await site.add(ADA, "editor", { name: "Ada" });
  await site.signIn(page, ADA);
  await giveHands(page);
  await page.goto(`${site.origin}/cms/pages/${id}`);
  await expect(heading(page, title)).toBeVisible();
  await page.waitForFunction(() => "cmsHands" in window);
  const read = async () =>
    (await (await page.request.get(`${site.origin}${API}/documents/${id}`)).json()) as Shown;
  /** Another tab, or another person: it saves over what is there. */
  const rival = async (title: string) => {
    const { draft, live } = await read();
    const base = draft
      ? { version: draft.version }
      : { base_revision: live.revision, release: "next-publish" };
    const answer = await page.request.put(`${site.origin}${API}/documents/${id}/draft`, {
      data: { ...base, data: { title, note: null } },
      headers: { Origin: site.origin },
    });
    expect(answer.status()).toBe(200);
  };
  return { id, read, rival };
}

let thrown: string[] = [];
test.beforeEach(({ page }) => {
  thrown = [];
  page.on("pageerror", (error) => thrown.push(String(error).slice(0, 300)));
});
test.afterEach(() => expect(thrown, "page errors").toEqual([]));

test("S0 what changes a page here is in no app that a server has", async ({ page, site }) => {
  const id = await site.get("/page", { title: "Contact" });
  await site.add(ADA, "editor");
  await site.signIn(page, ADA);
  const served = page.waitForResponse(/\/cms\/app\/app-[\da-f]+\.js$/);
  await page.goto(`${site.origin}/cms/pages/${id}`);
  const real = await (await served).text();
  await expect(heading(page, "Contact")).toBeVisible();
  await expect(page.locator("iframe:not([inert])")).toBeAttached();
  expect(await page.evaluate(() => "cmsHands" in window)).toBe(false);
  // The search finds it where it is.
  expect([real.includes("cmsHands"), (await script()).includes("cmsHands")]).toEqual([false, true]);
  // Nothing was changed, so nothing is said of saving.
  await expect(word(page)).toHaveCount(0);
  await expect(notices(page)).toHaveCount(0);
});

test("S1 a change shows at once, is saved, and is there after a reload", async ({ page, site }) => {
  const { read } = await start(page, site);
  const sent = saves(page);
  const spoken = await listen(page);
  const frame = page.locator("iframe");
  await frame.evaluate((one) => ((one as unknown as { same: boolean }).same = true));
  for (const title of ["C", "Co", "Contact us"]) await type(page, title);
  await expect(word(page)).toHaveText("Saving");
  await expect((await outline(page)).getByText("Contact us")).toBeVisible();
  await stands(page, "saving");
  await expect(word(page)).toHaveText("Saved");
  expect(sent).toEqual([
    {
      base_revision: (await read()).live.revision,
      release: "next-publish",
      data: { title: "Contact us", note: null },
    },
  ]);
  await expect(heading(page, "Contact us")).toBeVisible();
  await expect(page.locator(".facts")).toContainText("Changed");
  await expect(page.locator(".facts")).toContainText("by Ada");
  await type(page, "Contact me");
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toEqual({ version: 1, data: { title: "Contact me", note: null } });
  await expect(word(page)).toHaveText("Saved");
  await expect.poll(spoken, { timeout: 8_000 }).toContain("Saved");
  expect((await spoken()).filter((words) => words === "Saved")).toHaveLength(1);
  expect((await spoken()).filter((words) => words === "Saving")).toHaveLength(1);
  await stands(page, "saved");
  // The frame is the one it was: a save does not load it again.
  expect(await frame.evaluate((one) => "same" in one)).toBe(true);
  expect((await read()).draft).toMatchObject({ version: 2, data: { title: "Contact me" } });
  await page.reload();
  await expect(heading(page, "Contact me")).toBeVisible();
  await expect(word(page)).toHaveCount(0);
});

test("S2 typing on: the newest is kept, and an answer brings nothing older back", async ({
  page,
  site,
}) => {
  const { read } = await start(page, site);
  const sent = saves(page);
  const release = await hold(page, "PUT", DRAFT);
  await type(page, "One");
  await expect.poll(() => sent.length).toBe(1);
  await type(page, "Two");
  await page.waitForTimeout(1_500);
  // One at a time.
  expect(sent).toHaveLength(1);
  const panel = await outline(page);
  await expect(panel.getByText("Two")).toBeVisible();
  await expect(word(page)).toHaveText("Saving");
  release();
  await expect(heading(page, "One")).toBeVisible();
  await expect(panel.getByText("Two")).toBeVisible();
  await expect(word(page)).toHaveText("Saved");
  await expect(heading(page, "Two")).toBeVisible();
  expect((await read()).draft).toMatchObject({ version: 2, data: { title: "Two" } });
});

test("S3 a failed save says so, is tried again, by itself and when asked", async ({
  page,
  site,
}) => {
  const { read } = await start(page, site);
  const sent = saves(page);
  const spoken = await listen(page);
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "One");
  await expect(notices(page)).toHaveText(new RegExp(`^\\s*${FAILED}\\s*Try now\\s*$`));
  await expect(word(page)).toHaveCount(0);
  await expect.poll(() => sent.length, { timeout: 10_000 }).toBe(3);
  await type(page, "Two");
  await stands(page, "failed");
  expect((await spoken()).filter((words) => words === FAILED)).toHaveLength(1);
  await tryNow(page).focus();
  await heal(page);
  await page.keyboard.press("Enter");
  await expect(word(page)).toHaveText("Saved");
  await expect(notices(page)).toHaveCount(0);
  // The button that had the focus is gone.
  await expect(heading(page, "Two")).toBeFocused();
  expect((await read()).draft).toMatchObject({ data: { title: "Two" } });
});

test("S4 a save that was made and whose answer was lost is not taken for somebody else's", async ({
  page,
  site,
}) => {
  const { read } = await start(page, site);
  let isLost = false;
  await page.route(`**${API}${DRAFT}`, async (route) => {
    if (isLost) return route.fallback();
    isLost = true;
    await route.fetch();
    return route.abort();
  });
  await type(page, "One");
  await expect(notices(page)).toContainText(FAILED);
  expect((await read()).draft).toMatchObject({ version: 1 });
  await type(page, "Two");
  await expect(word(page)).toHaveText("Saved", { timeout: 10_000 });
  await expect(notices(page)).toHaveCount(0);
  expect((await read()).draft).toMatchObject({ version: 2, data: { title: "Two" } });
});

test("S5 changed by somebody else: nothing is sent over it, and what was typed stays", async ({
  page,
  site,
}) => {
  const { read, rival } = await start(page, site);
  await type(page, "Mine");
  await expect(word(page)).toHaveText("Saved");
  await rival("Theirs");
  const sent = saves(page);
  await type(page, "Mine too");
  await expect(notices(page)).toHaveText(`This page was changed while you were away. ${STOPPED}`);
  await stands(page, "moved");
  await type(page, "Mine three");
  await page.waitForTimeout(1_500);
  expect(sent).toHaveLength(1);
  expect((await read()).draft).toMatchObject({ version: 2, data: { title: "Theirs" } });
  await expect((await outline(page)).getByText("Mine three")).toBeVisible();
  // As the words say: a reload, which the browser asks about, shows the page as it is now.
  page.once("dialog", (one) => void one.accept());
  await page.evaluate(() => setTimeout(() => location.reload(), 0));
  await expect(heading(page, "Theirs")).toBeVisible();
  await expect(notices(page)).toHaveCount(0);
});

test("S6 a page that is left with something unsaved", async ({ page, site }) => {
  const { id, read } = await start(page, site);
  const list = async () => {
    await page.evaluate(() =>
      document.querySelector<HTMLElement>('.back a, nav a[href="/cms"]')?.click(),
    );
    await expect(heading(page, "Pages")).toBeVisible();
  };
  // It goes as the page is left, whose clock stands still, and the next look at the page has it.
  await stopClock(page);
  await type(page, "One");
  await list();
  await page.clock.runFor(10);
  await expect.poll(async () => (await read()).draft?.data).toMatchObject({ title: "One" });
  await expect(notices(page)).toHaveCount(0);
  await page.clock.resume();
  // The list may have been read before the save was there.
  await page.locator(`li a[href="/cms/pages/${id}"]`).click();
  await expect(heading(page, "One")).toBeVisible();
  await opened(page);

  // It fails: every screen says so, and back at the page is what was typed, not what was saved.
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Two");
  await expect(notices(page)).toContainText(FAILED);
  await list();
  await expect(notices(page)).toHaveText(new RegExp(`^\\s*One: ${FAILED}\\s*Try now\\s*$`));
  await look(page, "left");
  await notices(page).getByRole("link", { name: "One" }).click();
  await expect((await outline(page)).getByText("Two")).toBeVisible();
  await expect(word(page)).toHaveCount(0);
  // The browser asks before the tab is closed or loaded again. Left open, it goes on.
  let asked = 0;
  page.once("dialog", (one) => {
    asked += one.type() === "beforeunload" ? 1 : 0;
    void one.dismiss();
  });
  await page.evaluate(() => setTimeout(() => location.reload(), 0));
  await expect.poll(() => asked).toBe(1);
  await list();
  await heal(page);
  await expect(notices(page)).toHaveCount(0, { timeout: 20_000 });
  expect((await read()).draft).toMatchObject({ data: { title: "Two" } });
  // All is saved: nothing is asked.
  page.on("dialog", (one) => {
    asked += 1;
    void one.accept();
  });
  await page.reload();
  await expect(heading(page, "Pages")).toBeVisible();
  expect(asked).toBe(1);
});

test("S7 published while typing: the next version is begun, and it says so", async ({
  page,
  site,
}) => {
  const { id, read } = await start(page, site);
  await type(page, "One");
  await expect(word(page)).toHaveText("Saved");
  await site.get("/publish", { id });
  const { revision } = (await read()).live;
  const sent = saves(page);
  await type(page, "Two");
  await expect(word(page)).toHaveText("Saved");
  await expect(notices(page)).toHaveText(
    "This page was just published. You are now editing the next version.",
  );
  expect(sent.at(-1)).toMatchObject({ base_revision: revision, release: "next-publish" });
  expect(await read()).toMatchObject({
    live: { data: { title: "One" } },
    draft: { version: 2, data: { title: "Two" } },
  });
  await stands(page, "published");
  // It was said of the page on the screen, and goes with it.
  const list = async () => {
    await page.evaluate(() => document.querySelector<HTMLElement>('nav a[href="/cms"]')?.click());
    await expect(heading(page, "Pages")).toBeVisible();
  };
  await list();
  await expect(notices(page)).toHaveCount(0);
  await page.goBack();
  await expect(heading(page, "Two")).toBeVisible();
  await opened(page);
  await expect(notices(page)).toHaveCount(0);
  // Published once more, just as the page is left: there is no page here that it could be said of.
  await site.get("/publish", { id });
  await type(page, "Three");
  await list();
  await expect.poll(async () => (await read()).draft?.data).toMatchObject({ title: "Three" });
  await expect(notices(page)).toHaveCount(0);
  await page.goBack();
  await expect(heading(page, "Three")).toBeVisible();
  await expect(word(page)).toHaveCount(0);
  await expect(notices(page)).toHaveCount(0);
});

test("S13 a long title, release and author leave room for the word and the line", async ({
  page,
  site,
}) => {
  await page.route(`**${API}/documents/*`, async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as Record<string, unknown>;
    json.title = "A title that is much too long for the strip it stands in ".repeat(4);
    json.release = { id: "long", name: "R".repeat(160) };
    json.changed = { by: `${"a".repeat(40)}@example.org`, name: null, at: "2026-01-02" };
    await route.fulfill({ response, json });
  });
  await start(page, site, /^A title/);
  const release = await hold(page, "PUT", DRAFT);
  await type(page, "One");
  await stands(page, "crowded");
  release();
  await expect(word(page)).toHaveText("Saved");
  await answers(page, 400, "bad_address", `${"This address can't be read. ".repeat(8)}`);
  await type(page, "Two");
  await expect(notices(page)).toBeVisible();
  await stands(page, "crowded-line");
});

test("S8 the changes were discarded: what was typed stays, and is not sent", async ({
  page,
  site,
}) => {
  const { id, read } = await start(page, site);
  await type(page, "One");
  await expect(word(page)).toHaveText("Saved");
  await site.get("/discard", { id });
  await type(page, "Two");
  await expect(notices(page)).toHaveText(`The changes to this page were discarded. ${STOPPED}`);
  await expect((await outline(page)).getByText("Two")).toBeVisible();
  expect((await read()).draft).toBeNull();
});

test("S9 a refused save gives the server's words, and the next change goes again", async ({
  page,
  site,
}) => {
  const { read } = await start(page, site);
  await answers(page, 400, "bad_shape", "This must be text or null.");
  await type(page, "One");
  await expect(notices(page)).toContainText(
    "This must be text or null. What you typed isn't saved yet.",
  );
  await stands(page, "refused");
  await heal(page);
  await type(page, "Two");
  await expect(word(page)).toHaveText("Saved");
  await expect(notices(page)).toHaveCount(0);
  expect((await read()).draft).toMatchObject({ version: 1, data: { title: "Two" } });
});

test("S10 signed out while typing: it is saved once the same person is back", async ({
  page,
  site,
}) => {
  const { read } = await start(page, site);
  await page.context().clearCookies();
  await type(page, "One");
  const words = "What you typed isn't saved yet. Sign in again, and it will be.";
  await expect(notices(page)).toHaveText(words);
  await expect(page.locator("iframe")).toHaveCount(0);
  await look(page, "signed-out");
  await site.signIn(page, ADA);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(heading(page, "One")).toBeVisible({ timeout: 10_000 });
  await expect(notices(page)).toHaveCount(0);
  expect((await read()).draft).toMatchObject({ data: { title: "One" } });
});

test("S11 somebody else signs in: what was typed is not saved as theirs, nor shown to them", async ({
  page,
  site,
}) => {
  const { read } = await start(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Mine");
  await expect(notices(page)).toContainText(FAILED);
  await site.signIn(page, ERIN);
  await heal(page);
  // No focus, no look at the tab: the next try asks by itself who is there.
  await expect(notices(page).last()).toContainText(
    "Somebody else was signed in here before. What they typed last on 'Contact' may not be saved.",
  );
  await expect(heading(page, "Contact")).toBeVisible();
  await expect((await outline(page)).getByText("Mine")).toHaveCount(0);
  await expect(notices(page).first()).toHaveText(
    "You're signed in here as erin@company.example now, not ada@company.example.",
  );
  await stands(page, "given-up");
  await page.waitForTimeout(5_000);
  expect((await read()).draft).toBeNull();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(notices(page)).toHaveCount(1);
  await expect(heading(page, "Contact")).toBeFocused();
  // And what Erin types is hers.
  await type(page, "Hers");
  await expect(word(page)).toHaveText("Saved");
  await expect(page.locator(".facts")).toContainText("by Erin");
});

test("S12 a tab that is hidden saves at once", async ({ page, site }) => {
  const { read } = await start(page, site);
  await stopClock(page);
  await type(page, "One");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.runFor(10);
  await expect.poll(async () => (await read()).draft?.data).toMatchObject({ title: "One" });
});
