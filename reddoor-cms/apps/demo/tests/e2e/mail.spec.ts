// Tests B of docs/tasks/11-mail.md: signing in by mail in a browser, as the screens of task 18 will.
// The mail goes nowhere: the server shows what was sent. One server and one empty site for each test.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import type { MailMessage } from "@reddoorla/cms-core";
import { readMail } from "@reddoorla/cms-core/testing";

const API = "/cms/api/v1";

interface Site {
  origin: string;
  /** A link that task 12 would mail. */
  invite: (query: Record<string, string>) => Promise<string>;
  /** The mails that were sent, once there are `n`. */
  mails: (n: number) => Promise<ReturnType<typeof readMail>[]>;
}

const test = base.extend<{ site: Site }>({
  // eslint-disable-next-line no-empty-pattern
  site: async ({}, use) => {
    const code = randomBytes(32).toString("hex");
    const server: ChildProcess = spawn(
      process.execPath,
      ["tests/passkeys/server.ts", code, "mail"],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const [line] = (await once(server.stdout as NodeJS.ReadableStream, "data")) as [Buffer];
    const port = Number(String(line));
    const get = (path: string) => fetch(`http://127.0.0.1:${port}${path}`);
    const mails = async () => (await (await get("/mails")).json()) as MailMessage[];
    await use({
      origin: `http://localhost:${port}`,
      invite: async (query) =>
        (await get(`/make-link?${new URLSearchParams({ emailed: "1", ...query })}`)).text(),
      mails: async (n) => {
        await expect.poll(async () => (await mails()).length).toBe(n);
        return (await mails()).map(readMail);
      },
    });
    server.kill();
    await once(server, "exit");
  },
});
test.beforeEach(() => {
  test.skip(test.info().project.name !== "1280", "No screen: the same calls at each width.");
});

const open = async (browser: Browser, address: string) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto(address);
  return page;
};
const post = (page: Page, path: string, body: unknown) =>
  page.evaluate(
    async ([where, sent]) => {
      const headers = { "Content-Type": "application/json" };
      const answer = await fetch(String(where), {
        ...{ method: "POST", headers, body: JSON.stringify(sent) },
      });
      return [answer.status, (await answer.json()) as unknown] as const;
    },
    [`${API}${path}`, body] as const,
  );
const me = (page: Page) =>
  page.evaluate(async (where) => {
    const answer = await fetch(where);
    if (!answer.ok) return answer.status;
    return ((await answer.json()) as { person: { email: string; role: string } }).person;
  }, `${API}/me`);
const erin = { email: "erin@example.com", role: "editor" };
/** Somebody who has an account and no passkey. */
async function join(page: Page, site: Site) {
  const token = await site.invite(erin);
  expect(await post(page, "/auth/invite", { token })).toEqual([
    200,
    { kind: "invite", email: erin.email, without_passkey: true },
  ]);
  expect(await post(page, "/auth/invite/continue", { token })).toEqual([200, {}]);
  expect(await me(page)).toBe(401);
}

test("B1 an emailed invite continued without a passkey, then a code typed in the same tab", async ({
  browser,
  site,
}) => {
  const page = await open(browser, `${site.origin}/cms`);
  await join(page, site);
  expect(await post(page, "/auth/email", { email: erin.email })).toEqual([200, {}]);
  const [mail] = await site.mails(1);
  const code = String(mail?.code).toLowerCase().replace("-", " ");
  expect(await post(page, "/auth/code", { email: erin.email, code })).toEqual([200, {}]);
  expect(await me(page)).toMatchObject(erin);
  const [cookie, ...more] = await page.context().cookies();
  expect([cookie?.name, cookie?.httpOnly, cookie?.secure, more]).toEqual([
    ...["__Host-cms-session", true, true, []],
  ]);
});

test("B2 the link, opened in another browser: its token is in no request until the button", async ({
  browser,
  site,
}) => {
  const asking = await open(browser, `${site.origin}/cms`);
  await join(asking, site);
  await post(asking, "/auth/email", { email: erin.email, to: "/cms/help" });
  const [mail] = await site.mails(1);
  const { address, token } = mail as ReturnType<typeof readMail>;
  expect(address.origin).toBe(site.origin);

  const page = await (await browser.newContext()).newPage();
  const seen: string[] = [];
  page.on("request", (request) => {
    seen.push(`${request.url()} ${JSON.stringify(request.headers())}`);
  });
  await page.goto(address.href);
  await page.reload();
  // A scanner that opens it, scripts and all, has used nothing up; and no address or header had it.
  expect(seen.length).toBeGreaterThan(2);
  expect(seen.join("\n")).not.toContain(token);
  const [given, to] = await page.evaluate(() => {
    const fragment = new URLSearchParams(location.hash.slice(1));
    return [fragment.get("token"), fragment.get("to")];
  });
  expect([given, to]).toEqual([token, "/cms/help"]);
  expect(await post(page, "/auth/link", { token: given })).toEqual([
    200,
    { state: "usable", email: erin.email },
  ]);
  expect(await me(page)).toBe(401);
  expect(await post(page, "/auth/link/finish", { token: given })).toEqual([200, {}]);
  expect(await me(page)).toMatchObject(erin);
  // The tab that asked is signed in by neither, and the code went with the link.
  expect(await me(asking)).toBe(401);
  const code = mail?.code;
  expect((await post(asking, "/auth/code", { email: erin.email, code }))[0]).toBe(401);
});

test("B3 a page of the public host can use neither the link nor the code", async ({
  browser,
  site,
}) => {
  const page = await open(browser, `${site.origin}/cms`);
  await join(page, site);
  await post(page, "/auth/email", { email: erin.email });
  const [mail] = await site.mails(1);
  await page.goto(site.origin.replace("localhost", "127.0.0.1"));
  const tried = await page.evaluate(
    async ([origin, token, code, email]) => {
      const send = (path: string, body: object, type: string) =>
        fetch(`${origin}/cms/api/v1/auth/${path}`, {
          ...{ method: "POST", credentials: "include", headers: { "Content-Type": type } },
          body: JSON.stringify(body),
        }).then(
          (answer) => answer.status,
          (error: Error) => error.name,
        );
      return [
        await send("link/finish", { token }, "application/json"),
        await send("link/finish", { token }, "text/plain"),
        await send("code", { email, code }, "application/json"),
      ];
    },
    [site.origin, mail?.token, mail?.code, erin.email],
  );
  expect(tried).toEqual(["TypeError", "TypeError", "TypeError"]);
  // Nothing was spent.
  await page.goto(`${site.origin}/cms`);
  expect(await me(page)).toBe(401);
  expect(await post(page, "/auth/link/finish", { token: mail?.token })).toEqual([200, {}]);
});
