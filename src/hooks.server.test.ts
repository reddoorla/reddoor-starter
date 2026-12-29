import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handle } from "./hooks.server";
import {
  CMS_FRAMED_ROUTES,
  CMS_FRAME_ANCESTORS,
  isCmsFramedRoute,
  widenFrameAncestors,
} from "$lib/security/cms-framing";
import { SECURITY_HEADERS, UNFRAMED_HEADERS } from "$lib/security/headers";

const POLICY =
  "default-src 'self'; frame-src 'self' https://repo.prismic.io; frame-ancestors 'self'; base-uri 'self'";

async function headersFor(
  pathname: string,
  routeId: string | null,
  policy: string | null = POLICY,
) {
  const response = await handle({
    event: { url: new URL(`https://example.com${pathname}`), route: { id: routeId } } as never,
    resolve: async () =>
      new Response("<html></html>", {
        headers: {
          "content-type": "text/html",
          ...(policy ? { "Content-Security-Policy": policy } : {}),
        },
      }),
  });
  return response.headers;
}

/** netlify.toml's headers for `/*`: what every prerendered page is sent. A line
 *  this cannot read throws, so a header is never left out of the comparison. */
function netlifyHeaders(): Map<string, string> {
  const blocks = readFileSync("netlify.toml", "utf8")
    .split(/^(?=\[\[)/m)
    .filter((part) => /^\[\[headers\]\][^]*?^\s*for = "\/\*"/m.test(part));
  if (!blocks.length) throw new Error("netlify.toml has no [[headers]] block for /*");
  const headers = new Map<string, string>();
  for (const block of blocks) {
    const values = block.split("[headers.values]")[1] ?? "";
    for (const line of values.split("\n")) {
      if (/^\s*(#|$)/.test(line)) continue;
      const read = /^\s*"?([\w-]+)"?\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(?:#.*)?$/.exec(
        line,
      );
      if (!read) throw new Error(`netlify.toml: this test cannot read the header line ${line}`);
      headers.set(read[1], read[3] ?? (JSON.parse(`"${read[2]}"`) as string));
    }
  }
  return headers;
}

// Netlify applies netlify.toml's [[headers]] to static files only, so a page
// rendered per request carries just what this hook sets.
describe("a server-rendered response and a prerendered one", () => {
  it("carry the same security headers", async () => {
    const expected = netlifyHeaders();
    // Both ways round: a header only one of the two sends is drift as well.
    expect(Object.fromEntries(expected)).toEqual({ ...SECURITY_HEADERS, ...UNFRAMED_HEADERS });
    const headers = await headersFor("/contact", "/contact");
    for (const [name, value] of expected) expect(headers.get(name), name).toBe(value);
  });

  it("differ on the framed simulator in those two headers only", async () => {
    const headers = await headersFor("/slice-simulator", "/slice-simulator");
    const unlike = [...netlifyHeaders()].filter(([name, value]) => headers.get(name) !== value);
    expect(unlike.map(([name]) => name).sort()).toEqual([
      "Cross-Origin-Opener-Policy",
      "X-Frame-Options",
    ]);
  });
});

describe("CMS framing", () => {
  it("keeps every ordinary page SAMEORIGIN with frame-ancestors 'self'", async () => {
    const headers = await headersFor("/about", "/[[preview=preview]]/[uid]");
    expect(headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(headers.get("Content-Security-Policy")).toBe(POLICY);
  });

  it("lets Prismic frame /slice-simulator: no X-Frame-Options, widened frame-ancestors", async () => {
    const headers = await headersFor("/slice-simulator", "/slice-simulator");
    expect(headers.get("X-Frame-Options")).toBeNull();
    const csp = headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain(CMS_FRAME_ANCESTORS);
    expect(csp.match(/frame-ancestors/g)).toHaveLength(1);
    expect(csp).toContain("frame-src 'self' https://repo.prismic.io");
    expect(csp).toContain("base-uri 'self'");
  });

  it("frames the route SvelteKit resolved, so an encoded path gets the same headers", async () => {
    const headers = await headersFor("/slice%2Dsimulator", "/slice-simulator");
    expect(headers.get("X-Frame-Options")).toBeNull();
    expect(headers.get("Content-Security-Policy")).toContain(CMS_FRAME_ANCESTORS);
  });

  it("keeps a path that only looks like the simulator SAMEORIGIN when no route matched", async () => {
    const headers = await headersFor("/slice-simulator", null);
    expect(headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(headers.get("Content-Security-Policy")).toBe(POLICY);
  });

  it("names only route ids that exist, so moving the page cannot silently unframe it", () => {
    for (const id of CMS_FRAMED_ROUTES) {
      const dir = join("src/routes", ...id.split("/").filter(Boolean));
      expect(
        readdirSync(dir).some((file) => file.startsWith("+page.")),
        id,
      ).toBe(true);
    }
  });

  it("matches the route id exactly", () => {
    expect(isCmsFramedRoute("/slice-simulator")).toBe(true);
    expect(isCmsFramedRoute("/slice-simulator/")).toBe(false);
    expect(isCmsFramedRoute("/slice-simulator-x")).toBe(false);
    expect(isCmsFramedRoute("/slice-simulator/x")).toBe(false);
    expect(isCmsFramedRoute("/[[preview=preview]]/[uid]")).toBe(false);
    expect(isCmsFramedRoute(null)).toBe(false);
  });

  it("adds frame-ancestors when the policy has none", () => {
    expect(widenFrameAncestors("default-src 'self'")).toBe(
      `default-src 'self'; ${CMS_FRAME_ANCESTORS}`,
    );
  });

  it("leaves a response without a CSP without one", async () => {
    const headers = await headersFor("/slice-simulator", "/slice-simulator", null);
    expect(headers.get("Content-Security-Policy")).toBeNull();
    expect(headers.get("X-Frame-Options")).toBeNull();
  });
});
