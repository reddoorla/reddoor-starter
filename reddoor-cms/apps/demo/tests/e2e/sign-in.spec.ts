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
    await says(other, "This invite has been used. Sign in.");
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
    await other.goto(address);
    await says(other, "This link has been used. Sign in.");
  });

  test("B4 a link that is over, a reload of a good one, and a page with no link", async ({
    page,
    site,
  }) => {
    await page.goto(`${site.origin}/cms/invite#token=${"a".repeat(43)}`);
    await expect(heading(page, "This link doesn't work any more")).toBeVisible();
    await says(page, "Ask the person who invited you for a new link.");
    await expect(button(page, "Use a passkey")).toHaveCount(0);
    await look(page, "invite-over");
    const address = await site.invite({ email: ERIN, role: "editor" });
    await page.goto(address);
    await expect(heading(page, "You're invited")).toBeVisible();
    // Expired between the look and the press.
    await site.times({ ended: 1000 });
    await button(page, "Save a passkey").click();
    await says(page, "Ask the person who invited you for a new link.");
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

  test("B5 a connection lost at each step: words, nothing lost, and one passkey", async ({
    page,
    site,
  }) => {
    const { held } = await device(page);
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
    await says(page, "This invite has been used. Sign in.");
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
    // The server forgets the passkey and the device does not: another is saved, the first removed.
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
  await says(page, "Admin: you can do everything, and say who else may sign in.");
  const rows = page.locator(".keys li");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(/Made today, .*\. (?:Not used yet|Last used .*)\./);
  await look(page, "account");
  await button(page, "Add a passkey").click();
  await says(page, "This device has a passkey already. Sign in with it.");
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
  await other.route(`**${API}/me/passkeys/*`, (route) => route.abort());
  await button(other, "Remove it").click();
  await expect(dialog.getByText(NO_LINE, { exact: true }).first()).toBeVisible();
  // It is heard in the dialog too: what is behind it cannot be.
  await expect(dialog.getByRole("status")).toHaveText(NO_LINE);
  await look(other, "account-remove-failed");
  await other.unroute(`**${API}/me/passkeys/*`);
  await button(other, "Remove it").click();
  await says(other, "The passkey is removed. You're signed out everywhere else.");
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
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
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
  await tabSeen(page);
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
  await expect(page.locator("main")).not.toContainText("admin@example.com");
  await expect(page.locator(".keys li")).toHaveCount(0);
  answered();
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

test("B28 every screen of it by keyboard alone, each stop with a ring", async ({ page, site }) => {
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
