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
// Every row: no page error is thrown on the screen it uses (fix 3, item 11). One hook for the file.
let thrown: string[] = [];
test.beforeEach(({ page }) => {
  thrown = [];
  page.on("pageerror", (error) => thrown.push(String(error).slice(0, 300)));
});
test.afterEach(() => {
  expect(thrown, "page errors").toEqual([]);
});
const UNSURE = "We don't know if that went through. Check your connection, then try again.";
const NOTHING_YET = "You're signed in. Nothing is done yet:";

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** Words that can be seen, once, letter for letter; they may be a part of a paragraph. */
const says = (page: Page, text: string) => {
  // What a dialog says aloud is not among them.
  const words = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "\\s+"));
  const seen = page.locator("main").getByText(words).and(page.locator(":not(.said)"));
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
      await expect(waiting(page)).toContainText("Its link was shown once, to whoever made it.");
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
    await expect(dialog(page)).toContainText(
      "Erin is signed out everywhere, on their other devices too.",
    );
    await expect(dialog(page)).toContainText(
      "Every invite and sign-in link they made, and that nobody has used, stops working. If somebody is still waiting for one, send it again.",
    );
    await expect(button(page, "Leave it")).toBeFocused();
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
    "Invites they sent that nobody has used stop working. So do sign-in links they made for others.",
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
  await expect(told).toContainText("Erin was removed.");
  await expect(told).toContainText("If you don't know somebody, remove them.");
  await expect(told.getByRole("link")).toHaveText(["Carl"]);
  await expect(said(page)).toHaveText("Erin was removed. 3 people");
  await expect(rows(page)).toHaveCount(3);
  await look(page, "people-removed");
  await tabSeen(them);
  await expect(heading(them, "Sign in")).toBeVisible();

  // Carl goes too: whom he let in is asked about, and nobody of the first one's is forgotten.
  await told.getByRole("link", { name: "Carl" }).click();
  await expect(heading(page, "Carl")).toBeFocused();
  await button(page, "Remove Carl").click();
  await button(page, "Remove them").click();
  await expect(told).toContainText("Carl was removed");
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
  await expect(page.locator("div.told")).toContainText("Erin was removed");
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
  // What was pressed is drawn anew: the button that opened it has the focus, and says what is not done.
  const again = async (focus: string, shot?: string, words = NOTHING_YET) => {
    await expect(heading(page, "Sign in again")).toBeFocused();
    await expect(dialog(page)).toHaveCount(0);
    if (shot) await look(page, shot);
    asked.length = 0;
    await button(page, "Use a passkey").click();
    await expect(button(page, focus)).toBeFocused();
    await says(page, words);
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
  await again("Invite them", "people-again");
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
  const name = page.getByLabel("Name (you can leave this empty)");
  await name.fill("Erin of the desk");
  await radio(page, "Publisher").check();
  await old(site);
  await button(page, "Save the role").click();
  await again(
    "Save the role",
    "person-again",
    `You're signed in. Nothing is done yet: what you chose is still here, so press "Save the role" again.`,
  );
  expect(page.url()).toBe(`${site.origin}/cms/people/${erin}`);
  await expect(radio(page, "Publisher")).toBeChecked();
  await expect(name).toHaveValue("Erin of the desk");
  for (const [press, focus, words] of [
    [async () => send(page).click(), "Send Erin a new sign-in link", NOTHING_YET],
    [
      async () => {
        await stolen(page).click();
        await button(page, "Take them away").click();
      },
      "Erin's phone or computer was lost or stolen",
      "You're signed in. Nothing is taken away yet:",
    ],
    [
      async () => {
        await button(page, "Remove Erin").click();
        await button(page, "Remove them").click();
      },
      "Remove Erin",
      "You're signed in. Erin is not removed yet:",
    ],
  ] as const) {
    await old(site);
    await press();
    await again(focus, undefined, words);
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
  await expect(page.locator("div.told")).toContainText("Erin was removed");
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
  await page.getByLabel("Name (you can leave this empty)").fill("Erin B");
  await byPat(page, site, "DELETE", `users/${erin}`);
  await button(page, "Save the name").click();
  await says(page, "Erin was removed.");
  await expect(heading(page, "People")).toBeFocused();
  await expect(row(page, ERIN)).toHaveCount(0);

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
  const name = page.getByLabel("Name (you can leave this empty)");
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
  await page.getByLabel("Name (you can leave this empty)").fill("Patricia");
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

// Kill rows of the tests lens, round 1. Paste at the end of people.spec.ts, whose helpers they use.
const invitesNow = async (page: Page, site: Site) =>
  (await api<{ invites: { id: string; email: string }[] }>(page.context(), site, "invites"))
    .invites;
const inviteErin = async (page: Page, whom = ERIN) => {
  await button(page, "Invite somebody").click();
  await field(page).fill(whom);
  await button(page, "Invite them").click();
};
const refuse = (page: Page, path: string, status: number, code: string, message: string) =>
  page.route(`**${API}${path}`, (route) =>
    route.request().method() === "GET"
      ? route.fallback()
      : route.fulfill({ status, json: { error: { code, message } } }),
  );
const MANY = "You have made 30 invites and links in the last hour. Try again in an hour.";

test("P29 a removal that reaches the server after Back: the list is read again", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  await page.goto(`${site.origin}/cms/people`);
  await row(page, ERIN).getByRole("link").click();
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**${API}/users/*`, async (route) => {
    await held;
    await route.fallback();
  });
  await button(page, "Remove Erin").click();
  const again = page.waitForResponse((one) => one.url().endsWith(`${API}/users`));
  await button(page, "Remove them").click();
  await page.evaluate(() => history.back());
  await (await again).finished();
  await expect(rows(page)).toHaveCount(2);
  release();
  await expect(page.locator("div.told")).toContainText("Erin was removed");
  await expect(rows(page)).toHaveCount(1);
});

test("P30 one look that is lost is not the last", async ({ page, site }) => {
  await start(page, site);
  await site.get("/mail", { as: "hold" });
  await inviteErin(page);
  await expect(waiting(page)).toContainText("The email is on its way.");
  // The first look by itself, and no other.
  let lost = 0;
  await page.route(`**${API}/users`, (route) =>
    route.request().headers()["cms-quiet"] && lost++ === 0 ? route.abort() : route.fallback(),
  );
  await expect.poll(() => lost, { timeout: 10_000 }).toBeGreaterThan(0);
  await site.get("/mail", { as: "fail" });
  await expect(waiting(page)).toContainText("The email couldn't be sent.", { timeout: 15_000 });
});

test("P31 a second invite, after the looks of the first have ended, is looked at too", async ({
  page,
  site,
}) => {
  await page.clock.install();
  await start(page, site);
  await expect(rows(page)).toHaveCount(1);
  await site.get("/mail", { as: "hold" });
  let looks = 0;
  page.on("response", (answer) => {
    if (answer.request().headers()["cms-quiet"] && answer.url().endsWith("/users")) looks += 1;
  });
  await inviteErin(page);
  await expect(waiting(page)).toHaveCount(1);
  for (const [index, wait] of [2_000, 4_000, 8_000, 16_000, 32_000].entries()) {
    await page.clock.runFor(wait + 50);
    await expect.poll(() => looks).toBe(index + 1);
    await page.waitForLoadState("networkidle");
    await page.clock.runFor(20);
  }
  await inviteErin(page, "new@company.example");
  await expect(waiting(page)).toHaveCount(2);
  await page.clock.runFor(2_050);
  await expect.poll(() => looks).toBe(6);
});

test("P32 a look by itself that finds the session over draws the form", async ({ page, site }) => {
  await start(page, site);
  await site.get("/mail", { as: "hold" });
  await inviteErin(page);
  await expect(waiting(page)).toContainText("The email is on its way.");
  await page.context().clearCookies();
  await expect(heading(page, "Sign in")).toBeVisible({ timeout: 10_000 });
});

test("P33 whoever was just removed is not in the list, however slow it is", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  const release = await hold(page, "GET", "/users");
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await expect(heading(page, "People")).toBeFocused();
  await says(page, "Loading people…");
  await expect(row(page, ERIN)).toHaveCount(0);
  release();
  await expect(rows(page)).toHaveCount(1);
});

test("P34 the server's own words for a failure are shown, and the lists are not asked", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  const words = "Something went wrong here. Try again in a minute.";
  await refuse(page, "/users/*", 500, "internal", words);
  await button(page, "Remove Erin").click();
  const asked = watch(page);
  await button(page, "Remove them").click();
  await expect(dialog(page).locator("p.wrong")).toHaveText(words);
  expect(asked.filter((path) => path.startsWith("GET"))).toEqual([]);
});

test("P35 a write whose answer is lost, and the session is over by then: the form", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  await button(page, "Remove Erin").click();
  await lose(page, "DELETE", `/users/${erin}`, "before");
  await page.context().clearCookies();
  await button(page, "Remove them").click();
  await expect(heading(page, "Sign in")).toBeVisible();
});

test("P36 who came by a lost phone's invites is not told again after People was left", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  await stolen(page).click();
  await button(page, "Take them away").click();
  const result = page.locator(".told[tabindex]");
  await expect(result).toBeFocused();
  await (await menu(page)).getByRole("link", { name: "Help" }).click();
  await page.goBack();
  await expect(fact(page, "Passkey")).toHaveText("None");
  await expect(result).toHaveCount(0);
});

test("P37 a sign-in link's mail that is still on its way is not said to be out", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  await site.get("/mail", { as: "hold" });
  await send(page).click();
  await expect(page.locator("#help + div")).toContainText(
    "A sign-in link is on its way. A new one ends it.",
  );
  await page.locator(".back a").click();
  await expect(row(page, ERIN)).toContainText("A sign-in link is on its way.");
});

test("P38 one invite's lost mail hides nothing of the next one's", async ({ page, site }) => {
  await start(page, site);
  await site.get("/mail", { as: "fail" });
  await inviteErin(page);
  await expect(waiting(page)).toContainText("The email couldn't be sent.", { timeout: 10_000 });
  await site.get("/mail", { as: "ok" });
  await inviteErin(page, "new@company.example");
  await expect(waiting(page)).toHaveCount(2);
  await says(page, "The invite is on its way to new@company.example.");
});

test("P39 Send again for somebody who has joined since: somebody else changed this", async ({
  page,
  site,
}) => {
  await start(page, site);
  await site.get("/mail", { as: "fail" });
  await inviteErin(page);
  const again = button(page, `Send again, for ${ERIN}`);
  await expect(again).toBeVisible({ timeout: 10_000 });
  await site.add(ERIN, "editor");
  await again.click();
  await says(page, `${CHANGED} The list shows how it is now.`);
  await expect(row(page, ERIN)).toHaveCount(1);
});

test("P40 an address typed in capitals: its lost mail is not on its way as well", async ({
  page,
  site,
}) => {
  await start(page, site);
  await inviteErin(page, ERIN.toUpperCase());
  // The whole of it, letter for letter: nothing of a link from before, on a first invite.
  await expect(page.locator("p.told")).toHaveText(
    /^The invite is on its way to erin@company\.example\.$/,
  );
  await site.get("/mail", { as: "fail" });
  await inviteErin(page, "NEW@company.example");
  const one = waiting(page).filter({ hasText: "new@company.example" });
  await expect(one).toContainText("The email couldn't be sent.", { timeout: 10_000 });
  await expect(page.locator("p.told")).toHaveCount(0);
});

test("P41 the form is empty for the next one, and says Editor again", async ({ page, site }) => {
  await start(page, site);
  await button(page, "Invite somebody").click();
  await field(page).fill(ERIN);
  await radio(page, "Admin").check();
  await button(page, "Invite them").click();
  await expect(waiting(page)).toHaveCount(1);
  await button(page, "Invite somebody").click();
  await expect(field(page)).toHaveValue("");
  await expect(radio(page, "Editor")).toBeChecked();
});

test("P42 what was said of one press is gone at the next: an invite, the form, a question", async ({
  page,
  site,
}) => {
  await start(page, site);
  await site.get("/mail", { as: "fail" });
  await inviteErin(page);
  const again = button(page, `Send again, for ${ERIN}`);
  await expect(again).toBeVisible({ timeout: 10_000 });
  await site.get("/mail", { as: "ok" });
  await inviteErin(page, "new@company.example");
  await says(page, "The invite is on its way to new@company.example.");
  await refuse(page, "/invites", 429, "too_many", MANY);
  await again.click();
  await says(page, MANY);
  await expect(page.locator("p.told")).toHaveCount(0);
  await button(page, "Invite somebody").click();
  await expect(page.getByText(MANY).and(page.locator(":not(.said)"))).toHaveCount(0);
  await expect(field(page)).toHaveAccessibleDescription("");
  await button(page, "Not now").click();

  const cancel = button(page, "Cancel the invite for new@company.example");
  await refuse(page, "/invites/*", 500, "internal", "Something went wrong.");
  await cancel.click();
  await button(page, "Cancel the invite").click();
  await expect(dialog(page).locator("p.wrong")).toHaveText("Something went wrong.");
  await button(page, "Keep it").click();
  await cancel.click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).locator("p.wrong")).toHaveCount(0);
});

test("P43 an invite's write that never arrived, with a list that can be read: not called done", async ({
  page,
  site,
}) => {
  await start(page, site);
  await site.get("/mail", { as: "fail" });
  await inviteErin(page);
  const again = button(page, `Send again, for ${ERIN}`);
  await expect(again).toBeVisible({ timeout: 10_000 });
  const [one] = await invitesNow(page, site);
  let mend = await lose(page, "POST", "/invites", "before");
  await again.click();
  await expect(waiting(page).locator("p.wrong")).toHaveText(UNSURE);
  await mend();

  const cancel = async () => {
    mend = await lose(page, "DELETE", `/invites/${one?.id}`, "before");
    await button(page, "Cancel the invite").click();
    await expect(dialog(page).locator("p.wrong")).toHaveText(UNSURE);
    await mend();
  };
  await button(page, `Cancel the invite for ${ERIN}`).click();
  await cancel();
  expect(await invitesNow(page, site)).toHaveLength(1);
});

test("P44 a Cancel that was lost, of an invite that was used meanwhile: not called cancelled", async ({
  browser,
  page,
  site,
}) => {
  await start(page, site);
  await inviteErin(page);
  await expect(waiting(page)).toHaveCount(1);
  const [mail] = await site.mails(1);
  const [one] = await invitesNow(page, site);
  await button(page, `Cancel the invite for ${ERIN}`).click();
  const them = await another(browser, page);
  await device(them);
  await them.goto(String(mail?.address));
  await button(them, "Save a passkey").click();
  await expect(heading(them, "Pages")).toBeFocused();
  await lose(page, "DELETE", `/invites/${one?.id}`, "before");
  await button(page, "Cancel the invite").click();
  await expect(dialog(page).locator("p.wrong")).toHaveText(UNSURE);
});

test("P45 a person's write that never arrived, with a list that can be read: not called done", async ({
  page,
  site,
}) => {
  const { erin, at } = await atErin(page, site);
  const lost = async (
    method: string,
    path: string,
    press: () => Promise<void>,
    where: Page | null,
  ) => {
    const mend = await lose(page, method, path, "before");
    await press();
    const wrong = (where ? dialog(page) : page.locator("main")).locator("p.wrong");
    await expect(wrong.filter({ hasText: UNSURE })).toBeVisible();
    await mend();
    if (where) await page.keyboard.press("Escape");
  };
  await radio(page, "Publisher").check();
  await lost("PATCH", `/users/${erin}`, () => button(page, "Save the role").click(), null);
  expect(await roleOf(page, site)).toBe("editor");
  // One link is out already: that is not the one that was asked for.
  await send(page).click();
  await says(page, `A sign-in link is on its way to ${ERIN}.`);
  await lost("POST", `/users/${erin}/sign-in-link`, () => send(page).click(), null);
  await stolen(page).click();
  const take = () => button(page, "Take them away").click();
  await lost("DELETE", `/users/${erin}/passkeys`, take, page);
  await button(page, "Remove Erin").click();
  await lost("DELETE", `/users/${erin}`, () => button(page, "Remove them").click(), page);
  expect(page.url()).toBe(at);
  await site.get("/hold", { email: ERIN });
  await page.reload();
  await lost("POST", `/users/${erin}/confirm`, () => button(page, "Confirm").click(), null);
  await expect(button(page, "Confirm")).toHaveCount(1);
});

test("P46 passkeys that were not taken away, since nothing arrived, are not called gone", async ({
  browser,
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  await send(page).click();
  const [mail] = await site.mails(1);
  const them = await another(browser, page);
  await device(them);
  await them.goto(String(mail?.address));
  await button(them, "Save a passkey").click();
  await expect(heading(them, "Pages")).toBeFocused();
  await page.reload();
  await expect(fact(page, "Passkey")).toHaveText("Yes");
  await lose(page, "DELETE", `/users/${erin}/passkeys`, "before");
  await stolen(page).click();
  await button(page, "Take them away").click();
  await expect(dialog(page).locator("p.wrong")).toHaveText(UNSURE);
});

test("P47 what was said of one press is gone at the next, on one person's screen", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  await radio(page, "Publisher").check();
  await button(page, "Save the role").click();
  await says(page, "Erin is a publisher now.");
  await refuse(page, "/users/*/sign-in-link", 429, "too_many", MANY);
  await send(page).click();
  await expect(page.locator("main p.wrong")).toHaveText(MANY);
  await expect(page.locator("p.told")).toHaveCount(0);
  await button(page, "Save the role").click();
  await says(page, "Erin is a publisher already. Choose another role first.");
  await expect(page.locator("main p.wrong")).toHaveCount(0);
});

test("P48 the question for a role says what is true of that role", async ({ page, site }) => {
  await atErin(page, site, "publisher");
  await radio(page, "Editor").check();
  await button(page, "Save the role").click();
  await expect(dialog(page)).toContainText("Invites they sent");
  // Only an admin can have made one.
  await expect(dialog(page)).not.toContainText("sign-in links");
  await page.keyboard.press("Escape");
  await radio(page, "Admin").check();
  await button(page, "Save the role").click();
  await expect(dialog(page)).toContainText(
    "An admin can do everything, and can remove anybody, you too.",
  );
});

test("P49 a publisher at somebody held: the reason, no Confirm, and they can remove them", async ({
  page,
  site,
}) => {
  await atErin(page, site, "viewer", "publisher");
  await site.get("/hold", { email: ERIN });
  await page.reload();
  await says(page, "Until an admin confirms them they can't sign in.");
  await expect(button(page, "Confirm")).toHaveCount(0);
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await expect(page.locator("div.told")).toContainText("Erin was removed");
});

test("P50 a role picked and picked back is no new role", async ({ page, site }) => {
  await atErin(page, site);
  await radio(page, "Publisher").check();
  await radio(page, "Editor").check();
  await button(page, "Save the role").click();
  await says(page, "Erin is an editor already. Choose another role first.");
});

test("P51 held, or made an admin, since the screen was drawn: said so, with what is true now", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  await site.get("/hold", { email: ERIN });
  await send(page).click();
  await says(page, NOW);
  await expect(heading(page, "Erin")).toBeFocused();
  await expect(button(page, "Confirm")).toHaveCount(1);
  await button(page, "Confirm").click();
  await says(page, "Erin is confirmed");
  // Raised by Pat. What Ada picked would take it back, unasked.
  await radio(page, "Publisher").check();
  await byPat(page, site, "PATCH", `users/${erin}`, { role: "admin" });
  await button(page, "Save the role").click();
  await says(page, NOW);
  expect(await roleOf(page, site)).toBe("admin");
});

test("P52 a publisher at somebody who was made an admin meanwhile", async ({ page, site }) => {
  const { erin } = await atErin(page, site, "viewer", "publisher");
  await byPat(page, site, "PATCH", `users/${erin}`, { role: "admin" });
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await says(page, NOW);
  await says(page, "Only an admin can change an admin.");
  await expect(dialog(page)).toHaveCount(0);
});

test("P53 a name: the old one is selected, and a refusal is gone when it is opened again", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  await button(page, "Change the name").click();
  const name = page.locator("input#name");
  await expect(name).toBeFocused();
  await page.keyboard.type("Erin\u202eB");
  await expect(name).toHaveValue("Erin\u202eB");
  await button(page, "Save the name").click();
  await says(page, "This name can't be used.");
  await button(page, "Not now").click();
  await expect(button(page, "Change the name")).toBeFocused();
  await button(page, "Change the name").click();
  await expect(name).toHaveValue("Erin");
  await expect(name).toHaveAttribute("aria-invalid", "false");
  await expect(page.locator("main p.wrong")).toHaveCount(0);
});

test("P54 whom to look at: each with their address and their role", async ({ page, site }) => {
  const { erin } = await atErin(page, site, "admin");
  await site.add("carl@company.example", "publisher", { name: "Carl", by: erin });
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await expect(page.locator("div.told li")).toHaveText(
    /^\s*Carl\s*carl@company\.example\s*Publisher\s*$/,
  );
});

test("P55 one person's screen is in People, by the menu; and nothing said of one stays for the next", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site, "admin");
  await site.add("carl@company.example", "editor", { name: "Carl", by: erin });
  await expect(page.locator('nav a[href="/cms/people"]')).toHaveAttribute("aria-current", "true");
  await stolen(page).click();
  await button(page, "Take them away").click();
  await expect(page.locator(".told[tabindex]")).toBeFocused();
  await radio(page, "Publisher").check();
  await page.locator(".told[tabindex]").getByRole("link", { name: "Carl" }).click();
  await expect(heading(page, "Carl")).toBeFocused();
  await expect(radio(page, "Editor")).toBeChecked();
});

test("P56 one's own name, when who is signed in cannot be asked: it is not sent", async ({
  page,
  site,
}) => {
  await start(page, site, "/cms/account");
  await button(page, "Change the name").click();
  await page.locator("input#name").fill("Ada B");
  await page.route(`**${API}/me`, (route) =>
    route.request().method() === "GET" ? route.abort() : route.fallback(),
  );
  await button(page, "Save the name").click();
  await says(page, "That didn't go through.");
  expect((await users(page, site))[0]?.name).toBe("Ada");
  await expect(page.locator("main")).not.toContainText("Somebody else");
});

for (const role of ["admin", "editor"] as const) {
  test(`P85 ${role}: one's own name whose answer was lost after the server did it is done`, async ({
    page,
    site,
  }) => {
    await start(page, site, "/cms/account", role);
    await lose(page, "PATCH", "/me", "after");
    await button(page, "Change the name").click();
    await page.locator("input#name").fill("Ada B");
    await button(page, "Save the name").click();
    await expect(said(page)).toHaveText("The name is saved.");
    // An editor cannot read the people, so the name is read as its own person sees it.
    await expect
      .poll(
        async () =>
          (await api<{ person: { name: string } }>(page.context(), site, "me")).person.name,
      )
      .toBe("Ada B");
    await expect(page.locator("main")).not.toContainText("We don't know if that went through");
  });

  test(`P86 ${role}: one's own name whose answer was lost before the server had it is not called done`, async ({
    page,
    site,
  }) => {
    await start(page, site, "/cms/account", role);
    await lose(page, "PATCH", "/me", "before");
    await button(page, "Change the name").click();
    await page.locator("input#name").fill("Ada B");
    await button(page, "Save the name").click();
    await says(page, UNSURE);
    expect((await api<{ person: { name: string } }>(page.context(), site, "me")).person.name).toBe(
      "Ada",
    );
  });
}

test("P57 what a write came to is said once, and no count over it", async ({ page, site }) => {
  await start(page, site);
  await expect(rows(page)).toHaveCount(1);
  const read = page.waitForResponse(
    (one) => one.url().endsWith(`${API}/invites`) && one.request().method() === "GET",
  );
  await inviteErin(page);
  await (await read).finished();
  await expect(waiting(page)).toHaveCount(1);
  await expect(said(page)).toHaveText(`The invite is on its way to ${ERIN}.`);
});

test.describe("with no mail, more", () => {
  test.use({ hasMail: false });

  test("P58 a sign-in link that did not arrive is not on its way: another is made", async ({
    page,
    site,
  }) => {
    const { erin } = await atErin(page, site);
    await lose(page, "POST", `/users/${erin}/sign-in-link`, "after");
    await send(page).click();
    await says(page, "The link is made, but it didn't reach this page. Make another one.");
    await expect(once(page)).toHaveCount(0);
    await send(page).click();
    await expect(once(page)).toHaveValue(/#token=/);
  });

  test("P59 the link cannot be typed over, and that it is copied can be seen", async ({
    page,
    site,
  }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await start(page, site);
    await inviteErin(page);
    await expect(once(page)).toBeFocused();
    await expect(once(page)).not.toBeEditable();
    await button(page, "Copy the link").click();
    await expect(dialog(page).locator("p", { hasText: "The link is copied." })).toBeVisible();
  });
});

test("P60 an invite that was used between a lost Cancel and the second one is not called cancelled", async ({
  page,
  site,
}) => {
  await start(page, site);
  await button(page, "Invite somebody").click();
  await field(page).fill(ERIN);
  await button(page, "Invite them").click();
  await expect(waiting(page)).toHaveCount(1);
  const [mail] = await site.mails(1);
  // The first Cancel never reaches the server.
  const back = await lose(
    page,
    "DELETE",
    `/invites/${(await api<{ invites: { id: string }[] }>(page.context(), site, "invites")).invites[0]?.id}`,
    "before",
    true,
  );
  await button(page, `Cancel the invite for ${ERIN}`).click();
  await button(page, "Cancel the invite").click();
  await expect(dialog(page).getByText(UNSURE).first()).toBeVisible();
  await back();
  // Erin comes in by it meanwhile.
  const erin = await another(page.context().browser() as never, page);
  await device(erin);
  await erin.goto(
    /https?:\S+token=\S+/.exec(JSON.stringify(mail))?.[0].replace(/["\\].*$/, "") ?? "",
  );
  await button(erin, "Save a passkey").click();
  await expect.poll(async () => await roleOf(page, site)).toBe("editor");
  await button(page, "Cancel the invite").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(row(page, ERIN)).toHaveCount(1);
  await expect(page.locator("main")).not.toContainText("is cancelled");
});

test.describe("by hand, with no mail", () => {
  test.use({ hasMail: false });

  test("P61 an invite that somebody else cancelled is not made again by a press on the old row", async ({
    page,
    site,
  }) => {
    await start(page, site);
    await button(page, "Invite somebody").click();
    await field(page).fill(ERIN);
    await radio(page, "Publisher").check();
    await button(page, "Invite them").click();
    await expect(once(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(waiting(page)).toHaveCount(1);
    const list = async () =>
      (await api<{ invites: { id: string; role: string }[] }>(page.context(), site, "invites"))
        .invites;
    const [one] = await list();
    await byPat(page, site, "DELETE", `invites/${one?.id}`);
    await byPat(page, site, "POST", "invites", { email: ERIN, role: "viewer" });
    await button(page, `Make a new link, for ${ERIN}`).click();
    await says(page, `${CHANGED} The list shows how it is now.`);
    expect((await list()).map(({ role }) => role)).toEqual(["viewer"]);
  });

  test("P62 the lost phone: once they are in again, the screen says nothing old", async ({
    page,
    site,
  }) => {
    const { at } = await atErin(page, site);
    await stolen(page).click();
    await button(page, "Take them away").click();
    await says(page, "Erin is signed out everywhere, and has no passkey now.");
    await send(page).click();
    const link = await once(page).inputValue();
    await page.keyboard.press("Escape");
    const erin = await another(page.context().browser() as never, page);
    await device(erin);
    await erin.goto(link);
    await button(erin, "Save a passkey").click();
    await expect
      .poll(async () => (await users(page, site)).find(({ email }) => email === ERIN)?.has_passkey)
      .toBe(true);
    await page.locator(".back a").click();
    await row(page, ERIN).getByRole("link").click();
    expect(page.url()).toBe(at);
    await expect(fact(page, "Passkey")).toHaveText("Yes");
    await expect(page.locator("main")).not.toContainText("has no passkey now");
  });
});

test("P63 after a mail that failed, the next words are still seen", async ({ page, site }) => {
  await atErin(page, site);
  await site.get("/mail", { as: "fail" });
  await send(page).click();
  await says(page, "The email with a sign-in link couldn't be sent.");
  await button(page, "Save the role").click();
  await says(page, "Erin is an editor already. Choose another role first.");
});

test("P64 and so is what is said after signing in again", async ({ page, site }) => {
  await start(page, site, "/cms/account");
  await device(page);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await site.get("/mail", { as: "fail" });
  await send(page).click();
  await says(page, "The email with a sign-in link couldn't be sent.");
  await old(site);
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await button(page, "Use a passkey").click();
  await expect(button(page, "Remove Erin")).toBeFocused();
  await says(page, "You're signed in. Erin is not removed yet:");
});

test("P65 the answer to a name is lost after the server did it", async ({ page, site }) => {
  const { erin } = await atErin(page, site);
  await lose(page, "PATCH", `/users/${erin}`, "after");
  await button(page, "Change the name").click();
  await page.getByLabel("Name (you can leave this empty)").fill("Erin B");
  await button(page, "Save the name").click();
  await expect
    .poll(async () => (await users(page, site)).find(({ id }) => id === erin)?.name)
    .toBe("Erin B");
  await expect(heading(page, "Erin B")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("That didn't go through");
});

test("P66 a name that is being typed outlives a list that could not be read again", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  await button(page, "Change the name").click();
  const name = page.getByLabel("Name (you can leave this empty)");
  await name.fill("Erin of the desk");
  await radio(page, "Publisher").check();
  let isSaved = false;
  await page.route(`**${API}/**`, async (route) => {
    if (route.request().method() === "PATCH") {
      isSaved = true;
      return route.fallback();
    }
    return isSaved ? route.abort() : route.fallback();
  });
  await button(page, "Save the role").click();
  await expect(button(page, "Try again")).toBeVisible();
  await page.unrouteAll();
  await button(page, "Try again").click();
  await expect(fact(page, "Role")).toHaveText("Publisher");
  await expect(name).toHaveValue("Erin of the desk");
});

test.describe("invites a link, with no mail", () => {
  test.use({ hasMail: false });
  test("P67 an invite that another admin cancelled is not made again by a list that is old", async ({
    page,
    site,
  }) => {
    await start(page, site);
    await button(page, "Invite somebody").click();
    await field(page).fill(ERIN);
    await radio(page, "Admin").check();
    await page.keyboard.press("Enter");
    await once(page).waitFor();
    await page.keyboard.press("Escape");
    const { invites } = await api<{ invites: { id: string }[] }>(page.context(), site, "invites");
    await byPat(page, site, "DELETE", `invites/${invites[0]?.id}`);
    await button(page, `Make a new link, for ${ERIN}`).click();
    await says(page, `${CHANGED} The list shows how it is now.`);
    expect((await api<{ invites: unknown[] }>(page.context(), site, "invites")).invites).toEqual(
      [],
    );
  });
  test("P68 nor is the role that another admin lowered sent back", async ({ page, site }) => {
    await start(page, site);
    await button(page, "Invite somebody").click();
    await field(page).fill(ERIN);
    await radio(page, "Admin").check();
    await page.keyboard.press("Enter");
    await once(page).waitFor();
    await page.keyboard.press("Escape");
    await byPat(page, site, "POST", "invites", { email: ERIN, role: "viewer" });
    await button(page, `Make a new link, for ${ERIN}`).click();
    await says(page, `${CHANGED} The list shows how it is now.`);
    const now = await api<{ invites: { role: string }[] }>(page.context(), site, "invites");
    expect(now.invites.map(({ role }) => role)).toEqual(["viewer"]);
  });
});

test("P69 a question that is open while a look finds another role does not undo that role", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  await site.get("/mail", { as: "hold" });
  await send(page).click();
  await says(page, `A sign-in link is on its way to ${ERIN}.`);
  await radio(page, "Viewer").check();
  await button(page, "Save the role").click();
  await expect(dialog(page)).toContainText("Make Erin a viewer?");
  await byPat(page, site, "PATCH", `users/${erin}`, { role: "admin" });
  // A look by itself, behind the question.
  await expect(fact(page, "Role")).toHaveText("Admin", { timeout: 15_000 });
  await button(page, "Make them a viewer").click();
  await says(page, NOW);
  expect(await roleOf(page, site)).toBe("admin");
});

test("P70 the same person, back with a lower role: the lists are gone", async ({ page, site }) => {
  const ada = await start(page, site);
  await site.add(ERIN, "admin", { name: "Erin" });
  await page.reload();
  await expect(rows(page)).toHaveCount(2);
  await byPat(page, site, "PATCH", `users/${ada}`, { role: "viewer" });
  // Signed in again in another tab, before this one is looked at.
  await site.signIn(page, ADA);
  await tabSeen(page);
  await expect(page.getByRole("link", { name: "People", exact: true })).toHaveCount(0);
  await says(page, "You need to be a publisher to see this.");
  await expect(rows(page)).toHaveCount(0);
});

test("P71 a person who is called 'you' did not send what one sent oneself", async ({
  page,
  site,
}) => {
  await site.add(PAT, "publisher", { name: "you" });
  const them = await another(page.context().browser() as never, page);
  await site.signIn(them, PAT);
  await them.context().request.post(`${site.origin}${API}/invites`, {
    data: { email: ERIN, role: "editor" },
    headers: { Origin: site.origin },
  });
  await start(page, site);
  await expect(waiting(page)).toHaveCount(1);
  await expect(waiting(page)).not.toContainText("Invited by you.");
});

test("P72 odd addresses", async ({ page, site }) => {
  await start(page, site);
  for (const p of [
    "a%2Fb",
    "..%2faccount",
    "a%0a",
    "%2e%2e",
    "a".repeat(64),
    "a".repeat(65),
    "a/",
    "a//b",
    "%E2%80%AE",
    "__proto__",
    "a;b",
    "a%00",
    "a%5cb",
  ]) {
    const r = await page
      .context()
      .request.get(`${site.origin}/cms/people/${p}`, { maxRedirects: 0 });
    // Nothing odd is a server error, whatever it is.
    expect(r.status(), p).toBeLessThan(500);
  }
  await page.context().clearCookies();
  for (const to of [
    "/cms/people/a",
    "/cms/people//evil.example",
    "/cms/people/a%2F..",
    "/cms/people/../../x",
    "/cms/people/a\n",
    "//evil.example/cms/people/a",
    "https://evil.example/cms/people",
    "/cms/people?x=//e",
  ]) {
    await page.goto(`${site.origin}/cms/sign-in?to=${encodeURIComponent(to)}`);
    await expect(heading(page, "Sign in")).toBeVisible();
    await site.signIn(page, ADA);
    await tabSeen(page);
    // The sign-in has moved the page on before its address is read: only then is the origin looked at.
    await expect.poll(() => new URL(page.url()).pathname, to).not.toBe("/cms/sign-in");
    // Whatever the target, the page stays at this site: nothing sends it to another.
    await expect.poll(() => new URL(page.url()).origin, to).toBe(site.origin);
    await page.context().clearCookies();
  }
});

test.describe("a page hidden, with no mail", () => {
  test.use({ hasMail: false });
  test("P73 an answer after the page was hidden, kept, and came back to somebody else", async ({
    page,
    site,
  }) => {
    await start(page, site);
    await button(page, "Invite somebody").click();
    await field(page).fill(ERIN);
    const release = await hold(page, "POST", "/invites");
    const posted = page.waitForResponse(
      (one) => one.url().endsWith(`${API}/invites`) && one.request().method() === "POST",
    );
    await page.keyboard.press("Enter");
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
    await site.add(PAT, "admin");
    await site.signIn(page, PAT);
    await tabSeen(page);
    await expect(row(page, PAT)).toContainText("Admin, you");
    release();
    await posted;
    await expect(once(page)).toHaveCount(0);
    expect(await page.content()).not.toMatch(/token=/);
    // Memory: what the page still holds after the end of the session.
    await button(page, `Make a new link, for ${ERIN}`).click();
    const link = await once(page).inputValue();
    await page.context().clearCookies();
    await tabSeen(page);
    await expect(heading(page, "Sign in")).toBeVisible();
    const cdp = await page.context().newCDPSession(page);
    let heap = "";
    cdp.on("HeapProfiler.addHeapSnapshotChunk", ({ chunk }) => (heap += chunk));
    // One collection need not free it all. What is really kept stays there however often it is asked.
    const held = async () => {
      heap = "";
      await cdp.send("HeapProfiler.collectGarbage");
      await cdp.send("HeapProfiler.takeHeapSnapshot", {});
      expect(heap.length).toBeGreaterThan(0);
      return [link.split("token=")[1] as string, ERIN].filter((one) => heap.includes(one));
    };
    await expect.poll(held).toEqual([]);
  });
});

const patches = (page: Page) => {
  const seen: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH" || r.method() === "DELETE")
      seen.push(`${r.method()} ${r.postData()}`);
  });
  return seen;
};
const holdEnter = async (page: Page, n = 40) => {
  // A second down with no up is a repeat.
  for (let i = 0; i < n; i += 1) {
    await page.keyboard.down("Enter");
  }
  await page.keyboard.up("Enter");
};

test("P74 the lost phone, with mail: what the question promises", async ({
  browser,
  page,
  site,
}) => {
  await atErin(page, site);
  await stolen(page).click();
  await expect(dialog(page)).toContainText("whoever has it can still ask for a sign-in link");
  await button(page, "Take them away").click();
  await expect(dialog(page)).toHaveCount(0);
  // Whoever holds the phone has Erin's mail open on it.
  const thief = await another(browser, page);
  await thief.goto(`${site.origin}/cms/sign-in`);
  await thief.getByRole("textbox", { name: "Email", exact: true }).fill(ERIN);
  await button(thief, "Send me a link").click();
  const [mail] = await site.mails(1);
  await thief.goto(String(mail?.address));
  await button(thief, "Sign in").click();
  // The words promise this: a mail that is open on the phone gets whoever has it in.
  await expect(heading(thief, "Pages")).toBeFocused();
});

test("P75 Enter held down on Change sends nothing", async ({ page, site }) => {
  await atErin(page, site);
  const sent = patches(page);
  await button(page, "Change the name").focus();
  await holdEnter(page);
  // The name's form is open, and its field has the focus: the repeats went there, and sent nothing.
  await expect(page.locator("input#name")).toBeFocused();
  expect(sent).toEqual([]);
});

test("P76 a saved role stays picked while the list is slow", async ({ page, site }) => {
  await atErin(page, site);
  const g: (() => void)[] = [];
  await page.route(`**${API}/users/*`, async (route) => {
    const response = await route.fetch();
    // From now on the lists are slow.
    g.push(await hold(page, "GET", "/users"));
    await route.fulfill({ response });
  });
  await radio(page, "Publisher").check();
  await button(page, "Save the role").click();
  await expect(page.locator("p.told")).toContainText("Erin is a publisher now.");
  // The role saved is shown at once, though the lists are not back yet.
  await expect(radio(page, "Publisher")).toBeChecked();
  await expect(fact(page, "Role")).toHaveText("Publisher");
  await button(page, "Save the role").click();
  g.forEach((f) => f());
  await expect(radio(page, "Publisher")).toBeChecked();
});

test("P77 a refused address is seen where the person is", async ({ page, site }) => {
  await start(page, site);
  for (const [w, h, size] of [
    [390, 664, ""],
    [320, 568, ""],
    [390, 664, "200%"],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate((s) => (document.documentElement.style.fontSize = s), size);
    await button(page, "Invite somebody").click();
    await field(page).fill("erin");
    await button(page, "Invite them").click();
    const words = page.locator("#invited-wrong");
    await expect(words).toBeVisible();
    // The refused address is where the focus is: its words are seen there, not out of view.
    await expect(field(page)).toBeFocused();
    expect.soft((await words.boundingBox())?.y ?? -1, `${w} ${size}`).toBeGreaterThanOrEqual(0);
    await button(page, "Not now").click();
  }
});

test("P78 forced colours, reduced motion: the question's first button has an outline that is drawn", async ({
  page,
  site,
}) => {
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await atErin(page, site);
  await stolen(page).click();
  // The question has the focus on its way out, as without the colours.
  await expect(dialog(page)).toBeVisible();
  const leave = button(page, "Leave it");
  await expect(leave).toBeFocused();
  // Under forced colours the colour goes, and the outline must still be there: a style that is not
  // none, and a width that is more than none.
  const drawn = await leave.evaluate((el) => {
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, width: s.outlineWidth };
  });
  expect(drawn.style !== "none" && parseFloat(drawn.width) > 0, JSON.stringify(drawn)).toBe(true);
});

test("P79 Enter held on Make them an admin", async ({ page, site }) => {
  await atErin(page, site);
  const sent = patches(page);
  await radio(page, "Admin").check();
  await button(page, "Save the role").click();
  await button(page, "Make them an admin").focus();
  await holdEnter(page, 20);
  // Written once, and its result is the one of that write, not "already an admin".
  await expect(page.locator("p.told")).toContainText("Erin is an admin now.");
  expect(sent).toHaveLength(1);
  await stolen(page).focus();
  await holdEnter(page, 21);
  // A held Enter on the question's own way out sends nothing.
  expect(sent).toHaveLength(1);
});

test("P80 Erin has left, signed in long ago", async ({ page, site }) => {
  await device(page);
  await atErin(page, site);
  await page.goto(`${site.origin}/cms/account`);
  await button(page, "Add a passkey").click();
  await expect(page.locator("main")).toContainText(/The passkey is saved/);
  await page.goBack();
  await old(site);
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await expect(heading(page, "Sign in again")).toBeFocused();
  await button(page, "Use a passkey").click();
  await expect(button(page, "Remove Erin")).toBeFocused();
  await expect(page.locator("p.told")).not.toContainText("what you chose is still here");
  await expect(button(page, "Remove Erin")).toBeInViewport();
});

test("P81 removed, then invited again", async ({ page, site }) => {
  await atErin(page, site);
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await expect(heading(page, "People")).toBeFocused();
  await button(page, "Invite somebody").click();
  await field(page).fill(ERIN);
  await page.keyboard.press("Enter");
  await expect(waiting(page)).toHaveCount(1);
  await says(page, `The invite is on its way to ${ERIN}.`);
});

test.describe("no mail", () => {
  test.use({ hasMail: false });
  test("P82 the link closed uncopied; the dialog on small screens", async ({ page, site }) => {
    await start(page, site);
    for (const [w, h, size] of [
      [390, 664, ""],
      [320, 568, ""],
      [390, 664, "200%"],
    ] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.evaluate((s) => (document.documentElement.style.fontSize = s), size);
      await button(page, "Invite somebody").click();
      await field(page).fill(ERIN);
      await page.keyboard.press("Enter");
      await expect(once(page)).toBeFocused();
      // The warning is seen at the foot of the dialog, not scrolled past above it.
      await expect(dialog(page).locator("strong")).toBeVisible();
      const warn = await dialog(page).locator("strong").boundingBox();
      expect.soft(warn?.y ?? -1, `${w} ${size}`).toBeGreaterThanOrEqual(0);
      await page.keyboard.press("Escape");
    }
    await expect(waiting(page)).toContainText("Its link was shown once, to whoever made it.");
  });
});
test("P83 planted: axe and boxes at each question, held keys, live words of a role", async ({
  page,
  site,
}) => {
  await atErin(page, site, "admin");
  const hear = await listen(page);
  await radio(page, "Viewer").check();
  await button(page, "Save the role").click();
  await look(page, "role-question");
  await button(page, "Make them a viewer").click();
  await expect(button(page, "Save the role")).toBeFocused();
  await expect
    .poll(async () => (await hear()).join(" | "))
    .toContain("Erin is a viewer now. They're signed out, and sign in again.");
  await stolen(page).click();
  await look(page, "lost-question");
  await button(page, "Take them away").click();
  await expect
    .poll(async () => (await hear()).at(-1))
    .toContain("Erin is signed out everywhere, and has no passkey now.");
  await button(page, "Remove Erin").click();
  await look(page, "remove-question");
  await button(page, "Keep them").click();
  await look(page, "after-the-questions");
});
test("P84 two people with one name, by the names of their links", async ({ page, site }) => {
  await site.add(ERIN, "editor", { name: "Erin" });
  await site.add("erin2@company.example", "editor", { name: "Erin" });
  await start(page, site);
  await expect(rows(page)).toHaveCount(3);
  // Each of the two is a link by its address, not two of "Erin".
  await expect(page.getByRole("link", { name: `Erin, ${ERIN}`, exact: true })).toHaveCount(1);
  await expect(
    page.getByRole("link", { name: "Erin, erin2@company.example", exact: true }),
  ).toHaveCount(1);
});

// Round 2, lens B. Paste at the end of people.spec.ts. All are red on 215da32 (at 1280, 900 and 390).

test("P87 whom to look at, and Back: the lost phone's advice is still the one for a site with mail", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site, "admin");
  await site.add("carl@company.example", "editor", { name: "Carl", by: erin });
  await stolen(page).click();
  await expect(dialog(page)).toContainText("whoever has it can still ask for a sign-in link");
  await button(page, "Take them away").click();
  await says(page, "Once their email is safe, send them a new sign-in link");
  await page.locator(".told[tabindex]").getByRole("link", { name: "Carl" }).click();
  await expect(heading(page, "Carl")).toBeFocused();
  await page.goBack();
  await expect(page.locator(".told[tabindex]")).toContainText("Once their email is safe");
});

test("P88 whether the site has mail cannot be asked: the question still warns of the email", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  await page.route(`**${API}/health`, (route) => route.abort());
  await stolen(page).click();
  await expect(dialog(page)).toContainText("whoever has it can still ask for a sign-in link");
});

test("P89 a role just saved, while the list is slow: a second press and a pick back are true", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  const free: (() => void)[] = [];
  await page.route(`**${API}/users/*`, async (route) => {
    const response = await route.fetch();
    free.push(await hold(page, "GET", "/users"));
    await route.fulfill({ response });
  });
  await radio(page, "Publisher").check();
  await button(page, "Save the role").click();
  await says(page, "Erin is a publisher now.");
  await button(page, "Save the role").click();
  await says(page, "Erin is a publisher already. Choose another role first.");
  await radio(page, "Editor").click();
  free.forEach((let_go) => let_go());
  await expect(radio(page, "Editor")).toBeChecked();
  await button(page, "Save the role").click();
  await expect(dialog(page)).toContainText("Make Erin an editor?");
});

test("P90 after signing in again the words are seen beside the button they name", async ({
  page,
  site,
}) => {
  test.slow();
  await start(page, site, "/cms/account");
  await device(page);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  const again = async (opener: string) => {
    await button(page, "Use a passkey").click();
    await expect(button(page, opener)).toBeFocused();
    const note = page.locator("p.told").filter({ hasText: "You're signed in." });
    await expect(note).toContainText(`press "${opener}" again`);
    await expect(note).toBeInViewport({ ratio: 1 });
  };
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await old(site);
  await send(page).click();
  await again("Send Erin a new sign-in link");
  await old(site);
  await stolen(page).click();
  await button(page, "Take them away").click();
  await again("Erin's phone or computer was lost or stolen");
  await old(site);
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await again("Remove Erin");
});

test("P91 somebody held, not removed yet: the words name the button that is there", async ({
  page,
  site,
}) => {
  await start(page, site, "/cms/account");
  await device(page);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await site.get("/hold", { email: ERIN });
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await old(site);
  const opener = page.locator("#held + div button", { hasText: "Remove" });
  await opener.click();
  await button(page, "Remove them").click();
  await button(page, "Use a passkey").click();
  await expect(opener).toBeFocused();
  await says(page, `press "${(await opener.innerText()).trim()}" again.`);
});

test.describe("a handed-over link, seen by a publisher", () => {
  test.use({ hasMail: false });
  test("P92 whoever cannot make a new link is not told to", async ({ browser, page, site }) => {
    await start(page, site);
    await button(page, "Invite somebody").click();
    await field(page).fill(ERIN);
    await radio(page, "Admin").check();
    await button(page, "Invite them").click();
    await expect(once(page)).toBeFocused();
    await site.add("pub@company.example", "publisher");
    const them = await another(browser, page);
    await site.signIn(them, "pub@company.example");
    await them.goto(`${site.origin}/cms/people`);
    await expect(waiting(them)).toContainText("Its link was shown once");
    await expect(waiting(them)).not.toContainText("make a new one");
    await expect(waiting(them)).toContainText("Only an admin can send this again or cancel it.");
  });
});

test("P93 somebody removed by another admin while a question about them is open: it is said", async ({
  page,
  site,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const { erin } = await atErin(page, site);
  await site.get("/mail", { as: "hold" });
  await send(page).click();
  await says(page, `A sign-in link is on its way to ${ERIN}.`);
  await button(page, "Remove Erin").click();
  await byPat(page, site, "DELETE", `users/${erin}`);
  await expect(dialog(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(heading(page, "People")).toBeVisible();
  await expect(said(page)).toContainText("Erin was removed.");
  expect(errors).toEqual([]);
});

// Round 2, lens B, kill rows. Paste after the rows above. Green on 215da32; each is red with its rule broken.
test("P94 a role saved here, and then changed by another admin: the next look shows theirs", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  await radio(page, "Publisher").check();
  await button(page, "Save the role").click();
  await says(page, "Erin is a publisher now.");
  await byPat(page, site, "PATCH", `users/${erin}`, { role: "viewer" });
  await send(page).click();
  await says(page, `A sign-in link is on its way to ${ERIN}.`);
  await expect(fact(page, "Role")).toHaveText("Viewer");
  await expect(radio(page, "Viewer")).toBeChecked();
});

test("P95 the same role given by another admin meanwhile is done, and nothing is sent", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  await radio(page, "Publisher").check();
  await byPat(page, site, "PATCH", `users/${erin}`, { role: "publisher" });
  const sent = patches(page);
  await button(page, "Save the role").click();
  await says(page, "Erin is a publisher now.");
  expect(sent).toEqual([]);
});

test("P96 the lost phone, with mail: the result says to wait until the email is safe", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  await stolen(page).click();
  await expect(dialog(page)).toContainText("Erin should change the password of their email first.");
  await button(page, "Take them away").click();
  await says(
    page,
    "Once their email is safe, send them a new sign-in link, so that they can come back in.",
  );
});

test("P97 an admin made a publisher: only the invites a publisher can't send stop", async ({
  page,
  site,
}) => {
  await atErin(page, site, "admin");
  await radio(page, "Publisher").check();
  await button(page, "Save the role").click();
  await expect(dialog(page)).toContainText(
    "Invites they sent for a publisher or an admin, that nobody has used, stop working. So do sign-in links they made for others.",
  );
});

test("P98 Enter held until the role is saved, and on: the result stays", async ({ page, site }) => {
  await atErin(page, site);
  await radio(page, "Admin").check();
  await button(page, "Save the role").click();
  await button(page, "Make them an admin").focus();
  await page.keyboard.down("Enter");
  await expect(fact(page, "Role")).toHaveText("Admin");
  await expect(button(page, "Save the role")).toBeFocused();
  for (let n = 0; n < 10; n += 1) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await says(page, "Erin is an admin now.");
});

test("P99 Sign in again: said when done, not said at Not now", async ({ page, site }) => {
  test.slow();
  await start(page, site, "/cms/account");
  await device(page);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await old(site);
  const press = async () => {
    await button(page, "Remove Erin").click();
    await button(page, "Remove them").click();
    await expect(heading(page, "Sign in again")).toBeFocused();
  };
  await press();
  await button(page, "Not now").click();
  await expect(heading(page, "Erin")).toBeFocused();
  await expect(page.locator("main")).not.toContainText("You're signed in.");
  await press();
  await button(page, "Use a passkey").click();
  await expect(said(page)).toHaveText(
    'You\'re signed in. Erin is not removed yet: press "Remove Erin" again.',
  );
});

test("P100 somebody else's name that never arrived is not called saved", async ({ page, site }) => {
  const { erin } = await atErin(page, site);
  await button(page, "Change the name").click();
  await page.locator("input#name").fill("Erin B");
  await lose(page, "PATCH", `/users/${erin}`, "before");
  await button(page, "Save the name").click();
  await says(page, UNSURE);
  await expect(page.locator("input#name")).toHaveValue("Erin B");
});

test("P101 Send again beside a mail that was sent: the older link ends, and the words say so", async ({
  page,
  site,
}) => {
  await start(page, site);
  await inviteErin(page);
  await expect(waiting(page)).toContainText("The email was sent.", { timeout: 10_000 });
  const [first] = await invitesNow(page, site);
  await button(page, `Send again, for ${ERIN}`).click();
  await says(
    page,
    `The invite is on its way to ${ERIN}. The link they had before doesn't work any more.`,
  );
  await site.mails(2);
  const now = await invitesNow(page, site);
  expect(now).toHaveLength(1);
  expect(now[0]?.id).not.toBe(first?.id);
});

test("P102 Send again, when the lists cannot be read first: nothing is sent", async ({
  page,
  site,
}) => {
  await start(page, site);
  await inviteErin(page);
  await expect(button(page, `Send again, for ${ERIN}`)).toBeVisible({ timeout: 10_000 });
  await page.route(`**${API}/users`, (route) => route.abort());
  const asked = watch(page);
  await button(page, `Send again, for ${ERIN}`).click();
  await expect(waiting(page).locator("p.wrong")).toBeVisible();
  expect(asked.filter((path) => path.startsWith("POST"))).toEqual([]);
});

test("P103 names that are our own words, in any case, on both screens", async ({ page, site }) => {
  const you = await site.add(PAT, "admin", { name: "You" });
  const us = await site.add("sam@company.example", "admin", { name: "reddoor" });
  const erin = await site.add(ERIN, "editor", { name: "Erin", by: you });
  const carl = await site.add("carl@company.example", "editor", { name: "Carl", by: us });
  await start(page, site, `/cms/people/${erin}`);
  await expect(fact(page, "Added")).toContainText(`by ${PAT}`);
  await page.goto(`${site.origin}/cms/people/${carl}`);
  await expect(fact(page, "Added")).toContainText("by sam@company.example");
});

test("P104 the roles are a group called Role, on both screens", async ({ page, site }) => {
  await atErin(page, site);
  await expect(page.getByRole("group", { name: "Role", exact: true })).toBeVisible();
  await page.locator(".back a").click();
  await button(page, "Invite somebody").click();
  await expect(page.getByRole("group", { name: "Role", exact: true })).toBeVisible();
});

test("P105 one's own name: a failure in the server's words; and the session over by then", async ({
  page,
  site,
}) => {
  await start(page, site, "/cms/account");
  const words = "Something went wrong here. Try again in a minute.";
  await refuse(page, "/me", 500, "internal", words);
  await button(page, "Change the name").click();
  await page.locator("input#name").fill("Ada B");
  await button(page, "Save the name").click();
  await says(page, words);
  await page.unrouteAll();
  await page.route(`**${API}/me`, async (route) => {
    if (route.request().method() === "GET") return route.fallback();
    await page.context().clearCookies();
    return route.abort();
  });
  await button(page, "Save the name").click();
  await expect(heading(page, "Sign in")).toBeVisible();
});

test("P106 an ordinary address in an invite's row stands on one line at 900 and 1280", async ({
  page,
  site,
}) => {
  test.skip((page.viewportSize()?.width ?? 0) < 900, "A phone breaks it.");
  await start(page, site);
  await inviteErin(page, "alexandra.hill@company.example");
  await expect(waiting(page)).toHaveCount(1);
  const lines = await waiting(page)
    .locator(".name")
    .evaluate((name) => {
      const range = document.createRange();
      range.selectNodeContents(name.firstChild as Node);
      return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size;
    });
  expect(lines).toBe(1);
});

test("P107 a lost Cancel, the invite made anew by Pat, and Cancel again: not called cancelled, and the new one stays", async ({
  page,
  site,
}) => {
  await start(page, site);
  await inviteErin(page);
  await expect(waiting(page)).toHaveCount(1);
  const [gone] = await invitesNow(page, site);
  const back = await lose(page, "DELETE", `/invites/${gone?.id}`, "before", true);
  await button(page, `Cancel the invite for ${ERIN}`).click();
  await button(page, "Cancel the invite").click();
  await expect(dialog(page).getByText(UNSURE).first()).toBeVisible();
  await back();
  await byPat(page, site, "POST", "invites", { email: ERIN, role: "admin" });
  await button(page, "Cancel the invite").click();
  // The one cancelled is not the one there: the screen says so, and the admin's invite stays.
  await says(page, `${CHANGED} The list shows how it is now.`);
  await expect(dialog(page)).toHaveCount(0);
  await expect(waiting(page)).toHaveCount(1);
  await expect(waiting(page)).toContainText("Admin");
  await expect(page.locator("main")).not.toContainText("is cancelled");
});

test("P108 a form's invite that never arrived, and an invite of the address by another admin in the same role: nothing is said as made", async ({
  page,
  site,
}) => {
  await start(page, site);
  await byPat(page, site, "POST", "invites", { email: ERIN, role: "viewer" });
  await lose(page, "POST", "/invites", "before");
  await button(page, "Invite somebody").click();
  await field(page).fill(ERIN);
  await radio(page, "Viewer").check();
  await button(page, "Invite them").click();
  // Not found by the lists as Ada's own, though Pat's invite is for the same address and role: rule 19's words.
  await says(page, UNSURE);
  await expect(page.locator("main")).not.toContainText("is on its way to");
  await expect(page.locator("main")).not.toContainText("is made");
});

test("P109 a second press on the role while the list is slow: a viewer picked, saved, and said once", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  let release: (() => void) | undefined;
  let armed = false;
  await page.route(`**${API}/users/${erin}`, async (route) => {
    const response = await route.fetch();
    if (!armed) {
      armed = true;
      release = await hold(page, "GET", "/users");
    }
    await route.fulfill({ response });
  });
  await radio(page, "Publisher").check();
  await button(page, "Save the role").click();
  await says(page, "Erin is a publisher now.");
  await radio(page, "Viewer").check();
  await button(page, "Save the role").click();
  await expect(dialog(page)).toContainText("Make Erin a viewer?");
  await button(page, "Make them a viewer").click();
  release?.();
  await says(page, "Erin is a viewer now. They're signed out, and sign in again.");
  await expect(dialog(page)).toHaveCount(0);
  await expect(fact(page, "Role")).toHaveText("Viewer");
  await expect(radio(page, "Viewer")).toBeChecked();
  await expect(page.locator("main")).not.toContainText(CHANGED);
});

test("P110 the lost phone, with mail, and /health failing: the result still says to wait for the email", async ({
  page,
  site,
}) => {
  await atErin(page, site);
  await page.route(`**${API}/health`, (route) => route.abort());
  await stolen(page).click();
  await expect(dialog(page)).toContainText("whoever has it can still ask for a sign-in link");
  await button(page, "Take them away").click();
  await expect(dialog(page)).toHaveCount(0);
  await says(page, "Once their email is safe, send them a new sign-in link");
});

test("P111 added by a person called 'you' who was removed since: said as somebody called you, never 'by you'", async ({
  page,
  site,
}) => {
  const pat = await site.add(PAT, "publisher", { name: "you" });
  const erin = await site.add(ERIN, "editor", { name: "Erin", by: pat });
  await start(page, site, `/cms/people/${erin}`);
  await expect(fact(page, "Added")).toContainText(`by ${PAT}`);
  await page.context().request.fetch(`${site.origin}${API}/users/${pat}`, {
    method: "DELETE",
    data: {},
    headers: { Origin: site.origin },
  });
  await page.reload();
  await expect(fact(page, "Added")).toContainText('by somebody called "you"');
  await expect(fact(page, "Added")).not.toContainText(/by you$/);
});

test.describe("a handed-over link, and the role changed under it", () => {
  test.use({ hasMail: false });
  test("P112 a link on the screen, and the same person back with a lower role: the link is gone", async ({
    page,
    site,
  }) => {
    const ada = await start(page, site);
    await inviteErin(page);
    await expect(once(page)).toBeVisible();
    await byPat(page, site, "PATCH", `users/${ada}`, { role: "viewer" });
    await site.signIn(page, ADA);
    await tabSeen(page);
    await says(page, "You need to be a publisher to see this.");
    await expect(once(page)).toHaveCount(0);
  });
});

test("P113 a role saved while the lists cannot be read: no role is claimed as saved, and Try again shows the role another admin set", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  await page.route(`**${API}/users/${erin}`, async (route) => {
    const response = await route.fetch();
    await page.route(`**${API}/users`, (r) => r.abort());
    await route.fulfill({ response });
  });
  await radio(page, "Publisher").check();
  await button(page, "Save the role").click();
  await expect(
    page.getByText("We couldn't load this. Check your connection.").first(),
  ).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Erin is an editor");
  await expect(page.locator("main")).not.toContainText("Erin is a publisher now");
  await page.unroute(`**${API}/users`);
  await byPat(page, site, "PATCH", `users/${erin}`, { role: "viewer" });
  await button(page, "Try again").click();
  await expect(fact(page, "Role")).toHaveText("Viewer");
  await expect(radio(page, "Viewer")).toBeChecked();
});

test("P115 a name too long for its button: after signing in again the button is focused, and the words name it", async ({
  page,
  site,
}) => {
  await start(page, site, "/cms/account");
  await device(page);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
  const erin = await site.add(ERIN, "editor", { name: `abc ${"d ".repeat(30)}e` });
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await old(site);
  const opener = page.getByRole("button", { name: /^Remove / });
  await opener.click();
  await button(page, "Remove them").click();
  await expect(heading(page, "Sign in again")).toBeFocused();
  await button(page, "Use a passkey").click();
  await expect(opener).toBeFocused();
  await expect(page.locator("main p.told")).toContainText('press "Remove ');
});

test("P116 a name with markup, quotes and a no-break space: after signing in again the button is focused, and the words name it", async ({
  page,
  site,
}) => {
  await start(page, site, "/cms/account");
  await device(page);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
  const erin = await site.add(ERIN, "editor", { name: 'A  "b" <i>\u00a0c\u200b' });
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await old(site);
  const opener = page.getByRole("button", { name: /^Remove / });
  await opener.click();
  await button(page, "Remove them").click();
  await expect(heading(page, "Sign in again")).toBeFocused();
  await button(page, "Use a passkey").click();
  await expect(opener).toBeFocused();
  await expect(page.locator("main p.told")).toContainText('press "Remove ');
});

test("P118 a role saved while the list is slow, and a lower one picked: asked as lower than the role saved", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  let armed = false;
  await page.route(`**${API}/users/${erin}`, async (route) => {
    const response = await route.fetch();
    if (!armed) {
      armed = true;
      await hold(page, "GET", "/users");
    }
    await route.fulfill({ response });
  });
  await radio(page, "Admin").check();
  await button(page, "Save the role").click();
  await expect(dialog(page)).toContainText("Make Erin an admin?");
  await button(page, "Make them an admin").click();
  await says(page, "Erin is an admin now.");
  // The list still says editor: the lower role is lower than the one saved, and is asked about.
  await radio(page, "Publisher").check();
  await button(page, "Save the role").click();
  await expect(dialog(page)).toContainText("Make Erin a publisher?");
});

test.describe("a lost phone taken with no mail, and the person looked at again", () => {
  test.use({ hasMail: false });
  test("P119 the result is told again as with no mail, not as one whose email is safe", async ({
    page,
    site,
  }) => {
    await atErin(page, site);
    await stolen(page).click();
    await button(page, "Take them away").click();
    await says(page, "Send them a new sign-in link, so that they can come back in.");
    await page.locator(".back a").click();
    await page.getByRole("link", { name: `Erin, ${ERIN}`, exact: true }).click();
    await expect(heading(page, "Erin")).toBeVisible();
    await expect(page.locator("main")).toContainText(
      "Erin is signed out everywhere, and has no passkey now.",
    );
    await expect(page.locator("main")).not.toContainText("Once their email is safe");
  });
});

// Round 3 rows, verbatim from the reviewers (lens A: P134 to P140; lens E: P122 to P133).
test("P122 the button that opened the question at the lower edge of the screen: after signing in again the words under it are seen", async ({
  page,
  site,
}) => {
  await start(page, site, "/cms/account");
  await device(page);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await expect(send(page)).toBeVisible();
  const { width, height } = page.viewportSize() ?? { width: 390, height: 900 };
  // Tall enough that the button needs no scroll, and its words do.
  await page.setViewportSize({ width, height: 3000 });
  const box = await send(page).boundingBox();
  await page.setViewportSize({ width, height: Math.ceil((box?.y ?? 0) + (box?.height ?? 0)) + 4 });
  await page.evaluate(() => scrollTo(0, 0));
  await old(site);
  await send(page).click();
  await button(page, "Use a passkey").click();
  await expect(send(page)).toBeFocused();
  await expect(page.locator("main p.told")).toBeInViewport({ ratio: 1 });
  await expect(send(page)).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width, height });
});

test("P123 somebody gone is said once, not at each look that follows", async ({ page, site }) => {
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await start(page, site);
  await site.get("/mail", { as: "hold" });
  await inviteErin(page, "carl@company.example");
  await expect(waiting(page)).toContainText("The email is on its way.");
  await row(page, ERIN).getByRole("link").click();
  await expect(heading(page, "Erin")).toBeFocused();
  await byPat(page, site, "DELETE", `users/${erin}`);
  const hear = await listen(page);
  const gone = "Erin was removed.";
  await expect(heading(page, "People")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("main")).toContainText(gone);
  await expect(said(page)).toContainText(gone);
  // The next look, of a mail that is still on its way, brings nothing new.
  await page.waitForResponse((r) => r.url().endsWith(`${API}/invites`), { timeout: 20_000 });
  await page.waitForTimeout(300);
  expect((await hear()).filter((words) => words.includes(gone))).toHaveLength(1);
});

test("P133 somebody gone, and another's mail sent after: the mail's news is what is heard last", async ({
  page,
  site,
}) => {
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await start(page, site);
  await site.get("/mail", { as: "hold" });
  await inviteErin(page, "carl@company.example");
  await expect(waiting(page)).toContainText("The email is on its way.");
  await row(page, ERIN).getByRole("link").click();
  await expect(heading(page, "Erin")).toBeFocused();
  await byPat(page, site, "DELETE", `users/${erin}`);
  const hear = await listen(page);
  await expect(said(page)).toContainText("Erin was removed.", { timeout: 20_000 });
  await site.get("/mail", { as: "ok" });
  await expect
    .poll(async () => (await hear()).join(" | "), { timeout: 25_000 })
    .toContain("The email to carl@company.example was sent.");
  await page.waitForTimeout(300);
  expect((await hear()).at(-1), (await hear()).join(" | ")).toBe(
    "The email to carl@company.example was sent.",
  );
});

test("P124 one's own removal, its answer slow, and a look meanwhile: not called somebody else's", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  await site.get("/mail", { as: "hold" });
  await send(page).click();
  await says(page, `A sign-in link is on its way to ${ERIN}.`);
  const hear = await listen(page);
  const release = await hold(page, "DELETE", `/users/${erin}`);
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  // The next look by itself finds her gone, before the removal is answered.
  await page.waitForResponse((r) => r.url().endsWith(`${API}/invites`), { timeout: 20_000 });
  await page.waitForTimeout(300);
  release();
  await expect(heading(page, "People")).toBeFocused();
  expect((await hear()).join(" | ")).not.toContain(CHANGED);
});

test("P125 a form's invite that never arrived, and one's own of another role from another tab: not called made", async ({
  page,
  site,
}) => {
  await start(page, site);
  await expect(rows(page)).toHaveCount(1);
  await button(page, "Invite somebody").click();
  await field(page).fill(ERIN);
  await radio(page, "Viewer").check();
  const other = await page.context().request.post(`${site.origin}${API}/invites`, {
    data: { email: ERIN, role: "admin" },
    headers: { Origin: site.origin },
  });
  expect(other.ok()).toBe(true);
  await lose(page, "POST", "/invites", "before");
  await button(page, "Invite them").click();
  await says(page, UNSURE);
  await expect(page.locator("main")).not.toContainText("is on its way to");
});

test("P126 a look asked before the role was saved, answered before the list after it: the saved role stays", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  await site.get("/mail", { as: "hold" });
  await send(page).click();
  await says(page, `A sign-in link is on its way to ${ERIN}.`);
  const early = await hold(page, "GET", "/users");
  await page.waitForRequest((r) => r.method() === "GET" && r.url().endsWith(`${API}/users`));
  await page.waitForTimeout(300);
  await page.unroute(`**${API}/users`);
  let late = (): void => undefined;
  await page.route(`**${API}/users/${erin}`, async (route) => {
    const response = await route.fetch();
    late = await hold(page, "GET", "/users");
    await route.fulfill({ response });
  });
  await radio(page, "Publisher").check();
  await button(page, "Save the role").click();
  await says(page, "Erin is a publisher now.");
  early();
  await page.waitForTimeout(500);
  const role = await fact(page, "Role").textContent();
  const isPicked = await radio(page, "Publisher").isChecked();
  late();
  expect([role, isPicked]).toEqual(["Publisher", true]);
  await expect(fact(page, "Role")).toHaveText("Publisher");
});

test("P127 the last of eight invites, after signing in again: the words and its button are both in view", async ({
  page,
  site,
}) => {
  await start(page, site, "/cms/account");
  await device(page);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
  for (let n = 0; n < 8; n += 1) {
    const made = await page.context().request.post(`${site.origin}${API}/invites`, {
      data: { email: `guest${n}@company.example`, role: "admin" },
      headers: { Origin: site.origin },
    });
    expect(made.ok()).toBe(true);
  }
  await page.goto(`${site.origin}/cms/people`);
  await expect(waiting(page)).toHaveCount(8);
  await expect(waiting(page).getByText("The email was sent.")).toHaveCount(8, { timeout: 15_000 });
  await old(site);
  const last = waiting(page).last().getByRole("button").first();
  await last.click();
  await button(page, "Use a passkey").click();
  await expect(last).toBeFocused();
  await expect(page.locator("main p.told")).toBeInViewport({ ratio: 0.9 });
  await expect(last).toBeInViewport({ ratio: 0.9 });
});

test("P128 somebody gone while a question is open: the focus is on the heading, not nowhere", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  await site.get("/mail", { as: "hold" });
  await send(page).click();
  await says(page, `A sign-in link is on its way to ${ERIN}.`);
  await button(page, "Remove Erin").click();
  await byPat(page, site, "DELETE", `users/${erin}`);
  await expect(dialog(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(heading(page, "People")).toBeFocused();
});

test("P129 somebody held, removed by a publisher: after signing in again the button named is the one there", async ({
  page,
  site,
}) => {
  await start(page, site, "/cms/account", "publisher");
  await device(page);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await site.get("/hold", { email: ERIN });
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await old(site);
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await button(page, "Use a passkey").click();
  await expect(button(page, "Remove Erin")).toBeFocused();
  await says(page, 'press "Remove Erin" again.');
});

test("P130 made an admin while the list is slow, and then a publisher: the question names what stops working", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  let armed = false;
  await page.route(`**${API}/users/${erin}`, async (route) => {
    const response = await route.fetch();
    if (!armed) {
      armed = true;
      await hold(page, "GET", "/users");
    }
    await route.fulfill({ response });
  });
  await radio(page, "Admin").check();
  await button(page, "Save the role").click();
  await button(page, "Make them an admin").click();
  await says(page, "Erin is an admin now.");
  await radio(page, "Publisher").check();
  await button(page, "Save the role").click();
  await expect(dialog(page)).toContainText(
    "Invites they sent for a publisher or an admin, that nobody has used, stop working. So do sign-in links they made for others.",
  );
});

test.describe("a lost phone, on a site with no mail", () => {
  test.use({ hasMail: false });
  test("P131 the question does not warn of an email that cannot let anybody in", async ({
    page,
    site,
  }) => {
    await atErin(page, site);
    await stolen(page).click();
    await expect(dialog(page)).toContainText("The passkeys on it stop working");
    await expect(dialog(page)).not.toContainText("ask for a sign-in link");
  });
  test("P132 whoever may make a new link is told that they can", async ({ page, site }) => {
    await start(page, site);
    await inviteErin(page);
    await expect(once(page)).toBeFocused();
    await expect(waiting(page)).toContainText(
      "Its link was shown once, to whoever made it. If it's lost, make a new one: the old one stops working.",
    );
  });
});

const withPasskey = async (page: Page, site: Site) => {
  const ada = await start(page, site, "/cms/account");
  await device(page);
  await button(page, "Add a passkey").click();
  await says(page, "The passkey is saved.");
  return ada;
};

test("P134 somebody removed by another admin, and another mail still on its way: said once, no more", async ({
  page,
  site,
}) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error).slice(0, 200)));
  await site.get("/mail", { as: "hold" });
  await start(page, site);
  await inviteErin(page, "carl@company.example");
  await expect(waiting(page)).toHaveCount(1);
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await expect(heading(page, "Erin")).toBeVisible();
  const hear = await listen(page);
  await button(page, "Remove Erin").click();
  await byPat(page, site, "DELETE", `users/${erin}`);
  await expect(dialog(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(heading(page, "People")).toBeFocused();
  // The looks after 8 and 16 seconds bring nothing new about Erin.
  await page.waitForTimeout(27_000);
  const heard = await hear();
  const gone = heard.filter((words) => words.includes("Erin was removed."));
  expect([gone.length, heard.filter((words) => words.includes(CHANGED)), errors]).toEqual([
    1,
    [],
    [],
  ]);
});

test("P135 one's own removal, slow, and a look meanwhile: not called somebody else's", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site);
  await site.get("/mail", { as: "hold" });
  await send(page).click();
  await says(page, `A sign-in link is on its way to ${ERIN}.`);
  const hear = await listen(page);
  const release = await hold(page, "DELETE", `/users/${erin}`);
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await page.waitForTimeout(9_000);
  const seen = await page.locator("main").innerText();
  release();
  await expect(heading(page, "People")).toBeVisible();
  // The answer that came after the landing adds nothing: the list names Erin once.
  await page.waitForTimeout(500);
  await expect(page.locator("main")).toContainText(
    "Nobody else here came in by an invite from Erin.",
  );
  expect(seen).not.toContain(CHANGED);
  expect((await hear()).filter((words) => words.includes(CHANGED))).toEqual([]);
});

test("P136 somebody removed while 'Sign in again' is open: after it nothing says that they are not removed yet", async ({
  page,
  site,
}) => {
  test.slow();
  await withPasskey(page, site);
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await page.goto(`${site.origin}/cms/people/${erin}`);
  await site.get("/mail", { as: "hold" });
  await send(page).click();
  await says(page, `A sign-in link is on its way to ${ERIN}.`);
  await old(site);
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await expect(heading(page, "Sign in again")).toBeFocused();
  // The passkey's answer is let go after Erin is gone and the screen has been left for the list.
  const release = await hold(page, "POST", "/auth/passkey/finish");
  const hear = await listen(page);
  await button(page, "Use a passkey").click();
  await byPat(page, site, "DELETE", `users/${erin}`);
  await expect(heading(page, "People")).toBeFocused({ timeout: 20_000 });
  await expect(said(page)).toContainText("Erin was removed.");
  release();
  await page.waitForTimeout(1_000);
  expect((await hear()).join("\n")).not.toContain("not removed yet");
  expect((await hear()).join("\n")).not.toContain("You're signed in");
  await expect(said(page)).toContainText("Erin was removed.");
});

test("P137 one's own removal whose answer and lists were lost, and a look that finds it done: whom to look at is still told", async ({
  page,
  site,
}) => {
  const { erin } = await atErin(page, site, "admin");
  await site.add("carl@company.example", "editor", { name: "Carl", by: erin });
  await site.get("/mail", { as: "hold" });
  await send(page).click();
  await says(page, `A sign-in link is on its way to ${ERIN}.`);
  const back = await lose(page, "DELETE", `/users/${erin}`, "after", true);
  await button(page, "Remove Erin").click();
  await button(page, "Remove them").click();
  await expect(dialog(page).getByText(UNSURE).first()).toBeVisible();
  await back();
  await expect(dialog(page)).toHaveCount(0, { timeout: 40_000 });
  await expect(page.locator("main")).not.toContainText(CHANGED);
  // Whether it went there by itself or not.
  if (new URL(page.url()).pathname !== "/cms/people") await page.locator(".back a").click();
  // Once: removed by one press and also seen gone at a look, it is still one removal.
  await expect(page.locator("main")).toContainText(
    "These came in by an invite from Erin. Look at each",
  );
});

test("P138 eight invites: after signing in again the words and the row's button are both in view", async ({
  page,
  site,
}) => {
  await withPasskey(page, site);
  for (let n = 1; n <= 8; n += 1) {
    const data = { email: `guest-${n}@company.example`, role: "admin" };
    const headers = { Origin: site.origin };
    await page.context().request.post(`${site.origin}${API}/invites`, { data, headers });
  }
  for (const n of [1, 4, 8]) {
    await page.goto(`${site.origin}/cms/people`);
    const its = button(page, `Send again, for guest-${n}@company.example`);
    await expect(its).toBeVisible();
    await old(site);
    await its.click();
    await button(page, "Use a passkey").click();
    await expect(its).toBeFocused();
    await page.waitForTimeout(200);
    const words = page.locator("main p.told").filter({ hasText: "You're signed in." });
    await expect.soft(words, `words ${n}`).toBeInViewport({ ratio: 1 });
    await expect.soft(its, `button ${n}`).toBeInViewport({ ratio: 1 });
    // Beside its button, in its own row, and not again at the top.
    const row = waiting(page).filter({ hasText: `guest-${n}@company.example` });
    await expect(row.locator("p.told")).toHaveText(/^You're signed in\./);
    await expect(words).toHaveCount(1);
  }
});

test("P139 a person removed since the list was drawn: said once, with no error, and the app goes on", async ({
  page,
  site,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await start(page, site);
  await expect(rows(page)).toHaveCount(2);
  await byPat(page, site, "DELETE", `users/${erin}`);
  const hear = await listen(page);
  await row(page, ERIN).getByRole("link").click();
  await says(page, "Erin was removed.");
  await expect(heading(page, "People")).toBeFocused();
  expect(errors).toEqual([]);
  // Said with the count, once the list was read again: later than it is shown.
  await expect(said(page)).toContainText("Erin was removed.");
  expect((await hear()).filter((words) => words.includes("Erin was removed."))).toHaveLength(1);
});

test("P140 at the screen of somebody who is gone, what is said after is heard", async ({
  page,
  site,
}) => {
  const erin = await site.add(ERIN, "editor", { name: "Erin" });
  await start(page, site);
  await byPat(page, site, "DELETE", `users/${erin}`);
  await row(page, ERIN).getByRole("link").click();
  await says(page, "Erin was removed.");
  await page.waitForTimeout(500);
  // The session has a minute left: the page warns of it.
  const { session } = await api<{ session: { ends_at: string } }>(page.context(), site, "me");
  await page.route(`**${API}/me`, async (route) => {
    const response = await route.fetch();
    const me = await response.json();
    me.session = { ...session, ends_at: new Date(Date.now() + 60_000).toISOString() };
    await route.fulfill({ response, json: me });
  });
  await tabSeen(page);
  await expect(
    page
      .locator("main, body")
      .getByText(/signed out at/)
      .first(),
  ).toBeAttached();
  await page.waitForTimeout(500);
  await expect(said(page)).toContainText("You'll be signed out at");
});

test("P141 Send again that is not allowed any more: the words are at the top, where the focus goes", async ({
  page,
  site,
}) => {
  await start(page, site);
  await inviteErin(page);
  await expect(waiting(page)).toContainText("The email was sent.", { timeout: 10_000 });
  await refuse(page, "/invites", 403, "not_allowed", "You need to be an admin to do this.");
  await button(page, `Send again, for ${ERIN}`).click();
  await says(page, `${CHANGED} The list shows how it is now.`);
  await expect(heading(page, "People")).toBeFocused();
  await expect(waiting(page).locator("p.told")).toHaveCount(0);
});
