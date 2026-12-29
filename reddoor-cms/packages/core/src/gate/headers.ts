// The headers of everything under /cms and /preview. Rules 14 and 15 of docs/tasks/08-gate.md.

/** What a handler's own answer may carry. Every other header it sets is dropped. */
const KEPT = ["content-type", "location", "allow", "retry-after"];

// A page elsewhere that opened the editor could send it round again and again, and what the app asks
// for then counts as the person's. This policy cuts the editor off from that window.
const COMMON = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
};

function cmsPolicy(nonce: string, publicOrigin: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'self' 'nonce-${nonce}'`,
    `img-src 'self' ${publicOrigin}`,
    "font-src 'self'",
    "connect-src 'self'",
    "frame-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

// Svelte writes onload="this.__e=event" on a picture, to keep a load that comes before the page is
// alive. This hash lets that one line run in an attribute, and no other.
const SVELTE_EVENT = "'sha256-7dQwUgLau1NFCCGjfn9FsYptB6ZtWxJin6VohGIu20I='";

// 'unsafe-inline' is for styles alone: the site's own components write style attributes.
function previewPolicy(nonce: string, publicOrigin: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `script-src-attr 'unsafe-hashes' ${SVELTE_EVENT}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: ${publicOrigin}`,
    `media-src 'self' ${publicOrigin}`,
    "font-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join("; ");
}

export type Area = "cms" | "preview";

/**
 * The headers of one answer: the kept ones of `from`, the cookies, then the area's own. `immutable`
 * is the one exemption from `no-store`, and only a route's own row can ask for it.
 */
export function gateHeaders(
  area: Area,
  nonce: string,
  publicOrigin: string,
  from: Headers,
  cookies: readonly string[],
  immutable: boolean,
): Headers {
  const headers = new Headers();
  for (const name of KEPT) {
    const value = from.get(name);
    if (value !== null) headers.set(name, value);
  }
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  for (const [name, value] of Object.entries(COMMON)) headers.set(name, value);
  if (immutable) headers.set("Cache-Control", "public, max-age=31536000, immutable");
  const policy = area === "cms" ? cmsPolicy : previewPolicy;
  headers.set("Content-Security-Policy", policy(nonce, publicOrigin));
  return headers;
}
