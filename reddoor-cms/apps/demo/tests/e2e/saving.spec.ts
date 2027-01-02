// Tests S of docs/tasks/24-working-copy.md: a page's working copy, and saving it, in a browser and
// over the real API. One server and one page for each test. No control changes a page yet, so the
// tests do it by the copy's own function (tests/hands). SHOTS=<folder> keeps a picture of each state.
import { join } from "node:path";
import { expect, type Page, type Request } from "@playwright/test";
import { giveHands, script } from "../hands/build.ts";
import { axe, misplaced, spoken as heard, titleRoom, wrongBoxes } from "./helpers.ts";
import { API, hold, listen, look, lose, test, type Site } from "./site.ts";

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
  changed?: unknown;
}
type Hands = {
  cmsHands: { readonly page: object; change(edit: (page: { data: object }) => object): void };
};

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

/** A window that gets the focus, as one in front of the person does. */
const focusWindow = (page: Page) =>
  page.evaluate(() => void window.dispatchEvent(new Event("focus")));
/** The top-bar link of the screen, as a click on it. */
const navTo = (page: Page, href: string) =>
  page.evaluate((to) => document.querySelector<HTMLElement>(`nav a[href="${to}"]`)?.click(), href);
/** Signs in as a person at the sign-in screen does: by the code that the mail brings. */
async function codeIn(page: Page, site: Site, email: string): Promise<void> {
  await page.getByLabel(/email/i).fill(email);
  await page.getByRole("button", { name: "Send me a link" }).click();
  const mails = await site.mails(1);
  await page.getByRole("textbox", { name: "Code", exact: true }).fill(String(mails[0]?.code));
  await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
}

/** No wait of the app ends by itself from here on. */
async function stopClock(page: Page): Promise<void> {
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1_000);
}

/** The page as the server holds it now. */
const reader = (page: Page, site: Site, id: string) => async () =>
  (await (await page.request.get(`${site.origin}${API}/documents/${id}`)).json()) as Shown;

/**
 * Ada, signed in, with /me failing: the page does not open, its trouble has "Try again", and no copy is
 * handed out, so nothing can be typed. Then /me answers, and Try again opens the page.
 */
async function startShut(page: Page, site: Site) {
  await page.route(`**${API}/me`, (route) => route.abort());
  const id = await site.get("/page", { title: "Contact" });
  await site.add(ADA, "editor", { name: "Ada" });
  await site.signIn(page, ADA);
  await giveHands(page);
  await page.goto(`${site.origin}/cms/pages/${id}`);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(await page.evaluate(() => "cmsHands" in window), "a copy with /me failing").toBe(false);
  await page.unroute(`**${API}/me`);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(heading(page, "Contact")).toBeVisible();
  await page.waitForFunction(() => "cmsHands" in window);
  return { id, read: reader(page, site, id) };
}

/** Ada, signed in, at a live page named Contact. */
async function start(page: Page, site: Site, title: string | RegExp = "Contact", role = "editor") {
  const id = await site.get("/page", { title: "Contact" });
  await site.add(ADA, role, { name: "Ada" });
  await site.signIn(page, ADA);
  await giveHands(page);
  await page.goto(`${site.origin}/cms/pages/${id}`);
  await expect(heading(page, title)).toBeVisible();
  await page.waitForFunction(() => "cmsHands" in window);
  const read = reader(page, site, id);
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
  // The save of Two goes as soon as One is answered, and One stood on the screen for a few milliseconds
  // only. So that save is held as well: One stays to be seen until Two's answer is let go.
  const again = await hold(page, "PUT", DRAFT);
  release();
  await expect.poll(() => sent.length).toBe(2);
  await expect(heading(page, "One")).toBeVisible();
  await expect(panel.getByText("Two")).toBeVisible();
  await expect(word(page)).toHaveText("Saving");
  again();
  await expect(heading(page, "Two")).toBeVisible();
  await expect(word(page)).toHaveText("Saved");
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

// S14 to S21: whose text a save is, when somebody else is signed in. Nothing is mocked here, but a
// viewer's save, which the server refuses by itself. The server holds a person's text under that
// person's name or nobody's.
test("S14 control: a failed save is not sent as the one who signs in after it", async ({
  page,
  site,
}) => {
  // The good road: the check below passes where the code is right, and S15 is the refused one.
  const { read } = await start(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Ada's words");
  await expect(notices(page)).toContainText(FAILED);
  await heal(page);
  await site.signIn(page, ERIN);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    [...document.querySelectorAll("button")].find((b) => b.textContent === "Try now")?.click();
  });
  // Nothing is sent by then: rule 8 retries after two seconds at most, and this is longer.
  await page.waitForTimeout(2_500);
  expect((await read()).draft).toBeNull();
});

test("S15 refused, then Erin signs in: 'Try now' does not save Ada's words as hers", async ({
  page,
  site,
}) => {
  const { read } = await start(page, site, "Contact", "viewer");
  await site.add(ERIN, "editor", { name: "Erin" });
  await type(page, "Ada's words");
  await expect(notices(page)).toContainText("isn't saved yet");
  await site.signIn(page, ERIN);
  // What a click in a window without the focus does: the focus, then the click.
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    [...document.querySelectorAll("button")].find((b) => b.textContent === "Try now")?.click();
  });
  // Nothing is sent by then: rule 8 retries after two seconds at most, and this is longer.
  await page.waitForTimeout(2_500);
  const now = await read();
  expect(now.draft, JSON.stringify(now.changed)).toBeNull();
});

test("S16 the same, when the tab is hidden", async ({ page, site }) => {
  const { read } = await start(page, site, "Contact", "viewer");
  await site.add(ERIN, "editor", { name: "Erin" });
  await type(page, "Ada's words");
  await expect(notices(page)).toContainText("isn't saved yet");
  await site.signIn(page, ERIN);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  // Nothing is sent by then: rule 8 retries after two seconds at most, and this is longer.
  await page.waitForTimeout(2_500);
  const now = await read();
  expect(now.draft, JSON.stringify(now.changed)).toBeNull();
});

test("S17 a page given up is not named to nobody signed in", async ({ page, site }) => {
  await start(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Mine");
  await expect(notices(page)).toContainText("Not saved yet");
  await site.signIn(page, ERIN);
  await focusWindow(page);
  await expect(notices(page).last()).toContainText("'Contact'");
  await page.context().clearCookies();
  await focusWindow(page);
  await expect(heading(page, "Sign in")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Contact");
});

test("S18 Erin signs in and /me fails once: she is not shown what Ada typed", async ({
  page,
  site,
}) => {
  await start(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await page.context().clearCookies();
  await type(page, "Ada's words");
  await expect(heading(page, "Sign in")).toBeVisible();
  // One answer of /me fails; the ones after it are the app's own.
  let failed = false;
  await page.route(`**${API}/me`, (route) => {
    if (failed) return route.fallback();
    failed = true;
    return route.abort();
  });
  await codeIn(page, site, ERIN);
  await page.waitForFunction(() => document.querySelector(".panel summary") !== null);
  await page.evaluate(() => document.querySelector<HTMLElement>(".panel summary")?.click());
  await expect(page.locator(".panel")).toContainText("Note");
  await expect(page.locator("main")).not.toContainText("Ada's words");
});

test("S19 typed once /me answered, then Erin: not saved as hers, nor shown", async ({
  page,
  site,
}) => {
  // Nobody was known before: the page did not open, so nothing could be typed. Then /me answers.
  const { read } = await startShut(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Ada's words");
  await expect(notices(page)).toContainText([FAILED]);
  await page.context().clearCookies();
  await focusWindow(page);
  await expect(heading(page, "Sign in")).toBeVisible();
  // Saves may go again now: a save of Ada's text that Erin's sign-in let through would land here.
  await heal(page);
  await codeIn(page, site, ERIN);
  await expect(heading(page, "Sign in")).toBeHidden();
  // The longest wait that could send it is rule 8's two seconds, and four is longer.
  await page.waitForTimeout(4_000);
  const now = await read();
  expect(now.draft, JSON.stringify(now.changed)).toBeNull();
  await navTo(page, "/cms");
  await expect(heading(page, "Pages")).toBeVisible();
  await page.locator('main a[href^="/cms/pages/"]').first().click();
  await opened(page);
  await outline(page);
  await expect(page.locator("main")).not.toContainText("Ada's words");
});

test("S20 a left page's refusal names no page to nobody signed in", async ({ page, site }) => {
  await start(page, site);
  await page.route(`**${API}${DRAFT}`, (route) =>
    route.fulfill({
      status: 409,
      // documents.ts checkFree
      json: { error: { code: "address_taken", message: "That address is used by Secret launch." } },
    }),
  );
  await type(page, "One");
  await expect(notices(page)).toContainText("Secret launch");
  await navTo(page, "/cms");
  await expect(heading(page, "Pages")).toBeVisible();
  await expect(notices(page)).toContainText("Secret launch");
  await page.context().clearCookies();
  await focusWindow(page);
  await expect(heading(page, "Sign in")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Secret launch");
  // Nor the page's name: the line of a page that was left is named to somebody who is signed in only.
  await expect(page.locator("body")).not.toContainText("Contact");
});

test("S21 Erin, /me failing, presses 'Try now' at a page that Ada left refused", async ({
  page,
  site,
}) => {
  const { read } = await start(page, site, "Contact", "viewer");
  await site.add(ERIN, "editor", { name: "Erin" });
  await type(page, "Ada's words");
  await expect(notices(page)).toContainText("isn't saved yet");
  await navTo(page, "/cms");
  await expect(heading(page, "Pages")).toBeVisible();
  await page.context().clearCookies();
  await focusWindow(page);
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.route(`**${API}/me`, (route) => route.abort());
  await codeIn(page, site, ERIN);
  await expect(heading(page, "Pages")).toBeVisible();
  await tryNow(page).click();
  // Nothing is sent by then: rule 8 retries after two seconds at most, and this is longer.
  await page.waitForTimeout(2_500);
  const now = await read();
  expect(now.draft, JSON.stringify(now.changed)).toBeNull();
});

// S22 to S25: a closing tab, the sign-in after all is saved, the words said aloud, a refusal tried by hand.
test("S22 a closing tab's save is sent while the browser asks", async ({ page, site }) => {
  const { id } = await start(page, site);
  const sent = saves(page);
  let asked = 0;
  let meanwhile = -1;
  page.once("dialog", async (one) => {
    asked += 1;
    // The question stands while the page waits: a save left to a timer would not go until it is answered.
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    meanwhile = sent.length;
    await one.accept();
  });
  await page.locator("h1").click();
  await type(page, "Typed last");
  const gone = page.waitForEvent("close");
  await page.close({ runBeforeUnload: true });
  await gone;
  const shown = (await (
    await page.context().request.get(`${site.origin}${API}/documents/${id}`)
  ).json()) as Shown;
  expect([asked, meanwhile]).toEqual([1, 1]);
  expect(shown.draft).toMatchObject({ data: { title: "Typed last" } });
});

test("S23 all is saved, and somebody else signs in: nothing is said of what was typed", async ({
  page,
  site,
}) => {
  const { id } = await start(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await type(page, "One");
  await expect(word(page)).toHaveText("Saved");
  await site.get("/publish", { id });
  await type(page, "Two");
  await expect(word(page)).toHaveText("Saved");
  await expect(notices(page)).toContainText("just published");
  await site.signIn(page, ERIN);
  await focusWindow(page);
  await expect(notices(page).first()).toContainText("You're signed in here as erin");
  await expect(notices(page)).toHaveCount(1);
});

test("S24 a left page is named aloud, and so is typing that was given up, the sign-in first", async ({
  page,
  site,
}) => {
  await start(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  const spoken = await listen(page);
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Mine");
  await expect(notices(page)).toContainText(FAILED);
  await navTo(page, "/cms");
  await expect.poll(spoken).toContain(`Contact: ${FAILED}`);
  await site.signIn(page, ERIN);
  await focusWindow(page);
  await expect
    .poll(async () => (await spoken()).join("\n"))
    .toContain("What they typed last on 'Contact' may not be saved.");
  const heard = (await spoken()).join("\n");
  expect(heard.indexOf("You're signed in here as erin"), heard).toBeGreaterThanOrEqual(0);
  expect(heard.indexOf("You're signed in here as erin"), heard).toBeLessThan(
    heard.indexOf("What they typed last"),
  );
  // The list has no notice of the sign-in: the screen says it in its own line, once.
  await expect(page.locator("p").filter({ hasText: "You're signed in here as erin" })).toHaveCount(
    1,
  );
});

test("S25 a refused save can be tried again by hand", async ({ page, site }) => {
  const { read } = await start(page, site);
  await answers(page, 400, "bad_shape", "This must be text or null.");
  await type(page, "One");
  await expect(notices(page)).toContainText("isn't saved yet.");
  await heal(page);
  await tryNow(page).click();
  await expect(word(page)).toHaveText("Saved");
  expect((await read()).draft).toMatchObject({ data: { title: "One" } });
});

// S26 to S33: the rows of round 2. Nobody is known at the start of S19, S26, S27 and RC2: with /me
// failing, the page does not open and hands out no copy, and only after /me answers can it be typed in.
test("S26 typed while /me failed, then a 401, then Erin while /me still fails: she is not shown it", async ({
  page,
  site,
}) => {
  await startShut(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Ada's words");
  await expect(notices(page)).toContainText([FAILED]);
  await page.context().clearCookies();
  await navTo(page, "/cms");
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.route(`**${API}/me`, (route) => route.abort());
  await codeIn(page, site, ERIN);
  await expect(heading(page, "Pages")).toBeVisible();
  await page.locator('main a[href^="/cms/pages/"]').first().click();
  // /me still fails for Erin: the page does not open, and does not show Ada's words.
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Ada's words");
  await page.unroute(`**${API}/me`);
  await page.getByRole("button", { name: "Try again" }).click();
  await opened(page);
  await outline(page);
  await expect(page.locator("main")).not.toContainText("Ada's words");
});

test("S27 typed while /me failed, then Erin signs in after Ada left: not saved as hers", async ({
  page,
  site,
}) => {
  const { read } = await startShut(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Ada's words");
  await expect(notices(page)).toContainText([FAILED]);
  // Left with the copy unsaved, then signed out on the list: the copy waits for Ada.
  await navTo(page, "/cms");
  await expect(heading(page, "Pages")).toBeVisible();
  await heal(page);
  await page.context().clearCookies();
  await focusWindow(page);
  await expect(heading(page, "Sign in")).toBeVisible();
  await codeIn(page, site, ERIN);
  await expect(heading(page, "Pages")).toBeVisible();
  // Two seconds is the longest wait that could send it (rule 8), and four is longer.
  await page.waitForTimeout(4_000);
  const now = await read();
  expect(now.draft, JSON.stringify(now.changed)).toBeNull();
  await page.locator('main a[href^="/cms/pages/"]').first().click();
  await opened(page);
  await outline(page);
  await expect(page.locator("main")).not.toContainText("Ada's words");
});

test("RC2 typed once /me answered, a 401, then Erin with /me failing: not shown, and hers is kept", async ({
  page,
  site,
}) => {
  const { read } = await startShut(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Ada's words");
  await expect(notices(page)).toContainText([FAILED]);
  await page.context().clearCookies();
  await focusWindow(page);
  await expect(heading(page, "Sign in")).toBeVisible();
  await heal(page);
  await page.route(`**${API}/me`, (route) => route.abort());
  await codeIn(page, site, ERIN);
  await expect(heading(page, "Sign in")).toBeHidden();
  await navTo(page, "/cms");
  await expect(heading(page, "Pages")).toBeVisible();
  // The hands of Ada's page are still on the window: they are taken away, so only a copy given now counts.
  await page.evaluate(() => delete (window as unknown as { cmsHands?: unknown }).cmsHands);
  await page.locator('main a[href^="/cms/pages/"]').first().click();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(await page.evaluate(() => "cmsHands" in window)).toBe(false);
  await page.unroute(`**${API}/me`);
  await page.getByRole("button", { name: "Try again" }).click();
  await opened(page);
  const shown = await page.evaluate(() =>
    JSON.stringify((window as unknown as Hands).cmsHands.page),
  );
  expect(shown).not.toContain("Ada's words");
  await type(page, "Erin's words");
  await expect
    .poll(async () => (await read()).draft)
    .toMatchObject({ data: { title: "Erin's words" } });
});

test("S28 a /me that was overtaken hands nobody Ada's copy", async ({ page, site }) => {
  await start(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await page.context().clearCookies();
  await type(page, "Ada's words");
  await expect(heading(page, "Sign in")).toBeVisible();
  let asked = 0;
  let free = (): void => undefined;
  const held = new Promise<void>((resolve) => (free = resolve));
  await page.route(`**${API}/me`, async (route) => {
    asked += 1;
    // The second question hangs, and is answered after the third, which fails. The next ones are the app's own.
    if (asked === 2) await held;
    if (asked === 1 || asked === 3) return route.abort();
    return route.fallback();
  });
  await codeIn(page, site, ERIN);
  await expect.poll(() => asked).toBeGreaterThanOrEqual(2);
  await focusWindow(page);
  await expect.poll(() => asked).toBeGreaterThanOrEqual(3);
  free();
  // The page may have failed on the first question: then its trouble says so, and Try again opens it.
  const again = page.getByRole("button", { name: "Try again" });
  await expect(page.locator(".panel summary").or(again).first()).toBeAttached();
  if (await again.isVisible()) await again.click();
  await opened(page);
  await outline(page);
  await expect(page.locator("main")).not.toContainText("Ada's words");
});

test("S29 what was given up is told to the next one only, not to the one after", async ({
  page,
  site,
}) => {
  await start(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await site.add("zoe@company.example", "editor", { name: "Zoe" });
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Mine");
  await expect(notices(page)).toContainText("Not saved yet");
  await site.signIn(page, ERIN);
  await focusWindow(page);
  await expect(notices(page).last()).toContainText("'Contact'");
  await site.signIn(page, "zoe@company.example");
  await focusWindow(page);
  await expect(notices(page).first()).toContainText("as zoe@");
  await expect(page.locator(".notices")).not.toContainText("'Contact'");
});

test("S30 a question that hangs, then one that is answered: the page opens, and what is typed is saved", async ({
  page,
  site,
}) => {
  const id = await site.get("/page", { title: "Contact" });
  await site.add(ADA, "editor", { name: "Ada" });
  await site.signIn(page, ADA);
  await giveHands(page);
  let asked = 0;
  let free = (): void => undefined;
  const held = new Promise<void>((resolve) => (free = resolve));
  await page.route(`**${API}/me`, async (route) => {
    asked += 1;
    if (asked !== 1) return route.fallback();
    // The first question hangs until it is let go; then it is answered as well.
    await held;
    return route.fallback();
  });
  await page.goto(`${site.origin}/cms/pages/${id}`);
  // The first question is the one that hangs; the page's own, or the app's, whichever comes first.
  await expect.poll(() => asked).toBeGreaterThan(0);
  await focusWindow(page);
  await expect.poll(() => asked).toBeGreaterThan(1);
  free();
  await opened(page);
  await expect(heading(page, "Contact")).toBeVisible();
  await page.waitForFunction(() => "cmsHands" in window);
  await type(page, "Ada's words");
  await expect(word(page)).toHaveText("Saved");
  const shown = (await (
    await page.request.get(`${site.origin}${API}/documents/${id}`)
  ).json()) as Shown;
  expect(shown.draft).toMatchObject({ data: { title: "Ada's words" } });
  await expect(notices(page)).toHaveCount(0);
});

test("S31 no answer, then address_taken: the corrected address is saved by itself", async ({
  page,
  site,
}) => {
  const { read } = await start(page, site);
  const kind = ((await read()) as unknown as { type: string }).type;
  const other = await page.request.post(`${site.origin}${API}/documents`, {
    data: { type: kind, uid: "taken", release: "next-publish" },
    headers: { Origin: site.origin },
  });
  expect(other.status(), await other.text()).toBe(201);
  const sent = saves(page);
  const set = (uid: string) =>
    page.evaluate(
      (to) => (window as unknown as Hands).cmsHands.change((now) => ({ ...now, uid: to })),
      uid,
    );
  await page.route(`**${API}${DRAFT}`, (route) => route.abort(), { times: 1 });
  await set("taken");
  await expect(notices(page)).toContainText("That address is used by");
  await set("free");
  await type(page, "An hour of work");
  // No Try now: the change sends, and the save that went first was refused after the version check.
  await expect
    .poll(async () => (await read()).draft, { timeout: 15_000 })
    .toMatchObject({
      data: { title: "An hour of work" },
    });
  expect(sent.some((one) => (one as { uid?: string }).uid === "free")).toBe(true);
  await expect(word(page)).toHaveText("Saved");
});

test("S32 signed out and back, then refused for its address: the corrected address is saved by itself", async ({
  page,
  site,
}) => {
  const { read } = await start(page, site);
  const kind = ((await read()) as unknown as { type: string }).type;
  const made = await page.request.post(`${site.origin}${API}/documents`, {
    data: { type: kind, uid: "taken", release: "next-publish" },
    headers: { Origin: site.origin },
  });
  expect(made.status()).toBe(201);
  const sent = saves(page);
  const move = (uid: string) =>
    page.evaluate(
      (given) => (window as unknown as Hands).cmsHands.change((now) => ({ ...now, uid: given })),
      uid,
    );
  await page.context().clearCookies();
  await move("taken");
  await expect(heading(page, "Sign in")).toBeVisible();
  await codeIn(page, site, ADA);
  await expect(notices(page)).toContainText("is used by", { timeout: 15_000 });
  await move("free");
  await expect.poll(async () => (await read()).draft, { timeout: 15_000 }).not.toBeNull();
  expect(sent.some((one) => (one as { uid?: string }).uid === "free")).toBe(true);
  await expect(word(page)).toHaveText("Saved");
});

test("S33 stopped by another's text, then signed out: the sign-in screen says only what is true", async ({
  page,
  site,
}) => {
  const { rival } = await start(page, site);
  await rival("Theirs");
  await type(page, "Mine");
  await expect(notices(page)).toContainText(STOPPED);
  await page.context().clearCookies();
  await focusWindow(page);
  await expect(heading(page, "Sign in")).toBeVisible();
  await expect(notices(page)).toHaveText("What you typed isn't saved yet.");
});

/** Holds each question of `/me` by its number, as long as `holds` says so, until it is let go. */
async function holdMe(page: Page, holds: (asked: number) => boolean) {
  const free = new Map<number, () => void>();
  let asked = 0;
  await page.route(`**${API}/me`, async (route) => {
    asked += 1;
    const mine = asked;
    if (!holds(mine)) return route.fallback();
    // The server answers at once, for whoever is signed in now; the answer is slow on its way.
    const response = await route.fetch();
    await new Promise<void>((resolve) => free.set(mine, resolve));
    return route.fulfill({ response });
  });
  return { asked: () => asked, held: () => free.size, go: (n: number) => free.get(n)?.() };
}
/** Ada at the page's own address, with `/me` held as `holds` says. */
async function direct(page: Page, site: Site, holds: (asked: number) => boolean) {
  const id = await site.get("/page", { title: "Contact" });
  await site.add(ADA, "editor", { name: "Ada" });
  await site.signIn(page, ADA);
  await giveHands(page);
  const me = await holdMe(page, holds);
  await page.goto(`${site.origin}/cms/pages/${id}`);
  // The app's question, and the page's.
  await expect.poll(me.asked).toBe(2);
  return me;
}

test("S34 the window gets the focus while /me is slow: the page opens, and no trouble is shown", async ({
  page,
  site,
}) => {
  const me = await direct(page, site, () => true);
  await focusWindow(page);
  await expect.poll(me.held).toBe(3);
  for (const n of [1, 2]) {
    const came = page.waitForResponse(`**${API}/me`);
    me.go(n);
    await (await came).finished();
  }
  // Both were overtaken. A page that took one of them for its own would say so by now.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 300)));
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  me.go(3);
  await opened(page);
});

test("S35 the page's own /me hangs, and a later one is answered: the page opens", async ({
  page,
  site,
}) => {
  const me = await direct(page, site, (asked) => asked === 2);
  await expect.poll(me.held).toBe(1);
  await focusWindow(page);
  await opened(page);
  await expect(heading(page, "Contact")).toBeVisible();
});

test("S36 a sign-in's own /me comes after Erin is known: what she typed is kept, and saved as hers", async ({
  page,
  site,
}) => {
  const { read } = await start(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await page.context().clearCookies();
  await focusWindow(page);
  await expect(heading(page, "Sign in")).toBeVisible();
  const me = await holdMe(page, (asked) => asked === 1);
  await codeIn(page, site, ADA);
  await expect.poll(me.held).toBe(1);
  // Erin signs in, in another tab.
  await site.signIn(page, ERIN);
  await focusWindow(page);
  await opened(page);
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Erin's words");
  await expect(notices(page)).toContainText(["Not saved yet"]);
  const came = page.waitForResponse(`**${API}/me`);
  me.go(1);
  await (await came).finished();
  await page.unroute(`**${API}${DRAFT}`);
  // By itself, at the next try.
  await expect
    .poll(async () => JSON.stringify((await read()).draft), { timeout: 15_000 })
    .toContain("Erin's words");
  await expect(page.getByText("Somebody else was signed in here")).toHaveCount(0);
});

test("S37 a 401 that comes after Erin is known does not sign her out", async ({ page, site }) => {
  const id = await site.get("/page", { title: "Contact" });
  await site.add(ERIN, "editor", { name: "Erin" });
  await giveHands(page);
  const me = await holdMe(page, (asked) => asked <= 2);
  await page.goto(`${site.origin}/cms/pages/${id}`);
  await expect.poll(me.held).toBe(2);
  await site.signIn(page, ERIN);
  await focusWindow(page);
  await expect.poll(me.asked).toBeGreaterThan(2);
  await expect(page.locator('nav a[href="/cms/account"]')).toBeAttached();
  for (const n of [1, 2]) {
    const came = page.waitForResponse(`**${API}/me`);
    me.go(n);
    await (await came).finished();
  }
  await page.evaluate(() => new Promise((done) => setTimeout(done, 300)));
  await expect(heading(page, "Sign in")).toHaveCount(0);
  await opened(page);
});

/** Ada, signed in, opens the link that was mailed to `email`, goes to the page instead, and types later. */
async function byWayOfLink(page: Page, site: Site, email: string) {
  const made = await start(page, site);
  await page.request.post(`${site.origin}${API}/auth/email`, {
    data: { email },
    headers: { Origin: site.origin },
  });
  const [mail] = await site.mails(1);
  const { token } = mail as { token: string };
  await page.goto(`${site.origin}/cms/sign-in#${new URLSearchParams({ token })}`);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await navTo(page, "/cms");
  await page.locator('main a[href^="/cms/pages/"]').first().click();
  await opened(page);
  await page.waitForFunction(() => "cmsHands" in window);
  return made;
}
const press = (page: Page) => page.getByRole("button", { name: "Sign in", exact: true }).click();
test("S38 Ada still signed in, Erin signs in on the sign-in screen, /me failing: not handed Ada's copy", async ({
  page,
  site,
}) => {
  await site.add(ERIN, "editor", { name: "Erin" });
  await byWayOfLink(page, site, ERIN);
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Ada's words");
  await expect(notices(page)).toContainText(["Not saved yet"]);
  await page.goBack();
  await expect(heading(page, "Pages")).toBeVisible();
  await page.goBack();
  await page.route(`**${API}/me`, (route) => route.abort());
  await press(page);
  await expect(heading(page, "Pages")).toBeVisible();
  await page.locator('main a[href^="/cms/pages/"]').first().click();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Ada's words");
  await page.unroute(`**${API}/me`);
  await page.getByRole("button", { name: "Try again" }).click();
  await opened(page);
  await outline(page);
  await expect(page.locator("main")).not.toContainText("Ada's words");
});
test("S39 told to Erin, then Zoe signs in on the sign-in screen, /me failing: no name is left", async ({
  page,
  site,
}) => {
  await site.add(ERIN, "editor", { name: "Erin" });
  await site.add("zoe@company.example", "editor", { name: "Zoe" });
  await byWayOfLink(page, site, "zoe@company.example");
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Mine");
  await expect(notices(page)).toContainText("Not saved yet");
  await page.goBack();
  await page.goBack();
  await site.signIn(page, ERIN);
  await focusWindow(page);
  await expect(page.locator(".notices")).toContainText("'Contact'");
  await page.route(`**${API}/me`, (route) => route.abort());
  await press(page);
  await expect(heading(page, "Pages")).toBeVisible();
  await expect(page.locator(".notices")).toHaveCount(0);
});

test("S40 a second finish's own /me comes after Erin is known: what she typed is kept, and saved as hers", async ({
  page,
  site,
}) => {
  const { read } = await start(page, site);
  await site.add(ERIN, "editor", { name: "Erin" });
  await page.context().clearCookies();
  await focusWindow(page);
  await expect(heading(page, "Sign in")).toBeVisible();
  // Ada's code signs her in, and the answer is lost. Pressed again, the code is used up.
  await lose(page, "POST", "/auth/code", "after");
  await codeIn(page, site, ADA);
  await expect(page.locator("#wrong")).toBeVisible();
  const me = await holdMe(page, (asked) => asked === 1);
  await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
  await expect.poll(me.held).toBe(1);
  await site.signIn(page, ERIN);
  await focusWindow(page);
  await opened(page);
  await page.route(`**${API}${DRAFT}`, (route) => route.abort());
  await type(page, "Erin's words");
  await expect(notices(page)).toContainText(["Not saved yet"]);
  const came = page.waitForResponse(`**${API}/me`);
  me.go(1);
  await (await came).finished();
  await page.unroute(`**${API}${DRAFT}`);
  // By itself, at the next try.
  await expect
    .poll(async () => JSON.stringify((await read()).draft), { timeout: 15_000 })
    .toContain("Erin's words");
  await expect(page.getByText("Somebody else was signed in here")).toHaveCount(0);
});

test("S41 a page that is slow in coming, and /me before it, says so once", async ({
  page,
  site,
}) => {
  const id = await site.get("/page", { title: "Contact" });
  await site.add(ADA, "editor", { name: "Ada" });
  await site.signIn(page, ADA);
  const said = await heard(page);
  for (const path of ["/me", `/documents/${id}`]) {
    await page.route(`**${API}${path}`, async (route) => {
      await new Promise((done) => setTimeout(done, 700));
      return route.fallback();
    });
  }
  await page.goto(`${site.origin}/cms/pages/${id}`);
  await opened(page);
  await expect.poll(said).toContain("Contact");
  expect((await said()).filter((words) => words === "Loading the page…")).toHaveLength(1);
});
