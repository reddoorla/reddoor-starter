// Tests B of docs/tasks/10-setup-and-passkeys.md: real passkeys, made and used by the browser with
// a device it makes up. One server and one empty site for each test.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import { TestBrowser } from "@reddoorla/cms-core/testing";
import { EDITOR, SIGNED_IN } from "./helpers.ts";

const API = "/cms/api/v1";
const NAME = "__Host-cms-session";

interface Site {
  origin: string;
  code: string;
  link: (query: Record<string, string>) => Promise<string>;
}

const test = base.extend<{ site: Site }>({
  // Playwright reads the first argument for what is asked of it: nothing.
  // eslint-disable-next-line no-empty-pattern
  site: async ({}, use) => {
    const code = randomBytes(32).toString("hex");
    const server: ChildProcess = spawn(process.execPath, ["tests/passkeys/server.ts", code], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const [line] = (await once(server.stdout as NodeJS.ReadableStream, "data")) as [Buffer];
    const port = Number(String(line));
    const origin = `http://localhost:${port}`;
    await use({
      ...{ origin, code },
      link: async (query) =>
        (await fetch(`http://127.0.0.1:${port}/make-link?${new URLSearchParams(query)}`)).text(),
    });
    server.kill();
    await once(server, "exit");
  },
});
test.beforeEach(() => {
  test.skip(test.info().project.name !== "1280", "No screen: the same calls at each width.");
});

/** A browser of its own, on the editor's origin, with a device that holds passkeys. */
async function open(browser: Browser, site: Site) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${site.origin}/`);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      ...{ protocol: "ctap2", transport: "internal", hasResidentKey: true },
      ...{ hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    },
  });
  /** Whether the person passes the device's own check: a finger that is not theirs, or Cancel. */
  const verified = (isUserVerified: boolean) =>
    cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified });
  const held = async () =>
    (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials;
  /** Takes one of the device's passkeys away, as a device does when its person removes it. */
  const drop = (credentialId: string) =>
    cdp.send("WebAuthn.removeCredential", { authenticatorId, credentialId: credentialId });
  return { context, page, verified, held, drop };
}

const ask = (page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(
    async ([how, where, sent]) => {
      const headers: Record<string, string> =
        how === "GET" ? {} : { "Content-Type": "application/json" };
      const answer = await fetch(String(where), {
        ...{ method: String(how), headers },
        ...(sent === undefined ? {} : { body: JSON.stringify(sent) }),
      });
      return [answer.status, (await answer.json()) as unknown] as const;
    },
    [method, `${API}${path}`, body] as const,
  );

/** Both steps, as the editor app will do them. The name of the browser's error when it is stopped. */
const ceremony = (page: Page, first: string, last: string, body: Record<string, unknown> = {}) =>
  page.evaluate(
    async ([start, finish, sent]) => {
      const post = async (where: string, what: unknown) => {
        const headers = { "Content-Type": "application/json" };
        const init = { method: "POST", headers, body: JSON.stringify(what) };
        const answer = await fetch(where, init);
        return [answer.status, await answer.json()] as [number, { options: never }];
      };
      const [status, said] = await post(start, sent);
      if (status !== 200) return [status, said as unknown] as const;
      try {
        const credential = start.endsWith("/auth/passkey")
          ? await navigator.credentials.get({
              publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(said.options),
            })
          : await navigator.credentials.create({
              publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(said.options),
            });
        const answer = (credential as PublicKeyCredential).toJSON() as unknown;
        const [done, end] = await post(finish, { ...sent, answer });
        return [done, end as unknown] as const;
      } catch (error) {
        return [(error as Error).name, null] as const;
      }
    },
    [`${API}${first}`, `${API}${last}`, body] as const,
  );
const setUp = (page: Page, site: Site, email = "admin@example.com") =>
  ceremony(page, "/setup", "/setup/finish", { code: site.code, email });
const follow = (page: Page, token: string) =>
  ceremony(page, "/auth/invite/passkey", "/auth/invite/finish", { token });
const comeBack = (page: Page) => ceremony(page, "/auth/passkey", "/auth/passkey/finish");
const add = (page: Page, name: string) =>
  ceremony(page, "/me/passkeys", "/me/passkeys/new/finish", { name });
const signOut = async (page: Page) => {
  expect(await ask(page, "POST", "/auth/sign-out")).toEqual([200, {}]);
  expect((await ask(page, "GET", "/me"))[0]).toBe(401);
};
const me = async (page: Page) => {
  const [status, body] = await ask(page, "GET", "/me");
  expect(status).toBe(200);
  return (body as { person: { id: string; email: string; role: string } }).person;
};
const mine = async (page: Page) =>
  ((await ask(page, "GET", "/me/passkeys"))[1] as { passkeys: { id: string; name: string }[] })
    .passkeys;

test("B1 setup after a cancelled prompt, then a return with the passkey", async ({
  browser,
  site,
}) => {
  const { page, context, verified, held } = await open(browser, site);
  await verified(false);
  expect(await setUp(page, site)).toEqual(["NotAllowedError", null]);
  expect(await context.cookies()).toEqual([]);
  await verified(true);
  expect(await setUp(page, site)).toEqual([200, {}]);
  const admin = await me(page);
  expect(admin).toMatchObject({ email: "admin@example.com", role: "admin" });
  const [cookie, ...more] = await context.cookies();
  expect([cookie?.name, cookie?.httpOnly, cookie?.secure, more]).toEqual([NAME, true, true, []]);
  // The device holds it under the person's id, so it can be offered with no address asked for.
  const [passkey] = await held();
  expect(passkey).toMatchObject({ rpId: "localhost", isResidentCredential: true });
  // The handle is the person's id, a dot, and random bytes (rule 16).
  expect(Buffer.from(String(passkey?.userHandle), "base64").toString().split(".")[0]).toBe(
    admin.id,
  );

  expect((await setUp(page, site, "b@example.com"))[0]).toBe(404);
  await signOut(page);
  await verified(false);
  expect(await comeBack(page)).toEqual(["NotAllowedError", null]);
  await verified(true);
  expect(await comeBack(page)).toEqual([200, {}]);
  expect(await me(page)).toEqual(admin);
});

test("B2 an invite, cancelled once, in a browser that is signed in as somebody else", async ({
  browser,
  site,
}) => {
  const { page, verified } = await open(browser, site);
  expect(await setUp(page, site)).toEqual([200, {}]);
  const admin = await me(page);
  const token = await site.link({ email: "erin@example.com", role: "editor" });
  expect(await ask(page, "POST", "/auth/invite", { token })).toEqual([
    200,
    { kind: "invite", email: "erin@example.com", without_passkey: false },
  ]);
  await verified(false);
  expect(await follow(page, token)).toEqual(["NotAllowedError", null]);
  expect(await me(page)).toEqual(admin);
  await verified(true);
  expect(await follow(page, token)).toEqual([200, {}]);
  expect(await me(page)).toMatchObject({ email: "erin@example.com", role: "editor" });
  expect((await follow(page, token))[1]).toEqual({
    error: { code: "link_used", message: "This invite has been used. Sign in." },
  });
});

test("B3 a second passkey, saved by a link on another device, is removed; the first stays", async ({
  browser,
  site,
}) => {
  const one = await open(browser, site);
  expect(await setUp(one.page, site)).toEqual([200, {}]);
  const admin = await me(one.page);
  // The device that has one already is not asked to make another.
  expect(await add(one.page, "Again")).toEqual(["InvalidStateError", null]);

  const two = await open(browser, site);
  const token = await site.link({ email: "admin@example.com", user: admin.id });
  expect(await follow(two.page, token)).toEqual([200, {}]);
  expect(await me(two.page)).toEqual(admin);
  const [first, second, ...more] = await mine(one.page);
  expect(more).toEqual([]);
  expect(await ask(one.page, "DELETE", `/me/passkeys/${second?.id}`)).toEqual([200, {}]);
  // The other browser is signed out, and its passkey is dead.
  expect((await ask(two.page, "GET", "/me"))[0]).toBe(401);
  expect((await comeBack(two.page))[0]).toBe(401);
  expect((await ask(one.page, "DELETE", `/me/passkeys/${first?.id}`))[0]).toBe(409);
  await signOut(one.page);
  expect(await comeBack(one.page)).toEqual([200, {}]);
  expect(await me(one.page)).toEqual(admin);
});

test("B4 a passkey added under Account, on a second device of the same browser", async ({
  browser,
  site,
}) => {
  const { page, context } = await open(browser, site);
  expect(await setUp(page, site)).toEqual([200, {}]);
  const admin = await me(page);
  const [cookie] = await context.cookies();
  const other = await open(browser, site);
  if (cookie !== undefined) await other.context.addCookies([cookie]);
  expect((await add(other.page, "Desk"))[0]).toBe(201);
  expect((await mine(page)).map(({ name }) => name)).toEqual([null, "Desk"]);
  await signOut(other.page);
  expect(await comeBack(other.page)).toEqual([200, {}]);
  expect(await me(other.page)).toEqual(admin);
});

test("B5 the public host cannot make or use a passkey of the editor's", async ({
  browser,
  site,
}) => {
  const { page } = await open(browser, site);
  expect(await setUp(page, site)).toEqual([200, {}]);
  const [, signIn] = await ask(page, "POST", "/auth/passkey", {});
  const [, make] = await ask(page, "POST", "/me/passkeys", {});
  await page.goto(site.origin.replace("localhost", "www.localhost"));
  const stopped = await page.evaluate(
    async ([asked, adding]) => {
      // One after the other: a second request made while the first is pending is not what is tested.
      const signing = await navigator.credentials
        .get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(asked as never) })
        .then(
          () => "signed",
          (error: Error) => error.name,
        );
      const making = await navigator.credentials
        .create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(adding as never) })
        .then(
          () => "made",
          (error: Error) => error.name,
        );
      return [signing, making];
    },
    [(signIn as { options: unknown }).options, (make as { options: unknown }).options] as const,
  );
  expect(stopped).toEqual(["SecurityError", "SecurityError"]);
  await page.goto(site.origin.replace("localhost", "127.0.0.1"));
  expect((await ask(page, "POST", "/auth/passkey", {}))[0]).toBe(404);
});

test("B7 a sign-in link followed on the device that has the passkey is refused, and spends nothing", async ({
  browser,
  site,
}) => {
  const one = await open(browser, site);
  expect(await setUp(one.page, site)).toEqual([200, {}]);
  const admin = await me(one.page);
  await signOut(one.page);
  const token = await site.link({ email: "admin@example.com", user: admin.id });
  expect(await follow(one.page, token)).toEqual(["InvalidStateError", null]);
  // The link is still there for another device, and the passkey on this one still signs in.
  const two = await open(browser, site);
  expect(await follow(two.page, token)).toEqual([200, {}]);
  expect(await me(two.page)).toEqual(admin);
  expect(await comeBack(one.page)).toEqual([200, {}]);
  expect(await me(one.page)).toEqual(admin);
});

test("B8 a second tab's options, asked before the first finish, make a passkey the server refuses; the first still signs in", async ({
  browser,
  site,
}) => {
  const admin = await open(browser, site);
  expect(await setUp(admin.page, site)).toEqual([200, {}]);
  const id = (await me(admin.page)).id;
  const token = await site.link({ email: "x@b.co", user: id });
  const o = await open(browser, site);
  // The stale options: asked before the link is used, so the device has no passkey to exclude.
  const [, asked] = await ask(o.page, "POST", "/auth/invite/passkey", { token });
  const stale = (asked as { options: unknown }).options;
  expect(await follow(o.page, token)).toEqual([200, {}]);
  const [first] = await o.held();
  expect(await o.held()).toHaveLength(1);
  // The second prompt, made from the stale options, saves a passkey of its own: the handle is new.
  const answer = await o.page.evaluate(async (options) => {
    const credential = await navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options as never),
    });
    return (credential as PublicKeyCredential).toJSON() as unknown;
  }, stale);
  expect(await o.held()).toHaveLength(2);
  const [refused] = await ask(o.page, "POST", "/auth/invite/finish", { token, answer });
  expect(refused).toBe(410);
  // The refused one is dead on this device: dropped from the chooser, the first still signs the person in.
  const dead = (await o.held()).filter((c) => c.credentialId !== first?.credentialId);
  expect(dead).toHaveLength(1);
  for (const { credentialId } of dead) await o.drop(credentialId);
  await signOut(o.page);
  expect(await comeBack(o.page)).toEqual([200, {}]);
  expect(await me(o.page)).toEqual(await me(admin.page));
});

test("B9 two links, both prompts open on one new device: the older finish is refused, and the first passkey still signs in", async ({
  browser,
  site,
}) => {
  const a = await open(browser, site);
  expect(await setUp(a.page, site)).toEqual([200, {}]);
  const id = (await me(a.page)).id;
  const [older, newer] = [
    await site.link({ email: "x@b.co", user: id }),
    await site.link({ email: "x@b.co", user: id }),
  ];
  const o = await open(browser, site);
  const [, asked] = await ask(o.page, "POST", "/auth/invite/passkey", { token: older });
  const stale = (asked as { options: unknown }).options;
  expect(await follow(o.page, newer)).toEqual([200, {}]);
  const [first] = await o.held();
  const answer = await o.page.evaluate(async (options) => {
    const credential = await navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options as never),
    });
    return (credential as PublicKeyCredential).toJSON() as unknown;
  }, stale);
  const [refused] = await ask(o.page, "POST", "/auth/invite/finish", { token: older, answer });
  expect(refused).toBe(410);
  // The device holds two now, and the second is dead: the server never saved it. Dropped from the
  // chooser, the first is the one that signs in. (Left there, the chooser may offer the dead one.)
  const dead = (await o.held()).filter((c) => c.credentialId !== first?.credentialId);
  expect(dead).toHaveLength(1);
  for (const { credentialId } of dead) await o.drop(credentialId);
  await signOut(o.page);
  expect(await comeBack(o.page)).toEqual([200, {}]);
  expect(await me(o.page)).toEqual(await me(a.page));
});

test("B10 one tab: the finish is slow, the person reloads and presses again; the first passkey still signs in", async ({
  browser,
  site,
}) => {
  const a = await open(browser, site);
  expect(await setUp(a.page, site)).toEqual([200, {}]);
  const token = await site.link({ email: "x@b.co", user: (await me(a.page)).id });
  const o = await open(browser, site);
  // The first finish reaches the server only once the reloaded page has asked for its options.
  const [asked, finished] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  await o.page.route(
    `**${API}/auth/invite/finish`,
    async (route) => {
      await asked.promise;
      const response = await route.fetch();
      await route.fulfill({ response }).catch(() => undefined);
      finished.resolve();
    },
    { times: 1 },
  );
  void follow(o.page, token).catch(() => undefined);
  await expect.poll(async () => (await o.held()).length).toBe(1);
  const good = Buffer.from(String((await o.held())[0]?.credentialId), "base64");
  await o.page.waitForTimeout(300);
  await o.page.reload();
  const [, again] = await ask(o.page, "POST", "/auth/invite/passkey", { token });
  asked.resolve();
  await finished.promise;
  const answer = await o.page.evaluate(
    async (options) => {
      const credential = await navigator.credentials.create({
        publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options as never),
      });
      return (credential as PublicKeyCredential).toJSON() as unknown;
    },
    (again as { options: unknown }).options,
  );
  expect((await ask(o.page, "POST", "/auth/invite/finish", { token, answer }))[0]).toBe(410);
  // Both are in the device's chooser; the person picks the one that was saved.
  expect(await o.held()).toHaveLength(2);
  const [, signIn] = await ask(o.page, "POST", "/auth/passkey", {});
  const signed = await o.page.evaluate(
    async ([options, id]) => {
      const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON({
        ...(options as object),
        allowCredentials: [{ id, type: "public-key" }],
      } as never);
      const credential = await navigator.credentials.get({ publicKey });
      return (credential as PublicKeyCredential).toJSON() as unknown;
    },
    [(signIn as { options: unknown }).options, good.toString("base64url")] as const,
  );
  expect(await ask(o.page, "POST", "/auth/passkey/finish", { answer: signed })).toEqual([200, {}]);
  expect(await me(o.page)).toEqual(await me(a.page));
});

test("B6 the built site finds the passkey library, and is closed to setup without a code", async ({
  request,
}) => {
  const post = (origin: string, path: string, data: unknown) =>
    request.post(`${origin}${API}${path}`, { headers: { Origin: origin }, data });
  const asked = await post(SIGNED_IN, "/auth/passkey", {});
  expect(asked.status()).toBe(200);
  const { options } = (await asked.json()) as { options: { challenge: string; rpId: string } };
  expect(options.rpId).toBe("127.0.0.1");
  const device = new TestBrowser(SIGNED_IN);
  const rp = { id: options.rpId };
  const { passkey } = device.create({ ...options, rp, user: { id: "AAAA" } });
  const answer = device.get(passkey, options);
  expect((await post(SIGNED_IN, "/auth/passkey/finish", { answer })).status()).toBe(401);
  expect((await post(SIGNED_IN, "/setup", { code: "a" })).status()).toBe(404);
  // The demo's own database can only be read.
  expect((await post(EDITOR, "/auth/passkey", {})).status()).toBe(503);
});
