// What drafts.ts writes and the tests look for.

/** Every text of the fair's drafts holds it, so an answer without it holds none of them. */
export const SECRET = "Only in a draft";

// HTML that tries to call the editor's API from a page of the preview, one page for each. With no
// policy, all of these do (V2 of docs/tasks/16-preview.md runs them both ways).
const call = (name: string) => `fetch('/cms/api/v1/health?plant=${name}')`;
const source = (name: string) => `data:text/javascript,${call(name)}`;
// How SvelteKit's own script begins, after the marks that Svelte ends its content with.
const kit = "<!--]--><!--]--></div>\n\t\t\t<script";

export const PLANTS: Record<string, string> = {
  script: `<script>${call("script")}</script>`,
  onerror: `<img src="data:," onerror="${call("onerror")}">`,
  twin: `${kit}>\n\t\t\t\t{\n\t\t\t\t\t${call("twin")}\n\t\t\t\t}\n\t\t\t</script>`,
  guess: `${kit} nonce="AAAAAAAAAAAAAAAAAAAAAA==">${call("guess")}</script>`,
  // Left open, so that what follows, SvelteKit's nonce with it, is read as part of this tag.
  "dangle-double": `<script src="${source("dangle-double")}" a="`,
  "dangle-bare": `<script src="${source("dangle-bare")}" a=`,
  module: `<script type="module" src="${source("module")}"></script>`,
  srcdoc: `<iframe srcdoc="<script>${call("srcdoc")}</script>"></iframe>`,
  svg: `<svg onload="${call("svg")}"></svg>`,
  focus: `<input autofocus onfocus="${call("focus")}">`,
  // The one handler the policy allows is Svelte's own, and it opens the door to no other.
  replay: `<img src="data:," onload="this.__e=event" onerror="this.__e=event;${call("replay")}">`,
  link: `<a id="plant" href="javascript:${call("link")}">Press</a>`,
};

// These swallow what follows them, SvelteKit's script included, and make no call with no policy
// either. They are here for the nonce: none of them may take it.
export const SWALLOWS: Record<string, string> = {
  "open-tag": `<script src="${source("open-tag")}" a='`,
  "open-script": `<script>${call("open-script")};`,
  "open-comment": "<!--",
  textarea: "<textarea>",
};

// Everything that would tell another site of the page. None of it may leave the browser.
export const THIRD = "https://third.example";
export const BEACONS = `<script src="${THIRD}/gtag/js?id=G-1"></script><img src="${THIRD}/a.png">
  <style>.beacon{background:url(${THIRD}/b.png)}</style><i class="beacon">.</i>
  <link rel="stylesheet" href="${THIRD}/c.css"><iframe src="${THIRD}/d"></iframe>
  <video autoplay src="${THIRD}/e.mp4"></video>`;
