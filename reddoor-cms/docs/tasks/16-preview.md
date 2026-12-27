# Task 16: the preview route

Phase 1, task 16 (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections 4, 6 and
7; threat rows 7, 11 and 16). Packages: `packages/core`, `packages/sveltekit` and `apps/demo`.

`/preview` and `/preview/*` draw the site's own page from the drafts, for someone who may see them. The
site's routes and components do it; the CMS decides who gets there, which drafts they show, and what
script may run. A slice may hold raw HTML (`{@html}`), so an editor can put a script in a page. On the
preview that script would run beside the editor's session. The policy is what stops it.

It starts from the trial in the plan's `evidence/phase-1/preview-nonce/REPORT.md`, which compared the
ways to give SvelteKit's inline script a nonce. **[T]** marks what that trial measured and this task did
not measure again. Everything else here was run on 2026-12-26 in this worktree (Node 24, SvelteKit
3.7.0, Svelte 5.63, adapter-netlify 7.1.2, Chromium), unless it says otherwise.

## Files

| File                                                                                             | Change                                                     |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `packages/core/src/client/client.ts`                                                             | The view a read is made through; `createPreviewClient`     |
| `packages/core/src/client/preview.ts`                                                            | New. `findPreview`: which release an address is shown with |
| `packages/core/src/client/errors.ts`, `index.ts`                                                 | An error names a draft as one; the exports                 |
| `packages/core/src/gate/gate.ts`, `headers.ts`                                                   | Rules 8 and 9                                              |
| `packages/sveltekit/src/preview.ts`                                                              | New. The two routes, the nonce, who may read drafts        |
| `packages/sveltekit/src/kit-config.ts`                                                           | New. `PREVIEW_CSP`                                         |
| `packages/sveltekit/src/create-cms.ts`, `routes.ts`                                              | `createClient(event?)`; one line                           |
| `apps/demo/src/routes/[[preview=preview]]/`, `src/params.ts`, `vite.config.ts`                   | The demo's routes move, and its loads give their event     |
| `apps/demo/tests/signed-in/{slices,plants,drafts}.ts`, `tests/raw-html/`, `tests/csp/`           | New. The attacks, in the tests' build alone                |
| `client/preview.test.ts`, `sveltekit/src/preview.test.ts`, `apps/demo/tests/e2e/preview.spec.ts` | New. Tests C, H and V                                      |

## The public API

```ts
// @reddoorla/cms-sveltekit
interface Cms {
  createClient<T>(event?: { request: Request }): ContentClient<T>;
}
// @reddoorla/cms-sveltekit/kit-config, which vite.config.ts can import
const PREVIEW_CSP: { reportOnly: { "script-src": ["self"]; "report-to": ["cms-preview"] } };

// @reddoorla/cms-core. A site is not handed these.
interface Preview {
  release: string;
  page: string | undefined;
}
function findPreview(options: ClientOptions, path: string): Promise<Preview>;
function createPreviewClient<T>(
  options: ClientOptions,
  preview: () => Preview | undefined,
): ContentClient<T>;
```

A site needs four things: its page routes under `[[preview=preview]]`, the `preview` matcher in
`src/params.ts`, `csp: PREVIEW_CSP` in `vite.config.ts`, and `cms.createClient(event)` in each `load`,
the layout's included.

## The rules

### Who may read a draft

1. **The two routes are rows of the gate's table**, `GET /preview` and `GET /preview/*`, with the right
   `see`. Every role has it. A stranger gets 401, an export token 403, another host 404 and a write 405,
   before any of the site's code runs.
2. **A client reads drafts only when two things hold at that call**: the call comes from inside the
   drawing of a preview, and the client was made with that preview's own `event`. The first is an
   `AsyncLocalStorage` that only the preview's handler enters, after the gate has let the person in. No
   parameter, header or cookie is looked at, so none can ask. At a build nothing enters it. A client
   that a site keeps in a variable reads what is live for the next visitor, even while the preview is
   still being drawn. **A client made with no
   `event`, or with another's, refuses to read while a preview is drawn,** with a message that says what to
   write: what is live would look like a draft that did not save. A page of the site's own that a
   preview's `load` fetches is not a preview, and reads what is live. (Ruled by the lead.) **A site must
   not keep what such a client gave it,** in a variable or a cache: that is the draft's text.

### What a preview shows

3. **An address names a release.** It is the release of the draft whose own address is the one asked for.
   Failing that, it is the release of the draft of the page that is live there, whose address changes
   (so the old address is a 404, as it will be). Failing that, it is `next-publish`. Two drafts at one
   address: one that stays before one marked to be unpublished, then the last saved, then by id.
4. Addresses come from the site's `routes` or `linkResolver`, as links do. They are compared decoded, part
   by part, with one last slash dropped. An address that cannot be decoded is no document's, and a page
   the resolver throws for has none.
5. **Every read on the page sees that release's drafts over what is live**: the page, Home's menu, the
   targets of links, `fetchLinks`, other languages and lists. Drafts of other releases are not seen.
6. A page marked to be unpublished is gone from lists and links to it are broken, but its own preview
   shows it. A document that has neither a live revision nor a draft in the release is a 404; that covers
   one that was archived or unpublished. A never-published page has `null` for both dates. **A list is in
   the order it will have once the release is published**: a draft sorts as published after all that is live.
7. When several have one address, `getByUID` gives the draft being looked at, then a draft, then the live
   page. Tags are the live
   revision's, else the newest revision's that is not a refused save, since a publish carries those.

### What is sent

8. **The gate's check 2 lets a preview's own data through**: `/preview…/__data.json`, only when
   `event.url` is a preview path and the address asked for is exactly that path and `/__data.json`. One
   last slash of a preview's path is dropped first, for a site whose addresses end in one.
   SvelteKit asks for it when a `load` runs again. Rule 1 holds for it as for the page. (Ruled by the
   lead.)
9. **The policy gains one line**, `script-src-attr 'unsafe-hashes' 'sha256-7dQw…I='`. The hash is that of
   `this.__e=event`, which Svelte writes on pictures as `onload`. No other handler runs. There is no
   `'strict-dynamic'`. (Ruled by the lead.)
10. **SvelteKit's script gets the gate's nonce by its own.** `PREVIEW_CSP` has SvelteKit draw a nonce for
    each answer and write it on its script. The handler replaces that value with the gate's. Content is
    drawn before anyone knows the value, so a copy of SvelteKit's script gets nothing. `<head>` also
    gets a `<meta property="csp-nonce">`, where Vite looks when it adds a preload.
11. With no nonce to be found the preview answers 500 and tells `onError`
    `vite.config.ts needs csp: PREVIEW_CSP.` A page with `csr = false` has no script and is sent as it is.
12. **Nothing is kept.** The gate passes on four of a handler's headers and its cookies, so an `ETag`, a
    `Netlify-CDN-Cache-Control` or a cache tag that a `load` sets is dropped, and `no-store` is set.
    Scripts are not preloaded by `Link` or `<link>`: those carry no nonce, and the policy would stop each.
13. `<body>` gets `data-sveltekit-reload`. Links keep their public addresses, so a click leaves the preview
    as a whole page load and hovering fetches nothing. On every other page rendered on request the hook
    takes the report-only header off, and leaves one of the site's own.

### In a site

14. A page route on the preview says `prerender = "auto"`, as both starters do. **With `true`, the route
    is not in the server at all**: on the built Netlify function `/preview/contact` was a 404 and so was
    its data. With `"auto"` both were 200.
15. A site leaves its analytics out of the preview by `page.params.preview`. The demo has none. If a site
    forgets, the policy stops them (V3).
16. An error in a preview is the site's own error page, with the same headers. Unreadable JSON in a draft
    is a 500 with no text of it. Its error names the document, and goes to SvelteKit's `handleError`,
    since a `load` threw it.

## Settled; do not re-rate

- The two rulings in rules 8 and 9: attack them, but the lead chose them over the other ways.
- Reading SvelteKit's nonce rather than finding its script by its text: the trial's comparison [T].
- `createClient(event)` is asked for by the site. An automatic one would need every client to look at the
  async context, and a site that forgot would see drafts without having said so.
- The preview is not streamed. The nonce has to be written into the whole page.

## Tests that are the gate

**C** (`packages/core/src/client/preview.test.ts`, 46 over `file:` and the same 46 over `sqld`).

| Row     | What it holds                                                                                                                                       |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1      | 24 addresses, hostile ones included (`//host/x`, `%ff`, 20,000 slashes); letters outside ASCII; a resolver that gives whole addresses; order of two |
| C2, C3  | Lists and each address, live and in each release; unknown releases show what is live                                                                |
| C4      | The whole document for a new page and for a changed one; tags                                                                                       |
| C5, C6  | Links, `fetchLinks` and other languages from the same release                                                                                       |
| C7      | A draft beats the live page whose address it takes, whichever was first                                                                             |
| C8      | A draft with bytes that are not UTF-8: error, `code` and message, and only where it is read                                                         |
| C9, C10 | The view is asked for at each call; a client given none never names the table `drafts`                                                              |
| C11     | A database that is gone is no missing page                                                                                                          |
| C12     | A list on a preview, in the order it will have after the publish: the site's own order and by either date                                           |
| C13     | Who has an address that several drafts and a live page could                                                                                        |

**G19** (`packages/core/src/gate/gate.test.ts`): 22 pairs of address and `event.url` for rule 8, and the
three refusals for data. The header rows there hold the whole policy.

**H** (`packages/sveltekit/src/preview.test.ts`, 24): H1 to H8 the page's bytes and headers, a missing
`PREVIEW_CSP` in three forms, answers with no script, dropped cache headers, failures. H9 to H14 who reads
drafts: page and data; 36 public and other requests that ask by parameter, header, cookie or a near
address; refusals never reach the site's code; a kept client during and after a preview; data still
arriving; what `index.ts` exports. H15 the site's other pages. H17 a page that a preview's `load` fetches.

**V** (`apps/demo/tests/e2e/preview.spec.ts`, at 1280, 900 and 390).

| Row | What it holds                                                                                                                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1  | The five pages and the 404 come alive: the form opens, the menu opens. Nothing stopped, no error, no other host asked                                                                                                                                                  |
| V2  | Twelve plants make no API call. **The control, the same page with the policy off, makes one each time.** What stopped them was an enforced `script-src`                                                                                                                |
| V3  | Six beacons to another site: all sent with the policy off, none with it                                                                                                                                                                                                |
| V4  | The nonce is on SvelteKit's script alone, in the bytes and as the browser read them, with the twelve plants, among them a twin of that script, and four that swallow it                                                                                                |
| V5  | Signed out, an unknown role, an export token and the public host, for four pages and their data: status, body and every header                                                                                                                                         |
| V6  | New, moved, old address, to be unpublished, no draft, unreadable: status, heading and the menu's links                                                                                                                                                                 |
| V7  | 100 public answers, each beside a preview being drawn in the same process: none holds a draft's text                                                                                                                                                                   |
| V8  | A link leads out, as a whole page, and hovering fetches nothing                                                                                                                                                                                                        |
| V9  | `invalidateAll` on a preview works and gives the draft; the headers of data                                                                                                                                                                                            |
| V10 | The five built pages hold no nonce and no policy, and the demo's own build holds nothing of the raw HTML slice                                                                                                                                                         |
| V12 | Only the word `preview` is the preview, and the demo's own build has the config line (in `hosts.spec.ts`)                                                                                                                                                              |
| V11 | Built with the config line and without it, every public file is the same but for the build's time stamp and the name SvelteKit makes from it. The slice and `params.ts` do add to the public build: one 511-byte chunk that each page preloads, and other hashed names |

**Existing tests that changed:** the preview's policy in `gate.test.ts`; the two names and the export in
`routes.test.ts`; `/preview` without a cookie on the editor's host is 401, no longer 404, in
`create-cms.test.ts` and E9 of `hosts.spec.ts`.

## Mutations

Each alone, on a frozen copy; the copy was green before the first and after the last. They ran the unit
tests alone, over `file:`. 41 of 41 red. M21 and M41 first stayed green: H1 now holds a planted script,
and the fixture's draft is now in a release of its own.

| #   | Change                                              | Red | #   | Change                                    | Red |
| --- | --------------------------------------------------- | --- | --- | ----------------------------------------- | --- |
| M1  | A page to be taken off stays in lists               | C2  | M22 | SvelteKit's nonce is left                 | H1  |
| M2  | It is gone from its own preview too                 | C3  | M23 | A page with no script is a 500            | H3  |
| M3  | A draft is found at its live address                | C1  | M24 | A missing config line says nothing        | H4  |
| M4  | A refused save's tags count                         | C4  | M25 | Vite is not told the nonce                | H1  |
| M5  | Drafts of every release show                        | C2  | M26 | Links are not whole loads                 | H1  |
| M6  | A draft does not beat the live page                 | C7  | M27 | Scripts are preloaded                     | H6  |
| M7  | With no preview, "Next publish" shows               | C2  | M28 | Data is taken for a page                  | H5  |
| M8  | Other languages come from what is live              | C6  | M29 | The public is told of the policy          | H15 |
| M9  | Link targets come from what is live                 | C5  | M30 | A site's own report-only policy goes      | H15 |
| M10 | The error calls a draft published                   | C8  | M31 | `signedIn` in place of `see`              | S   |
| M11 | A document with nothing live is shown               | C2  | M32 | `open` in place of `see`                  | S   |
| M12 | One that ends may own the address                   | C1  | M33 | Data under `/cms` is let through          | G   |
| M13 | The oldest draft owns it                            | C1  | M34 | Any address under the page is             | G19 |
| M14 | Equal times go by id, backwards                     | C1  | M35 | Any page's data is                        | G19 |
| M15 | An address that is left is no one's                 | C1  | M36 | No data is                                | G19 |
| M16 | A last slash counts                                 | C1  | M37 | `script-src-attr 'unsafe-inline'`         | G   |
| M17 | An encoded letter counts                            | C1  | M38 | `'strict-dynamic'`                        | G   |
| M18 | A page with no draft is in no release               | C1  | M39 | No `script-src-attr`                      | G   |
| M19 | Any client may read drafts while a preview is drawn | H9  | M40 | An `ETag` is kept                         | H7  |
| M20 | A client with no event reads drafts                 | H9  | M41 | The release is found by the whole address | H9  |
| M21 | Every bare `<script>` gets the nonce                | H1  |     |                                           |     |

## For the lead: gaps in the spec, and what this does about each

| #   | The gap                                                                                                                                                                                                                                  | Here, and the suggestion                                                                                                                                |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Raw HTML can still send a GET with no script**, as `<img src="/cms/api/v1/…">` or a `<meta http-equiv="refresh">`, with the viewer's cookie. It cannot read the answer, and no GET changes content, though one could prolong a session | Accept it. `img-src 'self'` is needed for `/cms/media`. Keep "a GET changes nothing" as a rule for every later route                                    |
| 2   | Section 4 has `createClient({ fetch?, preview? })`                                                                                                                                                                                       | `createClient(event?)`: a `preview` option would be a switch a site could turn on for the public. Change the line                                       |
| 3   | Section 1 does not list what a site adds                                                                                                                                                                                                 | Add `csp: PREVIEW_CSP`, `src/params.ts` and "`load` passes its event". A site that forgets the last gets an error on the preview that names it (rule 2) |
| 4   | Section 6 says "no inline script" and does not name Svelte's handler                                                                                                                                                                     | Add rule 9's line                                                                                                                                       |
| 5   | Which release an address shows, when two hold a draft that ends up there                                                                                                                                                                 | Rule 3. The app will know the release (phase 2) and could say it then; only the gate's side may accept that                                             |
| 6   | What the preview of a page marked to be unpublished shows                                                                                                                                                                                | The page, so that someone can see what they take off                                                                                                    |
| 7   | "Viewer without the right": section 7 lets every role see previews                                                                                                                                                                       | The one without it is an export token (403), and anyone unknown (401)                                                                                   |
| 8   | Section 6 has the bridge take clicks. Until then a link leads out to the public page                                                                                                                                                     | Rule 13. A `redirect(308, "/")` in a `load` leads out too                                                                                               |
| 9   | A site with `trailingSlash: "always"` asks for data with a query that marks the slash, and `event.url` then ends in one                                                                                                                  | Rule 8 drops that slash                                                                                                                                 |
| 10  | A public page drawn on request, such as the 404, now has a `nonce` on its script, and SvelteKit gives a page with a nonce no `ETag`                                                                                                      | Accept it. The prerendered pages are untouched (V11)                                                                                                    |
| 11  | A page whose uid is `preview` or `cms`                                                                                                                                                                                                   | Cannot be shown. Suggest the uid check refuses both                                                                                                     |

A plant that leaves a tag or a comment open can swallow SvelteKit's script. That preview is then a dead
page. It is the editor's own page, and nothing runs.

**Could not be run here:** Netlify's cache and its edge function in front of a preview. H7 shows that no
header asking for either gets out; the first deploy preview should show `Cache-Status` with no hit.

## What the later tasks get

- **The bridge (phase 2)** is a script of the site's bundle, so the policy lets it run. It takes the links'
  clicks, and can run the page's `load` again with `invalidateAll()` (V9).
- **The first real site** needs the four lines above, and no component changes.

## Not built here

- The bridge, prose tagged for it, the app's frame, a choice of release in the address.
- Any change to who may sign in. `createCms` has no option that touches the preview.

## Done when

- `pnpm verify` passes with `SQLD_BIN` set, and the browser tests pass at the three widths.
- A security reviewer has attacked rules 2, 8, 9 and 10.
