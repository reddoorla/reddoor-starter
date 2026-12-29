// Shared by the tests E (docs/tasks/07-demo.md). The expected texts come from the fixtures, and
// the address and number from contact.ts, never from the page.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import type { BrowserContext, Page } from "@playwright/test";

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

// What axe finds against WCAG 2.2 A and AA, by rule. It then plants two faults and looks again: a
// run that finds nothing is worth nothing until the same run has found something.
export async function axe(page: Page): Promise<string[]> {
  const look = async () => {
    const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
    const { violations } = await new AxeBuilder({ page }).withTags(tags).analyze();
    return violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.html).join(" ")}`);
  };
  const found = await look();
  await page.evaluate(() => {
    const planted = document.createElement("p");
    planted.id = "planted";
    planted.textContent = "Planted";
    planted.style.cssText = "color:#ccc;background:#fff";
    planted.append(document.createElement("img"));
    (document.querySelector(":popover-open") ?? document.querySelector("main"))?.append(planted);
  });
  const again = (await look()).map((line) => line.split(":")[0]);
  for (const rule of ["color-contrast", "image-alt"]) {
    if (!again.includes(rule)) throw new Error(`axe did not find the planted ${rule}`);
  }
  await page.evaluate(() => document.querySelector("#planted")?.remove());
  return found;
}
