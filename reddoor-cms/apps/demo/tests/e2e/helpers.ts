// Shared by the tests E (docs/tasks/07-demo.md). The expected texts come from the fixtures, and
// the address and number from contact.ts, never from the page.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { strip } from "@reddoorla/cms-core/tags";

export const APP = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const PUBLIC = "http://localhost:4173";
export const EDITOR = "http://127.0.0.1:4173";
// The editor's host of the server that lets a test sign in (tests/signed-in).
export const SIGNED_IN = "http://127.0.0.1:4174";
// The server beside it whose folder holds drafts (tests/signed-in/drafts.ts).
export const DRAFTS = "http://127.0.0.1:4175";
export const DRAFTS_PUBLIC = "http://localhost:4175";
// The server with real sessions, on its two hosts (tests/sessions/server.ts).
export const SESSIONS = "http://127.0.0.1:4176";
export const SESSIONS_PUBLIC = "http://localhost:4176";
export const KEY = "test-image-key-0123456789abcdefghij";

// The seeded folder: the one the server was given (playwright.config.ts).
export const SEEDED = resolve(APP, process.env.DEMO_CONTENT ?? ".content-e2e");

const FIXTURES = resolve(APP, "../../fixtures/caltex/content");

interface Rich {
  type: string;
  text: string;
}
interface Slice {
  slice_type: string;
  variation: string;
  primary: Record<string, unknown>;
}
export interface FixtureDoc {
  id: string;
  uid: string | null;
  type: string;
  last_publication_date: string | null;
  data: Record<string, unknown> & { slices?: Slice[] };
}

export const documents: FixtureDoc[] = JSON.parse(
  readFileSync(join(FIXTURES, "documents.json"), "utf8"),
);

export function doc(type: string, uid?: string): FixtureDoc {
  const found = documents.find((d) => d.type === type && (uid === undefined || d.uid === uid));
  if (!found) throw new Error(`No fixture ${type} ${uid ?? ""}`);
  return found;
}

export function slice(of: FixtureDoc, type: string): Slice {
  const found = of.data.slices?.find((s) => s.slice_type === type);
  if (!found) throw new Error(`No ${type} slice`);
  return found;
}

/** One heading of a preview holds these words and no more, its tag aside (docs/tasks/22-tags.md). */
export const expectWords = (one: Locator, words: string) =>
  expect.poll(async () => strip((await one.textContent()) ?? "").trim()).toBe(words);

// The text of a rich field, one entry per block.
export function blocks(value: unknown): string[] {
  return (value as Rich[]).map((block) => block.text);
}

// A key text field is a string; a rich text field is joined into one. Both as a visitor reads them.
export function plain(value: unknown): string {
  return norm(typeof value === "string" ? value : blocks(value).join(" "));
}

// White space counts as one space, as a visitor sees it.
export function norm(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

// The pictures of a page, as the browser holds them: the src and every srcset candidate of each
// <img> and <source>, as absolute addresses.
export async function pictureUrls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll("img, source"))) {
      const src = el.getAttribute("src");
      if (src) out.push(new URL(src, location.href).href);
      const srcset = el.getAttribute("srcset");
      if (srcset) {
        for (const candidate of srcset.split(",")) {
          const url = candidate.trim().split(/\s+/)[0];
          if (url) out.push(new URL(url, location.href).href);
        }
      }
    }
    return out;
  });
}

// Signs the tests of one browser context in, on SIGNED_IN alone. Asking as a token instead: the
// header `Authorization: Bearer cms-test-full-editor`.
export async function signIn(
  context: BrowserContext,
  role: "viewer" | "editor" | "publisher" | "admin",
): Promise<void> {
  // A cookie is the host's, whatever the port, so this signs in on DRAFTS too.
  await context.addCookies([{ name: "cms-test-role", value: role, url: SIGNED_IN }]);
}

/** As when somebody comes back to the tab: the app then asks who is signed in. */
export const tabSeen = (page: Page): Promise<unknown> =>
  page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

// What axe finds against WCAG 2.2 A and AA, by rule. It then plants two faults and looks again: a
// run that finds nothing is worth nothing until the same run has found something. It looks at the
// app alone, or at the page in its frame alone.
export async function axe(page: Page, where: "app" | "frame" = "app"): Promise<string[]> {
  const inside = where === "app" ? page.mainFrame() : page.frames()[1];
  if (inside === undefined) throw new Error("There is no frame.");
  const look = async () => {
    const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
    const { violations } = await new AxeBuilder({ page }).withTags(tags).analyze();
    const nodes = violations.flatMap(({ id, nodes }) => nodes.map((node) => ({ id, ...node })));
    // A thing in a frame is told by the way to it: the frame, then the thing.
    return nodes
      .filter(({ target }) => target.length > 1 === (where === "frame"))
      .map(({ id, html }) => `${id}: ${html}`);
  };
  const found = await look();
  await inside.evaluate(() => {
    const planted = document.createElement("p");
    planted.id = "planted";
    planted.textContent = "Planted";
    planted.style.cssText = "color:#ccc;background:#fff";
    planted.append(document.createElement("img"));
    (
      document.querySelector(":popover-open, dialog[open]") ?? document.querySelector("main")
    )?.append(planted);
  });
  const again = (await look()).map((line) => line.split(":")[0]);
  for (const rule of ["color-contrast", "image-alt"]) {
    if (!again.includes(rule)) throw new Error(`axe did not find the planted ${rule}`);
  }
  await inside.evaluate(() => document.querySelector("#planted")?.remove());
  return found;
}

// The browser's own report of everything a policy stopped.
export async function watchPolicy(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const stopped: string[] = [];
    Object.assign(window, { stopped });
    addEventListener("securitypolicyviolation", ({ violatedDirective, blockedURI }) =>
      stopped.push(`${violatedDirective} ${blockedURI}`),
    );
  });
  return () => page.evaluate(() => (window as unknown as { stopped: string[] }).stopped);
}

// What a person could not use: a page that scrolls sideways, a box inside it with the browser's own
// scrollbar, a target under 44 by 44 (24 is the floor; 44 is what touch gets, and here all get it).
export async function wrongBoxes(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const wrong: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) wrong.push(`sideways: ${root.scrollWidth}`);
    for (const one of document.querySelectorAll<HTMLElement>("body *")) {
      const { overflowX, overflowY, scrollbarWidth } = getComputedStyle(one);
      const over =
        (/auto|scroll/.test(overflowY) && one.scrollHeight > one.clientHeight) ||
        (/auto|scroll/.test(overflowX) && one.scrollWidth > one.clientWidth);
      if (over && scrollbarWidth === "auto") wrong.push(`scrollbar: ${one.outerHTML.slice(0, 80)}`);
    }
    for (const one of document.querySelectorAll<HTMLElement>("a, button, input, summary")) {
      if (!one.checkVisibility()) continue;
      // The whole row is its link's target, and the whole label its field's. A link in a line of
      // text has the line's height, which the rule allows. A summary is measured as itself: an
      // open one's row holds its fields, and would pass for the summary's size.
      const target = one.localName === "summary" ? one : (one.closest("li, label, .field") ?? one);
      if (one.matches(".prose p a")) continue;
      const { width, height } = target.getBoundingClientRect();
      if (height < 44 || (width < 44 && !one.matches("nav a"))) {
        wrong.push(`small: ${one.outerHTML.slice(0, 80)} ${width}x${height}`);
      }
    }
    return wrong;
  });
}

// The parts of the page editor's screen: each whole, in the window, and none over another.
export async function misplaced(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const wrong: string[] = [];
    const root = document.documentElement;
    if (root.scrollHeight > innerHeight || document.body.scrollHeight > innerHeight) {
      wrong.push("the screen scrolls");
    }
    for (const one of document.querySelectorAll(".side, .panel, .frame")) {
      if (one.scrollWidth > one.clientWidth) wrong.push(`${one.className} scrolls sideways`);
    }
    const parts = ["header", ".notices", ".back", "h1", ".word", ".facts", ".frame", ".switch"];
    const shown = parts.flatMap((name) => {
      const one = document.querySelector<HTMLElement>(name);
      const there = one?.checkVisibility({ visibilityProperty: true });
      if (!one || !there) return [];
      const { left, top, right, bottom, width, height } = one.getBoundingClientRect();
      // On a phone Facts is in the part that scrolls, which shows no more than its own box.
      const side = name === ".facts" ? one.closest(".side") : null;
      const end = side?.checkVisibility() ? side.getBoundingClientRect().bottom : bottom;
      return [{ name, box: { left, top, right, bottom: Math.min(bottom, end), width, height } }];
    });
    for (const [index, { name, box }] of shown.entries()) {
      if (box.width < 1 || box.height < 1) wrong.push(`${name} is empty`);
      if (box.left < 0 || box.top < 0 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1)
        wrong.push(`${name} is cut off`);
      for (const other of shown.slice(index + 1)) {
        if (
          box.left < other.box.right - 1 &&
          other.box.left < box.right - 1 &&
          box.top < other.box.bottom - 1 &&
          other.box.top < box.bottom - 1
        )
          wrong.push(`${name} is over ${other.name}`);
      }
    }
    return wrong;
  });
}

/** The room the title's text has, in rems: its box less its padding. */
export async function titleRoom(page: Page): Promise<number> {
  return page.evaluate(() => {
    const title = document.querySelector("h1") as HTMLElement;
    const style = getComputedStyle(title);
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const padding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
    return (title.clientWidth - padding) / rem;
  });
}

/** Everything the live region says from the next page load on, in order. */
export async function spoken(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    if (top !== window) return;
    const all: string[] = [];
    let last = "";
    Object.assign(window, { all });
    addEventListener("DOMContentLoaded", () =>
      new MutationObserver(() => {
        // The same words said twice differ by a space that is not seen.
        const now = document.querySelector("[role=status]")?.textContent ?? "";
        if (now.trim() !== "" && now !== last) all.push(now.trim());
        last = now;
      }).observe(document, { childList: true, characterData: true, subtree: true }),
    );
  });
  return () => page.evaluate(() => (window as unknown as { all: string[] }).all);
}
