/**
 * The security headers a response rendered per request must set for itself.
 * Netlify applies netlify.toml's `[[headers]]` to static files only, so a page
 * the function answers (/contact, a 404, /sitemap.xml) gets none of them.
 * hooks.server.test.ts holds these equal to netlify.toml's `/*` block, so
 * change both together.
 *
 * The one CMS-framed route goes without the second list: X-Frame-Options would
 * stop Prismic framing it ($lib/security/cms-framing), and
 * Cross-Origin-Opener-Policy does nothing in a frame.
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
