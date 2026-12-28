# Task 15: the editor app

Phase 1, item 3 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec
sections 1, 2, 2.2, 2.8, 2.9, 2.10, 5.1 and 7; decisions D1a and D36; threat row 16; rows 1, 10, 19,
20 and 25 of note 06). Packages: `packages/editor` (new), `packages/core`, `packages/sveltekit`, and
the demo's tests. It stands on task 13.

The hook answers `/cms` with an app: a menu, the list of pages with search, a page's own screen
(which task 17 fills), Help, and a plain screen for someone who is not signed in. It reads; it writes
nothing.

Marks: **[M]** measured on 2026-12-26 in this worktree (Node 24.24.0, Vite 8.4.5, Svelte 5.63.0,
SvelteKit 3.7.0, adapter-netlify 7.1.2, Playwright's Chromium). **[I]** inferred.

## What to build

| File                                                        | Change                                                             |
| ----------------------------------------------------------- | ------------------------------------------------------------------ |
| `packages/editor/` (`src/`, `index.html`, `vite.config.ts`) | New. The app, in Svelte 5, with no component library and no router |
| `packages/editor/build.ts`, `index.d.ts`                    | New. Builds the app into one module, `dist/index.js`               |
| `packages/editor/OFL.txt`                                   | New. The licence of Besley, whose Latin file is in the build       |
| `packages/sveltekit/src/editor.ts`                          | New. `editorRoutes()`, the app's rows                              |
| `packages/sveltekit/src/routes.ts`                          | One line, and its import                                           |
| `packages/core/src/gate/{routes,headers,gate}.ts`           | Rule 10: a row may be `immutable`                                  |
| `package.json` (root)                                       | `build`; `verify` builds first; `check` type-checks the app        |
| `apps/demo/playwright.config.ts`, `tests/e2e/helpers.ts`    | The app is built before the servers; `axe()`                       |
| Tests                                                       | "The tests that are the gate"                                      |

```ts
// @reddoorla/cms-editor
export interface AppFile { type: string; encoding: "utf8" | "base64"; body: string }
export declare const files: Readonly<Record<string, AppFile>>; // by name, each with a hash in it
export declare const addresses: readonly string[]; // "/cms", "/cms/pages/:id", "/cms/help"
export declare function page(nonce: string): string;

// gate/routes.ts, one more member of GateRoute
immutable?: true;
```

## The rules

### The build, and how it reaches a site

1. **The app is one JavaScript module.** `build.ts` runs Vite in memory and writes the page and every
   file into `dist/index.js`, text as text and the rest as base64. It is built as for production,
   whatever `NODE_ENV` says (measured in review; no test has it). The hook imports it, so any
   bundler takes it along. Nothing is read from a folder when a request comes.
2. **A site does not build the editor.** `dist/` is not in git. It is made by `prepare`, which
   `pnpm install` runs in this workspace, and goes into the package that is packed (`files`). The
   package has no `dependencies`: Svelte, Vite and the font are needed to build it alone. A missing
   `dist/` stops a site's build, and never shows first as an empty `/cms`.
3. **Every file has a hash of its content in its name,** in hex, because a path of the gate has no
   capital letters. No file is put inside another as `data:`, which the gate's policy refuses.

### The addresses

4. **Every address is a row of the gate's table.** One row for each of `addresses`, all answering
   with the same page, and one row for each file, at `/cms/app/<name>`. There is no pattern and no
   look-up of a name that came with a request: an unknown name finds no row and is the gate's 404.
   The app's own list of screens comes from the same `src/addresses.ts`.
5. **The address holds what is asked for:** `/cms?q=aed&archived=true`. A reload and a deep link show
   the same. A new search replaces the address, so Back leaves the screen and not one search. A plain
   click on a link to a screen changes the screen with no new page; any other click is the browser's.
6. **Where the person is.** A new screen starts at its top, with the focus on its heading. Back to
   a list shows it as it was at once (and reads it again), at the same place, with the focus on the row
   that was opened, wherever that row now is. The five lists seen last are kept for that. The focus is
   never left on something that is gone, nor taken from something that is there. Back closes the menu.

### What it shows

7. **One live region,** there from the start, says each result: "5 pages", "Loading pages…", the
   words of a failure. The same words twice are said twice.
8. **Loading and its ends.** Nothing for half a second, then "Loading pages…"; the last list stays
   while a newer one comes. An answer to an older question is dropped, however late it comes. 401 is
   the signed-out screen, at the same address, whichever screen was up; it is said, and every list that
   was kept is forgotten, so "Try again" shows nothing of the session that ended. 403 shows the server's
   sentence. 404 on a page is "Page not found". Everything else, an answer that is not JSON included,
   is "We couldn't load this. Check your connection." with "Try again".
9. **What comes from a document is text.** No `{@html}`, no HTML from a string. A row whose time
   cannot be read shows no time, and hides no other row.

### Caching

10. **The page is `no-store`. Its files are `public, max-age=31536000, immutable`,** and are the one
    exemption from the spec's `no-store`. The route's own row asks for it, `immutable: true`. The
    gate gives it only to a 200, and refuses to be made with such a row that is not an open `GET`.
    Every other header stays.

### An address that is not there

12. **Someone who opens an unknown address under `/cms` gets the app, which says "Page not found".** The
    answer is a 404 with every header of the gate. The gate tells an opened address by
    `Sec-Fetch-Dest: document`, which a browser writes and a page's script cannot; a program, a script and
    a frame get the JSON as before. `/cms/` shows the list, at `/cms`. (Ruled by the lead.)

### The look

11. Reddoor's system, kept quiet: white, one red, gray hairlines, square corners, Besley for a
    screen's title, Helvetica or Arial for the rest. A status is a word with a small mark beside it;
    red is never the only sign. Nothing is animated. Sizes are in rem, and the phone layout begins
    under 56.25rem of width, so someone with text twice as large gets it at 1800 pixels. It is a
    container query for that reason: a media query does not follow the root's font size.

## Where later things go

Nothing on a screen does nothing. Each place below has a comment in the source.

| What                                        | Where                                                  | Task       |
| ------------------------------------------- | ------------------------------------------------------ | ---------- |
| Media, Releases, People                     | `items` in `App.svelte`, between Pages and Help        | 19, later  |
| Account                                     | the same, after Help, as spec section 2 orders them    | 18         |
| The sign-in form                            | `SignedOut.svelte`, which has replaced only the screen | 18         |
| The page's editor                           | `Page.svelte`                                          | 17         |
| "New page", "Review and publish", its count | beside the heading in `Pages.svelte`                   | phase 2, 4 |
| A page's menu                               | the end of a row in `Pages.svelte`                     | phase 2, 4 |
| The locale switch (spec section 11)         | beside "Show archived"                                 | later      |

## Settled; do not re-rate

- **One script and no lazily loaded part.** The app is 59 KB of script and 5 KB of styles before
  compression [M]. A tab left open over a deploy would ask for a part that is gone. A later task may
  split it: B6 shows that a later import, its styles and its preload work under the policy.
- **The app is imported when the function starts,** at every cold start of the site. It adds about
  95 KB of strings, and 2 to 5 ms to load [M].
- **32 bits of hash in a name.** The files of one deploy are told from those of the last.
- **A file can be read by anyone who knows its name, on the editor's host.** It is the same code for
  every site, and the packages are to be public.
- **Signed out, Help can still be read,** and `/cms/pages/x` answers 200 for any `x`: the page never
  says whether a document exists.
- **A failure of the server says "Check your connection" too.** Those are the spec's words.
- **The page and its files come in two requests.** A deploy that lands between them gives a blank
  screen until the next reload. The window is one round trip.
- **Straight quotes,** as in the spec's table of words, where the brand's own copy has curly ones.

## Measured before choosing

| Question                                         | Answer [M]                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is the app in the site's Netlify function?       | Yes. The demo's own adapter build holds it in one server chunk. Netlify's bundler (`@netlify/zip-it-and-ship-it`, `nft`, as adapter output is read) then gave a folder, which was moved elsewhere and asked: `/cms` 200, and each file it names 200, with the right type and length                               |
| And at a site that has the package from npm?     | `pnpm pack` gives 50 KB: `dist`, the types, the licence. With that package in place of the workspace's, and the editor's folder gone, the demo built and its moved bundle answered the same. A real site must wait until `cms-core` and `cms-sveltekit` are published as JavaScript; today they export TypeScript |
| Does the nonce reach a later import?             | Yes, in Chromium: a static import, `import()`, and a stylesheet and `modulepreload` that carry the nonce. A preload without one is stopped (B6)                                                                                                                                                                   |
| Are the files fetched again at a second opening? | No: `transferSize` is 0 for each (B3)                                                                                                                                                                                                                                                                             |
| 1,000 rows                                       | The first list blocks the page for 3 tasks of 63 to 82 ms; a search that replaces it for none over 50 ms. No virtual list is needed                                                                                                                                                                               |

## The tests that are the gate

**C, the exemption** (`core/src/gate/immutable.test.ts`): C1 only the one header differs from a plain
row's; C2 HEAD, 404, 405, 204, 302, 500, a handler that throws, a body already used, the public host;
C4 the rows the gate refuses.

**A, the rows** (`sveltekit/src/editor.test.ts`): A1 the table; A2 the file names; A3 one page at
every address, with its nonce; A4 every tag of the page; A5 each file is what its name says; A6 a
new answer each time; A7 the built module imports nothing and the package depends on nothing; A9 the lost page. `routes.test.ts` names the four new lines.

**U, without a browser** (`editor/src/app.test.ts`): U1 addresses; U2 the search; U3 each answer of
the API; U4 the list; U5 times.

**B, in a browser** (`apps/demo/tests/e2e/editor.spec.ts`, at 1280, 900 and 390):

| Test       | Shows                                                                                                                                                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1         | The demo's real pages by type; no report from the policy, no error                                                                                                                        |
| B2         | Deep links, reloads, and 404 for what is no address                                                                                                                                       |
| B3         | The caching of each file and page                                                                                                                                                         |
| B4         | **Threat row 16.** Five addresses cannot be framed from another origin; one can once the line is gone                                                                                     |
| B5         | **The policy is enforced.** A planted script and `onerror` do not run; the script does with the nonce                                                                                     |
| B6         | Later imports, styles and preloads                                                                                                                                                        |
| B7         | Each of 13 screens and states: axe; no sideways scroll, no unstyled scrollbar and no target under 44 pixels, at 100% and 200% text, and at 320 too. Each check then finds a planted fault |
| B8, B9     | Hostile text shown as text; what a row says, and a row with a bad time                                                                                                                    |
| B10, B11   | A slow old answer, with the abort and without it                                                                                                                                          |
| B12, B13   | Search, archived, Enter, Clear, 200 characters; a search still to be sent when the screen changes                                                                                         |
| B14        | 1,000 rows with `more: true`; Back and Forward: search, place and focus                                                                                                                   |
| B15, B16   | A session that ends in the middle; a list that fails twice                                                                                                                                |
| B17, B18   | Keyboard alone; Help last in the menu on each screen; the open menu                                                                                                                       |
| B19 to B21 | Forced colors and no motion; through `createCms` itself, nobody is signed in                                                                                                              |
| B22 to B24 | An ended session leaves nothing behind; the focus when its row is gone; Back past a second list, and with the menu open                                                                   |
| B25 to B31 | One step of history a screen; clicks with a key held; the field, the filter and the title follow the address; what is said, and what is not                                               |
| B32 to B34 | The opened row keeps the focus when it has moved; Back from one list to another; a session's end leaves the focus on what stays                                                           |
| B35 to B39 | From one page to another by history; a slow list says so; a mail link; a page that is missing; signed out from the start                                                                  |
| B40        | The focus when a kept list takes the place of the row that had it                                                                                                                         |
| E13        | The built function serves the app from its own code                                                                                                                                       |

Changed in older tests, because `/cms` now answers: E9, `routes.test.ts` (names and paths), and the
404 rows of `create-cms.test.ts` and `create-cms-extra.test.ts`, which now ask `/cms/nothing`.

## Mutations

Two review rounds planted 116 more. The 31 that somebody could see and no test caught have rows now: B22 to B40 and two in U4.

Run in frozen copies of the source. The unmutated copy was green in the same run (19 of them by Vitest; 25 in the browser, those of the layout and the policy at three widths, the rest at 1280).

| #          | Mutation                                                                                     | Red                |
| ---------- | -------------------------------------------------------------------------------------------- | ------------------ |
| 1, 2       | An immutable row's answer is `no-store`; every answer may be kept                            | C1; gate tests, C2 |
| 3, 4       | Immutable whatever the status; or by the address `/cms/app/`, not the row                    | C2; C1             |
| 5, 6       | A closed row, or a `POST`, may be immutable                                                  | C4                 |
| 7, 8       | The files' rows are not immutable; the page's row needs a sign-in                            | A1                 |
| 9, 10      | One nonce for all; pictures sent as text                                                     | A3; A5             |
| 11, 12, 13 | No nonce in the page (the build itself stops); names with no hash; an address with no screen | build; A2; U1      |
| 14, 15     | A bad time throws; a type with no model is dropped                                           | U5; U4             |
| 16, 17, 18 | A search over 200 characters; an aborted list is kept; a page in place of JSON               | U2; U4; U3         |
| 19, 35     | A title through `{@html}`                                                                    | B8                 |
| 20         | `frame-ancestors` gone                                                                       | B4                 |
| 21         | `script-src 'self' 'unsafe-inline'`                                                          | B5                 |
| 22         | An aborted question's answer is shown                                                        | B11                |
| 23         | Nothing is said while a list loads                                                           | B7, B10            |
| 24, 25     | A 401 is a failure like others; the focus is lost with the session                           | B7, B15, B21; B15  |
| 26, 27     | The focus is lost with "Try again"; the same words are said once                             | B16                |
| 28, 29     | A waiting search follows to Help; the field does not follow the address                      | B13                |
| 30         | One question for each letter                                                                 | B12                |
| 31, 32, 33 | The list is not kept for Back; Back focuses the heading; the old scroll stays                | B14                |
| 34         | A click with Ctrl stays in the app                                                           | B26                |
| 36, 37     | Pale text; columns that large text widens                                                    | B7                 |
| 38, 39     | A box that scrolls inside the page; buttons 24 pixels high                                   | B7                 |
| 40, 41     | No ring on a row; Help is not last                                                           | B17 and B19; B17   |
| 42, 43     | A `style` attribute in the page; a picture put inside the script as `data:`                  | B1                 |
| 44         | `more: true` is not told                                                                     | B7, B14            |

Added with rule 12 (run by the lead, unit tests alone): the page for any `Sec-Fetch-Dest`; for a `POST`;
outside `/cms`; with status 200. All four red (`gate.test.ts`, A9).

30, 33 and 40 were green at first. The tests were too weak and were tightened: B12 looked before the
question had arrived, B14 left from too far down (the focus alone scrolled to the top), and B17 and
B19 took a ring with no width for a ring.

## Gaps in the spec, and what was done

| Gap                                                                   | Done here                                                                                           |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `no-store` on everything under `/cms`                                 | Rule 10                                                                                             |
| Who changed a page: the API gives an id, and there are no people yet  | The id is shown as it comes, and `system:…` as "Reddoor". Task 09 must make the API give a name     |
| The spec's group is "Pages"; the model's label is "Page"              | The model's label. An added "s" is wrong for many names                                             |
| No words for a list with no pages, or for one that is not whole       | "No pages to show."; "Showing the 1,000 pages changed last. Search to find the others."             |
| "Unpublished" and "Archived" are not among section 2.2's status words | Shown, and explained in Help                                                                        |
| Words for someone signed out                                          | "You're not signed in", with "Try again", until task 18                                             |
| Whom to ask for help                                                  | Help ends with info@reddoorla.com, the address the style guide gives. **The operator's to confirm** |
| The house sans comes from Adobe's servers, which the policy refuses   | Helvetica, then Arial, which are next in the brand's own stack                                      |
| An unknown address under `/cms` is the gate's JSON                    | Rule 12                                                                                             |

**Lines of `spec.md` that should change.** Section 7, "Headers on everything under `/cms`": `no-store`
"but for the editor app's own files, whose names hold a hash". Section 2.2: the status words gain
Unpublished and Archived. Section 5.1, `GET /documents`: `changed` gives a name once there are people.

## Not built here

Signing in; the page's editor; any write; any screen for a menu item that is not there; a dev server
for the app alone.

**Not verified.** The deploy itself (task 20): that Netlify's edge keeps and compresses these files. A
real screen reader. Firefox and Safari: the tests
run in Chromium alone.

## Done when

`pnpm verify` and `pnpm test:e2e` pass, every mutation above is red, and the screenshots of each
screen at 1280, 900 and 390 have been looked at.
