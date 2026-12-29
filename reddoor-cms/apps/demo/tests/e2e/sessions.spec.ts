// Tests B of docs/tasks/09-sessions.md: what a browser does with the session's cookie.
import { expect, test, type Page } from "@playwright/test";
import { SESSIONS, SESSIONS_PUBLIC } from "./helpers.ts";

const API = "/cms/api/v1";
const NAME = "__Host-cms-session";
const DAY = 24 * 60 * 60;

/** Asks from the page itself, as the editor does. Zero is an answer the page may not see. */
const ask = (page: Page, method: string, address: string) =>
  page.evaluate(
    async ([how, where]) => {
      const headers: Record<string, string> =
        how === "GET" ? {} : { "Content-Type": "application/json" };
      const init = { method: how, headers, credentials: "include" } as const;
      return fetch(String(where), init).then(
        async (answer) => [answer.status, (await answer.json()) as unknown] as const,
        () => [0, null] as const,
      );
    },
    [method, address],
  );
const mine = async (page: Page) =>
  (await page.context().cookies(SESSIONS)).filter(({ name }) => name === NAME);

test("B1 the browser keeps the cookie for 30 days, out of a script's reach, until sign out", async ({
  page,
}) => {
  await page.goto(`${SESSIONS}/start`);
  const [cookie, ...more] = await mine(page);
  expect(more).toEqual([]);
  expect(cookie).toMatchObject({
    ...{ domain: "127.0.0.1", path: "/", httpOnly: true, secure: true, sameSite: "Lax" },
  });
  expect(Math.abs((cookie?.expires ?? 0) - Date.now() / 1000 - 30 * DAY)).toBeLessThan(60);

  const seen = await page.evaluate((name) => {
    document.cookie = `${name}=planted; Path=/; Secure`;
    document.cookie = `${name}=; Path=/; Secure; Max-Age=0`;
    return document.cookie;
  }, NAME);
  expect(seen).toBe("");
  expect(await mine(page)).toEqual([cookie]);

  const [status, me] = await ask(page, "GET", `${API}/me`);
  expect(status).toBe(200);
  expect(me).toMatchObject({ person: { role: "editor" }, session: { can_stay: true } });
  expect((await ask(page, "POST", `${API}/auth/stay`))[0]).toBe(200);
  // Neither of them sent it again.
  expect(await mine(page)).toEqual([cookie]);

  expect(await ask(page, "POST", `${API}/auth/sign-out`)).toEqual([200, {}]);
  expect(await mine(page)).toEqual([]);
  expect((await ask(page, "GET", `${API}/me`))[0]).toBe(401);
  expect((await ask(page, "POST", `${API}/auth/sign-out`))[0]).toBe(200);
  // The old one, put back by hand, is over too.
  if (cookie !== undefined) await page.context().addCookies([cookie]);
  expect((await ask(page, "GET", `${API}/me`))[0]).toBe(401);
});

test("B2 another site can neither use the session nor end it", async ({ page }) => {
  await page.goto(`${SESSIONS}/start`);
  const [cookie] = await mine(page);
  await page.goto(`${SESSIONS_PUBLIC}/`);
  for (const [method, path] of [
    ["GET", "me"],
    ["POST", "auth/sign-out"],
    ["POST", "auth/sign-out-everywhere"],
  ]) {
    expect(await ask(page, String(method), `${SESSIONS}${API}/${path}`)).toEqual([0, null]);
  }
  for (const path of ["sign-out", "sign-out-everywhere"]) {
    await page.goto(`${SESSIONS_PUBLIC}/`);
    const answered = page.waitForResponse(`${SESSIONS}${API}/auth/${path}`);
    await page.evaluate((action) => {
      const form = document.createElement("form");
      Object.assign(form, { method: "post", action, enctype: "text/plain" });
      document.body.append(form);
      form.submit();
    }, `${SESSIONS}${API}/auth/${path}`);
    expect((await answered).status()).toBe(415);
    await page.waitForURL(`${SESSIONS}${API}/auth/${path}`);
  }
  expect(await mine(page)).toEqual([cookie]);
  await page.goto(`${SESSIONS}/`);
  expect((await ask(page, "GET", `${API}/me`))[0]).toBe(200);
});

test("B3 signing in again takes the old session's place", async ({ page }) => {
  await page.goto(`${SESSIONS}/start`);
  const [first] = await mine(page);
  await page.goto(`${SESSIONS}/start`);
  const [second, ...more] = await mine(page);
  expect(more).toEqual([]);
  expect(second?.value).not.toBe(first?.value);
  const as = async (value: string | undefined) => {
    const headers = { Cookie: `${NAME}=${value}` };
    return (await fetch(`${SESSIONS}${API}/me`, { headers })).status;
  };
  expect([await as(first?.value), await as(second?.value)]).toEqual([401, 200]);
});

test("B4 a cookie whose name starts with a no-break space is another name, and gives nobody in", async ({
  browser,
  page,
}) => {
  test.skip(test.info().project.name !== "1280", "The same attack at each width says nothing new.");
  // Another browser signs in, and its token is what a host of the same domain would plant.
  const other = await browser.newContext();
  const stranger = await other.newPage();
  await stranger.goto(`${SESSIONS}/start`);
  const [theirs] = await mine(stranger);
  await other.close();
  // The test server sets it under a name that starts with the raw byte 0xA0, as a browser keeps it.
  const plant = () => page.goto(`${SESSIONS}/plant?v=${String(theirs?.value)}`);

  // Nobody is signed in here, and the odd name is not a session.
  await plant();
  expect((await ask(page, "GET", `${API}/me`))[0]).toBe(401);

  // Signed in here, the odd name beside the real cookie changes nothing.
  await page.goto(`${SESSIONS}/start`);
  await plant();
  expect((await ask(page, "GET", `${API}/me`))[0]).toBe(200);
  expect(await ask(page, "POST", `${API}/auth/sign-out`)).toEqual([200, {}]);
  expect((await ask(page, "GET", `${API}/me`))[0]).toBe(401);
});

test("B5 a page elsewhere that opens the editor is cut off from its window, so cannot keep the editor signed in", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "1280", "The same window at each width says nothing new.");
  // Another site, by a click: its page opens the editor's address in a window it keeps.
  await page.goto(`${SESSIONS_PUBLIC}/`);
  await page.evaluate((target) => {
    const button = document.createElement("button");
    button.id = "open-editor";
    button.textContent = "Open";
    button.addEventListener("click", () => {
      (window as { editorWindow?: Window | null }).editorWindow = window.open(target, "_blank");
    });
    document.body.append(button);
  }, `${SESSIONS}${API}/me`);
  await page.locator("#open-editor").click();
  // To the page that opened it, the window is closed: it can send it nowhere any more.
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as { editorWindow?: Window | null }).editorWindow?.closed === true,
      ),
    )
    .toBe(true);
});
