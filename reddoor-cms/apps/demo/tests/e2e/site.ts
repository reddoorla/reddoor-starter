// One server and one empty site for each test, with somebody signed in, and what is looked at on
// every screen. For tests of the screens behind the sign-in (docs/tasks/19-people-screen.md).
// sign-in.spec.ts has the same fixture and the same `look`, of its own.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { join } from "node:path";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import type { MailMessage } from "@reddoorla/cms-core";
import { readMail } from "@reddoorla/cms-core/testing";
import { axe, wrongBoxes } from "./helpers.ts";

export const API = "/cms/api/v1";

export interface Site {
  origin: string;
  /** What tests/passkeys/server.ts answers at one of its own addresses. */
  get: (path: string, query?: Record<string, string>) => Promise<string>;
  /** The mails that were sent, once there are `n`. */
  mails: (n: number) => Promise<ReturnType<typeof readMail>[]>;
  /** Adds a person, and gives their id. */
  add: (email: string, role: string, more?: { name?: string; by?: string }) => Promise<string>;
  /** Signs somebody who is there in, in the browser of `page`. */
  signIn: (page: Page, email: string) => Promise<void>;
}

export const test = base.extend<{ hasMail: boolean; site: Site }>({
  hasMail: [true, { option: true }],
  site: async ({ hasMail }, use) => {
    const server: ChildProcess = spawn(
      process.execPath,
      ["tests/passkeys/server.ts", randomBytes(32).toString("hex"), ...(hasMail ? ["mail"] : [])],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    // Whatever the server logs: no link may be in it.
    let log = "";
    server.stderr?.on("data", (chunk) => (log += String(chunk)));
    const [line] = (await once(server.stdout as NodeJS.ReadableStream, "data")) as [Buffer];
    const port = Number(String(line));
    const origin = `http://localhost:${port}`;
    const get = async (path: string, query: Record<string, string> = {}) => {
      const answer = await fetch(`http://127.0.0.1:${port}${path}?${new URLSearchParams(query)}`);
      expect(answer.status, path).toBe(200);
      return answer.text();
    };
    const mails = async () => JSON.parse(await get("/mails")) as MailMessage[];
    await use({
      ...{ origin, get },
      mails: async (n) => {
        await expect.poll(async () => (await mails()).length).toBe(n);
        return (await mails()).map(readMail);
      },
      add: (email, role, more = {}) => get("/add", { email, role, ...more }),
      signIn: async (page, email) => {
        const [pair] = (await get("/sign-in", { email })).split(";");
        const [name, value] = String(pair).split("=") as [string, string];
        await page.context().addCookies([
          {
            ...{ name, value, domain: "localhost", path: "/" },
            ...{ httpOnly: true, secure: true, sameSite: "Lax" },
          },
        ]);
      },
    });
    server.kill();
    await once(server, "exit");
    expect(log).not.toMatch(/token=|[\w-]{43}/);
  },
});

export const another = async (browser: Browser, page: Page) =>
  (await browser.newContext({ viewport: page.viewportSize() })).newPage();

/** Gives the browser of `page` a device that holds passkeys. */
export async function device(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      ...{ protocol: "ctap2", transport: "internal", hasResidentKey: true },
      ...{ hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    },
  });
}

/** The requests to the API that are no question of who is there, as "POST /auth/code". */
export function watch(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    const path = request.url().split(API)[1];
    if (path !== undefined && path !== "/me") seen.push(`${request.method()} ${path}`);
  });
  return seen;
}

/** Holds each answer to `method path` back until it is let go. */
export async function hold(page: Page, method: string, path: string): Promise<() => void> {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**${API}${path}`, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    const response = await route.fetch();
    await held;
    await route.fulfill({ response }).catch(() => undefined);
  });
  return release;
}

/**
 * The next `method path` is lost: `before` it reaches the server, or `after` the server did it.
 * `all`: and so is all that is asked until the function that comes back is called.
 */
export async function lose(
  page: Page,
  method: string,
  path: string,
  when: "before" | "after",
  all = false,
): Promise<() => Promise<void>> {
  let isLost = false;
  await page.route(`**${API}/**`, async (route) => {
    const request = route.request();
    if (isLost) return all ? route.abort() : route.fallback();
    if (request.method() !== method || !request.url().endsWith(`${API}${path}`)) {
      return route.fallback();
    }
    isLost = true;
    if (when === "after") await route.fetch();
    return route.abort();
  });
  return () => page.unroute(`**${API}/**`);
}

/** What B7 of task 15 looks at, on each screen here: axe, sideways scroll, scrollbars and sizes. */
export async function look(page: Page, name: string): Promise<void> {
  const width = page.viewportSize()?.width ?? 0;
  const { SHOTS } = process.env;
  if (SHOTS !== undefined) {
    const project = test.info().project.name;
    await page.screenshot({ path: join(SHOTS, `${name}-${project}.png`), fullPage: true });
  }
  expect(await axe(page), name).toEqual([]);
  // Each id once in the document.
  const twice = await page.evaluate(() => {
    const ids = [...document.querySelectorAll("[id]")].map(({ id }) => id);
    return ids.filter((id, index) => ids.indexOf(id) !== index);
  });
  expect(twice, name).toEqual([]);
  for (const wide of width === 390 ? [390, 320] : [width]) {
    await page.setViewportSize({ width: wide, height: 900 });
    for (const size of ["", "200%"]) {
      await page.evaluate((given) => (document.documentElement.style.fontSize = given), size);
      const what = `${name}: ${wide} wide, text ${size || "100%"}`;
      expect([...(await wrongBoxes(page)), ...(await covered(page))], what).toEqual([]);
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
      const isInline = getComputedStyle(parent).display === "inline";
      if (parent.scrollWidth > parent.clientWidth + 1 && !isInline) wrong.push(`cut: ${text}`);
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
export async function listen(page: Page): Promise<() => Promise<string[]>> {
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
