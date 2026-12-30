# Task 17: the page in its frame beside the outline

Phase 1, task 17 (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections 2.3, 2.8,
2.9 and 2.10). Packages: `packages/editor` and `apps/demo`.

`/cms/pages/:id` shows the page as its preview draws it, in a frame, and beside it a list of its blocks
and fields. It is read only: nothing is written, nothing on the page can be chosen, and a row of the
list does not scroll the page. It takes the place of task 15's placeholder.

Everything here was run on 2026-12-29 in this worktree (Node 24, Chromium), unless it says otherwise.
What it says of Firefox and WebKit was looked at by hand with Playwright's builds, and no test holds it.

## Files

| File                                                                 | Change                                                                                                                                        |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/editor/src/outline.ts`                                     | New. What a page holds, as rows of text                                                                                                       |
| `packages/editor/src/Rows.svelte`                                    | New. Those rows, as native `<details>`                                                                                                        |
| `packages/editor/src/Frame.svelte`                                   | New. The frame: how it ends, what the app does to the page in it, and its sandbox                                                             |
| `packages/editor/src/Page.svelte`, `app.css`                         | The screen, its two layouts, and the wide layout's Facts (rule 9)                                                                             |
| `packages/editor/src/addresses.ts`                                   | `previewAt`                                                                                                                                   |
| `packages/editor/src/pages.ts`                                       | The kept schema takes the place of the kept labels; `readPage`                                                                                |
| `packages/editor/src/load.svelte.ts`, `app.svelte.ts`                | `redraw`, `endSession` and `closeMenu`, taken out so the frame can too                                                                        |
| `packages/core/package.json`                                         | `./guards`, so that the app reads stored data as the validator does                                                                           |
| `packages/editor/src/outline.test.ts`, `demo/tests/e2e/page.spec.ts` | New. Tests O and P                                                                                                                            |
| `demo/tests/signed-in/drafts.ts`                                     | Two pages with nothing to show: `taken-off` and `put-away`; the `reach-*` pages that try to leave the frame, and one with the app's own names |
| `demo/tests/e2e/helpers.ts`, `editor.spec.ts`                        | Below, under "Changed in older tests"                                                                                                         |

`packages/editor` is private and gives a site nothing new. Its built files grew from 59,367 to 69,686
bytes of script (22,950 to 26,490 gzipped) and from 5,027 to 9,219 of style. `guards.ts` is 135 bytes (0.13 KB)
of that. `emptyValue` and the validator are not in the app: a test holds that the outline agrees with
both (O2).

## The rules

1. **What is shown** is the draft when there is one, else what is live. The document and the schema are
   asked for side by side. The schema is kept once it is read, and `forget()` drops it with the lists.
2. **The outline never fails on what is stored.** A field that is absent, null, of the wrong shape or
   empty is its label and "Empty". Data that is no object is every field, Empty. A zone that is no array
   has no blocks. Names such as `constructor` and `__proto__` are data: nothing inherited is found.

   | Stored                                | Shown                                                                               |
   | ------------------------------------- | ----------------------------------------------------------------------------------- |
   | A block that is no object             | "Block 2", "This block can't be read."                                              |
   | A block of a kind the schema lacks    | Its kind, "The site has no block of this kind."                                     |
   | A block whose layout the schema lacks | Its name, "The site doesn't have this block's layout."                              |
   | A row of a group that is no object    | "Row 1", "This row can't be read."                                                  |
   | A page of a type the schema lacks     | "The site has no page type of this kind, so its blocks and fields can't be listed." |
   | A number, date or choice out of range | What is stored, as text                                                             |

3. **What a row holds.** Blocks come in page order: the block's name, its layout's name too when it has
   more than one, and its first line of text. It opens to its fields in the model's order, `items` last.
   A group opens to its rows. The page's own fields follow, by the model's tabs. Every value is text on
   one line, cut at 200 letters. The page's own `uid` is stored beside its data, and is read from there.
   What is closed is not drawn: a page can hold thousands of fields.
   **A name that a developer wrote is shown in words** by `wordsOf` in `outline.ts`: a block's name, a
   layout's, a kind the schema lacks, and a field's id when the model gives no label. It is split at `_`,
   `-` and between a small letter and a capital; the first word keeps a capital, the rest are small, and
   a run of capitals stays. "ImageAndText" is "Image and text", "s2_icons" is "S2 icons", "FAQList" is
   "FAQ list". A name with a space, and any label that the model gives a field, stays as it is, so Home
   still shows "s2 icons" and "background_image". With nothing in it to see, it is "No name".
   **Phase 2's bar and announcements should use the same function.**
4. **The frame's address** is `/preview` and the path and query of the document's `url`, which is parsed
   as an address, so it never leaves this origin. The frame starts with the document's own answer, not
   from what the list said.
5. **With no frame, the frame's place says why**, and the preview is not asked:
   "This page is archived, so it has no preview."; "This page is not on the site and has no draft, so it
   has no preview."; "This page has no address, so it has no preview." The panel is there all the same.
6. **How the frame ended** is read at its `load` from its own window: `responseStatus` of its navigation.
   200 is shown. 401 is the signed-out screen, and the session is forgotten as for the API. All else, and
   what cannot be read, is "The preview couldn't load. Its blocks and fields are still in the outline."
   with "Reload preview". WebKit gives no `responseStatus`; HTML is then shown, and anything else has
   failed. No timer decides a failure. "Loading the page…" shows after half a second. It is said once
   through the one live region; so is a failure, and so is the frame's title when a slow one has come.
   **"Reload preview" stands beside the slow words too**, since a connection that drops may tell nobody.
   A press loads the frame anew. The words and the button stay, and the button keeps the focus; half a
   second later the words are said again. When the page has come the focus goes from the button to the title.
7. **In the frame, links lead nowhere, forms send nothing, and the frame cannot leave its page.** The
   iframe is `sandbox="allow-same-origin allow-scripts"`: a script that runs is of this origin, so the
   sandbox is no barrier to it; it is one to HTML that needs no script. It has no `allow-top-navigation`,
   `allow-popups`, `allow-downloads`, `allow-forms` or `allow-modals`, so a link in a closed shadow root
   cannot move the editor's page, open a window or start a download. Where the browser has the
   Navigation API, `hold()` also cancels a navigation of the frame to a hash or to another document, which
   is how a page's own `<meta http-equiv="refresh">` would take the frame away; the same in
   each frame of the page, and in theirs, since one with an `srcdoc` has the same history and the preview's
   policy does not stop it. Three are out of reach and may add a step: a frame in a shadow root, one with a
   `sandbox` of its own, and one added later. A click with the middle button or a key held is stopped on
   anything, for the browser would open a tab even from a link that nobody can see is one. The app adds capture
   listeners to its window at `load`, before any of the site's own can act on the event. A link's own
   listener still runs, so a menu made of links works; a form's does not, since the site's script may be
   what sends it. **Before `load` the frame is `inert`**: a click does nothing, and the keyboard passes it
   by. Where the browser has no Navigation API, a page can still move its frame; what it then shows is
   judged, and held, at its `load` as any load is. The site's own `location.assign` is cancelled too,
   since the event cannot tell it from a refresh; a move within the document (`goto()`) is not.
8. **History.** Opening a page is one step, and nothing after it adds one. Back is the list, at the row.
9. **The layout.** From 56.25rem (the app's container query, so large text gets the narrow one): the
   app's header; a bar with "All pages", the title and Facts; the frame, at its real width; the panel,
   30% of the screen, 20 to 26rem. In that bar Facts is cut with "…" (`max-width` 55vw, its parts with
   `text-overflow`), and the title keeps a share of the bar: at 900 and 1280 its text has at least 8rem of
   room. The status word ("Live", "Changed") is the first part of Facts, and never cut: without a release its part does not
   shrink, and with one it keeps 8rem; a
   long release or author is what gets cut. Below 56.25rem Facts wraps, as before. Below that: a strip with the title and the app's menu, then the page
   or the outline, then "Page" and "Outline" as two buttons with `aria-pressed`. The one that is not up
   is hidden and keeps its size, so the frame is not loaded again and keeps its place. Facts are at the
   top of Outline, and the way to the list is "Pages" in the menu. The screen is `100dvh` and does not
   scroll. Comments mark where phase 2 puts the sheet, "More", the width switch, and Edit or Preview.
10. **No scrollbar has the browser's look**: neither the panel's nor the framed page's own. The two lines
    that style the framed page's scrollbar are in a `try` of their own: a name in the page (two
    `<img name="documentElement">`, which the browser reads as the element) cannot stop the preview. The
    page then keeps its own scrollbar (P18).
11. **A tap in the frame closes the app's menu.** The browser does that for its own document alone.

## Settled; do not re-rate

- The words of the failure, the fallback for WebKit and "no timer decides": ruled by the lead. So are
  "Reload preview" in the slow state, and names in words by the app and not in the site's models.
- `inert` until `load`. The other way is a frame whose links lead away for as long as a picture takes.
- The outline's own reading of values rather than the validator's: that answers "may this be saved",
  and it throws a whole document away for one odd field.
- On a tablet turned over the 56.25rem mark, with a row in the panel focused, "Page" comes up and the
  focus is lost, since the row is hidden. Accepted; the focus is not moved to the button that came up.

## Tests that are the gate

**O, without a browser** (`packages/editor/src/outline.test.ts`, 147). O8 is the rows of the kill set:
dates, pictures and links, a block's first line, and a label with nothing to see. Its time zone is set at
the top of the file, so a date reads the same on any machine. The O1 rows are named by their place.

| Row | What it holds                                                                                                                                         |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | 38 values and the line each gives, on the page and in a group's row alike; a million letters; 15,000 leading blanks                                   |
| O2  | 11 types against 31 hostile values; agreement with `emptyValue` and with what the validator refuses; a group and a zone                               |
| O3  | Order, names, first lines; 15 odd blocks, each between two whole ones; parts of the wrong shape; two zones                                            |
| O4  | Data that is no object; types and fields named like what an object inherits; the uid; 10,000 blocks under a second                                    |
| O5  | 23 addresses, each then parsed as the browser does: on this origin and in the preview                                                                 |
| O6  | The schema is read once, not kept for an aborted read, and forgotten; which answer is told first                                                      |
| O7  | 32 names, empty and hostile ones among them, and the words for each; a megabyte of seams; which names the outline puts in words, and which it leaves  |
| O8  | Dates that are not days, a Media link with no address, a picture in a text; `CTAAside`; a label of spaces; a block's first line whatever is before it |

**P, in a browser** (`apps/demo/tests/e2e/page.spec.ts`, 42 at each of 1280, 900 and 390; P15 and P16 skip at the wider two, the status word's row at 390).

| Row      | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1       | Each of the demo's five pages: address, titles, the number of blocks; no report from the policy, in the editor or in the frame, and no error                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| P2       | A block, a group and a row open; closed, they hold nothing. The panel's two headings; an open row is as large a target as a closed one, with its mark turned; a block with no fields has no row to open                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| P3       | A draft that changes the address, in the frame and in the outline; one never published; one to be unpublished                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| P4       | Each reason for no frame, on real documents where there are some; the preview is never asked                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| P5       | HTML as text; odd blocks, one block twice, and an unknown type, with their neighbours whole                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| P6       | A 500, a 404, a 403, no connection, and a page that may not be framed: said, shown, asked for again. While its button is gone the focus is on the title, and the words are said again; no step of history                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| P7       | A 401 is the signed-out screen, and nothing is kept                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| P8       | With `responseStatus` taken away: HTML is shown, JSON has failed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| P9, P10  | A slow frame: what is said, once each; the panel works meanwhile; ten minutes are no failure. A quick one says nothing; a page left before its preview has come says nothing of it                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| P11      | The frame waits for the page's own answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| P12      | Links (`_top`, `_blank`, a hash, SVG, an area, one whose own listener stops the click; middle click, Ctrl, Enter) and a form lead nowhere; the site's menu and a `<details>` work. A link in a closed shadow root, with `_top`, `_blank` or `download`, leads nowhere. The same with the middle button, Ctrl, Shift or Alt. A page that refreshes itself, at once or after three seconds, to another page or to `#x`, or that holds `srcdoc` frames that do, stays where it is: address, title, history, pages and frame are unchanged. Nor does the site's own script take it away. With no Navigation API, what comes is judged at its `load` and held |
| P13      | Before `load`: a click and twelve Tabs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| P14      | Back is the row in the list, with its search, after use of the frame and of both buttons; Forward                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| P15      | On a phone: one load through every switch and a turn of the screen; the place kept; the hidden frame is no stop; the pressed one is underlined and the other is not                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| P16      | A tap in the frame closes the menu; on a phone the menu opens under its button                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| P17      | Nothing over another, cut off, scrolling sideways, under 44 pixels or with an unstyled scrollbar: 900 and 480 high, 100% and 200% text, 320 wide, with a release of 46 and of 160 characters and an author of 40. At 900 and 1280 the title's text has 8rem of room. The status word is whole however long the author. Then planted faults: the frame moved 60 pixels up over the bar (`is over`, with `scrolls sideways` on the panel), the side and panel given a browser scrollbar (`scrollbar`), and summaries 20 pixels high and 3000 wide (`small`)                                                                                                |
| P18      | A page with `<img name="documentElement">` twice is still shown. The frame's real width; its scrollbar is quiet                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| P19      | By keyboard: Enter and Space; each stop is in view with its ring in a screen 400 high                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| P20      | axe on the editor in five states, each with a planted fault                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| P21      | axe inside the frame on all five pages, each with a planted fault                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| P22, P23 | Forced colors, and no motion; a page that is gone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| P24      | A preview that hangs twice, asked for again by keyboard, then shown: the focus, what is said, no failure, no step of history                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| P25      | The slow words and their button: 44 pixels, whole and uncovered, at 320 and at 200% text too. Then a planted fault                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

**CalTex's own faults, left out of P21 by name for the frame alone:** `color-contrast`. Its orange `h1`
on every page but Home, the orange-ground card headings on AED Programs, and two paragraphs on Grants &
Community. They are the site's to mend.

**Changed in older tests.** `wrongBoxes` measures an open `summary` as itself: it was its row, which holds
its fields. P1 reads the policy inside the frame, where the policy reports; the editor's window never saw
them. P12's title no longer says "dialogs". P17 uses a release of 46 and of 160 characters and an author of
40, and asks for the title's room at 900 and 1280 only: a phone has the title in its strip, with the menu.
B7 loses "a page", which P17 and P20 now hold. B24 and B35 reach the list
through the menu on a phone. B28 opens Outline on a phone before it looks for Facts. `watchPolicy` and
`wrongBoxes` moved to `helpers.ts`, and `wrongBoxes` now measures a `<summary>` too. `axe` takes the
frame as its place.

## Mutations

80, run in two frozen copies of the source: 35 by Vitest (u), 45 in the browser (b) at 1280, or at 390 for
b23 to b27 and b44. The unmutated tests were green in the same copy (Vitest), and on the same source (browser).

| #          | Mutation                                                                                                     | Red                      |
| ---------- | ------------------------------------------------------------------------------------------------------------ | ------------------------ |
| u1, u2     | A number that is 0 is empty; no Boolean is "No"                                                              | O1, O2; O2               |
| u3, u4, u5 | A block, a layout, a type looked up with `[...]`                                                             | O3; O3; O4               |
| u6         | A field looked up with `[...]`                                                                               | **none, below**          |
| u7, u8, u9 | A block or a row is taken for an object; a zone for an array                                                 | O3; O3; O2, O3           |
| u10, u11   | `items` left out; the layout always named                                                                    | O3                       |
| u12, u13   | Cut before the blanks are off; cut inside a letter                                                           | O1                       |
| u14, u15   | February 30 is a day of March; the uid is looked for in the data                                             | O1; O4                   |
| u16, u17   | A link to nothing; a picture with no address                                                                 | O2; O2, O3               |
| u18, u19   | A tab with no fields; characters that show nothing are text                                                  | O3, O4; O1 to O3         |
| u20 to u22 | The address glued on; any scheme; no query                                                                   | O5                       |
| u23 to u26 | An aborted schema is kept; it outlives the session; it is read each time; its answer goes first              | O6                       |
| u27 to u31 | A run of capitals made small, or no seam after it; an empty name; dashes alone; a name with a space is split | O7                       |
| u32 to u35 | A given label put in words; an id, a layout's name, a block's name as it is                                  | O7; O1 to O4, O7; O7; O7 |
| b1, b39    | Live before the draft; the live address for a draft                                                          | P3                       |
| b2, b3     | An archived page, or one with nothing to show, has a frame                                                   | P4                       |
| b4         | The frame starts from the list                                                                               | P11                      |
| b5         | Whatever loads is shown                                                                                      | P6, all five             |
| b6, b7     | A 401 is a failure like others; the session is not forgotten                                                 | P7                       |
| b8, b9     | With no status: always a failure; always a page                                                              | P8                       |
| b10 to b12 | Loading is not said; nor that it has come; a clock calls it a failure                                        | P9                       |
| b13        | "Loading" at once                                                                                            | P10                      |
| b14 to b19 | A link, a middle click, an area, a form; the site's script sends it; a link's own listener is cut off        | P12                      |
| b20        | The frame answers before it has loaded                                                                       | P13                      |
| b21, b22   | A reload is a step of history; the focus goes with the button                                                | P6                       |
| b23 to b25 | Outline takes the frame away; what is hidden is not laid out; it is a stop for the keyboard                  | P15                      |
| b26        | The menu stays open over the frame                                                                           | P16                      |
| b27 to b30 | A long title widens the strip; the app scrolls; low rows; the browser's scrollbar on the panel               | P17                      |
| b31, b32   | The browser's scrollbar in the frame; no ring on a row                                                       | P18; P19                 |
| b33, b34   | Stored text through `{@html}`; rows by their label                                                           | P5                       |
| b35        | What is closed is drawn too                                                                                  | P2                       |
| b36, b37   | The frame has no title; pale text in the panel                                                               | P20                      |
| b38        | A mark that turns slowly                                                                                     | P22                      |
| b40 to b42 | The slow button starts nothing; it goes when pressed; the focus goes with it when the page has come          | P24                      |
| b43, b45   | No button beside the slow words; one that cannot be pressed                                                  | P24, P25                 |
| b44        | The words and the button on one line                                                                         | P25                      |

**The A mutations, run against the fixed source** (page.spec.ts at 1280; each one undone before the next):

| Mutation                                                     | Red                                                                                                                                                              |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1, the sandbox taken off                                    | P12, the closed shadow root with `_top` and `_blank`; the listener stops the download too. The refresh rows stay green: the navigate listener still cancels them |
| A1, the `navigate` listener taken off                        | P12, the two refresh rows (at once; after three seconds). And the row on the site's own script                                                                   |
| A2, the scrollbar lines not in their own `try`               | P18, the names row. The first run of this mutation passed; on a rerun, and on HEAD's code, the row failed as the reviewer saw it                                 |
| A3, the wide layout's rules off (`@container` with no width) | P17, at 1280 and 900, by the title's room of 8rem and the misplaced check at 200%                                                                                |

The 80 mutations above were run before this fix, and were not run again.

**u6 changes nothing that can be seen.** What an object inherits is a function or an object with none of
a value's parts, and every such value is Empty by its shape already. `own` stays, as in the validator.

b13, b17, b24 and b38 were green at first, and their tests were tightened: P10 loaded before its clock had
moved; P12 did not see that the preview's own policy also stops a form; P15 did not look at the frame
while it was hidden; P22 did not look at `::before`.

## Gaps in the spec, and what was done

The first pick is what is built, unless it says otherwise.

| Gap                                                                                                                                                                        | Done here                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **A connection that drops.** Chromium tells of it with `load`. Firefox and WebKit fired nothing in three seconds, and none of the three did when the page stopped half way | "Reload preview" beside the slow words. Ruled by the lead                                                                                                                |
| **A page that is unpublished, or archived with nothing live or in a draft**: the API gives none of its content                                                             | "Its blocks and fields are kept, but can't be listed here yet." It goes with History (phase 4), which reads old revisions. Ruled by the lead                             |
| Blocks go by the model's names, which are a developer's: "ImageAndText"                                                                                                    | Rule 3's words. Ruled by the lead                                                                                                                                        |
| WebKit cannot tell a 401 or a site's own 500 page                                                                                                                          | By ruling 6 a 401 has failed, with "Reload preview", and a 500 that is HTML is shown. Seen in WebKit                                                                     |
| "You can still edit in the panel" is not true yet, and on a phone the list is behind "Outline"                                                                             | "still in the outline", at every width. Ruled by the lead                                                                                                                |
| A long title, or a value over one line                                                                                                                                     | Cut with "…". The whole title is in the browser tab; the whole value is phase 2's field                                                                                  |
| The site's own script may still move the frame (`goto()`, `location`)                                                                                                      | `location` is cancelled, as a refresh is, where the browser has the Navigation API. Where it has none, what it shows is judged and held at its `load`. Ruled by the lead |
| `<form method="dialog">` in a site's dialog                                                                                                                                | Its button does not close it; Escape does                                                                                                                                |
| Two drafts with one address                                                                                                                                                | The frame shows the one the public address will, by task 16's rule 3; the outline shows this page's                                                                      |
| The address is no longer shown beside the title                                                                                                                            | It is the UID field in the outline, or as the model names it                                                                                                             |
| A deploy with new models while the app is open                                                                                                                             | The old models stay until the tab is reloaded, as task 15's labels did                                                                                                   |

**Lines of `spec.md` that should change.** Section 2.10, "The frame", gains: a page with no address, an
archived page, and one off the site with no draft, with rule 5's words. Section 2.8, the strip: "Saved"
and where the changes are need room that a title takes; Facts are under Outline until phase 2 says.

Help's text is as it was: nothing in it became untrue.

## Not built here

Any write or selection; scrolling to a block; the bridge; the sheet, "More", the width switch, Edit or
Preview; Checks and Comments.

**Not verified.** A real phone: the insets and `dvh` were read in the style and never seen with a notch
or a browser bar that folds away. A real screen reader. Firefox and WebKit beyond the look described
above.

## Done when

`pnpm verify` and `pnpm test:e2e` pass, every mutation above is red but the one that changes nothing,
and the screenshots of each state at 1280, 900, 390 and 320 have been looked at.
