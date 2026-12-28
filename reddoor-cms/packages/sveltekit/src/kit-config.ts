/**
 * For `sveltekit({ csp: PREVIEW_CSP })` in a site's vite.config.ts. It has SvelteKit write a nonce
 * on its own script in every page it renders on request, which the preview needs. A prerendered page
 * gets nothing, and the hook takes the header off, so no browser sees this policy. A site with
 * `csp.directives` of its own, whose script-src lacks 'unsafe-inline', does not need it.
 */
export const PREVIEW_CSP: { reportOnly: { "script-src": ["self"]; "report-to": ["cms-preview"] } } =
  {
    reportOnly: { "script-src": ["self"], "report-to": ["cms-preview"] },
  };
