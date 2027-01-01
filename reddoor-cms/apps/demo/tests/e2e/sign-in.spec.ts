// Tests B of docs/tasks/18-sign-in-screens.md: the screens of signing in, over the site's own
// createCms, with passkeys that the browser makes on a device it makes up. One server and one empty
// site for each test. SHOTS=<folder> keeps a picture of each screen that `look` looks at.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { join } from "node:path";
import {
  expect,
  test as base,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type Request as Asked,
} from "@playwright/test";
import type { MailMessage } from "@reddoorla/cms-core";
import { readMail } from "@reddoorla/cms-core/testing";
import { axe, tabSeen, watchPolicy, wrongBoxes } from "./helpers.ts";

const API = "/cms/api/v1";
const ERIN = "erin@company.example";
const LONG = `${"every.name.a.site.could.have.".repeat(2)}abc@${"a-long-host-name.".repeat(8)}example.com`;
const SENT = "If that address has an account, a link and a code are on their way.";
const NO_LINE = "That didn't go through. Check your connection, then try again.";
const NOT_SAVED = "Nothing was saved. Try again when you're ready.";
const PIN =
  "Your phone or computer will ask for your face, your fingerprint or your PIN. There is no password.";
const DAY = 86_400_000;

interface Site {
  origin: string;
  code: string;
  /** The page of a link: an invite, or an admin's sign-in link. */
  invite: (query: Record<string, string>) => Promise<string>;
  /** The mails that were sent, once there are `n`. */
  mails: (n: number) => Promise<ReturnType<typeof readMail>[]>;
  /** Moves the stored times: ms before now. */
  times: (query: Record<string, number>) => Promise<void>;
}

const test = base.extend<{ hasMail: boolean; site: Site }>({
  hasMail: [true, { option: true }],
  site: async ({ hasMail }, use) => {
    const code = randomBytes(32).toString("hex");
    const server: ChildProcess = spawn(
      process.execPath,
      ["tests/passkeys/server.ts", code, ...(hasMail ? ["mail"] : [])],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const [line] = (await once(server.stdout as NodeJS.ReadableStream, "data")) as [Buffer];
    const port = Number(String(line));
    const origin = `http://localhost:${port}`;
    const get = async (path: string, query: Record<string, unknown> = {}) => {
      const search = new URLSearchParams(query as Record<string, string>);
      const answer = await fetch(`http://127.0.0.1:${port}${path}?${search}`);
      expect(answer.status).toBe(200);
      return answer;
    };
    const mails = async () => (await (await get("/mails")).json()) as MailMessage[];
    await use({
      ...{ origin, code },
      invite: async (query) =>
        `${origin}/cms/invite#token=${await (await get("/make-link", query)).text()}`,
      mails: async (n) => {
        await expect.poll(async () => (await mails()).length).toBe(n);
        return (await mails()).map(readMail);
      },
      times: async (query) => void (await get("/times", query)),
    });
    server.kill();
    await once(server, "exit");
  },
});

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const says = (page: Page, text: string) =>
  expect(page.locator("main").getByText(text, { exact: true })).toBeVisible();
const said = (page: Page) => page.locator("body > .said");
const emailField = (page: Page) => page.getByRole("textbox", { name: "Email", exact: true });
const codeField = (page: Page) => page.getByRole("textbox", { name: "Code", exact: true });
const ending = (page: Page) => page.locator(".ending");
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 900;
const menuOf = async (page: Page): Promise<Locator> => {
  if (isPhone(page)) await button(page, "Menu").click();
  return page.getByRole("navigation", { name: "Reddoor CMS" });
};
const follow = async (page: Page, name: string) =>
  (await menuOf(page)).getByRole("link", { name }).click();

/** Gives the browser of `page` a device that holds passkeys. */
async function device(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      ...{ protocol: "ctap2", transport: "internal", hasResidentKey: true },
      ...{ hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    },
  });
  return {
    /** Whether the person passes the device's own check: a finger that is not theirs, or Cancel. */
    verified: (isUserVerified: boolean) =>
      cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified }),
    held: async () =>
      (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials.length,
    /** The device loses its passkeys, as when the person removes them in the device's settings. */
    clear: () => cdp.send("WebAuthn.clearCredentials", { authenticatorId }),
  };
}

/** The requests to the API that are no question of who is there, as "POST /auth/code". */
function watch(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    const path = request.url().split(API)[1];
    if (path !== undefined && path !== "/me") seen.push(`${request.method()} ${path}`);
  });
  return seen;
}

const me = (context: BrowserContext, site: Site) =>
  context.request.get(`${site.origin}${API}/me`).then(async (answer) => {
    if (!answer.ok()) return answer.status();
    return ((await answer.json()) as { person: { email: string } }).person.email;
  });

/** A person with a passkey on this page's device, signed in, on the list of pages. */
async function setUp(page: Page, site: Site, email = "admin@example.com") {
  const held = await device(page);
  await page.goto(`${site.origin}/cms/setup`);
  await page.getByLabel("Setup code").fill(site.code);
  await page.getByLabel("Your email").fill(email);
  await button(page, "Save a passkey").click();
  await expect(heading(page, "Pages")).toBeFocused();
  return held;
}
/** Somebody who has an account and no passkey, by an emailed invite; nobody is signed in. */
async function joinIn(page: Page, site: Site, email = ERIN, role = "editor") {
  const address = await site.invite({ email, role, emailed: "1" });
  const token = new URL(address).hash.slice("#token=".length);
  const answer = await page.context().request.post(`${site.origin}${API}/auth/invite/continue`, {
    ...{ data: { token }, headers: { Origin: site.origin } },
  });
  expect(answer.status()).toBe(200);
}
/** Asks for a code to ERIN's address, and signs in with the one mailed. */
async function byCode(page: Page, site: Site, n = 1) {
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  await codeField(page).fill(String((await site.mails(n))[n - 1]?.code));
  await page.keyboard.press("Enter");
}
const another = async (browser: Browser, page: Page) =>
  (await browser.newContext({ viewport: page.viewportSize() })).newPage();

/** What B7 of task 15 looks at, on each screen here: axe, sideways scroll, scrollbars and sizes. */
async function look(page: Page, name: string): Promise<void> {
  const width = page.viewportSize()?.width ?? 0;
  const { SHOTS } = process.env;
  if (SHOTS !== undefined) {
    const project = test.info().project.name;
    await page.screenshot({ path: join(SHOTS, `${name}-${project}.png`), fullPage: true });
  }
  expect(await axe(page), name).toEqual([]);
  for (const wide of width === 390 ? [390, 320] : [width]) {
    await page.setViewportSize({ width: wide, height: 900 });
    for (const size of ["", "200%"]) {
      await page.evaluate((given) => (document.documentElement.style.fontSize = given), size);
      expect(await wrongBoxes(page), `${name}: ${wide} wide, text ${size || "100%"}`).toEqual([]);
      expect(await covered(page), `${name}: ${wide} wide, text ${size || "100%"}`).toEqual([]);
    }
    await page.evaluate(() => (document.documentElement.style.fontSize = ""));
  }
  await page.setViewportSize({ width, height: 900 });
}

/** Words of the screen that lie over one another, or that their box cuts. */
const covered = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const wrong: string[] = [];
    const root = document.querySelector("dialog[open]") ?? document.querySelector("main");
    const ranges: { text: string; node: Node; box: DOMRect }[] = [];
    const walk = document.createTreeWalker(root as Element, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) {
      const text = node.textContent?.trim() ?? "";
      const parent = node.parentElement as HTMLElement;
      if (text === "" || !parent.checkVisibility() || parent.closest(".said")) continue;
      if (root?.localName === "main" && parent.closest("dialog")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) ranges.push({ text, node, box });
      if (
        parent.scrollWidth > parent.clientWidth + 1 &&
        getComputedStyle(parent).display !== "inline"
      ) {
        wrong.push(`cut: ${text}`);
      }
    }
    for (const [index, one] of ranges.entries()) {
      for (const two of ranges.slice(index + 1)) {
        // Two lines of one text stand as close as its line height says.
        if (one.node === two.node) continue;
        const across =
          Math.min(one.box.right, two.box.right) - Math.max(one.box.left, two.box.left);
        const down = Math.min(one.box.bottom, two.box.bottom) - Math.max(one.box.top, two.box.top);
        if (across > 1 && down > 4) wrong.push(`over: ${one.text} / ${two.text}`);
      }
    }
    return wrong;
  });

/** Every word the live region has held since, in order. */
async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const region = document.querySelector("body > .said") as HTMLElement;
    const spoken: string[] = [];
    Object.assign(window, { spoken });
    new MutationObserver(() => spoken.push(region.textContent.trim())).observe(region, {
      ...{ childList: true, characterData: true, subtree: true },
    });
  });
  return () => page.evaluate(() => (window as unknown as { spoken: string[] }).spoken);
}

test.describe("with no mail", () => {
  test.use({ hasMail: false });

  test("B1 first setup, a cancelled prompt, signing out, and back in with the passkey", async ({
    page,
    site,
  }) => {
    const stopped = await watchPolicy(page);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    const { verified, held } = await device(page);
    const asked = watch(page);
    await page.goto(`${site.origin}/cms/setup`);
    await expect(heading(page, "Set up this site")).toBeVisible();
    await says(page, PIN);
    await look(page, "setup");
    // The options are asked for at the press.
    expect(asked).toEqual(["POST /setup"]);

    await page.getByLabel("Setup code").fill("not the code");
    await page.getByLabel("Your email").fill("admin@example.com");
    await button(page, "Save a passkey").click();
    await says(page, "This is not the setup code.");
    await expect(page.getByLabel("Setup code")).toBeFocused();
    await look(page, "setup-wrong-code");
    await page.getByLabel("Setup code").fill(site.code);
    await page.getByLabel("Your email").fill("nobody");
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Your email")).toBeFocused();
    await expect(page.getByLabel("Your email")).toHaveAttribute("aria-invalid", "true");

    await page.getByLabel("Your email").fill("admin@example.com");
    await verified(false);
    await button(page, "Save a passkey").click();
    await says(page, NOT_SAVED);
    await expect(said(page)).toHaveText(NOT_SAVED);
    await expect(button(page, "Save a passkey")).toBeFocused();
    await expect(page.getByLabel("Setup code")).toHaveValue(site.code);
    expect(await me(page.context(), site)).toBe(401);
    await look(page, "setup-cancelled");
    await verified(true);
    await button(page, "Save a passkey").click();
    await expect(heading(page, "Pages")).toBeFocused();
    expect(page.url()).toBe(`${site.origin}/cms`);
    expect(await me(page.context(), site)).toBe("admin@example.com");
    expect(await held()).toBe(1);

    await follow(page, "Account");
    await button(page, "Sign out").click();
    await expect(heading(page, "Sign in")).toBeFocused();
    await expect(said(page)).toHaveText("You're signed out.");
    expect(page.url()).toBe(`${site.origin}/cms/sign-in`);
    // It leads with the passkey, says whom to ask, and offers no mail.
    await says(page, "No passkey, or lost it? Ask your site's admin for a new link.");
    await expect(button(page, "Send me a link")).toHaveCount(0);
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await look(page, "sign-in-no-mail");
    await verified(false);
    await button(page, "Use a passkey").click();
    await says(page, "You're not signed in yet. Try again when you're ready.");
    await look(page, "sign-in-cancelled");
    await verified(true);
    await button(page, "Use a passkey").click();
    await expect(heading(page, "Pages")).toBeFocused();
    expect(page.url()).toBe(`${site.origin}/cms`);

    await page.goto(`${site.origin}/cms/setup`);
    await expect(heading(page, "Setup is closed.")).toBeVisible();
    await look(page, "setup-closed");
    await page.locator("main").getByRole("link", { name: "Sign in" }).click();
    // Signed in already: there is nothing to ask.
    await expect(heading(page, "Pages")).toBeFocused();
    expect([await stopped(), errors]).toEqual([[], []]);
  });

  test("B2 an invite says for whom and what; its passkey; and a used one", async ({
    browser,
    page,
    site,
  }) => {
    const { verified, held } = await device(page);
    const asked = watch(page);
    const address = await site.invite({ email: LONG, role: "editor" });
    await page.goto(address);
    await expect(heading(page, "You're invited")).toBeVisible();
    await says(page, `This link is for ${LONG}`);
    await says(page, PIN);
    await expect(button(page, "Continue without a passkey")).toHaveCount(0);
    await look(page, "invite");
    await verified(false);
    await button(page, "Save a passkey").click();
    await says(page, NOT_SAVED);
    await look(page, "invite-cancelled");
    await verified(true);
    await button(page, "Save a passkey").click();
    await expect(heading(page, "Pages")).toBeFocused();
    expect([page.url(), await held()]).toEqual([`${site.origin}/cms`, 1]);
    expect(await me(page.context(), site)).toBe(LONG);
    // The second press used the options of the first.
    expect(asked.filter((path) => path.startsWith("POST"))).toEqual([
      ...["POST /auth/invite", "POST /auth/invite/passkey", "POST /auth/invite/finish"],
    ]);

    const other = await another(browser, page);
    await other.goto(address);
    await expect(other.locator("main")).toContainText("This invite has been used. Sign in.");
    await expect(button(other, "Use a passkey")).toBeVisible();
    await look(other, "invite-used");
  });

  test("B3 an admin's sign-in link: a device that has the passkey, and one that has none", async ({
    browser,
    page,
    site,
  }) => {
    await setUp(page, site);
    const { person } = (await (await page.request.get(`${site.origin}${API}/me`)).json()) as {
      person: { id: string };
    };
    const query = { email: "admin@example.com", user: person.id };
    const address = await site.invite(query);
    await page.goto(address);
    await expect(heading(page, "Come back in")).toBeVisible();
    await button(page, "Save a passkey").click();
    await says(page, "This device has a passkey already. Sign in with it.");
    await look(page, "sign-in-link-has-passkey");
    await button(page, "Use a passkey").click();
    await expect(heading(page, "Pages")).toBeFocused();

    const other = await another(browser, page);
    await device(other);
    await other.goto(address);
    await expect(heading(other, "Come back in")).toBeVisible();
    await look(other, "sign-in-link");
    await button(other, "Save a passkey").click();
    await expect(heading(other, "Pages")).toBeFocused();
    // Signed in already, a used link is the pages (item 3 of task 18's fix): the form is not shown.
    await other.goto(address);
    await expect(heading(other, "Pages")).toBeVisible();
  });

  test("B4 a link that is over, a reload of a good one, and a page with no link", async ({
    page,
    site,
  }) => {
    await page.goto(`${site.origin}/cms/invite#token=${"a".repeat(43)}`);
    await expect(heading(page, "This link doesn't work any more")).toBeVisible();
    await expect(page.locator("main")).toContainText(
      "Ask the person who invited you for a new link.",
    );
    await expect(button(page, "Use a passkey")).toHaveCount(0);
    await look(page, "invite-over");
    const address = await site.invite({ email: ERIN, role: "editor" });
    await page.goto(address);
    await expect(heading(page, "You're invited")).toBeVisible();
    // Expired between the look and the press.
    await site.times({ ended: 1000 });
    await button(page, "Save a passkey").click();
    await expect(page.locator("main")).toContainText(
      "Ask the person who invited you for a new link.",
    );
    await expect(heading(page, "This link doesn't work any more")).toBeFocused();
    await page.reload();
    await expect(heading(page, "Open the link again")).toBeVisible();
    await says(
      page,
      "This page needs the link you were sent. Open it again, from the message it came in.",
    );
    await expect(page.locator("main button, main input")).toHaveCount(0);
    await look(page, "invite-reloaded");
  });

  // The request is lost, not its answer: a lost answer is in the I6 rows.
  test("B5 a request lost at each step: words, nothing lost, and one passkey", async ({
    page,
    site,
  }) => {
    const { held } = await device(page);
    // A lost request never reaches the server: the route aborts it before it is sent on.
    const lost = (path: string) => page.route(`**${API}${path}`, (route) => route.abort());
    const back = (path: string) => page.unroute(`**${API}${path}`);
    const address = await site.invite({ email: ERIN, role: "editor" });
    await lost("/auth/invite");
    await page.goto(address);
    await says(page, "We couldn't look at your link. Check your connection.");
    await look(page, "invite-no-connection");
    await back("/auth/invite");
    await button(page, "Try again").click();
    const save = button(page, "Save a passkey");
    await lost("/auth/invite/passkey");
    await save.click();
    await says(page, NO_LINE);
    await expect(save).toBeFocused();
    await back("/auth/invite/passkey");
    await lost("/auth/invite/finish");
    await save.click();
    await expect.poll(held).toBe(1);
    await says(page, NO_LINE);
    await back("/auth/invite/finish");
    // What the device made is sent again. A new prompt would leave a dead passkey beside it.
    await save.click();
    await expect(heading(page, "Pages")).toBeFocused();
    expect(await held()).toBe(1);

    await follow(page, "Account");
    await expect(button(page, "Sign out")).toBeVisible();
    await lost("/auth/sign-out");
    await button(page, "Sign out").click();
    await says(page, NO_LINE);
    await look(page, "account-no-connection");
    await back("/auth/sign-out");
    await button(page, "Sign out").click();
    await expect(heading(page, "Sign in")).toBeFocused();

    await lost("/auth/passkey");
    await button(page, "Use a passkey").click();
    await says(page, NO_LINE);
    await back("/auth/passkey");
    // The answer was lost, and not the request: they are in, or the next press says what to do.
    await page.route(`**${API}/auth/passkey/finish`, (route) => route.abort());
    await button(page, "Use a passkey").click();
    await says(page, NO_LINE);
    await back("/auth/passkey/finish");
    await button(page, "Use a passkey").click();
    await expect(heading(page, "Pages")).toBeFocused();
  });

  test("B6 an invite whose finish arrived and whose answer was lost: used, and the passkey signs in", async ({
    page,
    site,
  }) => {
    const { held } = await device(page);
    await page.goto(await site.invite({ email: ERIN, role: "editor" }));
    await page.route(`**${API}/auth/invite/finish`, async (route) => {
      const { status } = await fetch(route.request().url(), {
        ...{ method: "POST", body: route.request().postData() },
        headers: { "Content-Type": "application/json", Origin: site.origin },
      });
      expect(status).toBe(200);
      await route.abort();
    });
    await button(page, "Save a passkey").click();
    await says(page, NO_LINE);
    await page.unroute(`**${API}/auth/invite/finish`);
    await button(page, "Save a passkey").click();
    await expect(page.locator("main")).toContainText("This invite has been used. Sign in.");
    await expect(heading(page, "Sign in")).toBeFocused();
    await button(page, "Use a passkey").click();
    await expect(heading(page, "Pages")).toBeFocused();
    expect([await held(), await me(page.context(), site)]).toEqual([1, ERIN]);
  });

  test("B7 one prompt at a time, with the focus kept; options that got old are asked for again", async ({
    page,
    site,
  }) => {
    const { verified } = await device(page);
    // A prompt that stays open until the test cancels it, as somebody who looks for their phone does.
    await page.addInitScript(() => {
      const create = navigator.credentials.create.bind(navigator.credentials);
      navigator.credentials.create = () => {
        navigator.credentials.create = create;
        return new Promise((_, reject) => {
          const cancel = () => reject(new DOMException("Cancelled", "NotAllowedError"));
          Object.assign(window, { cancel });
        });
      };
    });
    await page.clock.install();
    const asked = watch(page);
    await page.goto(await site.invite({ email: ERIN, role: "editor" }));
    const save = button(page, "Save a passkey");
    await save.click();
    await expect(save).toHaveAttribute("aria-disabled", "true");
    await save.click({ force: true });
    await page.keyboard.press("Enter");
    await expect(save).toBeFocused();
    const options = () => asked.filter((path) => path === "POST /auth/invite/passkey").length;
    await expect.poll(options).toBe(1);
    await look(page, "invite-prompt-open");
    await verified(false);
    await page.evaluate(() => (window as unknown as { cancel: () => void }).cancel());
    await says(page, NOT_SAVED);
    await expect(save).toHaveAttribute("aria-disabled", "false");
    // Kept while they are good, and no longer.
    await save.click();
    await expect.poll(async () => (await said(page).textContent())?.endsWith("\u00a0")).toBe(true);
    expect(options()).toBe(1);
    await page.clock.fastForward(5 * 60_000);
    await verified(true);
    await save.click();
    await expect(heading(page, "Pages")).toBeFocused();
    expect(options()).toBe(2);
  });

  test("B8 setup's options are for the address that was typed, and none is taken for another", async ({
    page,
    site,
  }) => {
    const { verified } = await device(page);
    await page.goto(`${site.origin}/cms/setup`);
    await page.getByLabel("Setup code").fill(site.code);
    await page.getByLabel("Your email").fill("typo@example.com");
    await verified(false);
    await button(page, "Save a passkey").click();
    await says(page, NOT_SAVED);
    await page.getByLabel("Your email").fill("right@example.com");
    await verified(true);
    await button(page, "Save a passkey").click();
    await expect(heading(page, "Pages")).toBeFocused();
    expect(await me(page.context(), site)).toBe("right@example.com");
  });

  test("B9 a passkey nobody knows, and a browser that has none", async ({
    browser,
    page,
    site,
  }) => {
    await setUp(page, site);
    // The server refuses the passkey the device still has, and a browser with none is told so.
    await page.route(`**${API}/auth/passkey/finish`, (route) =>
      route.fulfill({
        status: 401,
        json: { error: { code: "passkey_refused", message: "This passkey can't sign you in." } },
      }),
    );
    await follow(page, "Account");
    await button(page, "Sign out").click();
    await button(page, "Use a passkey").click();
    const words =
      "That passkey can't sign you in. If your device shows two, try the other one, or ask your site's admin for a new link.";
    await says(page, words);
    await look(page, "sign-in-refused-passkey");

    const old = await another(browser, page);
    await old.addInitScript(() => Reflect.deleteProperty(window, "PublicKeyCredential"));
    await old.goto(`${site.origin}/cms`);
    await says(
      old,
      "This browser can't use a passkey. An up-to-date Safari, Chrome, Edge or Firefox can.",
    );
    await expect(button(old, "Use a passkey")).toHaveCount(0);
    await look(old, "sign-in-no-passkeys");
    await old.goto(await site.invite({ email: ERIN, role: "editor" }));
    await says(
      old,
      "This browser can't save a passkey. Open the link you were sent again, in an up-to-date Safari or Chrome.",
    );
    await expect(button(old, "Save a passkey")).toHaveCount(0);
    await look(old, "invite-no-passkeys");
  });

  test("B10 the time from the press to the prompt, first and with kept options", async ({
    page,
    site,
  }) => {
    test.skip(isPhone(page) || page.viewportSize()?.width === 900, "No screen.");
    const { verified } = await device(page);
    await page.addInitScript(() => {
      const waits: [number, boolean][] = [];
      Object.assign(window, { waits });
      const create = navigator.credentials.create.bind(navigator.credentials);
      let pressed = 0;
      let sync = false;
      addEventListener(
        "click",
        () => {
          pressed = performance.now();
          sync = true;
          setTimeout(() => (sync = false));
        },
        true,
      );
      navigator.credentials.create = (options) => {
        waits.push([performance.now() - pressed, sync]);
        return create(options);
      };
    });
    await page.goto(await site.invite({ email: ERIN, role: "editor" }));
    await verified(false);
    for (const n of [1, 2]) {
      await button(page, "Save a passkey").click();
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { waits: [] }).waits.length))
        .toBe(n);
      await expect(button(page, "Save a passkey")).toHaveAttribute("aria-disabled", "false");
    }
    const waits = await page.evaluate(
      () => (window as unknown as { waits: [number, boolean][] }).waits,
    );
    test.info().annotations.push({ type: "waits", description: JSON.stringify(waits) });
    if (process.env.SHOTS !== undefined) console.log("press to prompt, ms", JSON.stringify(waits));
    // The second prompt opens in the press itself, before the browser does anything else.
    expect(waits.map(([, sync]) => sync)).toEqual([false, true]);
  });
});

test("B11 asking for a mail: one answer for every address, a code that is pasted, the address asked for", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms?q=aed`);
  await expect(heading(page, "Sign in")).toBeVisible();
  await expect(emailField(page)).toBeVisible();
  await expect(emailField(page)).toHaveAttribute("autocomplete", "email");
  // The mail leads, and the passkey is under it.
  const order = await page.locator("main button").allInnerTexts();
  expect(order).toEqual(["Send me a link", "Use a passkey"]);
  await look(page, "sign-in-mail");
  const heard = await listen(page);
  await emailField(page).fill("nobody");
  await page.keyboard.press("Enter");
  await expect(emailField(page)).toHaveAttribute("aria-invalid", "true");
  await look(page, "sign-in-bad-email");

  const screens: string[] = [];
  for (const email of ["nobody@example.com", ERIN]) {
    await emailField(page).fill(email);
    await button(page, "Send me a link").click();
    await expect(codeField(page)).toBeFocused();
    await expect(said(page)).toHaveText(new RegExp(`^${SENT}\\s?$`));
    screens.push((await page.locator("main").innerText()).replace(email, "X"));
    if (email !== ERIN) {
      await button(page, "Use another address").click();
      await expect(emailField(page)).toBeFocused();
    }
  }
  expect(screens[0]).toBe(screens[1]);
  await says(page, SENT);
  await expect(codeField(page)).toHaveAttribute("autocomplete", "one-time-code");
  await look(page, "sign-in-code");
  await codeField(page).fill("no");
  await page.keyboard.press("Enter");
  await says(page, "A code has 8 letters and digits.");
  await codeField(page).fill("0000-0000");
  await page.keyboard.press("Enter");
  await says(page, "This code can't sign you in. Check it, or ask for a new one.");
  await expect(codeField(page)).toBeFocused();
  await look(page, "sign-in-wrong-code");
  await button(page, "Send again").click();
  await says(page, `Sent again. ${SENT}`);
  await expect(button(page, "Send again")).toBeFocused();
  await look(page, "sign-in-sent-again");

  const mails = await site.mails(2);
  // The link leads back to the screen they were on.
  expect(mails.at(-1)?.to).toBe("/cms");
  const code = String(mails.at(-1)?.code);
  await codeField(page).fill("");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(
    (text) => navigator.clipboard.writeText(text),
    ` ${code.slice(0, 2)} ${code.slice(2).toLowerCase()}\u2013 `,
  );
  await codeField(page).press("Control+V");
  await button(page, "Sign in").click();
  // The screen they asked for, at its address.
  await expect(heading(page, "Pages")).toBeFocused();
  await expect(page.getByRole("searchbox")).toHaveValue("aed");
  expect(page.url()).toBe(`${site.origin}/cms?q=aed`);
  expect((await heard()).filter((text) => text.includes(code) || text.includes(ERIN))).toEqual([]);
});

test("B12 a code goes with the address it was asked for; too many mails still leave a place for one", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/sign-in`);
  for (let n = 0; n < 5; n += 1) {
    await emailField(page).fill(ERIN);
    await button(page, "Send me a link").click();
    await expect(codeField(page)).toBeFocused();
    await page.reload();
  }
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  await says(
    page,
    "Too many mails were asked for. Use the last one you got, or wait ten minutes and try again.",
  );
  await expect(page.locator("main")).not.toContainText(SENT);
  await expect(codeField(page)).toBeFocused();
  await look(page, "sign-in-too-many");
  await codeField(page).fill(String((await site.mails(5)).at(-1)?.code));
  await page.keyboard.press("Enter");
  await expect(heading(page, "Pages")).toBeFocused();
  expect(page.url()).toBe(`${site.origin}/cms`);
});

test("B13 the page of an emailed link: whose it is, no token anywhere, and the page they wanted", async ({
  browser,
  page,
  site,
}) => {
  await joinIn(page, site, LONG);
  await page.goto(`${site.origin}/cms/pages/a-page`);
  await emailField(page).fill(LONG);
  await button(page, "Send me a link").click();
  const [mail] = await site.mails(1);
  const { address, token } = mail as ReturnType<typeof readMail>;
  expect(mail?.to).toBe("/cms/pages/a-page");

  const other = await another(browser, page);
  const requests: Asked[] = [];
  const logged: string[] = [];
  other.on("console", (message) => logged.push(message.text()));
  const atFirst: string[] = [];
  other.on("request", (request) => {
    requests.push(request);
    // What the address bar held when the app first asked the site for anything.
    if (request.url().includes(API)) atFirst.push(other.url());
  });
  await other.goto(address.href);
  await says(other, `Sign in as ${LONG}`);
  expect(atFirst.filter((url) => url !== `${site.origin}/cms/sign-in`)).toEqual([]);
  const kept = () =>
    other.evaluate(() =>
      JSON.stringify([
        ...[document.title, history.state, { ...localStorage }, { ...sessionStorage }],
        ...[document.cookie, document.documentElement.outerHTML, location.href],
      ]),
    );
  expect(await kept()).not.toContain(token);
  const heard = await listen(other);
  await look(other, "link");
  // Nothing was signed in by opening it.
  expect(await me(other.context(), site)).toBe(401);
  await button(other, "Sign in").click();
  await expect(heading(other, "Page not found")).toBeFocused();
  expect(other.url()).toBe(`${site.origin}/cms/pages/a-page`);
  expect(await me(other.context(), site)).toBe(LONG);

  for (const request of requests) {
    expect(`${request.url()} ${JSON.stringify(await request.allHeaders())}`).not.toContain(token);
    if (request.postData()?.includes(token)) {
      expect(request.url()).toMatch(/\/auth\/link(?:\/finish)?$/);
    }
  }
  expect([await kept(), ...logged, ...(await heard())].join("\n")).not.toContain(token);
  // Back does not come to it.
  await other.goBack().catch(() => undefined);
  expect(other.url()).not.toContain("sign-in");

  // The tab that asked: somebody else's browser, so still nobody.
  await tabSeen(page);
  await expect(codeField(page)).toBeVisible();
});

test("B14 a link that expired, one that was used, a reload, and one of nobody's", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/sign-in`);
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  const [mail] = await site.mails(1);
  const link = (mail as ReturnType<typeof readMail>).address.href;
  await expect(codeField(page)).toBeVisible();
  // The link is opened in the tab that is at its page already: the address changes, and no page loads.
  await page.evaluate((href) => location.assign(href), link);
  await says(page, `Sign in as ${ERIN}`);
  expect(page.url()).toBe(`${site.origin}/cms/sign-in`);
  await page.reload();
  await says(page, "Open the link again, from the mail it came in. Or sign in here.");
  await expect(emailField(page)).toHaveValue("");
  await look(page, "link-reloaded");

  await page.evaluate((href) => location.assign(href), link);
  await says(page, `Sign in as ${ERIN}`);
  // It ends between the look and the press.
  await site.times({ ended: 1000 });
  await button(page, "Sign in").click();
  await says(page, "This link has expired.");
  await expect(heading(page, "Sign in")).toBeFocused();
  await expect(emailField(page)).toHaveValue(ERIN);
  await look(page, "link-expired");
  await button(page, "Send a new one").click();
  await expect(codeField(page)).toBeFocused();
  const next = (await site.mails(2)).at(-1)?.address.href;
  await page.evaluate((href) => location.assign(href as string), next);
  await button(page, "Sign in").click();
  await expect(heading(page, "Pages")).toBeFocused();

  await page.context().clearCookies();
  for (const used of [next as string, `${site.origin}/cms/sign-in#token=nobody's`]) {
    await page.goto("about:blank");
    await page.goto(used);
    await says(page, "This link has been used, or is not one of ours. Ask for a new one.");
    await expect(button(page, "Send me a link")).toBeVisible();
  }
  await look(page, "link-used");
});

test("B15 a `to` of any odd spelling lands on the list", async ({ browser, page, site }) => {
  test.skip(page.viewportSize()?.width !== 1280, "No screen.");
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/sign-in`);
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  const [mail] = await site.mails(1);
  const { token } = mail as ReturnType<typeof readMail>;
  // The look and the finish are answered here, so that one link does for all.
  for (const to of [
    ...["https://evil.example/cms", "//evil.example", "/\\evil.example", "javascript:planted=1"],
    ...["/cms/sign-in", "/cms/invite", "/cms/setup", "/cms/api/v1/me", "/preview/contact", ""],
    ...["/cms/../x", "/cms/help/", "/cms/%68elp", "/cms/pages/a?x", "/CMS/help", "/cms/help\n"],
  ]) {
    const tab = await another(browser, page);
    await tab.route(`**${API}/auth/link/finish`, (route) => route.fulfill({ json: {} }));
    await tab.route(`**${API}/me`, (route) =>
      route.fulfill({
        json: {
          person: { id: "a", name: null, email: ERIN, role: "editor" },
          session: { ends_at: new Date(Date.now() + DAY).toISOString(), can_stay: true },
        },
      }),
    );
    const outside: string[] = [];
    tab.on("request", (request) => {
      if (!request.url().startsWith(site.origin)) outside.push(request.url());
    });
    await tab.goto(`${site.origin}/cms/sign-in#${new URLSearchParams({ token, to })}`);
    await button(tab, "Sign in").click();
    await expect.poll(() => tab.url(), to).toBe(`${site.origin}/cms`);
    expect([outside, await tab.evaluate(() => "planted" in window)]).toEqual([[], false]);
    await tab.context().close();
  }
});

test("B16 an emailed invite with no passkey: the account, the mail by itself, and the code", async ({
  page,
  site,
}) => {
  const address = await site.invite({ email: ERIN, role: "editor", emailed: "1" });
  await page.goto(address);
  await expect(button(page, "Continue without a passkey")).toBeVisible();
  await look(page, "invite-mail");
  // The connection goes between the two steps: the account is there, and the mail can be asked for.
  await page.route(`**${API}/auth/email`, (route) => route.abort());
  await button(page, "Continue without a passkey").click();
  await says(page, NO_LINE);
  await expect(emailField(page)).toHaveValue(ERIN);
  await expect(heading(page, "Sign in")).toBeFocused();
  await look(page, "invite-mail-no-connection");
  await page.unroute(`**${API}/auth/email`);
  await button(page, "Send me a link").click();
  await expect(codeField(page)).toBeFocused();
  await look(page, "invite-code");
  const [mail] = await site.mails(1);
  await codeField(page).fill(String(mail?.code));
  await page.keyboard.press("Enter");
  await expect(heading(page, "Pages")).toBeFocused();
  expect([page.url(), await me(page.context(), site)]).toEqual([`${site.origin}/cms`, ERIN]);

  const next = await site.invite({ email: "b@example.com", role: "editor", emailed: "1" });
  await page.goto(next);
  await button(page, "Continue without a passkey").click();
  await expect(codeField(page)).toBeFocused();
  await site.mails(2);
});

test("B17 while /health is unknown or failed the passkey is there and no mail is offered", async ({
  page,
  site,
}) => {
  let failing = true;
  let answered = (): void => undefined;
  const wait = new Promise<void>((resolve) => (answered = resolve));
  await page.route(`**${API}/health`, async (route) => {
    await wait;
    return failing ? route.abort() : route.continue();
  });
  await page.goto(`${site.origin}/cms`);
  const passkey = button(page, "Use a passkey");
  await expect(passkey).toBeVisible();
  await expect(emailField(page)).toHaveCount(0);
  await passkey.focus();
  answered();
  await says(page, "We couldn't load this. Check your connection.");
  await expect(emailField(page)).toHaveCount(0);
  await expect(passkey).toBeFocused();
  await look(page, "sign-in-health-failed");
  failing = false;
  await button(page, "Try again").click();
  await expect(emailField(page)).toBeVisible();
});

test("B18 a sign-in answered after its screen is gone still counts, and moves nobody", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/help`);
  await follow(page, "Sign in");
  await expect.poll(() => page.url()).toBe(`${site.origin}/cms/sign-in`);
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  await codeField(page).fill(String((await site.mails(1))[0]?.code));
  let left = (): void => undefined;
  const gone = new Promise<void>((resolve) => (left = resolve));
  await page.route(`**${API}/auth/code`, async (route) => {
    const response = await route.fetch();
    await gone;
    await route.fulfill({ response });
  });
  await page.keyboard.press("Enter");
  await expect(button(page, "Sign in")).toHaveAttribute("aria-disabled", "true");
  await page.goBack();
  await expect(heading(page, "Help")).toBeFocused();
  left();
  await expect((await menuOf(page)).getByRole("link", { name: "Account" })).toBeVisible();
  await expect(heading(page, "Help")).toBeVisible();
  expect(page.url()).toBe(`${site.origin}/cms/help`);
  // Forward is the sign-in page again, which has nothing to ask.
  await page.goForward();
  await expect.poll(() => page.url()).toBe(`${site.origin}/cms/help`);
});

test("B30 a 401 to a question from before the sign-in does not end it", async ({ page, site }) => {
  await joinIn(page, site);
  let answered = (): void => undefined;
  const wait = new Promise<void>((resolve) => (answered = resolve));
  let first = true;
  await page.route(`**${API}/me`, async (route) => {
    if (!first) return route.continue();
    first = false;
    const response = await route.fetch();
    expect(response.status()).toBe(401);
    await wait;
    await route.fulfill({ response });
  });
  await page.goto(`${site.origin}/cms/sign-in`);
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  await codeField(page).fill(String((await site.mails(1))[0]?.code));
  await page.keyboard.press("Enter");
  await expect(heading(page, "Pages")).toBeFocused();
  const late = page.waitForResponse((response) => response.status() === 401);
  answered();
  await late;
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
  await expect(heading(page, "Pages")).toBeVisible();
  await expect(page.locator("nav a")).toHaveText(["Pages", "Help", "Account"]);
});

test("B29 signing out counts too when the person has gone back before its answer", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await follow(page, "Account");
  await expect(button(page, "Sign out")).toBeVisible();
  let left = (): void => undefined;
  const gone = new Promise<void>((resolve) => (left = resolve));
  await page.route(`**${API}/auth/sign-out`, async (route) => {
    await gone;
    await route.continue();
  });
  await button(page, "Sign out").click();
  // Its request goes last, so that no other answer can say the session is over.
  const list = page.waitForResponse((response) => response.url().includes("/documents"));
  await page.goBack();
  await (await list).finished();
  await expect(heading(page, "Pages")).toBeFocused();
  left();
  await expect(heading(page, "Sign in")).toBeFocused();
  await expect(said(page)).toHaveText("You're signed out.");
  expect(page.url()).toBe(`${site.origin}/cms`);
});

test("B19 the menu: nobody has Account, somebody has no Sign in, and signing in from Help lands there", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  let answered = (): void => undefined;
  const wait = new Promise<void>((resolve) => (answered = resolve));
  await page.route(`**${API}/me`, async (route) => {
    await wait;
    await route.continue();
  });
  await page.goto(`${site.origin}/cms/help`);
  const nav = page.locator("nav a");
  await expect(nav).toHaveText(["Pages", "Help"]);
  answered();
  await expect(nav).toHaveText(["Pages", "Help", "Sign in"]);
  // Help is read by anybody, so nothing was said of it.
  await expect(said(page)).toHaveText("");
  await follow(page, "Sign in");
  await expect(heading(page, "Sign in")).toBeFocused();
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  await codeField(page).fill(String((await site.mails(1))[0]?.code));
  await page.keyboard.press("Enter");
  await expect(heading(page, "Help")).toBeFocused();
  await expect(nav).toHaveText(["Pages", "Help", "Account"]);
});

test("B20 Account: who, the passkeys, one more, and one less after a question", async ({
  browser,
  page,
  site,
}) => {
  await setUp(page, site, LONG);
  await follow(page, "Account");
  await expect(heading(page, "Account")).toBeFocused();
  await says(page, LONG);
  await says(page, "Admin: can do everything, and say who else may sign in.");
  const rows = page.locator(".keys li");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(/Made today, .*\. (?:Not used yet|Last used .*)\./);
  await look(page, "account");
  await button(page, "Add a passkey").click();
  await says(page, "This device has a passkey already.");
  await look(page, "account-has-passkey");

  // The same person on another device.
  const other = await another(browser, page);
  await other.context().addCookies(await page.context().cookies());
  const second = await device(other);
  await other.goto(`${site.origin}/cms/account`);
  await second.verified(false);
  await button(other, "Add a passkey").click();
  await says(other, NOT_SAVED);
  await second.verified(true);
  await button(other, "Add a passkey").click();
  await says(other, "The passkey is saved.");
  await expect(said(other)).toHaveText("The passkey is saved. 2 passkeys");
  await expect(other.locator(".keys li")).toHaveCount(2);
  await look(other, "account-saved");

  // Asked first. Close and Escape leave all as it was, and the focus where it came from.
  const asked = watch(other);
  const remove = other.getByRole("button", { name: /^Remove the passkey made/ }).first();
  const dialog = other.getByRole("dialog", { name: "Remove this passkey?" });
  await remove.click();
  await expect(dialog).toContainText("You will also be signed out everywhere but here.");
  await look(other, "account-remove");
  await button(other, "Keep it").click();
  await expect(dialog).toHaveCount(0);
  await expect(remove).toBeFocused();
  await remove.click();
  await other.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(remove).toBeFocused();
  expect(asked).toEqual([]);

  await remove.click();
  // The question says what stops with the passkey: the invites and links not yet used.
  await expect(other.locator("dialog")).toContainText(
    "Invites and sign-in links you made that nobody has used yet will stop working.",
  );
  await other.route(`**${API}/me/passkeys/*`, (route) => route.abort());
  await button(other, "Remove it").click();
  await expect(dialog.getByText(NO_LINE, { exact: true }).first()).toBeVisible();
  // It is heard in the dialog too: what is behind it cannot be.
  await expect(dialog.getByRole("status")).toHaveText(NO_LINE);
  await look(other, "account-remove-failed");
  await other.unroute(`**${API}/me/passkeys/*`);
  await button(other, "Remove it").click();
  // Others are left: the person is asked to look at them, since a copy of one may be there.
  await says(
    other,
    "The passkey is removed. You're signed out everywhere else. Look at the ones that are left, and remove any you don't know.",
  );
  await expect(other.locator(".keys li")).toHaveCount(1);
  await expect(heading(other, "Account")).toBeFocused();
});

test.describe("one passkey and no mail", () => {
  test.use({ hasMail: false });
  test("B21 the only passkey stays, in words; twenty are enough, in words", async ({
    page,
    site,
  }) => {
    await setUp(page, site);
    await follow(page, "Account");
    await page.getByRole("button", { name: /^Remove the passkey/ }).click();
    await button(page, "Remove it").click();
    const only = "This is the only passkey you have. Add another before you remove it.";
    await expect(page.getByRole("dialog").getByText(only).first()).toBeVisible();
    await look(page, "account-only-passkey");
    await page.keyboard.press("Escape");
    await expect(page.locator("main .wrong")).toHaveText(only);
    await page.route(`**${API}/me/passkeys`, (route) =>
      route.request().method() === "GET"
        ? route.continue()
        : route.fulfill({
            status: 409,
            json: { error: { code: "too_many_passkeys", message: "You have 20 passkeys." } },
          }),
    );
    await button(page, "Add a passkey").click();
    await says(page, "You have 20 passkeys.");
    await expect(page.locator("main .wrong")).toHaveCount(1);
  });
});

test("B22 a change after 15 minutes: why, the form in place, back, and nothing done by itself", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await follow(page, "Account");
  await expect(page.locator(".keys li")).toHaveCount(1);
  await site.times({ started: 16 * 60_000, seen: 0 });
  const asked = watch(page);
  await page.getByRole("button", { name: /^Remove the passkey/ }).click();
  await button(page, "Remove it").click();
  await expect(heading(page, "Sign in again")).toBeFocused();
  await expect(emailField(page)).toHaveValue("admin@example.com");
  await look(page, "account-again");
  await button(page, "Not now").click();
  await expect(heading(page, "Account")).toBeFocused();
  await button(page, "Add a passkey").click();
  await expect(heading(page, "Sign in again")).toBeFocused();
  asked.length = 0;
  await button(page, "Use a passkey").click();
  await expect(heading(page, "Account")).toBeFocused();
  await says(page, "You're signed in. You can change your passkeys now.");
  expect(page.url()).toBe(`${site.origin}/cms/account`);
  await expect(page.locator(".keys li")).toHaveCount(1);
  expect(asked.filter((path) => !path.startsWith("GET"))).toEqual([
    ...["POST /auth/passkey", "POST /auth/passkey/finish"],
  ]);
  await look(page, "account-signed-in-again");
  // Everywhere else and here.
  await button(page, "Sign out everywhere").click();
  await expect(heading(page, "Sign in")).toBeFocused();
  expect(await me(page.context(), site)).toBe(401);
});

test("B23 two minutes ahead: said, no focus taken, by the server's clock; one press goes on", async ({
  page,
  site,
}) => {
  // The device's clock is three hours ahead. By it the session would be long over.
  await page.addInitScript(() => {
    const now = Date.now;
    Date.now = () => now() + 3 * 3_600_000;
  });
  await setUp(page, site);
  const search = page.getByRole("searchbox");
  await search.fill("half a wo");
  await expect.poll(() => page.url()).toContain("q=half");
  // An admin's day of nothing done ends in two minutes and four seconds.
  await site.times({ started: DAY, seen: DAY - 126_000 });
  const told = page.waitForResponse((response) => response.url().endsWith("/me"));
  await tabSeen(page);
  await (await told).finished();
  await expect(ending(page)).toHaveCount(0);
  await expect(ending(page)).toBeVisible({ timeout: 10_000 });
  await expect(ending(page)).toContainText(/You'll be signed out at \d+:\d\d [AP]M\./);
  await expect(said(page)).toHaveText(
    /^You'll be signed out at .*M\. "Stay signed in" is at the end of the page\.$/,
  );
  await expect(search).toBeFocused();
  await look(page, "ending");
  // Nobody has answered, and it is still there.
  await page.waitForTimeout(3000);
  await expect(ending(page)).toBeVisible();
  await page.route(`**${API}/auth/stay`, (route) => route.abort());
  await button(page, "Stay signed in").click();
  await expect(ending(page)).toContainText(NO_LINE);
  await look(page, "ending-no-connection");
  await page.unroute(`**${API}/auth/stay`);
  await search.focus();
  await button(page, "Stay signed in").click();
  await expect(ending(page)).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("half a wo");
  await expect(said(page)).toHaveText("You're still signed in.");
});

test("B24 when the 30 days are up there is no button; then the form, in place", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await page.goto(`${site.origin}/cms?q=aed`);
  await expect(heading(page, "Pages")).toBeVisible();
  await site.times({ started: 30 * DAY - 60_000, seen: 0 });
  await tabSeen(page);
  await expect(ending(page)).toContainText("That is 30 days after you signed in.");
  await expect(button(page, "Stay signed in")).toHaveCount(0);
  await look(page, "ending-30-days");
  await site.times({ started: 30 * DAY - 3000, seen: 0 });
  const told = page.waitForResponse((response) => response.url().endsWith("/me"));
  await tabSeen(page);
  await told;
  await expect(ending(page)).toBeVisible();
  await expect(heading(page, "Sign in")).toBeVisible({ timeout: 10_000 });
  await expect(ending(page)).toHaveCount(0);
  await expect(said(page)).toHaveText("You're not signed in");
  await button(page, "Use a passkey").click();
  await expect(page.getByRole("searchbox")).toHaveValue("aed");
  expect(page.url()).toBe(`${site.origin}/cms?q=aed`);
});

test("B25 what another tab did: gone on, signed in as somebody else, and signed out", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await joinIn(page, site);
  await site.times({ started: DAY, seen: DAY - 60_000 });
  await tabSeen(page);
  await expect(ending(page)).toBeVisible();
  await site.times({ seen: 0 });
  await button(page, "Stay signed in").focus();
  await tabSeen(page);
  await expect(ending(page)).toHaveCount(0);
  await expect(heading(page, "Pages")).toBeFocused();

  await follow(page, "Account");
  await says(page, "admin@example.com");
  const other = await page.context().newPage();
  await other.setViewportSize(page.viewportSize() ?? { width: 1280, height: 900 });
  await other.goto(`${site.origin}/cms/account`);
  await button(other, "Sign out").click();
  await emailField(other).fill(ERIN);
  await button(other, "Send me a link").click();
  await codeField(other).fill(String((await site.mails(1))[0]?.code));
  await other.keyboard.press("Enter");
  await expect(heading(other, "Pages")).toBeFocused();

  // Nothing of the admin's stays on the first tab, not while the new answers are on their way.
  let answered = (): void => undefined;
  const wait = new Promise<void>((resolve) => (answered = resolve));
  await page.route(`**${API}/me/passkeys`, async (route) => {
    await wait;
    await route.continue();
  });
  await tabSeen(page);
  // The sentence of the change stands; the admin's Account part is not drawn until ERIN's answers.
  await says(page, `You're signed in here as ${ERIN} now, not admin@example.com.`);
  await expect(page.locator("main dl")).toHaveCount(0);
  await expect(page.locator(".keys li")).toHaveCount(0);
  answered();
  const you = page
    .locator("main section")
    .filter({ has: page.getByRole("heading", { name: "You", exact: true }) });
  await expect(you).toContainText(ERIN);
  await expect(you).not.toContainText("admin@example.com");
  await says(page, ERIN);
  await says(
    page,
    "You have none. With one, you sign in with your face, your fingerprint or your PIN.",
  );
  await look(page, "account-no-passkeys");

  await follow(other, "Account");
  await button(other, "Sign out").click();
  await expect(heading(other, "Sign in")).toBeFocused();
  await tabSeen(page);
  await expect(heading(page, "Sign in")).toBeVisible();
  await expect(page.locator("main")).not.toContainText(ERIN);
});

test("B26 a link to the sender's own account, opened from another site: whose it is comes first", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await joinIn(page, site, "mallory@example.com");
  const elsewhere = await page.context().newPage();
  await elsewhere.goto(`${site.origin}/cms/sign-in`);
  // Signed in already, so the mail is asked for beside the app.
  const answer = await page.request.post(`${site.origin}${API}/auth/email`, {
    ...{ data: { email: "mallory@example.com" }, headers: { Origin: site.origin } },
  });
  expect(answer.status()).toBe(200);
  const [mail] = await site.mails(1);
  await elsewhere.goto(site.origin.replace("localhost", "127.0.0.1"));
  await elsewhere.evaluate((href) => location.assign(href), mail?.address.href as string);
  await says(elsewhere, "Sign in as mallory@example.com");
  await says(elsewhere, "If that isn't your address, close this page.");
  const words = await elsewhere.locator("main").innerText();
  expect(words.indexOf("mallory@example.com")).toBeLessThan(words.lastIndexOf("Sign in"));
  expect(await me(page.context(), site)).toBe("admin@example.com");
});

test("B27 a browser that keeps no cookie is told so, and is not sent round", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms`);
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  await codeField(page).fill(String((await site.mails(1))[0]?.code));
  await page.route(`**${API}/auth/code`, async (route) => {
    const response = await route.fetch();
    await page.context().clearCookies();
    await route.fulfill({ status: response.status(), json: {} });
    await page.context().clearCookies();
  });
  await page.keyboard.press("Enter");
  await says(
    page,
    "Your browser didn't keep the sign-in. Allow cookies for this site, then try again.",
  );
});

test("B28 the sign-in form by keyboard alone, each stop with a ring", async ({ page, site }) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/sign-in`);
  await expect(emailField(page)).toBeVisible();
  const stops: string[] = [];
  for (let n = 0; n < 12 && stops.at(-1) !== "Use a passkey ring"; n += 1) {
    await page.keyboard.press("Tab");
    stops.push(
      await page.evaluate(() => {
        const one = document.activeElement as HTMLElement;
        const { outlineStyle, outlineWidth } = getComputedStyle(one.closest(".field") ?? one);
        const ring = outlineStyle !== "none" && Number.parseFloat(outlineWidth) > 0;
        return `${one.id || one.innerText} ${ring ? "ring" : "no ring"}`;
      }),
    );
  }
  expect(stops.slice(-3)).toEqual(["email ring", "Send me a link ring", "Use a passkey ring"]);
  expect(stops.filter((stop) => stop.endsWith("no ring"))).toEqual([]);
});

// Rows of task 18, fix 1 (docs/tasks/18-sign-in-screens.md, A and B). Each row is the reviewers'
// reproduction of its item, written as an assertion. P and S name the probe and sec spec.

test("I1 P1 from /cms, the menu's Sign in, a code: lands on the pages", async ({ page, site }) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms`);
  await expect(heading(page, "Sign in")).toBeVisible();
  await follow(page, "Sign in");
  await byCode(page, site);
  await expect(heading(page, "Pages")).toBeVisible();
  expect(await me(page.context(), site)).toBe(ERIN);
  expect(page.url()).toBe(`${site.origin}/cms`);
});

test("I1 P2 from /cms/account, the menu's Pages, then the mail: `to` is /cms", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/account`);
  await expect(heading(page, "Sign in")).toBeVisible();
  await follow(page, "Pages");
  const posted = page.waitForRequest((request) => request.url().endsWith("/auth/email"));
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  expect((await posted).postDataJSON().to).toBe("/cms");
});

test("I1 S11 from a page, the menu's Sign in, a passkey: back to that page", async ({
  page,
  site,
}) => {
  await setUp(page, site, ERIN);
  await page.context().clearCookies();
  await page.goto(`${site.origin}/cms/pages/some-page`);
  await expect(heading(page, "Sign in")).toBeVisible();
  await follow(page, "Sign in");
  await button(page, "Use a passkey").click();
  await expect.poll(() => page.url()).toBe(`${site.origin}/cms/pages/some-page`);
  expect(await me(page.context(), site)).toBe(ERIN);
});

test("I2 S5 a link looked at, then signed out everywhere: Open the link again on Back", async ({
  page,
  site,
}) => {
  await setUp(page, site, ERIN);
  const who = (
    (await (await page.context().request.get(`${site.origin}${API}/me`)).json()) as {
      person: { id: string };
    }
  ).person.id;
  await page.goto(await site.invite({ email: ERIN, user: who }));
  await says(page, `This link is for ${ERIN}`);
  await follow(page, "Pages");
  await expect(heading(page, "Pages")).toBeVisible();
  const two = await page.context().newPage();
  await two.goto(`${site.origin}/cms/account`);
  await button(two, "Sign out everywhere").click();
  await expect(heading(two, "Sign in")).toBeVisible();
  await tabSeen(page);
  await expect(said(page)).toHaveText("You're not signed in");
  await page.goBack();
  await expect(heading(page, "Open the link again")).toBeVisible();
});

test("I2 S12 an emailed link left for Help, signed out elsewhere: Open the link again on Back", async ({
  page,
  site,
}) => {
  await setUp(page, site, ERIN);
  await page.context().request.post(`${site.origin}${API}/auth/email`, {
    data: { email: ERIN },
    headers: { Origin: site.origin },
  });
  await page.goto(String((await site.mails(1))[0]?.address));
  await says(page, `Sign in as ${ERIN}`);
  await follow(page, "Help");
  const two = await page.context().newPage();
  await two.goto(`${site.origin}/cms/account`);
  await button(two, "Sign out everywhere").click();
  await expect(heading(two, "Sign in")).toBeVisible();
  await tabSeen(page);
  await page.goBack();
  await says(page, "Open the link again, from the mail it came in. Or sign in here.");
});

test("I3 an invite used, opened again while signed in: the pages", async ({ page, site }) => {
  await device(page);
  const address = await site.invite({ email: ERIN, role: "editor" });
  await page.goto(address);
  await button(page, "Save a passkey").click();
  await expect(heading(page, "Pages")).toBeFocused();
  await page.goto("about:blank");
  await page.goto(address);
  await expect(heading(page, "Pages")).toBeVisible();
});

test("I3 P7 an emailed link used, opened again while signed in: the pages", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.context().request.post(`${site.origin}${API}/auth/email`, {
    data: { email: ERIN, to: "/cms" },
    headers: { Origin: site.origin },
  });
  const link = String((await site.mails(1))[0]?.address);
  await page.goto(link);
  await button(page, "Sign in").click();
  await expect(heading(page, "Pages")).toBeVisible();
  await page.goto("about:blank");
  await page.goto(link);
  await expect(heading(page, "Pages")).toBeVisible();
});

test("I4 an invite that is over says so, and that an account can sign in", async ({
  page,
  site,
}) => {
  await device(page);
  const address = await site.invite({ email: ERIN, role: "editor" });
  await page.goto(address);
  await button(page, "Save a passkey").click();
  await expect(heading(page, "Pages")).toBeFocused();
  await page.context().clearCookies();
  await page.goto(address);
  await expect(page.locator("main")).toContainText("This invite has been used. Sign in.");
  // A used invite says it is used, not that an account can sign in: that line is for the others.
  await expect(page.locator("main")).not.toContainText("If you have an account already");
  // An invite that is over for another reason has the line, with its link.
  await page.goto(`${site.origin}/cms/invite#token=${"a".repeat(43)}`);
  await expect(heading(page, "This link doesn't work any more")).toBeVisible();
  await expect(page.locator("main")).toContainText("If you have an account already, sign in.");
  await expect(page.getByRole("link", { name: "sign in", exact: true })).toHaveAttribute(
    "href",
    "/cms/sign-in",
  );
});

test("I5 P3 a passkey removed, then added again: saved", async ({ page, site }) => {
  await setUp(page, site);
  await follow(page, "Account");
  await button(page, "Add a passkey").click();
  await page.getByRole("button", { name: /^Remove the passkey/ }).click();
  await button(page, "Remove it").click();
  await says(page, "The passkey is removed. You're signed out everywhere else.");
  await expect(page.locator(".keys li")).toHaveCount(0);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
});

test("I5 a prompt cancelled, the device's passkey removed, then added: saved", async ({
  page,
  site,
}) => {
  const held = await setUp(page, site);
  await follow(page, "Account");
  await held.verified(false);
  await button(page, "Add a passkey").click();
  await says(page, NOT_SAVED);
  await page.getByRole("button", { name: /^Remove the passkey/ }).click();
  await button(page, "Remove it").click();
  await says(page, "The passkey is removed. You're signed out everywhere else.");
  await held.clear();
  await held.verified(true);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
});

test("I5 P8 a made passkey is kept when the sign-in again comes, and saved after", async ({
  page,
  browser,
  site,
}) => {
  await setUp(page, site);
  const other = await another(browser, page);
  await other.context().addCookies(await page.context().cookies());
  const held = await device(other);
  await other.goto(`${site.origin}/cms/account`);
  await held.verified(false);
  await button(other, "Add a passkey").click();
  await says(other, NOT_SAVED);
  await held.verified(true);
  await site.times({ started: 16 * 60_000, seen: 0 });
  await button(other, "Add a passkey").click();
  await expect(heading(other, "Sign in again")).toBeVisible();
  await emailField(other).fill("admin@example.com");
  await button(other, "Send me a link").click();
  await codeField(other).fill(String((await site.mails(1))[0]?.code));
  await other.keyboard.press("Enter");
  await expect(heading(other, "Account")).toBeVisible();
  await button(other, "Add a passkey").click();
  await says(other, "The passkey is saved.");
  expect(await held.held()).toBe(1);
});

test("I6 P9 a passkey sign-in whose answer was lost: pressed again, in", async ({ page, site }) => {
  await setUp(page, site);
  await follow(page, "Account");
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.route(`**${API}/auth/passkey/finish`, async (route) => {
    await route.fetch();
    await route.abort();
  });
  await button(page, "Use a passkey").click();
  await says(page, NO_LINE);
  await page.unroute(`**${API}/auth/passkey/finish`);
  await button(page, "Use a passkey").click();
  await expect(heading(page, "Pages")).toBeVisible();
  expect(await me(page.context(), site)).toBe("admin@example.com");
});

test("I6 P10 an add whose answer was lost: pressed again says it is saved", async ({
  page,
  browser,
  site,
}) => {
  await setUp(page, site);
  const other = await another(browser, page);
  await other.context().addCookies(await page.context().cookies());
  await device(other);
  await other.goto(`${site.origin}/cms/account`);
  await other.route(`**${API}/me/passkeys/new/finish`, async (route) => {
    await route.fetch();
    await route.abort();
  });
  await button(other, "Add a passkey").click();
  await says(other, NO_LINE);
  await other.unroute(`**${API}/me/passkeys/new/finish`);
  await button(other, "Add a passkey").click();
  await says(other, "The passkey is saved.");
  await expect(other.locator(".keys li")).toHaveCount(2);
});

test("I6 an emailed link's finish lost: pressed again, in", async ({ page, site }) => {
  await joinIn(page, site);
  await page.context().request.post(`${site.origin}${API}/auth/email`, {
    data: { email: ERIN, to: "/cms" },
    headers: { Origin: site.origin },
  });
  await page.goto(String((await site.mails(1))[0]?.address));
  await page.route(`**${API}/auth/link/finish`, async (route) => {
    await route.fetch();
    await route.abort();
  });
  await button(page, "Sign in").click();
  await says(page, NO_LINE);
  await page.unroute(`**${API}/auth/link/finish`);
  await button(page, "Sign in").click();
  await expect(heading(page, "Pages")).toBeVisible();
});

test("I6 a mailed code's finish lost: pressed again, in", async ({ page, site }) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/sign-in`);
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  await codeField(page).fill(String((await site.mails(1))[0]?.code));
  await page.route(`**${API}/auth/code`, async (route) => {
    await route.fetch();
    await route.abort();
  });
  await page.keyboard.press("Enter");
  await says(page, NO_LINE);
  await page.unroute(`**${API}/auth/code`);
  await page.keyboard.press("Enter");
  await expect(heading(page, "Pages")).toBeVisible();
});

test("I6 setup's finish lost: pressed again, in", async ({ page, site }) => {
  const held = await device(page);
  await page.goto(`${site.origin}/cms/setup`);
  await page.getByLabel("Setup code").fill(site.code);
  await page.getByLabel("Your email").fill("admin@example.com");
  await page.route(`**${API}/setup/finish`, async (route) => {
    await route.fetch();
    await route.abort();
  });
  await button(page, "Save a passkey").click();
  await says(page, NO_LINE);
  await page.unroute(`**${API}/setup/finish`);
  await button(page, "Save a passkey").click();
  await expect(heading(page, "Pages")).toBeFocused();
  expect(await held.held()).toBe(1);
});

test("I7 P4 a tab seen again asks for no passkeys, and a lost list keeps the screen", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await follow(page, "Account");
  await expect(page.locator(".keys li")).toHaveCount(1);
  const asked = watch(page);
  const seen = page.waitForResponse((response) => response.url().endsWith(`${API}/me`));
  await tabSeen(page);
  // The answer is read to its end, and then the page has had one turn to start what it starts.
  await (await seen).finished();
  await page.evaluate(() => undefined);
  expect(asked).toEqual([]);
  await page.route(`**${API}/me/passkeys`, (route) => route.abort());
  const again = page.waitForResponse((response) => response.url().endsWith(`${API}/me`));
  await tabSeen(page);
  await (await again).finished();
  await page.evaluate(() => undefined);
  await expect(page.locator(".keys li")).toHaveCount(1);
});

test("I8 P5 a 500 on Account says the server's words", async ({ page, site }) => {
  await setUp(page, site);
  await page.route(`**${API}/me/passkeys`, (route) =>
    route.fulfill({
      status: 500,
      json: { error: { code: "internal", message: "Something broke on our side." } },
    }),
  );
  await follow(page, "Account");
  await says(page, "Something broke on our side.");
});

test("I9 a look that never answers says so at 30 seconds, and the link works on the next try", async ({
  page,
  site,
}) => {
  const address = await site.invite({ email: ERIN, role: "editor" });
  await page.clock.install();
  await page.route(`**${API}/auth/invite`, () => undefined);
  await page.goto(address);
  await page.clock.runFor(31_000);
  await says(page, "We couldn't look at your link. Check your connection.");
  await page.unroute(`**${API}/auth/invite`);
  await button(page, "Try again").click();
  await says(page, `This link is for ${ERIN}`);
});

test("I9 a setup that never answers shows One moment, then words and Try again", async ({
  page,
  site,
}) => {
  await page.clock.install();
  await page.route(`**${API}/setup`, () => undefined);
  await page.goto(`${site.origin}/cms/setup`);
  await page.clock.runFor(600);
  await expect(page.locator("main").getByText("One moment…", { exact: true })).toBeVisible();
  await page.clock.runFor(30_000);
  await says(page, "We couldn't load this. Check your connection.");
  await expect(button(page, "Try again")).toBeVisible();
});

test("I9 the pages that never answer say so at 30 seconds", async ({ page, site }) => {
  await setUp(page, site);
  await page.clock.install();
  await page.route(`**${API}/documents**`, () => undefined);
  await page.reload();
  await page.clock.runFor(31_000);
  await says(page, "We couldn't load this. Check your connection.");
  await expect(button(page, "Try again")).toBeVisible();
});

test("I10 S1 another person in the other window: no prompt, the words, and no passkey for them", async ({
  page,
  site,
}) => {
  await setUp(page, site, ERIN);
  await follow(page, "Account");
  await expect(heading(page, "Account")).toBeVisible();
  const two = await page.context().newPage();
  await device(two);
  await two.goto(await site.invite({ email: "bob@company.example", role: "admin" }));
  await button(two, "Save a passkey").click();
  await expect(heading(two, "Pages")).toBeFocused();
  const hear = await listen(page);
  await button(page, "Add a passkey").click();
  // Said in the live region, and then the other person's Account says its own count over it.
  await expect
    .poll(hear)
    .toContain(`You're signed in here as bob@company.example now, not ${ERIN}.`);
  expect(await me(page.context(), site)).toBe("bob@company.example");
  // No prompt was made for them: only the one from their own invite is there.
  const kept = await page.context().request.get(`${site.origin}${API}/me/passkeys`);
  expect(((await kept.json()) as { passkeys: unknown[] }).passkeys).toHaveLength(1);
});

test("I10 S1 with the focus of the window: the other person's Account", async ({ page, site }) => {
  await setUp(page, site, ERIN);
  await follow(page, "Account");
  const two = await page.context().newPage();
  await device(two);
  await two.goto(await site.invite({ email: "bob@company.example", role: "admin" }));
  await button(two, "Save a passkey").click();
  await expect(heading(two, "Pages")).toBeFocused();
  // A window that gets the focus says so. Headless Chromium does not focus one on bringToFront, so
  // the event is sent to the window itself.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await says(page, "bob@company.example");
});

test("I11 P11 /me failed at the start; a tab signs in as somebody else; then the tab is seen", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await joinIn(page, site);
  await page.route(`**${API}/me`, (route) => route.fulfill({ status: 500, body: "<h1>no</h1>" }));
  await page.goto(`${site.origin}/cms`);
  await expect(heading(page, "Pages")).toBeVisible();
  await page.unroute(`**${API}/me`);
  await page.context().clearCookies();
  const other = await page.context().newPage();
  await other.goto(`${site.origin}/cms/sign-in`);
  await byCode(other, site);
  await expect(heading(other, "Pages")).toBeVisible();
  await tabSeen(page);
  await expect(page.locator('nav a[href="/cms/account"]')).toHaveCount(1);
});

test("I12 S2 the session ended while offline: the sign-in form, in place", async ({
  page,
  site,
}) => {
  await setUp(page, site, ERIN);
  await page.clock.install();
  await page.reload();
  await expect(heading(page, "Pages")).toBeVisible();
  await follow(page, "Account");
  await says(page, ERIN);
  await page.context().setOffline(true);
  await page.clock.fastForward(40 * DAY);
  await expect(heading(page, "Sign in")).toBeVisible();
});

test("I13 the dialog opens with focus on Keep it: Enter does not remove", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await follow(page, "Account");
  await expect(page.locator(".keys li")).toHaveCount(1);
  await page.getByRole("button", { name: /^Remove the passkey/ }).click();
  await expect(button(page, "Keep it")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".keys li")).toHaveCount(1);
});

test("I14 one id wrong: the field's description is its own error, with the invite's error alone", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  const who = (
    (await (await page.context().request.get(`${site.origin}${API}/me`)).json()) as {
      person: { id: string };
    }
  ).person.id;
  await page.context().clearCookies();
  await page.goto(await site.invite({ email: "admin@example.com", user: who }));
  await button(page, "Save a passkey").click();
  await says(page, "This device has a passkey already. Sign in with it.");
  await emailField(page).fill("nobody");
  await button(page, "Send me a link").click();
  await expect(page.locator("[id=wrong]")).toHaveCount(1);
  await expect(emailField(page)).toHaveAccessibleDescription(/Give an email address/);
});

test("I15 a lost connection is not an invalid field", async ({ page, site }) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/sign-in`);
  await emailField(page).fill(ERIN);
  await page.route(`**${API}/auth/email`, (route) => route.abort());
  await button(page, "Send me a link").click();
  await says(page, NO_LINE);
  await expect(emailField(page)).not.toHaveAttribute("aria-invalid", "true");
});

test("I16 a slow answer is said through the live region", async ({ page, site }) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/sign-in`);
  await emailField(page).fill(ERIN);
  const hear = await listen(page);
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**${API}/auth/email`, async (route) => {
    await held;
    await route.continue();
  });
  await button(page, "Send me a link").click();
  await expect(said(page)).toHaveText("One moment…");
  release();
  expect(await hear()).toContain("One moment…");
});

test("I17 the invite's sentence: it gives an account, and asks for a passkey now and later", async ({
  page,
  site,
}) => {
  await page.goto(await site.invite({ email: ERIN, role: "editor" }));
  await says(
    page,
    "It gives you an account for this site's pages. Save a passkey to sign in with, now and later.",
  );
});

test("I18 Account, a device that has one: this device has a passkey already", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await follow(page, "Account");
  await button(page, "Add a passkey").click();
  await says(page, "This device has a passkey already.");
});

test("I19 the tab's title with setup closed: Setup is closed", async ({ page, site }) => {
  await setUp(page, site);
  await page.goto(`${site.origin}/cms/setup`);
  await expect(page).toHaveTitle("Setup is closed · Reddoor CMS");
});

test("I20 the email field and the code field say what Enter does", async ({ page, site }) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/sign-in`);
  await expect(emailField(page)).toHaveAttribute("enterkeyhint", "send");
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  await expect(codeField(page)).toHaveAttribute("enterkeyhint", "go");
});

test("I21 S4 a sign-in address with a slash keeps its token", async ({ page, site }) => {
  await joinIn(page, site);
  await page.context().request.post(`${site.origin}${API}/auth/email`, {
    data: { email: ERIN },
    headers: { Origin: site.origin },
  });
  const link = String((await site.mails(1))[0]?.address);
  await page.goto(link.replace("sign-in#", "sign-in/#"));
  await says(page, `Sign in as ${ERIN}`);
});

// Rows of part D of task 18's fix (the tests lens): the kill rows and the stuck rows.
const hold = () => {
  let release = (): void => undefined;
  const wait = new Promise<void>((resolve) => (release = resolve));
  return { wait, release: () => release() };
};
const byMail = async (page: Page, site: Site, email: string, n: number) => {
  await emailField(page).fill(email);
  await button(page, "Send me a link").click();
  await codeField(page).fill(String((await site.mails(n)).at(-1)?.code));
  await page.keyboard.press("Enter");
};
const nav = (page: Page) => page.locator("nav a");

test("S1 a tab left alone asks who it is each hour", async ({ page, site }) => {
  await page.clock.install();
  await setUp(page, site);
  await expect(nav(page)).toHaveText(["Pages", "People", "Help", "Account"]);
  const asked = page.waitForRequest((request) => request.url().endsWith("/me"), { timeout: 5000 });
  await page.clock.fastForward(61 * 60_000);
  await asked;
});
test("S2 a /me that failed is asked again by itself", async ({ page, site }) => {
  await page.clock.install();
  await page.route(`**${API}/me`, (route) => route.abort());
  const failed = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith(`${API}/me`),
  );
  await page.goto(`${site.origin}/cms/help`);
  await failed;
  await expect(nav(page)).toHaveText(["Pages", "Help"]);
  await page.unroute(`**${API}/me`);
  await page.clock.fastForward(31_000);
  await expect(nav(page)).toHaveText(["Pages", "Help", "Sign in"]);
});
test("S3 with no connection two minutes ahead the warning still comes", async ({ page, site }) => {
  await setUp(page, site);
  await site.times({ started: DAY, seen: DAY - 125_000 });
  const answered = page.waitForResponse((response) => response.url().endsWith(`${API}/me`));
  await tabSeen(page);
  await answered;
  await page.evaluate(() => undefined);
  await page.route(`**${API}/me`, (route) => route.abort());
  await expect(ending(page)).toBeVisible({ timeout: 10_000 });
});
test("S5 a /me on its way when the person signs out does not sign them in again", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await follow(page, "Account");
  await expect(button(page, "Sign out")).toBeVisible();
  const { wait, release } = hold();
  const got = hold();
  await page.route(`**${API}/me`, async (route) => {
    const response = await route.fetch();
    got.release();
    await wait;
    await route.fulfill({ response });
  });
  await tabSeen(page);
  await got.wait;
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeFocused();
  const late = page.waitForResponse((response) => response.url().endsWith(`${API}/me`));
  release();
  await (await late).finished();
  await page.evaluate(() => undefined);
  expect(page.url()).toBe(`${site.origin}/cms/sign-in`);
  await expect(said(page)).toHaveText("You're signed out.");
});
test("S6 signed in while /me fails: the list all the same", async ({ page, site }) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms`);
  await expect(emailField(page)).toBeVisible();
  await page.route(`**${API}/me`, (route) => route.abort());
  await byMail(page, site, ERIN, 1);
  await expect(heading(page, "Pages")).toBeFocused();
});
test("S8 somebody else signed in elsewhere: the first one's list is not shown again", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  const { wait } = hold();
  let mine = true;
  await page.route(`**${API}/documents*`, async (route) => {
    if (!mine) await wait;
    const one = {
      id: "a",
      type: "page",
      lang: "en-us",
      title: "Of the admin",
      uid: "a",
      url: "/a",
      status: "live",
      on_site: true,
      archived: false,
      release: null,
      changed: { by: "u", name: null, at: "2026-01-01T00:00:00.000Z" },
    };
    await route.fulfill({ json: { documents: [one], more: false } });
  });
  await page.reload();
  await expect(page.locator("main li")).toHaveCount(1);
  mine = false;
  await page.route(`**${API}/me`, async (route) => {
    const response = await route.fetch();
    const said = (await response.json()) as { person: { id: string } };
    said.person.id = "somebody-else";
    await route.fulfill({ response, json: said });
  });
  const listed = page.waitForRequest((request) => request.url().includes(`${API}/documents`));
  await tabSeen(page);
  await listed;
  await page.evaluate(() => undefined);
  await expect(page.locator("main li")).toHaveCount(0);
});
test("S13 at 30 days no button is said to be there", async ({ page, site }) => {
  await setUp(page, site);
  await site.times({ started: 30 * DAY - 60_000, seen: 0 });
  await tabSeen(page);
  await expect(said(page)).toHaveText(/^You'll be signed out at \d+:\d\d\s[AP]M\.$/);
});
test("A2 signing out after an emailed link gives the form, not the used link", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.request.post(`${site.origin}${API}/auth/email`, {
    ...{ data: { email: ERIN }, headers: { Origin: site.origin } },
  });
  await page.goto(String((await site.mails(1))[0]?.address));
  await button(page, "Sign in").click();
  await expect(heading(page, "Pages")).toBeFocused();
  await follow(page, "Account");
  await button(page, "Sign out").click();
  await expect(emailField(page)).toBeVisible();
  await expect(page.locator("main")).not.toContainText("This link");
});
test("A3 where they pressed Sign in counts for that sign-in alone", async ({ page, site }) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/help`);
  await follow(page, "Sign in");
  await byMail(page, site, ERIN, 1);
  await expect(heading(page, "Help")).toBeFocused();
  await follow(page, "Account");
  await button(page, "Sign out").click();
  await byMail(page, site, ERIN, 2);
  await expect(heading(page, "Pages")).toBeFocused();
});
test("A6 Back to a link's page that was left still has the link", async ({ page, site }) => {
  await page.goto(await site.invite({ email: ERIN, role: "editor" }));
  await expect(heading(page, "You're invited")).toBeVisible();
  await follow(page, "Help");
  await expect(heading(page, "Help")).toBeFocused();
  await page.goBack();
  await expect(heading(page, "You're invited")).toBeFocused();
});
test("C4 a press after the session ended elsewhere gives the form", async ({ page, site }) => {
  await setUp(page, site);
  await follow(page, "Account");
  await expect(button(page, "Add a passkey")).toBeVisible();
  await page.context().clearCookies();
  await button(page, "Add a passkey").click();
  await expect(heading(page, "Sign in")).toBeFocused();
  await expect(said(page)).toHaveText("You're not signed in");
});
test("C5 C6 a slow answer is said to be on its way, and no longer once it is there", async ({
  page,
  site,
}) => {
  await page.clock.install();
  await page.goto(`${site.origin}/cms/sign-in`);
  await expect(emailField(page)).toBeVisible();
  const { wait, release } = hold();
  await page.route(`**${API}/auth/passkey`, async (route) => {
    await wait;
    await route.abort();
  });
  await button(page, "Use a passkey").click();
  await page.clock.runFor(600);
  await says(page, "One moment…");
  release();
  await says(page, NO_LINE);
  await expect(page.getByText("One moment…")).toHaveCount(0);
  await button(page, "Use a passkey").click();
  // The press is answered when its buttons are on again; no time passes for the answer.
  await expect(button(page, "Use a passkey")).toHaveAttribute("aria-disabled", "false");
  await expect(page.locator("main").getByText("One moment…")).toHaveCount(0);
});
test("P2 P4 after a refused passkey the next press asks the device anew, with new options", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await follow(page, "Account");
  await button(page, "Sign out").click();
  await page.route(`**${API}/auth/passkey/finish`, (route) =>
    route.fulfill({ status: 401, json: { error: { code: "passkey_refused", message: "No." } } }),
  );
  const asked = watch(page);
  for (const n of [1, 2]) {
    await button(page, "Use a passkey").click();
    await expect.poll(() => asked.filter((path) => path.endsWith("finish")).length).toBe(n);
    await expect(button(page, "Use a passkey")).toHaveAttribute("aria-disabled", "false");
  }
  expect(asked.filter((path) => path === "POST /auth/passkey")).toHaveLength(2);
});
test("P7 a browser that fails at a passkey is told so, not that it was cancelled", async ({
  page,
  site,
}) => {
  await page.addInitScript(() => {
    navigator.credentials.get = () => Promise.reject(new DOMException("x", "NotSupportedError"));
  });
  await page.goto(`${site.origin}/cms/sign-in`);
  await button(page, "Use a passkey").click();
  await says(
    page,
    "This browser couldn't use a passkey. Try another one, such as Safari or Chrome.",
  );
});
test("F2 a new link in place of an expired one leads where that one did", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/pages/a-page`);
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  const link = String((await site.mails(1))[0]?.address);
  await site.times({ ended: 1000 });
  await page.goto(link);
  await button(page, "Send a new one").click();
  expect((await site.mails(2)).at(-1)?.to).toBe("/cms/pages/a-page");
});
test("F3 the site's mail was taken away since: the form without it", async ({ page, site }) => {
  await page.goto(`${site.origin}/cms/sign-in`);
  await emailField(page).fill(ERIN);
  await page.route(`**${API}/health`, (route) => route.fulfill({ json: { mail_set_up: false } }));
  await page.route(`**${API}/auth/email`, (route) =>
    route.fulfill({ status: 404, json: { error: { code: "not_found", message: "x" } } }),
  );
  await button(page, "Send me a link").click();
  await expect(emailField(page)).toHaveCount(0);
  await says(page, "No passkey, or lost it? Ask your site's admin for a new link.");
});
test("F10 while /health is unknown nobody is sent to the admin", async ({ page, site }) => {
  await page.route(`**${API}/health`, () => undefined);
  await page.goto(`${site.origin}/cms`);
  await expect(button(page, "Use a passkey")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("your site's admin");
});
test("V2 an invite used between look and press: the form has its address", async ({
  page,
  site,
}) => {
  await device(page);
  const address = await site.invite({ email: ERIN, role: "editor", emailed: "1" });
  await page.goto(address);
  await expect(heading(page, "You're invited")).toBeVisible();
  const token = new URL(address).hash.slice("#token=".length);
  await page.request.post(`${site.origin}${API}/auth/invite/continue`, {
    ...{ data: { token }, headers: { Origin: site.origin } },
  });
  await button(page, "Save a passkey").click();
  await says(page, "This invite has been used. Sign in.");
  await expect(emailField(page)).toHaveValue(ERIN);
});
test("T2 somebody else finished the setup first", async ({ browser, page, site }) => {
  await device(page);
  await page.goto(`${site.origin}/cms/setup`);
  await page.getByLabel("Setup code").fill(site.code);
  await page.getByLabel("Your email").fill("b@example.com");
  await setUp(await another(browser, page), site);
  await button(page, "Save a passkey").click();
  await expect(heading(page, "Setup is closed.")).toBeFocused();
});
test("K2 a passkey that was removed elsewhere leaves the list", async ({ page, site }) => {
  await setUp(page, site);
  await follow(page, "Account");
  await page.getByRole("button", { name: /^Remove the passkey/ }).click();
  await page.route(`**${API}/me/passkeys/*`, (route) =>
    route.fulfill({ status: 404, json: { error: { code: "not_found", message: "x" } } }),
  );
  await page.route(`**${API}/me/passkeys`, (route) => route.fulfill({ json: { passkeys: [] } }));
  await button(page, "Remove it").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await says(
    page,
    "You have none. With one, you sign in with your face, your fingerprint or your PIN.",
  );
});
test("K5 the question about a passkey does not hold the failure before it", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await follow(page, "Account");
  await button(page, "Add a passkey").click();
  await says(page, "This device has a passkey already.");
  await page.getByRole("button", { name: /^Remove the passkey/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator(".wrong")).toHaveCount(0);
});
test("K6 Account while /me fails says so, and is no empty page", async ({ page, site }) => {
  await setUp(page, site);
  await page.route(`**${API}/me`, (route) => route.abort());
  await page.goto(`${site.origin}/cms/account`);
  await says(page, "We couldn't load this. Check your connection.");
});
test("K7 Sign out everywhere ends the other browser's session too", async ({
  browser,
  page,
  site,
}) => {
  await joinIn(page, site);
  const other = await another(browser, page);
  let n = 0;
  for (const one of [page, other]) {
    await one.goto(`${site.origin}/cms`);
    await byMail(one, site, ERIN, (n += 1));
    await expect(heading(one, "Pages")).toBeFocused();
  }
  await follow(page, "Account");
  await button(page, "Sign out everywhere").click();
  await expect(heading(page, "Sign in")).toBeFocused();
  expect(await me(other.context(), site)).toBe(401);
});

test("Q1 'Sign in' of the menu while the form is in place: signed in, they get the list (passkey)", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await follow(page, "Account");
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeFocused();
  await page.goto(`${site.origin}/cms`);
  await expect(emailField(page)).toBeVisible();
  await follow(page, "Sign in");
  await expect.poll(() => page.url()).toBe(`${site.origin}/cms/sign-in`);
  await button(page, "Use a passkey").click();
  await expect(nav(page)).toHaveText(["Pages", "People", "Help", "Account"]);
  await expect(heading(page, "Pages")).toBeFocused();
  expect(page.url()).toBe(`${site.origin}/cms`);
});
test("Q2 the same with a mailed code", async ({ page, site }) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms`);
  await expect(emailField(page)).toBeVisible();
  await follow(page, "Sign in");
  await byMail(page, site, ERIN, 1);
  await expect(heading(page, "Pages")).toBeFocused();
});
test("Q3 the other way: from /cms/sign-in to a page by Back, and signed in there they stay there", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/pages/a-page`);
  await expect(emailField(page)).toBeVisible();
  await follow(page, "Sign in");
  await page.goBack();
  await expect.poll(() => page.url()).toBe(`${site.origin}/cms/pages/a-page`);
  await byMail(page, site, ERIN, 1);
  await expect(heading(page, "Page not found")).toBeFocused();
  expect((await site.mails(1))[0]?.to).toBe("/cms/pages/a-page");
});
test("Q4 at /cms/sign-in, then Pages in the menu: the mail's link and the list", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/help`);
  await follow(page, "Sign in");
  await expect(emailField(page)).toBeVisible();
  await follow(page, "Pages");
  await expect.poll(() => page.url()).toBe(`${site.origin}/cms`);
  await byMail(page, site, ERIN, 1);
  await expect(heading(page, "Pages")).toBeFocused();
});

// Rows for items 2, 5 and 16 of task 18's fix (the mutants that the first run left green).
test("I2 S6 a link looked at, then somebody else signed in elsewhere: the pages, and the link is gone", async ({
  page,
  site,
}) => {
  await setUp(page, site, ERIN);
  const who = (
    (await (await page.context().request.get(`${site.origin}${API}/me`)).json()) as {
      person: { id: string };
    }
  ).person.id;
  const address = await site.invite({ email: ERIN, user: who });
  await page.goto(address);
  await says(page, `This link is for ${ERIN}`);
  await follow(page, "Pages");
  await expect(heading(page, "Pages")).toBeVisible();
  const token = new URL(address).hash.slice("#token=".length);
  const sent: string[] = [];
  page.on("request", (request) => sent.push(`${request.url()} ${request.postData() ?? ""}`));
  // The same browser: the second person signs in over the first one's session.
  const two = await page.context().newPage();
  await device(two);
  await two.goto(await site.invite({ email: "bob@company.example", role: "admin" }));
  await button(two, "Save a passkey").click();
  await expect(heading(two, "Pages")).toBeFocused();
  // The first window sees the focus, and asks who is there: somebody else, so the link goes.
  const asked = page.waitForResponse((response) => response.url().endsWith("/me"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await asked;
  await page.goBack();
  // Bob is signed in, so the page lands on the pages; no request carries the link's token after that.
  await expect(heading(page, "Pages")).toBeFocused();
  expect(sent.join("\n")).not.toContain(token);
  await page.goBack();
  await expect(page.locator("main")).not.toContainText(`This link is for ${ERIN}`);
});

test("I5 P3b a device that has a passkey: the next press asks the device anew", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await follow(page, "Account");
  await button(page, "Add a passkey").click();
  await says(page, "This device has a passkey already.");
  const asked = watch(page);
  await button(page, "Add a passkey").click();
  await says(page, "This device has a passkey already.");
  expect(asked.filter((path) => path === "POST /me/passkeys")).toHaveLength(1);
});

test("I16 P12 a slow answer is not said over a passkey's prompt", async ({ page, site }) => {
  await page.clock.install();
  await setUp(page, site);
  await follow(page, "Account");
  await button(page, "Sign out").click();
  await expect(heading(page, "Sign in")).toBeFocused();
  // The prompt waits until the test lets it go, so the answer is slow while it is open.
  await page.evaluate(() => {
    const get = navigator.credentials.get.bind(navigator.credentials);
    const held = new Promise<void>((resolve) => Object.assign(window, { release: resolve }));
    navigator.credentials.get = async (options) => {
      Object.assign(window, { asked: true });
      await held;
      return get(options);
    };
  });
  const hear = await listen(page);
  await button(page, "Use a passkey").click();
  // The prompt is open once the options are in: only then is the slow answer's timer run.
  await page.waitForFunction(() => (window as unknown as { asked?: boolean }).asked === true);
  await page.clock.fastForward(2000);
  expect(await hear()).not.toContain("One moment…");
  await page.evaluate(() => (window as unknown as { release: () => void }).release());
  await expect(heading(page, "Pages")).toBeFocused();
});

test("I11 P15 a /me sent before Stay comes after it: the warning stays away", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await site.times({ started: DAY, seen: DAY - 60_000 });
  await tabSeen(page);
  await expect(ending(page)).toBeVisible();
  let left = (): void => undefined;
  const gone = new Promise<void>((resolve) => (left = resolve));
  let fetched = (): void => undefined;
  const got = new Promise<void>((resolve) => (fetched = resolve));
  await page.route(`**${API}/me`, async (route) => {
    const response = await route.fetch();
    fetched();
    await gone;
    await route.fulfill({ response });
  });
  await tabSeen(page);
  await got;
  await button(page, "Stay signed in").click();
  await expect(ending(page)).toHaveCount(0);
  // The old answer comes in now, after the press: it is dropped, and the warning does not come back.
  const delivered = page.waitForResponse((response) => response.url().endsWith("/me"));
  left();
  await delivered;
  await page.evaluate(() => undefined);
  await expect(ending(page)).toHaveCount(0);
});

// Round 2 of the review: whose act it is is settled when it starts (rule A), and a change of person is
// said and stays on the screen (rule B). N1 to N8 are the reviewer's rows, X1 to X12 the tests lens'.
const BOB = "bob@company.example";
const passkeysHere = async (page: Page, site: Site) => {
  const kept = await page.context().request.get(`${site.origin}${API}/me/passkeys`);
  return ((await kept.json()) as { passkeys: unknown[] }).passkeys.length;
};
/** Erin's Account in `page`, and Bob signed in since, in another window of the same browser. */
async function twoPeople(page: Page, site: Site) {
  const held = await setUp(page, site, ERIN);
  await follow(page, "Account");
  await says(page, ERIN);
  await expect(button(page, "Add a passkey")).toBeVisible();
  const two = await page.context().newPage();
  await device(two);
  await two.goto(await site.invite({ email: BOB, role: "admin" }));
  await button(two, "Save a passkey").click();
  await expect(heading(two, "Pages")).toBeFocused();
  // Erin's device has none now, so that a prompt would make one.
  await held.clear();
  await page.bringToFront();
  return held;
}
/** Asks for a mail to `email` and gives back the address of the link in it, the n-th one sent. */
const mailLink = async (page: Page, site: Site, email = ERIN, n = 1) => {
  const answer = await page.context().request.post(`${site.origin}${API}/auth/email`, {
    ...{ data: { email, to: "/cms/account" }, headers: { Origin: site.origin } },
  });
  expect(answer.ok()).toBe(true);
  return String((await site.mails(n))[n - 1]?.address);
};
/** The next answer to `path` is lost: the request reaches the server, and the browser gets none. */
const loseOnce = (page: Page, path: string) =>
  page.route(
    `**${API}/${path}`,
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
const lostAnswer = (page: Page, path: string) =>
  page.route(`**${API}${path}`, async (route) => {
    await route.fetch();
    await route.abort();
  });

test("N1 the click that brings the focus is the click on Add: no passkey for the other person", async ({
  page,
  site,
}) => {
  const held = await twoPeople(page, site);
  const prompts: string[] = [];
  await page.exposeFunction("prompted", (name: string) => prompts.push(name));
  await page.evaluate(() => {
    const create = navigator.credentials.create.bind(navigator.credentials);
    const shown = window as unknown as { prompted: (text: string) => void };
    navigator.credentials.create = (o) => {
      const { publicKey } = o as unknown as { publicKey: { user: { name: string } } };
      shown.prompted(publicKey.user.name);
      return create(o).then(
        (c) => {
          shown.prompted("made");
          return c;
        },
        (e) => {
          shown.prompted(String(e));
          throw e;
        },
      );
    };
  });
  // The answer to /me is here before the options are: it was asked first.
  await page.route(`**${API}/me/passkeys`, async (route) => {
    if (route.request().method() === "POST") await says(page, BOB);
    await route.continue();
  });
  // As a browser sends them for one click on a window that lies behind: focus, then click.
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    [...document.querySelectorAll("button")]
      .find((b) => b.textContent?.trim() === "Add a passkey")
      ?.click();
  });
  await says(page, `You're signed in here as ${BOB} now, not ${ERIN}.`);
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(button(page, "Add a passkey")).toBeVisible();
  expect([prompts, await held.held(), await passkeysHere(page, site)]).toEqual([[], 0, 1]);
});

test("N1b pressed, nothing seen: the sentence stays until Pages in the menu takes it away", async ({
  page,
  site,
}) => {
  await twoPeople(page, site);
  await button(page, "Add a passkey").click();
  await says(page, BOB);
  await expect(page.locator("main").getByText("Somebody else is signed in here now")).toHaveCount(
    0,
  );
  await says(page, `You're signed in here as ${BOB} now, not ${ERIN}.`);
  expect(await passkeysHere(page, site)).toBe(1);
  // Pressed again, on Bob's own Account and under the sentence: that is Bob's to do.
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
  await says(page, `You're signed in here as ${BOB} now, not ${ERIN}.`);
  await follow(page, "Pages");
  await expect(heading(page, "Pages")).toBeFocused();
  await expect(page.locator("main")).not.toContainText("now, not");
});

const refocus = async (page: Page) => {
  const answered = page.waitForResponse((r) => r.url().endsWith(`${API}/me`));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await (await answered).finished();
};
test("R1 an invite's finish whose answer was lost, the window seen again, then pressed again: the pages", async ({
  page,
  site,
}) => {
  await device(page);
  await page.goto(await site.invite({ email: ERIN, role: "editor" }));
  await loseOnce(page, "auth/invite/finish");
  await button(page, "Save a passkey").click();
  await says(page, NO_LINE);
  await refocus(page);
  await expect(page.locator('nav a[href="/cms/account"]')).toHaveCount(1);
  await button(page, "Save a passkey").click();
  await expect(heading(page, "Pages")).toBeFocused();
});
test("R1b an emailed link's finish whose answer was lost, the window seen again, then pressed again: in", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.goto(await mailLink(page, site));
  await loseOnce(page, "auth/link/finish");
  await button(page, "Sign in").click();
  await says(page, NO_LINE);
  await refocus(page);
  await expect(page.locator('nav a[href="/cms/account"]')).toHaveCount(1);
  await button(page, "Sign in").click();
  await expect(heading(page, "Account")).toBeFocused();
});
test("R2 signed in, a used invite whose first look failed: Try again leads to the pages", async ({
  page,
  site,
}) => {
  await device(page);
  const address = await site.invite({ email: ERIN, role: "editor" });
  await page.goto(address);
  await button(page, "Save a passkey").click();
  await expect(heading(page, "Pages")).toBeFocused();
  await page.route(`**${API}/auth/invite`, (route) => route.abort(), { times: 1 });
  await page.goto("about:blank");
  await page.goto(address);
  await button(page, "Try again").click();
  await expect(heading(page, "Pages")).toBeFocused();
});
test("R2b signed in, a used emailed link whose first look failed: Try again leads to its page", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  const address = await mailLink(page, site);
  await page.goto(address);
  await button(page, "Sign in").click();
  await expect(heading(page, "Account")).toBeFocused();
  await page.route(`**${API}/auth/link`, (route) => route.abort(), { times: 1 });
  await page.goto("about:blank");
  await page.goto(address);
  await button(page, "Try again").click();
  await expect(heading(page, "Account")).toBeFocused();
});
test("R3 options for somebody else, and /me gets no answer: the press has words", async ({
  page,
  site,
}) => {
  await twoPeople(page, site);
  await page.route(`**${API}/me`, (route) => route.abort());
  const failed = page.waitForEvent("requestfailed", (r) => r.url().endsWith(`${API}/me`));
  await button(page, "Add a passkey").click();
  await failed;
  await expect(button(page, "Add a passkey")).toHaveAttribute("aria-disabled", "false");
  await expect(page.locator("main .wrong")).toHaveCount(1);
});
test("R4 the sentence of a change goes at a sign-in whose answer was lost", async ({
  page,
  site,
}) => {
  const CAROL = "carol@company.example";
  await twoPeople(page, site);
  await joinIn(page, site, CAROL);
  await refocus(page);
  await says(page, `You're signed in here as ${BOB} now, not ${ERIN}.`);
  await site.times({ started: 16 * 60_000, seen: 0 });
  await button(page, "Add a passkey").click();
  await expect(heading(page, "Sign in again")).toBeVisible();
  await emailField(page).fill(CAROL);
  await button(page, "Send me a link").click();
  await codeField(page).fill(String((await site.mails(1))[0]?.code));
  await loseOnce(page, "auth/code");
  await page.keyboard.press("Enter");
  await says(page, NO_LINE);
  await page.keyboard.press("Enter");
  await says(page, CAROL);
  await expect(page.locator("main")).not.toContainText("now, not");
});

for (const lost of [false, true]) {
  test(`N2 signed in as admin, Erin's invite${lost ? ", its answer lost, pressed again" : ""}: Erin's Account`, async ({
    page,
    site,
  }) => {
    const held = await setUp(page, site);
    await page.goto(await site.invite({ email: ERIN, role: "editor" }));
    await expect(heading(page, "You're invited")).toBeVisible();
    await held.clear();
    const hear = await listen(page);
    if (lost) await loseOnce(page, "auth/invite/finish");
    await button(page, "Save a passkey").click();
    if (lost) {
      await says(page, NO_LINE);
      await button(page, "Save a passkey").click();
    }
    await expect(heading(page, "Pages")).toBeFocused();
    expect(await me(page.context(), site)).toBe(ERIN);
    await follow(page, "Account");
    await expect(button(page, "Add a passkey")).toBeVisible();
    await says(page, ERIN);
    // Rule 17: a sign-in on this page to somebody else is never shown or said as a change.
    await expect(page.locator("main")).not.toContainText("now, not");
    expect((await hear()).join("|")).not.toContain("now, not");
  });
  test(`N3 signed in as admin, Erin's emailed link${lost ? ", its answer lost, pressed again" : ""}: Erin's Account`, async ({
    page,
    site,
  }) => {
    await setUp(page, site);
    await joinIn(page, site);
    const link = await mailLink(page, site);
    await page.goto(link);
    await says(page, `Sign in as ${ERIN}`);
    if (lost) await loseOnce(page, "auth/link/finish");
    await button(page, "Sign in").click();
    if (lost) {
      await says(page, NO_LINE);
      await button(page, "Sign in").click();
    }
    await expect(heading(page, "Account")).toBeVisible();
    await expect(button(page, "Add a passkey")).toBeVisible();
    expect(await me(page.context(), site)).toBe(ERIN);
    await says(page, ERIN);
  });
}

test("N4 signed in as admin, Erin's link used elsewhere between look and press", async ({
  browser,
  page,
  site,
}) => {
  await setUp(page, site);
  await joinIn(page, site);
  const link = await mailLink(page, site);
  await page.goto(link);
  await says(page, `Sign in as ${ERIN}`);
  const phone = await another(browser, page);
  await phone.goto(link);
  await button(phone, "Sign in").click();
  await expect(heading(phone, "Account")).toBeVisible();
  await button(page, "Sign in").click();
  await says(page, "This link has been used, or is not one of ours. Ask for a new one.");
  // The sentence and the form stay: the page does not land by itself.
  await expect(heading(page, "Sign in")).toBeVisible();
});

// C5 of round 2, for an invite: the lead's addition to N4. Used at the first look, it lands; used later, the page stays.
test("N9 Bob signed in opens Erin's unused invite; it is used elsewhere before the press: the sentence and the form stay", async ({
  browser,
  page,
  site,
}) => {
  await setUp(page, site, BOB);
  const address = await site.invite({ email: ERIN, role: "editor" });
  await page.goto(address);
  await expect(heading(page, "You're invited")).toBeVisible();
  const phone = await another(browser, page);
  await device(phone);
  await phone.goto(address);
  await button(phone, "Save a passkey").click();
  await expect(heading(phone, "Pages")).toBeFocused();
  await button(page, "Save a passkey").click();
  await says(page, "This invite has been used. Sign in.");
  await expect(heading(page, "Sign in")).toBeVisible();
  await expect(emailField(page)).toBeVisible();
  // A used invite says it is used, not that an account can sign in: that line is for the others.
  await expect(page.locator("main")).not.toContainText("If you have an account already");
  expect(await me(page.context(), site)).toBe(BOB);
});

test("N9b Bob signed in, Erin's invite used elsewhere, then Continue without a passkey: the sentence and the form stay", async ({
  browser,
  page,
  site,
}) => {
  await setUp(page, site, BOB);
  const address = await site.invite({ email: ERIN, role: "editor", emailed: "1" });
  await page.goto(address);
  await expect(button(page, "Continue without a passkey")).toBeVisible();
  const phone = await another(browser, page);
  await device(phone);
  await phone.goto(address);
  await button(phone, "Save a passkey").click();
  await expect(heading(phone, "Pages")).toBeFocused();
  await button(page, "Continue without a passkey").click();
  await says(page, "This invite has been used. Sign in.");
  await expect(emailField(page)).toBeVisible();
});

test("N5 signed in as admin, Erin's code after her invite, its answer lost, pressed again", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await page.goto(await site.invite({ email: ERIN, role: "editor", emailed: "1" }));
  await button(page, "Continue without a passkey").click();
  await codeField(page).fill(String((await site.mails(1))[0]?.code));
  await loseOnce(page, "auth/code");
  await page.keyboard.press("Enter");
  await says(page, NO_LINE);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1000);
  expect(await me(page.context(), site)).toBe(ERIN);
  await follow(page, "Account");
  await expect(button(page, "Add a passkey")).toBeVisible();
  await says(page, ERIN);
});

test("N6 an invite's finish on its way when the session of the one before ends", async ({
  page,
  site,
}) => {
  await setUp(page, site).then((h) => h.clear());
  await page.goto(await site.invite({ email: ERIN, role: "editor" }));
  await expect(heading(page, "You're invited")).toBeVisible();
  await expect(page.locator('nav a[href="/cms/account"]')).toHaveCount(1);
  await page.route(`**${API}/auth/invite/finish`, async (route) => {
    // The admin's session ends, and the window has the focus again once the device's prompt closed.
    await site.times({ started: 31 * DAY, seen: 30.5 * DAY });
    const asked = page.waitForResponse(`**${API}/me`);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await asked;
    await page.waitForTimeout(100);
    await route.continue();
  });
  await button(page, "Save a passkey").click();
  await expect(heading(page, "Pages")).toBeVisible();
});

test("N8 a wrong code while somebody else is signed in: the refusal stands, and nobody is let in", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms/sign-in`);
  await emailField(page).fill(ERIN);
  await button(page, "Send me a link").click();
  await site.mails(1);
  // Bob signs in in another window of the same browser, while the form waits here.
  const two = await page.context().newPage();
  await device(two);
  await two.goto(await site.invite({ email: BOB, role: "admin" }));
  await button(two, "Save a passkey").click();
  await expect(heading(two, "Pages")).toBeFocused();
  await codeField(page).fill("AAAA2222");
  await page.keyboard.press("Enter");
  await says(page, "This code can't sign you in. Check it, or ask for a new one.");
  await expect(heading(page, "Sign in")).toBeVisible();
  expect(await me(page.context(), site)).toBe(BOB);
});

// The tests lens: X3, X4 and X6 to X12 of round 2, beside the rows they belong to.
test("X3 an invite's finish whose answer was lost, cookie and all: pressed again, in", async ({
  page,
  site,
}) => {
  const held = await device(page);
  await page.goto(await site.invite({ email: ERIN, role: "editor" }));
  await lostAnswer(page, "/auth/invite/finish");
  await button(page, "Save a passkey").click();
  await says(page, NO_LINE);
  await page.unroute(`**${API}/auth/invite/finish`);
  await button(page, "Save a passkey").click();
  await expect(heading(page, "Pages")).toBeFocused();
  expect(await held.held()).toBe(1);
});

test("X4 an emailed link whose look never answers: words, and the link works on the next try", async ({
  page,
  site,
}) => {
  await joinIn(page, site);
  await page.request.post(`${site.origin}${API}/auth/email`, {
    data: { email: ERIN },
    headers: { Origin: site.origin },
  });
  await page.clock.install();
  await page.route(`**${API}/auth/link`, () => undefined);
  await page.goto(String((await site.mails(1))[0]?.address));
  await page.clock.runFor(31_000);
  await says(page, "We couldn't look at your link. Check your connection.");
  await page.unroute(`**${API}/auth/link`);
  await button(page, "Try again").click();
  await says(page, `Sign in as ${ERIN}`);
});

test("X6 an add that took too long, with nothing saved: the server's words", async ({
  page,
  site,
}) => {
  const held = await setUp(page, site);
  await held.clear();
  await follow(page, "Account");
  await page.route(`**${API}/me/passkeys/new/finish`, (route) =>
    route.fulfill({
      status: 400,
      json: { error: { code: "challenge_over", message: "This took too long. Try again." } },
    }),
  );
  await button(page, "Add a passkey").click();
  await says(page, "This took too long. Try again.");
  await expect(page.locator("main")).not.toContainText("The passkey is saved.");
});

test("X7 signed in already, an expired link: the pages", async ({ page, site }) => {
  await joinIn(page, site);
  await page.goto(`${site.origin}/cms`);
  await byMail(page, site, ERIN, 1);
  await expect(heading(page, "Pages")).toBeFocused();
  await page.request.post(`${site.origin}${API}/auth/email`, {
    data: { email: ERIN },
    headers: { Origin: site.origin },
  });
  const link = String((await site.mails(2)).at(-1)?.address);
  await site.times({ ended: 1000 });
  await page.goto(link);
  await expect(heading(page, "Pages")).toBeFocused();
});

test("X8 the words of somebody else are followed by their Account", async ({ page, site }) => {
  await setUp(page, site, ERIN);
  await follow(page, "Account");
  await expect(button(page, "Add a passkey")).toBeVisible();
  const two = await page.context().newPage();
  await device(two);
  await two.goto(await site.invite({ email: BOB, role: "admin" }));
  await button(two, "Save a passkey").click();
  await expect(heading(two, "Pages")).toBeFocused();
  await button(page, "Add a passkey").click();
  await says(page, BOB);
  await expect(page.locator(".keys li")).toHaveCount(1);
});

test("X9 /me failed at the start: the list drawn then goes once somebody else is known", async ({
  page,
  site,
}) => {
  await setUp(page, site);
  await joinIn(page, site);
  let first = true;
  await page.route(`**${API}/documents*`, async (route) => {
    if (!first) return;
    const one = {
      ...{ id: "a", type: "page", lang: "en-us", title: "Of the admin", uid: "a", url: "/a" },
      ...{ status: "live", on_site: true, archived: false, release: null },
      changed: { by: "u", name: null, at: "2026-01-01T00:00:00.000Z" },
    };
    await route.fulfill({ json: { documents: [one], more: false } });
  });
  await page.route(`**${API}/me`, (route) => route.abort());
  await page.goto(`${site.origin}/cms`);
  await expect(page.locator("main li")).toHaveCount(1);
  first = false;
  await page.unroute(`**${API}/me`);
  await page.context().clearCookies();
  const other = await page.context().newPage();
  await other.goto(`${site.origin}/cms/sign-in`);
  await byMail(other, site, ERIN, 1);
  await expect(heading(other, "Pages")).toBeVisible();
  await tabSeen(page);
  await expect(nav(page)).toHaveText(["Pages", "Help", "Account"]);
  await expect(page.locator("main li")).toHaveCount(0);
});

test("X10 a prompt cancelled, then the passkey removed here: added again at once", async ({
  page,
  site,
}) => {
  const held = await setUp(page, site);
  await follow(page, "Account");
  await held.verified(false);
  await button(page, "Add a passkey").click();
  await says(page, NOT_SAVED);
  await held.verified(true);
  await page.getByRole("button", { name: /^Remove the passkey/ }).click();
  await button(page, "Remove it").click();
  await says(page, "The passkey is removed. You're signed out everywhere else.");
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
});

test("X11 a wrong code when signing in again is no sign-in", async ({ page, site }) => {
  await setUp(page, site, ERIN);
  await follow(page, "Account");
  await expect(button(page, "Add a passkey")).toBeVisible();
  await site.times({ started: 16 * 60_000, seen: 0 });
  await page.getByRole("button", { name: /^Remove the passkey/ }).click();
  await button(page, "Remove it").click();
  await expect(heading(page, "Sign in again")).toBeVisible();
  await button(page, "Send me a link").click();
  await codeField(page).fill("AAAA2222");
  await page.keyboard.press("Enter");
  await says(page, "This code can't sign you in. Check it, or ask for a new one.");
  await expect(heading(page, "Sign in again")).toBeVisible();
});

test("X12 the form while /health is slow: One moment…, then words and Try again", async ({
  page,
  site,
}) => {
  await page.clock.install();
  await page.route(`**${API}/health`, () => undefined);
  await page.goto(`${site.origin}/cms/sign-in`);
  await page.clock.runFor(600);
  await says(page, "One moment…");
  await page.clock.runFor(30_000);
  await says(page, "We couldn't load this. Check your connection.");
});

// X1 and X1b of round 2: options kept from a cancelled prompt, then somebody else in the other window.
// Checks: no "saved", the sentence on the screen, Bob's passkeys as they were.
const SWITCHED = `You're signed in here as ${BOB} now, not ${ERIN}.`;
async function kept(page: Page, site: Site, slow: boolean) {
  const held = await setUp(page, site, ERIN);
  await held.clear();
  await follow(page, "Account");
  await held.verified(false);
  await button(page, "Add a passkey").click();
  await says(page, NOT_SAVED);
  // Erin has one passkey, and the screen shows it; Bob gets two below.
  await expect(page.locator(".keys li")).toHaveCount(1);
  await held.verified(true);
  const two = await page.context().newPage();
  await device(two);
  await two.goto(await site.invite({ email: BOB, role: "admin" }));
  await button(two, "Save a passkey").click();
  await expect(heading(two, "Pages")).toBeFocused();
  const three = await page.context().newPage();
  await device(three);
  await three.goto(`${site.origin}/cms/account`);
  await button(three, "Add a passkey").click();
  await says(three, "The passkey is saved.");
  const before = await passkeysHere(page, site);
  expect(before).toBe(2);
  const asked = watch(page);
  const hear = await listen(page);
  // The prompt's answer comes back too late: challenge_over, whose list has one more passkey now.
  await page.route(`**${API}/me/passkeys/new/finish`, (route) =>
    route.fulfill({
      status: 400,
      json: { error: { code: "challenge_over", message: "This took too long. Try again." } },
    }),
  );
  if (slow) {
    await page.bringToFront();
    await page.evaluate(() => {
      const make = navigator.credentials.create.bind(navigator.credentials);
      navigator.credentials.create = async (options) => {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return make(options);
      };
    });
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      [...document.querySelectorAll("button")]
        .find((one) => one.textContent?.trim() === "Add a passkey")
        ?.click();
    });
  } else {
    // The window gets the focus, which asks who is there; that answer is held until the press is made,
    // so the press comes with the options kept, which are Erin's, and the prompt can be shown.
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**${API}/me`, async (route) => {
      await held;
      await route.continue();
    });
    await page.bringToFront();
    await page.evaluate(() =>
      [...document.querySelectorAll("button")]
        .find((one) => one.textContent?.trim() === "Add a passkey")
        ?.click(),
    );
    release();
    await page.unroute(`**${API}/me`);
    await page.waitForTimeout(1500);
  }
  await says(page, SWITCHED);
  // Only the press without focus gets to the finish; the focus one is refused before any prompt.
  if (!slow) expect(asked.filter((one) => one.endsWith("/me/passkeys/new/finish"))).toHaveLength(1);
  await expect(page.locator("main")).not.toContainText("The passkey is saved.");
  expect(await passkeysHere(page, site)).toBe(before);
  expect(await hear()).toContain(SWITCHED);
}
test("X1 options kept from a cancelled prompt, then somebody else in the other window", async ({
  page,
  site,
}) => {
  await kept(page, site, false);
});
test("X1b focus and a slow prompt: options kept from a cancelled prompt, then somebody else in the other window", async ({
  page,
  site,
}) => {
  await kept(page, site, true);
});

// C4 of round 2: an invite's page whose link is gone. Somebody signed in goes to the pages; nobody
// signed in, and the page reloaded, says to open the link again.
test("N10 an invite's page with no link: the pages for somebody signed in; words for nobody", async ({
  page,
  site,
}) => {
  await setUp(page, site, BOB);
  await page.goto(`${site.origin}/cms/invite`);
  await expect(heading(page, "Pages")).toBeFocused();
  await page.context().clearCookies();
  await page.goto(`${site.origin}/cms/invite`);
  await expect(heading(page, "Open the link again")).toBeVisible();
  await says(
    page,
    "This page needs the link you were sent. Open it again, from the message it came in.",
  );
});
