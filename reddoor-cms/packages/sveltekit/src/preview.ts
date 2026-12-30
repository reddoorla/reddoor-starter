// The site's own page, drawn from the drafts for someone signed in, with SvelteKit's one script let
// run. Rules 1 to 4 and 8 to 13 of docs/tasks/16-preview.md.
import { AsyncLocalStorage } from "node:async_hooks";
import {
  findPreview,
  type ClientOptions,
  type GateContext,
  type GateRoute,
  type Preview,
} from "@reddoorla/cms-core";
import type { Handle } from "@sveltejs/kit/hooks";
import { PREVIEW_CSP } from "./kit-config.ts";

type Kit = Parameters<Handle>[0];

const POLICY = "content-security-policy";
const REPORT_ONLY = "content-security-policy-report-only";
const GROUP = `report-to ${PREVIEW_CSP.reportOnly["report-to"][0]}`;
// What SvelteKit sends for PREVIEW_CSP when it wrote no script: the page has `csr = false`.
const NO_SCRIPT = `script-src 'self'; ${GROUP}`;
const NO_EVENT = "On a preview, make the client with the load's event: cms.createClient(event).";
const KIT_NONCE = /'nonce-([\w+/]{22}==)'/;

// Rendering needs SvelteKit's event and resolve, which the gate does not carry.
const kits = new WeakMap<Request, Kit>();
export function lend(kit: Kit): void {
  kits.set(kit.event.request, kit);
}

/**
 * The platform's way to be told of work that goes on after the answer, or undefined where it has
 * none. Netlify's adapter puts its function's context there, and stops the function without it.
 */
function waitUntilOf(request: Request): ((work: Promise<unknown>) => unknown) | undefined {
  type Platform = { context?: { waitUntil?: (work: Promise<unknown>) => unknown } } | undefined;
  const context = (kits.get(request)?.event.platform as Platform)?.context;
  return typeof context?.waitUntil === "function" ? (work) => context.waitUntil?.(work) : undefined;
}

/**
 * Hands work that goes on after the answer to the platform. What fails is reported, and a
 * platform that refuses the work does not turn the answer into a failure.
 */
export function goesOn(
  request: Request,
  work: Promise<unknown>,
  report: (error: unknown) => void,
): void {
  const reported = work.catch(report);
  try {
    waitUntilOf(request)?.(reported);
  } catch (error) {
    report(error);
  }
}

// Rule 2. What the preview now being drawn may read, and for which request. Only what `render` calls
// runs inside it, and only the gate calls `render`: nothing a request says can put it there. A client
// that a site keeps from here reads what is published when another request uses it.
const drawing = new AsyncLocalStorage<{ request: Request; preview: Preview }>();
export function previewOf(request: Request | undefined): Preview | undefined {
  const now = drawing.getStore();
  if (now === undefined) return undefined;
  // What is live would look like a draft that did not save.
  if (now.request !== request) throw new Error(NO_EVENT);
  return now.preview;
}
/** Draws a page of the site's own, one that a preview's `load` fetches included: never a preview. */
export const outside = <T>(draw: () => T): T => drawing.exit(draw);

async function render(
  content: ClientOptions,
  { request, url, nonce }: GateContext,
): Promise<Response> {
  const kit = kits.get(request);
  if (kit === undefined) throw new Error("No SvelteKit event for this request.");
  const preview = await findPreview(content, url.pathname.slice("/preview".length) || "/");
  // A <link rel="modulepreload"> carries no nonce, so the browser would refuse each one.
  const page = await drawing.run({ request, preview }, () =>
    kit.resolve(kit.event, { preload: ({ type }) => type === "css" }),
  );
  // Data, a redirect and a plain error hold no script.
  if (page.headers.get("x-sveltekit-page") !== "true") return page;
  return new Response(withNonce(await page.text(), page.headers, nonce), page);
}

function withNonce(html: string, sent: Headers, nonce: string): string {
  const reported = sent.get(REPORT_ONLY);
  if (reported === NO_SCRIPT) return html;
  const theirs = KIT_NONCE.exec(`${reported} ${sent.get(POLICY)}`)?.[1];
  if (theirs === undefined) throw new Error("vite.config.ts needs csp: PREVIEW_CSP.");
  // SvelteKit drew `theirs` for this answer alone, so no content can hold it. The meta is where
  // Vite looks for the nonce of the preloads it adds. A link loads its page whole.
  return html
    .replaceAll(theirs, nonce)
    .replace(/<head\b[^>]*>/, `$&<meta property="csp-nonce" nonce="${nonce}">`)
    .replace(/<body\b/, "$& data-sveltekit-reload");
}

export function previewRoutes(content: ClientOptions): readonly GateRoute[] {
  return ["/preview", "/preview/*"].map((path) => ({
    method: "GET",
    path,
    access: "see",
    handler: (context) => render(content, context),
  }));
}

/** For every other page rendered on request: no browser is told of PREVIEW_CSP. */
export function withoutPreviewPolicy(answer: Response): Response {
  if (!answer.headers.get(REPORT_ONLY)?.includes(GROUP)) return answer;
  const clean = new Response(answer.body, answer);
  clean.headers.delete(REPORT_ONLY);
  return clean;
}
