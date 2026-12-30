// Tests P of docs/tasks/19-people-screen.md: who may come in, over the site's own createCms. One
// server and one empty site for each test. SHOTS=<folder> keeps a picture of each screen.
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { tabSeen, watchPolicy } from "./helpers.ts";
import { another, API, device, hold, listen, look, lose, test, watch, type Site } from "./site.ts";

const ADA = "ada@company.example";
const ERIN = "erin@company.example";
const PAT = "pat@company.example";
const LONG = `${"every.name.a.site.could.have.".repeat(2)}abc@${"a-long-host-name.".repeat(8)}example.com`;
const CHANGED = "Somebody else changed this.";
const NOW = `${CHANGED} This is how it is now.`;
const UNSURE = "We don't know if that went through. Check your connection, then try again.";
const NOTHING_YET = "You're signed in. Nothing is done yet:";

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** Words that can be seen, once. What a dialog says aloud is not among them. */
const says = (page: Page, text: string) => {
  const seen = page.locator("main").getByText(text).and(page.locator(":not(.said)"));
  return expect(seen.filter({ visible: true })).toHaveCount(1);
};
const said = (page: Page) => page.locator("body > .said");
const dialog = (page: Page) => page.getByRole("dialog");
const field = (page: Page) => page.getByRole("textbox", { name: "Their email address" });
const radio = (page: Page, role: string) =>
  page.getByRole("radio", { name: new RegExp(`^${role} can`) });
const waiting = (page: Page) => page.locator(".waiting li");
const rows = (page: Page) => page.locator(".people li");
const row = (page: Page, email: string) => rows(page).filter({ hasText: email });
const once = (page: Page) => page.getByLabel("The link", { exact: true });
const fact = (page: Page, name: string) =>
  page.locator("dt", { hasText: new RegExp(`^${name}$`) }).locator("+ dd");
const send = (page: Page, name = "Erin") => button(page, `Send ${name} a new sign-in link`);
const stolen = (page: Page, name = "Erin") =>
  button(page, `${name}'s phone or computer was lost or stolen`);

/** What the API tells the browser of `context`. */
const api = async <T>(context: BrowserContext, site: Site, path: string): Promise<T> =>
  (await (await context.request.get(`${site.origin}${API}/${path}`)).json()) as T;
interface User {
  id: string;
  name: string | null;
  email: string;
  role: string;
  held: boolean;
  has_passkey: boolean;
}
const users = async (page: Page, site: Site) =>
  (await api<{ users: User[] }>(page.context(), site, "users")).users;
const roleOf = async (page: Page, site: Site, email = ERIN) =>
  (await users(page, site)).find((one) => one.email === email)?.role;

/** Ada, signed in as `role`, at `path`. */
async function start(page: Page, site: Site, path = "/cms/people", role = "admin") {
  const id = await site.add(ADA, role, { name: "Ada" });
  await site.signIn(page, ADA);
  await page.goto(`${site.origin}${path}`);
  return id;
}
/** Ada at the screen of Erin, who is there. */
async function atErin(page: Page, site: Site, as = "editor", mine = "admin", name = "Erin") {
  const erin = await site.add(ERIN, as, name === "" ? {} : { name });
  const ada = await start(page, site, `/cms/people/${erin}`, mine);
  await expect(heading(page, name || ERIN)).toBeVisible();
  return { ada, erin, at: `${site.origin}/cms/people/${erin}` };
}
/** A write by another admin, Pat, in a browser of their own. */
async function byPat(
  page: Page,
  site: Site,
  method: "PATCH" | "DELETE" | "POST",
  path: string,
  data = {},
) {
  const them = await another(page.context().browser() as never, page);
  await site.add(PAT, "admin", { name: "Pat" }).catch(() => undefined);
  await site.signIn(them, PAT);
  const headers = { Origin: site.origin };
  const answer = await them.context().request.fetch(`${site.origin}${API}/${path}`, {
    ...{ method, data, headers },
  });
  expect(answer.ok(), path).toBe(true);
  await them.context().close();
}
const old = (site: Site) => site.get("/times", { started: String(16 * 60_000), seen: "0" });

test("P1 with mail: an invite from the form to the first sign-in, in two browsers", async ({
  browser,
  page,
  site,
}) => {
  const [stopped, errors] = [await watchPolicy(page), [] as string[]];
  page.on("pageerror", (error) => errors.push(String(error)));
  await start(page, site);
  await expect(heading(page, "People")).toBeVisible();
  await expect(said(page)).toHaveText("1 person");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText(
    /Ada.*ada@company\.example.*Admin, you.*Last sign-in: Never/s,
  );
  await look(page, "people-alone");

  await button(page, "Invite somebody").click();
  await expect(field(page)).toBeFocused();
  await expect(page.getByRole("radio")).toHaveCount(4);
  await expect(radio(page, "Editor")).toBeChecked();
  await look(page, "people-invite");
  await button(page, "Not now").click();
  await expect(button(page, "Invite somebody")).toBeFocused();
  await button(page, "Invite somebody").click();

  await field(page).fill("erin");
  await page.keyboard.press("Enter");
  await says(page, "Give an email address, such as erin@example.com.");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  await expect(field(page)).toHaveAccessibleDescription(/^Give an email address/);
  await look(page, "people-invite-wrong");
  await field(page).fill(ADA);
  await button(page, "Invite them").click();
  await says(page, "Somebody has an account with this address.");
  await expect(field(page)).toHaveValue(ADA);

  await field(page).fill(` ${ERIN.toUpperCase()} `);
  await radio(page, "Publisher").check();
  await button(page, "Invite them").click();
  await says(page, `The invite is on its way to ${ERIN}.`);
  await expect(heading(page, "People")).toBeFocused();
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(waiting(page)).toHaveCount(1);
  await expect(waiting(page)).toContainText(
    /erin@company\.example.*Publisher.*Invited by you\. Works until/s,
  );
  await look(page, "people-invited");

  const [mail] = await site.mails(1);
  const them = await another(browser, page);
  await device(them);
  await them.goto(String(mail?.address));
  await button(them, "Save a passkey").click();
  await expect(heading(them, "Pages")).toBeFocused();
  await page.reload();
  await expect(rows(page)).toHaveCount(2);
  await expect(waiting(page)).toHaveCount(0);
  await expect(row(page, ERIN)).toContainText(/Publisher.*Last sign-in: today/s);
  await look(page, "people-two");

  // One person: Back comes to their row.
  await row(page, ERIN).getByRole("link").click();
  await expect(heading(page, ERIN)).toBeFocused();
  await expect(fact(page, "Added")).toHaveText(/^today, .*, by you$/);
  await expect(fact(page, "Passkey")).toHaveText("Yes");
  await expect(fact(page, "Name")).toContainText("None yet");
  await page.goBack();
  await expect(row(page, ERIN).getByRole("link")).toBeFocused();
  await row(page, ADA).getByRole("link").click();
  await expect(heading(page, "Account")).toBeFocused();
  expect([await stopped(), errors]).toEqual([[], []]);
});

test("P2 a mail that fails is told by itself, moves no focus, and is sent again", async ({
  page,
  site,
}) => {
  await start(page, site);
  await expect(rows(page)).toHaveCount(1);
  await site.get("/mail", { as: "hold" });
  await button(page, "Invite somebody").click();
  await field(page).fill(ERIN);
  await page.keyboard.press("Enter");
  await expect(waiting(page)).toContainText("The email is on its way.");
  const [ours] = (await api<{ invites: { id: string }[] }>(page.context(), site, "invites"))
    .invites;
  const cancel = button(page, `Cancel the invite for ${ERIN}`);
  await cancel.focus();
  const hear = await listen(page);
  // A look that brings nothing new says nothing.
  await page.waitForResponse((answer) => answer.url().endsWith(`${API}/invites`));
  await page.waitForResponse((answer) => answer.url().endsWith(`${API}/invites`));
  expect(await hear()).toEqual([]);
  await site.get("/mail", { as: "fail" });
  await expect(waiting(page)).toContainText("The email couldn't be sent.", { timeout: 20_000 });
  await expect(said(page)).toHaveText(`The email to ${ERIN} couldn't be sent.`);
  expect(await hear()).toHaveLength(1);
  await expect(cancel).toBeFocused();
  // Not "on its way" and "couldn't be sent" at once.
  await expect(page.locator("p.told")).toHaveCount(0);
  await look(page, "people-mail-failed");

  await site.get("/mail", { as: "ok" });
  await button(page, `Send again, for ${ERIN}`).click();
  await says(page, `The invite is on its way to ${ERIN}.`);
  await expect(heading(page, "People")).toBeFocused();
  await expect(waiting(page)).toContainText("The email was sent.", { timeout: 20_000 });
  await expect(waiting(page)).toHaveCount(1);
  await site.mails(1);
  const { invites } = await api<{ invites: { id: string }[] }>(page.context(), site, "invites");
  expect(invites.map(({ id }) => id)).not.toContain(ours?.id);
});

test("P3 the looks by itself are five, and no activity of the person's", async ({ page, site }) => {
  await page.clock.install();
  await start(page, site);
  await expect(rows(page)).toHaveCount(1);
  await site.get("/mail", { as: "hold" });
  await button(page, "Invite somebody").click();
  await field(page).fill(ERIN);
  await page.keyboard.press("Enter");
  await expect(waiting(page)).toContainText("The email is on its way.");
  // Seen six minutes ago: the next request that counts would move it.
  await site.get("/times", { started: String(9 * 60_000), seen: String(6 * 60_000) });
  const end = async () =>
    (await api<{ session: { ends_at: string } }>(page.context(), site, "me")).session.ends_at;
  const before = await end();
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(`${API}/invites`)) asked.push(request.headers()["cms-quiet"] ?? "");
  });
  for (const [index, wait] of [2_000, 4_000, 8_000, 16_000, 32_000].entries()) {
    const answer = page.waitForResponse((one) => one.url().endsWith(`${API}/users`));
    await page.clock.runFor(wait + 50);
    await answer;
    await expect.poll(() => asked.length).toBe(index + 1);
    // The next wait begins once the answer is drawn.
    await page.clock.runFor(20);
  }
  await page.clock.runFor(10 * 60_000);
  expect(asked).toEqual(["1", "1", "1", "1", "1"]);
  expect(await end()).toBe(before);
  // The person's own look does count.
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  expect(await end()).not.toBe(before);
});

test.describe("with no mail", () => {
  test.use({ hasMail: false });

  test("P4 the link is shown once, copied, and is nowhere else, then or later", async ({
    browser,
    page,
    site,
  }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    const logged: string[] = [];
    page.on("console", (message) => logged.push(message.text()));
    await start(page, site);
    await expect(rows(page)).toHaveCount(1);
    const hear = await listen(page);
    await button(page, "Invite somebody").click();
    await field(page).fill(ERIN);
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toHaveAccessibleName(`The link for ${ERIN}`);
    await expect(dialog(page)).toContainText("It works for seven days and for one person");
    await expect(dialog(page)).toContainText("We can't show it again.");
    await expect(once(page)).toBeFocused();
    const link = await once(page).inputValue();
    expect(link).toMatch(new RegExp(`^${site.origin}/cms/invite#token=[\\w-]{43}$`));
    const token = String(link.split("=")[1]);
    await look(page, "link");
    await button(page, "Copy the link").click();
    const copied = "The link is copied. Paste it into a message to them.";
    await expect(dialog(page).getByRole("status")).toHaveText(copied);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
    await look(page, "link-copied");
    // They go to their messages with it, and come back: it is still there.
    await tabSeen(page);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(once(page)).toHaveValue(link);
    const nowhere = async () => {
      const kept = await page.evaluate(() => [
        ...[location.href, document.title, JSON.stringify(history.state)],
        ...[JSON.stringify(localStorage), JSON.stringify(sessionStorage), document.cookie],
        ...[...document.querySelectorAll(".said")].map((one) => one.textContent),
        document.documentElement.outerHTML,
      ]);
      expect([...kept, ...((await hear()) ?? []), ...logged].join("\n")).not.toContain(token);
    };
    await nowhere();

    await button(page, "Close").click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(heading(page, "People")).toBeFocused();
    await says(page, `The invite for ${ERIN} is made. Send them its link yourself.`);
    const gone = async () => {
      await expect(rows(page)).toHaveCount(1);
      await expect(waiting(page)).toContainText("Its link was handed over, not mailed.");
      await expect(once(page)).toHaveCount(0);
      await expect(dialog(page)).toHaveCount(0);
      await nowhere();
      const fields = await page
        .locator("input")
        .evaluateAll((all) => all.map((one) => (one as HTMLInputElement).value));
      expect(fields.join()).not.toContain(token);
    };
    await gone();
    await look(page, "people-handed-over");
    await row(page, ADA).getByRole("link").click();
    await expect(heading(page, "Account")).toBeFocused();
    await page.goBack();
    await gone();
    await page.reload();
    await gone();
    await page.goto("about:blank");
    await page.goBack();
    await gone();
    const tab = await page.context().newPage();
    await tab.goto(`${site.origin}/cms/people`);
    await expect(waiting(tab)).toHaveCount(1);
    await expect(once(tab)).toHaveCount(0);

    // It works, in another browser.
    const them = await another(browser, page);
    await device(them);
    await them.goto(link);
    await button(them, "Save a passkey").click();
    await expect(heading(them, "Pages")).toBeFocused();
  });

  test("P5 every way out of the link: Escape, Back, leaving, signed out, somebody else", async ({
    page,
    site,
  }) => {
    await start(page, site, "/cms");
    await expect(heading(page, "Pages")).toBeVisible();
    await page.evaluate(() => history.pushState(null, "", "/cms/people"));
    await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")));
    await expect(rows(page)).toHaveCount(1);
    const make = async (n: number) => {
      const again = button(page, `Make a new link, for ${ERIN}`);
      if (n === 0) {
        await button(page, "Invite somebody").click();
        await field(page).fill(ERIN);
        await page.keyboard.press("Enter");
      } else await again.click();
      await expect(once(page)).toHaveValue(/#token=/);
      return once(page).inputValue();
    };
    const first = await make(0);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(heading(page, "People")).toBeFocused();
    const second = await make(1);
    expect(second).not.toBe(first);
    await says(page, "The link they had before doesn't work any more.");
    // A browser that keeps the page for a Back from elsewhere.
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
    await expect(once(page)).toHaveCount(0);
    await make(2);
    await page.evaluate(() => history.back());
    await expect(heading(page, "Pages")).toBeVisible();
    await expect(once(page)).toHaveCount(0);
    await page.goForward();
    await expect(waiting(page)).toHaveCount(1);
    await expect(once(page)).toHaveCount(0);

    await make(3);
    await site.add(PAT, "admin");
    await site.signIn(page, PAT);
    await tabSeen(page);
    await expect(row(page, PAT)).toContainText("Admin, you");
    await expect(once(page)).toHaveCount(0);
    await make(4);
    await page.context().clearCookies();
    await tabSeen(page);
    await expect(heading(page, "Sign in")).toBeVisible();
    await expect(once(page)).toHaveCount(0);
    await site.signIn(page, PAT);
    await tabSeen(page);
    await expect(waiting(page)).toHaveCount(1);
    await expect(once(page)).toHaveCount(0);
  });

  test("P6 a browser that copies nothing: the link is selected, and the words have none of it", async ({
    page,
    site,
  }) => {
    await page.addInitScript(() => {
      const writeText = (text: string) => Promise.reject(new Error(`No: ${text}`));
      Object.defineProperty(navigator, "clipboard", { value: { writeText } });
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => errors.push(message.text()));
    await start(page, site);
    await button(page, "Invite somebody").click();
    await field(page).fill(ERIN);
    await page.keyboard.press("Enter");
    const link = await once(page).inputValue();
    await button(page, "Copy the link").click();
    await expect(dialog(page).getByRole("status")).toHaveText(
      /^The browser didn't let us copy it\. The link is selected: press Ctrl\+C/,
    );
    await expect(once(page)).toBeFocused();
    expect(await page.evaluate(() => getSelection()?.toString())).toBe(link);
    const token = new URL(link).hash.slice("#token=".length);
    expect(token.length).toBeGreaterThan(20);
    await expect(dialog(page).getByRole("status")).not.toContainText(token);
    await expect(dialog(page)).not.toContainText(token);
    expect(errors).toEqual([]);
    await look(page, "link-not-copied");
  });

  test("P7 an Enter held down makes one link and does not close it", async ({ page, site }) => {
    await start(page, site);
    await expect(rows(page)).toHaveCount(1);
    const asked = watch(page);
    const enter = async (times: number) => {
      // Playwright marks a second `down` of a key that is down as a repeat.
      for (let n = 0; n < times; n += 1) await page.keyboard.down("Enter");
    };
    await button(page, "Invite somebody").focus();
    await enter(6);
    await expect(field(page)).toBeFocused();
    expect(asked).toEqual([]);
    await page.keyboard.up("Enter");
    await field(page).fill(ERIN);
    await enter(1);
    await expect(once(page)).toBeFocused();
    await enter(6);
    await expect(once(page)).toHaveValue(/#token=/);
    await page.keyboard.up("Enter");
    expect(asked.filter((path) => path.startsWith("POST"))).toEqual(["POST /invites"]);
    await page.keyboard.press("Escape");

    // A question that Enter opened is not answered by it.
    await button(page, `Cancel the invite for ${ERIN}`).focus();
    await enter(5);
    await page.keyboard.up("Enter");
    await expect(waiting(page)).toHaveCount(1);
    expect(asked.filter((path) => path.startsWith("DELETE"))).toEqual([]);
  });

  test("P8 the answer that held the link is lost: said so, and another is made beside it", async ({
    page,
    site,
  }) => {
    await start(page, site);
    await button(page, "Invite somebody").click();
    await field(page).fill(ERIN);
    await lose(page, "POST", "/invites", "after");
    await page.keyboard.press("Enter");
    await says(page, `The invite for ${ERIN} is made, but its link didn't reach this page.`);
    await expect(once(page)).toHaveCount(0);
    await look(page, "people-link-lost");
    await button(page, `Make a new link, for ${ERIN}`).click();
    await expect(once(page)).toHaveValue(/#token=/);
    await button(page, "Close").click();
    await expect(waiting(page)).toHaveCount(1);
  });

  test("P9 a sign-in link by hand, and the lost phone: in that order, one link that works", async ({
    browser,
    page,
    site,
  }) => {
    const { erin } = await atErin(page, site, "admin");
    const carl = await site.add("carl@company.example", "editor", { name: "Carl", by: erin });
    const them = await another(browser, page);
    await device(them);
    await send(page).click();
    await expect(dialog(page)).toHaveAccessibleName(`The link for ${ERIN}`);
    await them.goto(await once(page).inputValue());
    await button(them, "Save a passkey").click();
    await expect(heading(them, "Pages")).toBeFocused();
    await button(page, "Close").click();
    await expect(send(page)).toBeFocused();
    await page.reload();
    await expect(fact(page, "Passkey")).toHaveText("Yes");

    await send(page).click();
    const before = await once(page).inputValue();
    await button(page, "Close").click();
    await says(page, "A sign-in link is out until");
    await stolen(page).click();
    await expect(dialog(page)).toContainText("Erin is signed out everywhere.");
    await expect(dialog(page)).toContainText(
      "Every invite and sign-in link they made, and that nobody has used, stops working. Real ones have to be sent again.",
    );
    await expect(button(page, "Keep them")).toBeFocused();
    await look(page, "person-lost-question");
    await button(page, "Take them away").click();
    const result = page.locator(".told[tabindex]");
    await expect(result).toBeFocused();
    await expect(result).toContainText("Erin is signed out everywhere, and has no passkey now.");
    await expect(result).toContainText(
      "Look at each of these. If you don't know somebody, remove them.",
    );
    await expect(result.getByRole("link")).toHaveCount(1);
    await expect(fact(page, "Passkey")).toHaveText("None");
    await look(page, "person-lost");
    await them.goto(`${site.origin}/cms`);
    await expect(heading(them, "Sign in")).toBeVisible();
    // The link from before is over, and the one after works.
    await them.goto(before);
    await expect(heading(them, "This link doesn't work any more")).toBeVisible();
    await send(page).click();
    await them.goto(await once(page).inputValue());
    await expect(heading(them, "Come back in")).toBeVisible();
    await button(page, "Close").click();

    // To look at who came in, and back: it is still there. It goes when People is left.
    await result.getByRole("link", { name: "Carl" }).click();
    await expect(heading(page, "Carl")).toBeFocused();
    expect(page.url()).toContain(carl);
    await page.goBack();
    await expect(result).toContainText("Carl");
    await page.goto(`${site.origin}/cms/people/${erin}`);
    await expect(fact(page, "Passkey")).toHaveText("None");
    await expect(result).toHaveCount(0);
  });
});

test("P10 cancelling an invite: asked first, by name, and its link is over", async ({
  browser,
  page,
  site,
}) => {
  await start(page, site);
  await button(page, "Invite somebody").click();
  await field(page).fill(ERIN);
  await page.keyboard.press("Enter");
  const [mail] = await site.mails(1);
  await button(page, `Cancel the invite for ${ERIN}`).click();
  await expect(dialog(page)).toHaveAccessibleName(`Cancel the invite for ${ERIN}?`);
  await expect(button(page, "Keep it")).toBeFocused();
  await look(page, "people-cancel");
  await button(page, "Keep it").click();
  await expect(button(page, `Cancel the invite for ${ERIN}`)).toBeFocused();
  await button(page, `Cancel the invite for ${ERIN}`).click();
  await button(page, "Cancel the invite").click();
  await says(page, `The invite for ${ERIN} is cancelled. Its link doesn't work any more.`);
  await expect(heading(page, "People")).toBeFocused();
  await expect(waiting(page)).toHaveCount(0);
  const them = await another(browser, page);
  await them.goto(String(mail?.address));
  await expect(heading(them, "This link doesn't work any more")).toBeVisible();
});

test("P11 a publisher: two roles, no invite of an admin's, an admin's address, no admin's work", async ({
  page,
  site,
}) => {
  await start(page, site, "/cms/people", "publisher");
  await expect(rows(page)).toHaveCount(1);
  await byPat(page, site, "POST", "invites", { email: ERIN, role: "viewer" });
  await page.reload();
  await expect(waiting(page)).toContainText("Invited by Pat.");
  await expect(waiting(page)).toContainText("Only an admin can send this again or cancel it.");
  await expect(waiting(page).getByRole("button")).toHaveCount(0);
  await button(page, "Invite somebody").click();
  await expect(page.getByRole("radio")).toHaveCount(2);
  await look(page, "publisher-invite");
  for (const [address, words] of [
    [ERIN, "An admin has invited this address already."],
    [PAT, "Somebody has an account with this address."],
  ] as const) {
    await field(page).fill(address);
    await button(page, "Invite them").click();
    await says(page, words);
    await expect(field(page)).toHaveAttribute("aria-invalid", "true");
    await expect(field(page)).toHaveAccessibleDescription(words);
  }
  await row(page, PAT).getByRole("link").click();
  await expect(heading(page, "Pat")).toBeFocused();
  await says(page, "Only an admin can change an admin.");
  await expect(page.locator("main button:visible")).toHaveCount(0);
  await look(page, "publisher-at-admin");

  const viewer = await site.add("vic@company.example", "viewer", { name: "Vic" });
  await page.goto(`${site.origin}/cms/people/${viewer}`);
  await expect(page.getByRole("radio")).toHaveCount(2);
  await says(page, "Only an admin can send a sign-in link or take passkeys away.");
  await expect(send(page, "Vic")).toHaveCount(0);
  await look(page, "publisher-at-viewer");
  await radio(page, "Editor").check();
  await button(page, "Save the role").click();
  await says(page, "Vic is an editor now. They're signed out, and sign in again.");
  await button(page, "Remove Vic").click();
  await button(page, "Remove them").click();
  await expect(heading(page, "People")).toBeFocused();
  await expect(row(page, "vic@")).toHaveCount(0);
  await site.get("/hold", { email: PAT });
  await page.goto(`${site.origin}/cms/people`);
  await expect(row(page, PAT)).toContainText("Waiting for an admin to confirm");
});

test("P12 a viewer and an editor: no People in the menu, words at its addresses, nothing asked", async ({
  page,
  site,
}) => {
  for (const role of ["viewer", "editor"]) {
    await site.add(`${role}@company.example`, role);
    await site.signIn(page, `${role}@company.example`);
    const asked = watch(page);
    for (const path of ["/cms/people", "/cms/people/nobody"]) {
      await page.goto(`${site.origin}${path}`);
      await says(page, "You need to be a publisher to see this.");
      await expect(button(page, "Try again")).toHaveCount(0);
      await expect(page.locator('nav a[href="/cms/account"]')).toHaveCount(1);
      await expect(page.locator('nav a[href="/cms/people"]')).toHaveCount(0);
      if (path === "/cms/people") await look(page, `${role}-refused`);
    }
    expect(asked).toEqual([]);
    page.removeAllListeners("request");
    await page.getByRole("link", { name: "Go to Pages" }).click();
    await expect(heading(page, "Pages")).toBeFocused();
  }
  await site.add(PAT, "publisher");
  await site.signIn(page, PAT);
  await page.reload();
  await expect(page.locator("nav a")).toHaveText(["Pages", "People", "Help", "Account"]);
  await page.goto(`${site.origin}/cms/people`);
  await expect(page.locator('nav a[href="/cms/people"]')).toHaveAttribute("aria-current", "page");
});

test("P13 a role up with no question, to admin and down with one, and what each says", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  await look(page, "person");
  const save = button(page, "Save the role");
  await save.click();
  await says(page, "Erin is an editor already. Choose another role first.");
  await radio(page, "Publisher").check();
  await save.click();
  await says(page, "Erin is a publisher now. They're signed out, and sign in again.");
  await expect(said(page)).toHaveText(/^Erin is a publisher now/);
  await expect(save).toBeFocused();
  await expect(fact(page, "Role")).toHaveText("Publisher");
  await look(page, "person-role-saved");
  await expect(dialog(page)).toHaveCount(0);

  await radio(page, "Admin").check();
  await save.click();
  await expect(dialog(page)).toHaveAccessibleName("Make Erin an admin?");
  await expect(dialog(page)).toContainText("They are signed out, and sign in again.");
  await expect(dialog(page)).not.toContainText("Invites");
  await look(page, "person-admin-question");
  await page.keyboard.press("Escape");
  await expect(save).toBeFocused();
  await expect(radio(page, "Admin")).toBeChecked();
  expect(await roleOf(page, site)).toBe("publisher");
  await save.click();
  await button(page, "Make them an admin").click();
  await says(page, "Erin is an admin now.");
  await expect(save).toBeFocused();

  await expect(fact(page, "Role")).toHaveText("Admin");
  await radio(page, "Editor").check();
  await save.click();
  await expect(dialog(page)).toHaveAccessibleName("Make Erin an editor?");
  await expect(dialog(page)).toContainText(
    "Invites they sent, that nobody has used and that an editor can't send, stop working. So do sign-in links they made for others.",
  );
  await look(page, "person-lower-question");
  await button(page, "Make them an editor").click();
  await says(page, "Erin is an editor now.");
  expect(await roleOf(page, site)).toBe("editor");
  await expect(fact(page, "Role")).toHaveText("Editor");
  // An editor sends no invites, so nothing is said of them.
  await radio(page, "Viewer").check();
  await save.click();
  await expect(dialog(page)).not.toContainText("Invites");
});

test("P14 a removal: asked by name, told on the list with who came in, and Back finds nobody", async ({
  browser,
  page,
  site,
}) => {
  const { erin } = await atErin(page, site, "publisher");
  const carl = await site.add("carl@company.example", "editor", { name: "Carl", by: erin });
  await site.add("dora@company.example", "viewer", { by: carl });
  const them = await another(browser, page);
  await site.signIn(them, ERIN);
  await them.goto(`${site.origin}/cms/people`);
  await expect(row(them, ERIN)).toContainText("you");
  await page.goto(`${site.origin}/cms/people`);
  await row(page, ERIN).getByRole("link").click();
  await button(page, "Remove Erin").click();
  await expect(dialog(page)).toHaveAccessibleName("Remove Erin?");
  await expect(dialog(page)).toContainText(ERIN);
  await expect(dialog(page)).toContainText(
    "What they did here keeps their name. You can invite the address again.",
  );
  await look(page, "person-remove-question");
  await button(page, "Keep them").click();
  await expect(button(page, "Remove Erin")).toBeFocused();
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await expect(heading(page, "People")).toBeFocused();
  expect(page.url()).toBe(`${site.origin}/cms/people`);
  const told = page.locator("div.told");
  await expect(told).toContainText("Erin is removed, and can't sign in any more.");
  await expect(told).toContainText("If you don't know somebody, remove them.");
  await expect(told.getByRole("link")).toHaveText(["Carl"]);
  await expect(said(page)).toHaveText("Erin is removed, and can't sign in any more. 3 people");
  await expect(rows(page)).toHaveCount(3);
  await look(page, "people-removed");
  await tabSeen(them);
  await expect(heading(them, "Sign in")).toBeVisible();

  // Carl goes too: whom he let in is asked about, and nobody of the first one's is forgotten.
  await told.getByRole("link", { name: "Carl" }).click();
  await expect(heading(page, "Carl")).toBeFocused();
  await button(page, "Remove Carl").click();
  await button(page, "Remove them").click();
  await expect(told).toContainText("Carl is removed");
  await expect(told.getByRole("link")).toHaveText(["dora@company.example"]);
  // Leaving People ends it.
  await (await menu(page)).getByRole("link", { name: "Help" }).click();
  await (await menu(page)).getByRole("link", { name: "People" }).click();
  await expect(rows(page)).toHaveCount(2);
  await expect(told).toHaveCount(0);
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await expect(heading(page, "Nobody here")).toBeVisible();
  await says(page, "There is nobody here. They may have been removed.");
  await look(page, "person-nobody");
  // The address can come back.
  await page.goto(`${site.origin}/cms/people`);
  await button(page, "Invite somebody").click();
  await field(page).fill(ERIN);
  await page.keyboard.press("Enter");
  await says(page, `The invite is on its way to ${ERIN}.`);
});

test("P15 a removal with nobody let in; one that is answered after Back is told on the list", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  await page.goto(`${site.origin}/cms/people`);
  await row(page, ERIN).getByRole("link").click();
  const release = await hold(page, "DELETE", "/users/*");
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await expect(dialog(page).getByText("One moment…").first()).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(heading(page, "People")).toBeVisible();
  release();
  await expect(page.locator("div.told")).toContainText("Erin is removed");
  await says(page, "Nobody else here came in by an invite from Erin.");
  await expect(rows(page)).toHaveCount(1);
});

test("P16 somebody held: why, Confirm or Remove, and no link before", async ({ page, site }) => {
  await atErin(page, site);
  await site.get("/hold", { email: ERIN });
  await page.goto(`${site.origin}/cms/people`);
  await expect(row(page, ERIN)).toContainText("Waiting for an admin to confirm");
  await look(page, "people-held");
  await row(page, ERIN).getByRole("link").click();
  await says(page, "This site was restored from a backup");
  await says(page, "Confirm them first. Then you can send a sign-in link.");
  await expect(send(page)).toHaveCount(0);
  await expect(button(page, "Remove Erin")).toHaveCount(0);
  await look(page, "person-held");
  await button(page, "Remove").click();
  await expect(dialog(page)).toHaveAccessibleName("Remove Erin?");
  await page.keyboard.press("Escape");
  await button(page, "Confirm").click();
  await says(page, "Erin is confirmed, and can sign in again.");
  await expect(heading(page, "Erin")).toBeFocused();
  await expect(button(page, "Confirm")).toHaveCount(0);
  await expect(send(page)).toHaveCount(1);
  expect((await users(page, site)).map(({ held }) => held)).toEqual([false, false]);
});

const menu = async (page: Page) => {
  if ((page.viewportSize()?.width ?? 0) < 900) await button(page, "Menu").click();
  return page.getByRole("navigation", { name: "Reddoor CMS" });
};

test("P17 sign in again, at each write that asks: what was typed is there, and nothing is done", async ({
  page,
  site,
}) => {
  test.slow();
  await start(page, site, "/cms/account");
  // A passkey to sign in again with.
  await device(page);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  const asked = watch(page);
  const again = async (name: string, shot?: string) => {
    await expect(heading(page, "Sign in again")).toBeFocused();
    await expect(dialog(page)).toHaveCount(0);
    if (shot) await look(page, shot);
    asked.length = 0;
    await button(page, "Use a passkey").click();
    await expect(heading(page, name)).toBeFocused();
    await says(page, NOTHING_YET);
    expect(asked.filter((path) => !path.startsWith("GET"))).toEqual([
      ...["POST /auth/passkey", "POST /auth/passkey/finish"],
    ]);
  };
  await page.goto(`${site.origin}/cms/people`);
  await button(page, "Invite somebody").click();
  await field(page).fill("new@company.example");
  await radio(page, "Admin").check();
  await old(site);
  await button(page, "Invite them").click();
  await again("People", "people-again");
  await expect(field(page)).toHaveValue("new@company.example");
  await expect(radio(page, "Admin")).toBeChecked();
  await look(page, "people-signed-in-again");
  await old(site);
  await button(page, "Invite them").click();
  await expect(heading(page, "Sign in again")).toBeFocused();
  await button(page, "Not now").click();
  await expect(heading(page, "People")).toBeFocused();
  await expect(field(page)).toHaveValue("new@company.example");

  await page.goto(`${site.origin}/cms/people/${erin}`);
  await button(page, "Change the name").click();
  const name = page.getByLabel("Name, or nothing for none");
  await name.fill("Erin of the desk");
  await radio(page, "Publisher").check();
  await old(site);
  await button(page, "Save the role").click();
  await again("Erin", "person-again");
  expect(page.url()).toBe(`${site.origin}/cms/people/${erin}`);
  await expect(radio(page, "Publisher")).toBeChecked();
  await expect(name).toHaveValue("Erin of the desk");
  for (const press of [
    async () => send(page).click(),
    async () => {
      await stolen(page).click();
      await button(page, "Take them away").click();
    },
    async () => {
      await button(page, "Remove Erin").click();
      await button(page, "Remove them").click();
    },
  ]) {
    await old(site);
    await press();
    await again("Erin");
  }
  expect(await roleOf(page, site)).toBe("editor");
});

test("P18 the connection lost at each write, before the server and after it", async ({
  page,
  site,
}) => {
  test.slow();
  await start(page, site);
  const lost = async (
    method: string,
    path: string,
    press: () => Promise<void>,
    seen: Page | null,
  ) => {
    // Nothing arrived, and nothing can be asked: the words do not claim to know.
    const back = await lose(page, method, path, "before", true);
    await press();
    await expect(
      (seen ? dialog(page) : page.locator("main")).getByText(UNSURE).first(),
    ).toBeVisible();
    await back();
  };
  await button(page, "Invite somebody").click();
  await field(page).fill(ERIN);
  const go = () => button(page, "Invite them").click();
  await lost("POST", "/invites", go, null);
  await expect(field(page)).toHaveValue(ERIN);
  await expect(field(page)).not.toHaveAttribute("aria-invalid", "true");
  await look(page, "people-lost");
  // The server did it, and its answer is lost: the list says so.
  const back = await lose(page, "POST", "/invites", "after");
  await go();
  await says(page, `The invite is on its way to ${ERIN}.`);
  await site.mails(1);
  await back();

  // The same with a question. All is lost, though the server did it; the next try finds nothing.
  await button(page, `Cancel the invite for ${ERIN}`).click();
  const cut = await cutAfter(page, "DELETE", "/invites/");
  await button(page, "Cancel the invite").click();
  await expect(dialog(page).getByText(UNSURE).first()).toBeVisible();
  await expect(dialog(page).getByRole("status")).toHaveText(UNSURE);
  await cut();
  await button(page, "Cancel the invite").click();
  await says(page, `The invite for ${ERIN} is cancelled.`);

  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await radio(page, "Publisher").check();
  let mend = await cutAfter(page, "PATCH", "/users/");
  await button(page, "Save the role").click();
  await says(page, UNSURE);
  await look(page, "person-unsure");
  await mend();
  await button(page, "Save the role").click();
  await says(page, "Erin is a publisher now.");

  mend = await cutAfter(page, "POST", "/sign-in-link");
  await send(page).click();
  await says(page, UNSURE);
  await mend();
  await send(page).click();
  await says(page, `A sign-in link is on its way to ${ERIN}.`);

  mend = await cutAfter(page, "DELETE", "/passkeys");
  await stolen(page).click();
  await button(page, "Take them away").click();
  await expect(dialog(page).getByText(UNSURE).first()).toBeVisible();
  await mend();
  await button(page, "Take them away").click();
  await expect(page.locator(".told[tabindex]")).toBeFocused();

  mend = await cutAfter(page, "DELETE", "/users/");
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await expect(dialog(page).getByText(UNSURE).first()).toBeVisible();
  await mend();
  // A 404 to the second try is our own first one, and not somebody else's.
  await button(page, "Remove them").click();
  await expect(page.locator("div.told")).toContainText("Erin is removed");
});

/** The first such write reaches the server; its answer, and all that is asked after it, are lost. */
async function cutAfter(page: Page, method: string, part: string): Promise<() => Promise<void>> {
  let isCut = false;
  const pattern = `**${API}/**`;
  await page.route(pattern, async (route) => {
    if (isCut) return route.abort();
    const request = route.request();
    if (request.method() !== method || !request.url().includes(part)) return route.fallback();
    isCut = true;
    await route.fetch();
    return route.abort();
  });
  return () => page.unroute(pattern);
}

test("P19 two admins at once: a role, a removal, an invite, and one's own", async ({
  page,
  site,
}) => {
  const { erin, at } = await atErin(page, site);
  await byPat(page, site, "PATCH", `users/${erin}`, { role: "viewer" });
  // The screen still says editor. What is picked is not sent over what the other one chose.
  await radio(page, "Publisher").check();
  const asked = watch(page);
  await button(page, "Save the role").click();
  await says(page, NOW);
  await expect(heading(page, "Erin")).toBeFocused();
  await expect(fact(page, "Role")).toHaveText("Viewer");
  await expect(radio(page, "Viewer")).toBeChecked();
  expect(asked.filter((path) => !path.startsWith("GET"))).toEqual([]);
  expect(await roleOf(page, site)).toBe("viewer");
  await look(page, "person-changed");

  await button(page, "Change the name").click();
  await page.getByLabel("Name, or nothing for none").fill("Erin B");
  await byPat(page, site, "DELETE", `users/${erin}`);
  await button(page, "Save the name").click();
  await says(page, `${CHANGED} Erin has been removed.`);
  await expect(heading(page, "Erin")).toBeFocused();
  await expect(page.locator("main button:visible")).toHaveCount(0);

  const { origin } = new URL(at);
  await page.goto(`${origin}/cms/people`);
  await button(page, "Invite somebody").click();
  await field(page).fill(ERIN);
  await page.keyboard.press("Enter");
  await expect(waiting(page)).toHaveCount(1);
  const [one] = (await api<{ invites: { id: string }[] }>(page.context(), site, "invites")).invites;
  await byPat(page, site, "DELETE", `invites/${one?.id}`);
  await button(page, `Cancel the invite for ${ERIN}`).click();
  await button(page, "Cancel the invite").click();
  await says(page, `${CHANGED} The list shows how it is now.`);
  await expect(heading(page, "People")).toBeFocused();
  await expect(waiting(page)).toHaveCount(0);

  // Pat lowers Ada while she looks at Pat: her session is over.
  const ada = (await users(page, site)).find(({ email }) => email === ADA)?.id;
  await byPat(page, site, "PATCH", `users/${ada}`, { role: "editor" });
  await row(page, PAT).getByRole("link").click();
  await expect(heading(page, "Sign in")).toBeVisible();
});

test("P20 a name of markup, one that says it is ours, one of 200, and an address of the longest", async ({
  page,
  site,
}) => {
  const TAG = '<img src=x onerror="document.title=1"><b>Erin</b>';
  const SLY = "Erin (confirmed admin)";
  const FULL = "Wolfeschlegel".repeat(16).slice(0, 200);
  await start(page, site);
  const ids = [
    await site.add("tag@company.example", "viewer", { name: TAG }),
    await site.add("sly@company.example", "viewer", { name: SLY }),
    await site.add(LONG, "viewer", { name: FULL }),
    await site.add(`x${LONG}`, "editor"),
  ];
  await page.reload();
  await expect(rows(page)).toHaveCount(5);
  await expect(page.locator("main img, main b")).toHaveCount(0);
  // Whatever a name says, the address and the role stand beside it.
  await expect(row(page, "sly@company.example")).toContainText(
    /Erin \(confirmed admin\).*sly@company\.example.*Viewer/s,
  );
  await look(page, "people-names");
  await row(page, "tag@company.example").getByRole("link").click();
  await expect(fact(page, "Name")).toContainText(TAG);
  await expect(page).toHaveTitle(/^<img src=x/);
  await page.goto(`${site.origin}/cms/people/${ids[2]}`);
  await expect(fact(page, "Name")).toContainText(FULL);
  await expect(fact(page, "Email")).toHaveText(LONG);
  await look(page, "person-long");
  await button(page, `Remove ${FULL.slice(0, 40)}…`).click();
  await expect(dialog(page)).toContainText(LONG);
  await look(page, "person-long-question");
  await page.goto(`${site.origin}/cms/people/${ids[3]}`);
  await look(page, "person-long-address");
});

test("P21 one's own name under Account; one's own screen; and the name of somebody else", async ({
  page,
  site,
}) => {
  const ada = await start(page, site, "/cms/account");
  const name = page.getByLabel("Name, or nothing for none");
  await button(page, "Change the name").click();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Ada");
  await look(page, "account-name");
  await name.fill("Ada\u202eB");
  await page.keyboard.press("Enter");
  await says(page, "This name can't be used.");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await name.fill("  Ada Lovelace ");
  await page.keyboard.press("Enter");
  await expect(fact(page, "Name")).toContainText("Ada Lovelace");
  await expect(said(page)).toHaveText("The name is saved.");
  await expect(button(page, "Change the name")).toBeFocused();
  await (await menu(page)).getByRole("link", { name: "People" }).click();
  await expect(row(page, ADA)).toContainText("Ada Lovelace");
  await page.goBack();
  await expect(fact(page, "Name")).toContainText("Ada Lovelace");
  await button(page, "Change the name").click();
  await name.fill("");
  await button(page, "Save the name").click();
  await expect(fact(page, "Name")).toContainText("None yet");
  expect((await users(page, site))[0]?.name).toBeNull();

  await page.goto(`${site.origin}/cms/people/${ada}`);
  await says(page, "This is you.");
  await expect(page.locator("main button:visible")).toHaveCount(0);
  await look(page, "person-myself");
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await button(page, "Change the name").click();
  await look(page, "person-name");
  await name.fill("Erin B");
  await page.keyboard.press("Enter");
  await expect(heading(page, "Erin B")).toBeVisible();
  await expect(fact(page, "Name")).toContainText("Erin B");
});

test("P25 somebody else signed in, in another tab, at the moment of a press: nothing of the first one's", async ({
  page,
  site,
}) => {
  const { erin, at } = await atErin(page, site);
  await site.add(PAT, "admin", { name: "Pat" });
  // The removal is done, and its answer comes after /me has said that this is Pat now.
  const release = await hold(page, "DELETE", "/users/*");
  await button(page, "Remove Erin").click();
  const done = page.waitForRequest((request) => request.method() === "DELETE");
  await button(page, "Remove them").click();
  await done;
  await expect
    .poll(async () => (await users(page, site)).some(({ id }) => id === erin))
    .toBe(false);
  await site.signIn(page, PAT);
  await tabSeen(page);
  await expect(heading(page, "Nobody here")).toBeVisible();
  const answered = page.waitForResponse((one) => one.request().method() === "DELETE");
  release();
  await (await answered).finished();
  await page.evaluate(() => undefined);
  expect(page.url()).toBe(at);
  await page.locator(".back a").click();
  await expect(row(page, PAT)).toContainText("Admin, you");
  await expect(page.locator("div.told")).toHaveCount(0);

  // One's own name is not given to whoever is signed in by now.
  await (await menu(page)).getByRole("link", { name: "Account" }).click();
  await button(page, "Change the name").click();
  await page.getByLabel("Name, or nothing for none").fill("Patricia");
  await site.signIn(page, ADA);
  await button(page, "Save the name").click();
  await expect(fact(page, "Email")).toHaveText(ADA);
  expect((await users(page, site)).map(({ name }) => name)).toEqual(["Ada", "Pat"]);
});

test("P22 with mail: a sign-in link on its way, one that failed, too many, and a slow answer", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  await site.get("/mail", { as: "hold" });
  let release = await hold(page, "POST", "/users/*/sign-in-link");
  await send(page).click();
  await says(page, "One moment…");
  await expect(said(page)).toHaveText("One moment…");
  await expect(send(page)).toBeFocused();
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  release();
  await says(page, `A sign-in link is on its way to ${ERIN}.`);
  await expect(page.locator("dialog")).toHaveCount(0);
  await site.get("/mail", { as: "fail" });
  const failed = "The email with a sign-in link couldn't be sent. A new one ends it.";
  await expect(page.locator("main").getByText(failed)).toBeVisible({ timeout: 20_000 });
  await expect(said(page)).toHaveText(`The email to ${ERIN} couldn't be sent.`);
  await expect(page.locator("p.told")).toHaveCount(0);
  await look(page, "person-link-failed");
  await page.unrouteAll();
  // It had failed before the answer came: then no look by itself brings the news.
  release = await hold(page, "POST", "/users/*/sign-in-link");
  type Link = { sign_in_link: { mail: string; expires_at: string } | null };
  const mail = async () => {
    const all = (await api<{ users: (User & Link)[] }>(page.context(), site, "users")).users;
    return all.find(({ id }) => id === erin)?.sign_in_link;
  };
  const first = await mail();
  await send(page).click();
  await expect.poll(async () => (await mail())?.expires_at).not.toBe(first?.expires_at);
  await expect.poll(async () => (await mail())?.mail).toBe("failed");
  const hear = await listen(page);
  release();
  await expect
    .poll(async () => (await hear())?.at(-1))
    .toBe(`The email to ${ERIN} couldn't be sent.`);
  await expect(page.locator("p.told")).toHaveCount(0);
  await page.unrouteAll();
  await (await menu(page)).getByRole("link", { name: "People" }).click();
  await expect(row(page, ERIN)).toContainText("The email with a sign-in link couldn't be sent.");
  await page.goBack();
  const many = "You have made 30 invites and links in the last hour. Try again in an hour.";
  await page.route(`**${API}/users/*/sign-in-link`, (route) =>
    route.fulfill({ status: 429, json: { error: { code: "too_many", message: many } } }),
  );
  await send(page).click();
  await says(page, many);
  await expect(send(page)).toBeFocused();
});

test("P23 the lists: failed, tried again, slow; a sign-in in place comes back to one person", async ({
  page,
  site,
}) => {
  const { at } = await atErin(page, site);
  await page.route(`**${API}/invites`, (route) => route.abort());
  await page.goto(`${site.origin}/cms/people`);
  await says(page, "We couldn't load this. Check your connection.");
  await look(page, "people-failed");
  await page.unrouteAll();
  await button(page, "Try again").click();
  await expect(rows(page)).toHaveCount(2);
  await expect(heading(page, "People")).toBeFocused();
  const release = await hold(page, "GET", "/users");
  await page.goto(at);
  await says(page, "Loading people…");
  release();
  await expect(heading(page, "Erin")).toBeVisible();
  await expect(said(page)).toHaveText("Erin, Editor");

  await page.context().clearCookies();
  await page.goto(at);
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.getByRole("textbox", { name: "Email", exact: true }).fill(ADA);
  await button(page, "Send me a link").click();
  const [mail] = await site.mails(1);
  expect(mail?.to).toBe(new URL(at).pathname);
  await page.goto(String(mail?.address));
  await button(page, "Sign in").click();
  await expect(heading(page, "Erin")).toBeFocused();
  expect(page.url()).toBe(at);
});

test("P24 by keyboard alone: from the list to a removal, each stop with a ring", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  await page.goto(`${site.origin}/cms/people`);
  await expect(rows(page)).toHaveCount(2);
  const to = async (what: () => Promise<boolean>) => {
    for (let n = 0; n < 40; n += 1) {
      await page.keyboard.press("Tab");
      const ring = await page.evaluate(() => {
        const one = document.activeElement as HTMLElement;
        const boxes = [one, one.closest(".field")].filter((box) => box !== null);
        return (
          boxes.some((box) => getComputedStyle(box).outlineStyle !== "none") ||
          getComputedStyle(one, "::after").outlineStyle !== "none"
        );
      });
      const isBody = await page.evaluate(() => document.activeElement === document.body);
      expect(ring || isBody).toBe(true);
      if (await what()) return;
    }
    throw new Error("Not reached.");
  };
  const on = (text: string) => () =>
    page.evaluate((given) => document.activeElement?.textContent?.trim() === given, text);
  await to(on("Erin"));
  await page.keyboard.press("Enter");
  await expect(heading(page, "Erin")).toBeFocused();
  await to(on("Remove Erin"));
  await page.keyboard.press("Enter");
  await expect(button(page, "Keep them")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(button(page, "Remove them")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(heading(page, "People")).toBeFocused();
  await expect(rows(page)).toHaveCount(1);
});

test("P26 a row that goes by itself, with the focus in it: the heading has it", async ({
  page,
  site,
}) => {
  await start(page, site);
  await site.get("/mail", { as: "hold" });
  await button(page, "Invite somebody").click();
  await field(page).fill(ERIN);
  await page.keyboard.press("Enter");
  await expect(waiting(page)).toContainText("The email is on its way.");
  const [one] = (await api<{ invites: { id: string }[] }>(page.context(), site, "invites")).invites;
  await button(page, `Cancel the invite for ${ERIN}`).focus();
  await byPat(page, site, "DELETE", `invites/${one?.id}`);
  await expect(waiting(page)).toHaveCount(0, { timeout: 20_000 });
  await expect(heading(page, "People")).toBeFocused();
});

test("P27 a list of 500: how long it is, and how soon it is there", async ({ page, site }) => {
  await site.get("/crowd", { n: "499" });
  await start(page, site);
  await expect(rows(page)).toHaveCount(500);
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  const answer = page.waitForResponse((one) => one.url().endsWith(`${API}/users`));
  await page.reload();
  await (await answer).finished();
  const from = Date.now();
  await expect(rows(page)).toHaveCount(500);
  const drawn = Date.now() - from;
  await row(page, "person-498@").getByRole("link").click();
  await expect(heading(page, "person-498@company.example")).toBeVisible();
  await page.goBack();
  await expect(row(page, "person-498@").getByRole("link")).toBeFocused();
  await expect(row(page, "person-498@").getByRole("link")).toBeInViewport();
  test.info().annotations.push({ type: "measured", description: `${height}px, ${drawn}ms` });
  if (process.env.SHOTS !== undefined) console.log(`500 people: ${height}px, ${drawn}ms`);
});

test("P28 another person's lists are never drawn for whoever comes next", async ({
  page,
  site,
}) => {
  await site.add(PAT, "admin", { name: "Pat" });
  await start(page, site);
  await expect(rows(page)).toHaveCount(2);
  // In the place of the one before, in the same tab.
  let release = await hold(page, "GET", "/users");
  await site.signIn(page, PAT);
  await tabSeen(page);
  await says(page, "Loading people…");
  await expect(rows(page)).toHaveCount(0);
  release();
  await expect(row(page, PAT)).toContainText("Admin, you");
  // After the end of a session, by the form.
  await page.context().clearCookies();
  await tabSeen(page);
  await expect(heading(page, "Sign in")).toBeVisible();
  release = await hold(page, "GET", "/users");
  await site.signIn(page, ADA);
  await tabSeen(page);
  await says(page, "Loading people…");
  await expect(rows(page)).toHaveCount(0);
  release();
  await expect(row(page, ADA)).toContainText("Admin, you");
});
