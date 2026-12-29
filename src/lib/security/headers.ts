/**
 * The security headers a response rendered per request must set for itself.
 * Netlify applies netlify.toml's `[[headers]]` to static files only, so a page
 * the function answers (/contact, a 404, /sitemap.xml) gets none of them.
 * hooks.server.test.ts holds these equal to netlify.toml's `/*` block, so
 * change both together.
 *
 * X-Frame-Options and Cross-Origin-Opener-Policy are apart because the one
 * CMS-framed route must not carry them ($lib/security/cms-framing).
 */
export const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
};

export const UNFRAMED_HEADERS: Record<string, string> = {
  "X-Frame-Options": "SAMEORIGIN",
  "Cross-Origin-Opener-Policy": "same-origin",
};
