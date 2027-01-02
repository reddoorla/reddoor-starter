# Task 24: the working copy

Phase 2 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections 2.3,
2.9, 2.10, 5.1, 6 and 8). Package: `packages/editor`, and the demo's tests. It stands on tasks 14, 17 and
18, and adds no route to the API and no package.

What a person types is on their screen first and on the server a moment later. This task is that moment:
where the typed page lives, the one way to change it, when it is sent, and what the screen says while it
is not saved. No control changes a page yet; tasks 22 to 45 bring them.

Marks: **[M]** measured on 2026-12-31 or 2027-01-01 in this worktree (Node 24, Playwright's Chromium).
**[I]** inferred.

## Files

| File, in `packages/editor/src/` unless it says otherwise | What                                                                       |
| -------------------------------------------------------- | -------------------------------------------------------------------------- |
| `copy.ts`                                                | New. `Copy`: one page's content, its changes and its saving. No browser    |
| `copies.svelte.ts`                                       | New. The copies the app holds; opening, leaving, hiding and closing a page |
| `Notices.svelte`                                         | New. The line under the bar, on every screen, for what is not saved        |
| `api.ts`                                                 | `send` knows `PUT`, and hands over the `document` of a 409                 |
| `pages.ts`                                               | `readSchema` is exported                                                   |
| `Page.svelte`                                            | Everything it shows of a page comes from the copy; the word of the bar     |
| `App.svelte`, `session.svelte.ts`                        | The line; a hidden or closing tab; who signed in is told to the copies     |
| `packages/sveltekit/src/writing.ts`                      | `CMS-Person`: a save for somebody else is refused before its body is read  |
| `app.css`                                                | A row for the line, a place for the word; the phone's bars keep one line   |
| `copy.test.ts`, `app.test.ts`                            | New: tests C. Test U10                                                     |
| `apps/demo/tests/e2e/saving.spec.ts`                     | New. Tests S                                                               |
| `apps/demo/tests/hands/`                                 | New. What changes a page in the tests, and only there (rule 11)            |
| `apps/demo/tests/passkeys/server.ts`                     | For tests: a page type, `/page`, `/publish`, `/discard`                    |
| `apps/demo/tests/e2e/helpers.ts`, `page.spec.ts`         | `misplaced` and `titleRoom` moved to the helpers; the first knows the line |

## The one way to change a page

```ts
interface Content {
  readonly uid: string | null;
  readonly data: unknown;
  readonly meta: unknown;
}

class Copy {
  change(edit: (page: Content) => Content): void; // the one way
  readonly page: Content; // what the person has made of it: draw from this
  readonly document: DocumentDetail; // as the server last gave it: title, status, release, version
  readonly word: "" | "Saving" | "Saved";
  readonly notice: Notice | undefined;
  readonly unsaved: boolean;
  now(): void; // send what is unsaved without the wait
  readonly owner: string; // who was signed in when it was opened: set once
  signedIn(person: string): boolean; // for copies.svelte.ts alone
}
```

- A keystroke: `copy.change((page) => ({ ...page, data: { ...page.data, title } }))`.
- A block move: the same with a new list. What was not touched is passed on as the same object.
- An undo (33): keep `copy.page` from before, and `copy.change(() => before)`. Content is never changed in
  place, so an older page stays whole at the cost of what differs.
- `edit` gets the newest page, so a change worked out from an older drawing cannot drop a later one.
- All getters are reactive in a component, by `createSubscriber`. Nobody writes `document`.

## The rules

1. **One place, one way.** A page on the screen is `copy.page`, and `change` is all that changes it, except
   giving up (rule 8), which puts back `#saved`: the one exception. The same object back is no change. No answer from the server is ever put into `page`; an answer only says
   how much of it is saved. That alone is why no answer can put older text over newer.
2. **When.** A save starts 700 ms after the first change that is not on its way, and a later key does not
   put it off. One save is out at a time. What was typed meanwhile goes when it is answered, and no sooner
   than 700 ms after that save started. It is the newest page; those in between are not sent. A save that
   a sign-in gives up is not waited for: it may still be on its way when the next one goes, and the server
   refuses it for whose it is (rule 8; gap 6).
3. **A save that failed** (no connection, a 5xx, no answer in 30 seconds) is sent again after 2, 4, 8, 16
   and 30 seconds, then every 30, as long as the tab is open. It is sent as **the same content**, whatever
   was typed since, until it is answered: it may have landed, and only the same content can be told from
   somebody else's (rule 6). Then the newest goes. Any refusal but 401, `someone_else`, 403, 404, `archived` and
   `unknown_type` ends it as well: the same text would have been refused the first time, or the version has shown that
   it did not land, so it is not there (rule 5). "Try now" and leaving
   send it at once.
4. **The word:** "Saving" from a change until all is saved, then "Saved". Nothing before the first change,
   and nothing beside a line of rule 5, which says more. Aloud, "Saving" is said when it comes, and "Saved"
   once nothing was typed for 2 seconds; while the same word stands it is not said again.
5. **The line** stands under the bar on every screen, with one sentence for each page that is not saved, a
   link to it when it is not the open page, and "Try now" where that can help. While nobody is known, the title, the
   link and the server's words are left out.

   | What happened                                                               | Words                                                                                                                     | Then                                                                                                                                                   |
   | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | Rule 3                                                                      | Not saved yet. Trying again.                                                                                              | Tried again                                                                                                                                            |
   | Signed out (401)                                                            | What you typed isn't saved yet. Sign in again, and it will be.                                                            | Sent when the same person is back (rule 8)                                                                                                             |
   | Refused for the content (400, 413)                                          | The server's words, then: What you typed isn't saved yet.                                                                 | Sent at the next change, or "Try now"                                                                                                                  |
   | Refused before the version check (403, 404, 409 `archived`, `unknown_type`) | The server's words, then: What you typed isn't saved yet.                                                                 | Sent at the next change, or "Try now"; if an earlier try of the text was lost, only "Try now" or the same person's sign-in sends it, and it goes first |
   | Refused after it (409 `address_taken`, `release_*`, `in_other_release`)     | The server's words, then: What you typed isn't saved yet.                                                                 | Sent at the next change, or "Try now"; the text is not there, so nothing waits on it                                                                   |
   | 409 `someone_else` (the header)                                             | What you typed isn't saved yet. Sign in again, and it will be.                                                            | Sent when the same person is back (rule 8); given up if it is somebody else                                                                            |
   | 409, somebody else's text                                                   | The server's words, then: What you typed since isn't saved. Copy what you need, then reload to see the page as it is now. | Nothing more is sent from this copy                                                                                                                    |
   | 409 `published`, text untouched                                             | This page was just published. You are now editing the next version.                                                       | Saved as a new draft; gone at leaving                                                                                                                  |
   | Another person signed in                                                    | Somebody else was signed in here before. What they typed last on 'Contact' may not be saved.                              | "Close"                                                                                                                                                |

6. **A 409** hands over the `document` as it is now (`someone_else` has none: it is refused before the body is read). Three cases, in this order. It holds exactly what was
   sent: this was our own save, whose answer was lost, and it is saved. It holds exactly what the copy last
   knew as saved: nobody's text is in the way (a publish does that), and the save goes on from the new
   `version` or `base_revision`. Else somebody else's text is there: the copy stops for good, and what was
   typed stays on the screen. "Exactly" is `holds`: the server stores a field that was left out in its
   empty form and keeps of a link to a page only its page, so those two are no difference.
7. **Leaving a page** sends what is unsaved at once. The copy lives on outside the screen until it is
   saved, and the page opened again shows that copy and not what the server would give. A copy that is
   saved is dropped, and the next visit reads the page.
8. **Whose it is** is who the app knows as signed in when the page opens, and is set once.
   Every try carries it in the header `CMS-Person`, and the server refuses another's with 409
   `someone_else` before it reads the body, writing nothing. Nothing asks `/me` before a try. A page is not opened while nobody is known: who is there is asked first, and an answer that is not ok is the page's own trouble. A question overtaken by a newer one gets the newer one's answer, for every caller of `askWho`, and the page is opened again once somebody is known, whichever question told it. After a 401 or
   `someone_else`, who is there is asked at once: the same person and the save goes again after 2 seconds;
   somebody else and the typing is given up, the page goes back to what was last saved, and rule 5 says
   so. A save that was on its way then is not waited for (gap 6). Giving up is the one exception to rule
   1's "`change` is all".
9. **A tab that is hidden** saves at once. **A tab that is closed or reloaded** with something unsaved asks
   first, in the browser's words, and sends it meanwhile (not from a copy that other text has stopped).
10. **A page's first save** carries `release: "next-publish"` and `base_revision`; later ones `version`. `uid`
    and `meta` are sent only when they differ from what is saved.
11. **The tests' hands.** The browser tests build the app once more in their own process, with one module in
    the place of `copies.svelte.ts` that puts the open copy on `window`, and Playwright answers the app's
    script with it. Nothing in the package knows of it. S0 reads the script that the server gives and looks
    for the name in it, and finds the same name in the tests' build. When a control changes pages, its task
    uses the control; the hands go when nothing needs them.

## All the state this task adds

| Where               | What                               | Lives                                                                       |
| ------------------- | ---------------------------------- | --------------------------------------------------------------------------- |
| `Copy`              | `#page`, `#saved`                  | The newest content; the content last known saved                            |
| `Copy`              | `owner`                            | Who was signed in at opening. Never changes                                 |
| `Copy`              | `#opened`                          | The content at opening. Only for "no word yet"                              |
| `Copy`              | `#document`                        | As last given by the server                                                 |
| `Copy`              | `#step`                            | `still`, `due`, `out` or `lost`, each with its own timer, content and count |
| `Copy`              | `#notice`                          | Until the next save that lands; `published` stays, `moved` stays            |
| `copies.svelte.ts`  | `copies`, by page                  | Unsaved ones, and the open one with a notice                                |
| `copies.svelte.ts`  | `held`                             | The copy on the screen                                                      |
| `copies.svelte.ts`  | `given`                            | Titles of rule 5's last row, until "Close", a sign-out or another person    |
| `session.svelte.ts` | `last`                             | The last question of who is there, for whoever asked before it              |
| `teller`, twice     | the words last said, and one timer | With `Page.svelte` and `Notices.svelte`                                     |

There are no flags: "unsaved" and the word are worked out. An answer counts only while `#step` is the very
object of its own sending, so a late one, a doubled one, or one for typing that was given up finds nothing.

## Who takes over what

| Here, the least that is true                                  | Later                                                    |
| ------------------------------------------------------------- | -------------------------------------------------------- |
| 409: stop, and "copy what you need"                           | 30 shows both versions and lets the person choose        |
| Typing is in memory only, offline and signed out              | 30 keeps it on the device, by person (split, gap 11)     |
| `release_scheduled`, and any new code, is a refusal           | 28, which makes the lock and kept saves; 29 saved points |
| No undo, no Ctrl+S                                            | 33                                                       |
| The frame is not redrawn by a change or a save                | 31; an address that changes, 41                          |
| On a phone the word stands in the bar, between title and menu | 43                                                       |
| "Saved" says nothing of when                                  | 29                                                       |

Split gap 2 (links without an address) stays with 31; gap 13 needed nothing but its test, S5.

## Settled; do not re-rate

- **A failed save is tried for ever,** every 30 seconds at most. Stopping would lose text
  silently in a tab that is left open over lunch. That is the bound: on how often, not how many times.
- **A connection that hangs** shows "Saving" for up to 30 seconds, `send`'s own limit. It is true.
- **The list may be read before the save of leaving has landed,** and then shows the older title until it is
  read again. The page itself never does.
- **Two tabs of one person** are two people to rule 6. The second one to save stops.
- **`published` with text untouched is carried on from**, although spec 2.3 speaks only of the words.
- **No `keepalive` on the save of a closing tab.** Browsers cap it at 64 KB, and a page may be 1 MB; the
  browser's question is what protects the text.

## The tests that are the gate

`copy.test.ts`, 118 tests (fix 2: the rows of `rows.test.ts`, `r2c.test.ts` and `holds.test.ts` are in its groups), most over a server in memory whose answers the test holds back:

- **C1** one save at a time, the newest wins, what each body carries, a change taken back while on its way.
- **C2** failures: the waits, the same content again, an answer lost after the save was made, leaving.
- **C3** each 409: another's text, published, discarded, taken down; what stops and what goes on.
- **C4** refusals. A refusal of the content (400, 413) at a later try settles the text as not there, and the
  newest goes when it lands: one row by hand for each status. A refusal of another kind (403) at a later try
  leaves the first text maybe there, so it goes first.
- **C5** who: signed out, back, somebody else, in the middle of a save. Whose it is stays settled while it is unsaved. A who that was overtaken, then the same person back: the save goes once.
  After a sign-in by the same person, the save that goes carries the owner.
- **C6** `holds`. **C7** what is said aloud.
- **C8** two properties, 3,000 seeded evenings each, and seed 1 alone as a row of its own. Typing, taking back,
  slow, late, lost and doubled answers; the address and the notes changed too; refusals of the text (400) and
  of the request (403); the clock moved both ways; a session that ends, and the app asked who is there and
  told nobody (401). In the second, another person signs in, saves, publishes and discards. The server keeps
  who saved each text, and refuses another's name as the real one does. After every change of state: the page
  is the last one typed; where nothing is called unsaved, the server has (with others: had) exactly that, with
  its address and notes; the server's saves are in the order they were typed; no text is stored under a name
  that did not type it. At the end the server has the last text, or the line says why not. A failure names its
  seed. The model does not wait for a save that a sign-in gave up, which is gap 6. Fix 2: one address, `b`, is
  another page's all evening, so `address_taken` comes after the version check and settles the text; and the
  copy asks who is there by the time it takes in a 401 or somebody else's name (a mutant that drops the ask is red).
  D, a try counted after a 401, is not found by C8: it shows only through a maybe-there code after a lost try, and
  the unit row of C5 holds it.
- **C9** the same over the real writer and a database, for the stored form and the codes. Fix 2: a table, one row for
  each refusal `save` can give (22 rows): each row is sent with the right version and with a stale one, and its code
  is checked on its side of the version check (before: the code comes both times; after: the stale one gives
  `stale`); then one lost try and the refusal go through `copy.ts`, which sends the same text again for `maybe`
  and the newest for `settles`. The 404 of a missing release is after the check, but has the document's 404 code,
  so `copy.ts` keeps it with the 404s: both texts are refused for the release alike. Not from `save`, so not rows:
  401, 403, 409 `someone_else` (before the body, in `writing.ts`), 413 and the body's own 400s (`readBody`); B6 of
  `writing.test.ts` holds the header, and the gate holds the 403.
- **C8 here** is `c8-model.test.ts` (it replaced the C8 of this file): the 403 gate comes before `CMS-Person`, `address_taken` is refused after the version check, and with others a new copy opens for each person. A session's requests are tied to the session they were sent in, so a late delivery from before a sign-out is a 401.

`app.test.ts`: **U3** the `status` of a refusal; **U10** `PUT`, the `CMS-Person` header, and the document of a
409; `writing.test.ts` **B6** the header's refusal, before the body is read. `saving.spec.ts`, 43 tests at each width: **S0** the
real script has no hands; **S1** to **S4** saving, typing on, failing, the lost answer; **S5** another's text;
**S6** leaving, coming back, reloading; **S7** published; **S8** discarded; **S9** refused; **S10** signed out and
back; **S11** somebody else; **S12** hidden; **S13** long words. S1, S3, S5, S7, S9, S11 and S13 check axe, targets
and overlaps, also at 200% text and at 320 by 480. Fix 1 adds whose text a save is, and what is said aloud:
**S14** a control, the failed save that Erin's "Try now" does not send as hers; **S15** to **S19** a refused or
hidden tab, a page given up, `/me` failing once, and typing before `/me` answered, each with Erin signing in and
nothing of Ada's stored as hers, nor shown to her; **S20** a left page's refusal, named to nobody signed in; **S21** Erin's
"Try now" at a page that Ada left; **S22** a closing tab's save goes while the browser asks; **S23** all saved,
then somebody else signs in, and nothing is said of what was typed; **S24** the sign-in is said first, then the
line; **S25** a refused save tried again by hand. S2 holds its second save as well: One stood on the screen for
about 30 ms, so a look after a delay missed it (red before, green after).

Fix 2, where no page opens before who is signed in is known. Each row also ran on the source before the fix
(`0353ed7`), Chromium at 1280, measured 2027-01-02:

| Row | What it holds                                                                                | Before the fix |
| --- | -------------------------------------------------------------------------------------------- | -------------- |
| S19 | typed once `/me` answered, then Erin: not saved as hers, nor shown                           | red            |
| S26 | `/me` fails: no page to type in; then a 401, and Erin while `/me` still fails: shown nothing | red            |
| S27 | the same, and Ada has left the page when Erin signs in                                       | red            |
| RC2 | a 401, then Erin with `/me` failing: shown nothing, and what she types afterwards is hers    | red            |
| S28 | a `/me` that was overtaken hands nobody Ada's copy                                           | green, a guard |
| S29 | what was given up is told to the next one only, not to the one after                         | red            |
| S30 | a question that hangs, then one that is answered: the page opens, and what is typed is saved | green, a guard |
| S31 | no answer, then `address_taken`: the corrected address is saved by itself                    | red            |
| S32 | signed out and back, then refused for its address: the corrected address is saved by itself  | red            |
| S33 | stopped by another's text, then signed out: the sign-in screen says only what is true        | green, a guard |

S24 counts every `p` of the page, not only those in `main`.

Fixes 3 and 4, where an overtaken question of who is there is not acted on by any caller of `askWho`, nor by a second
finish. Two older places are left, in reddoorla/reddoor-starter#320. S34 to S37 red on `0107cfb`, S40 and S41 on `66bee25`, Chromium at
1280, measured 2027-01-02:

| Row | What it holds                                                                                    |
| --- | ------------------------------------------------------------------------------------------------ |
| S34 | the window gets the focus while `/me` is slow: the page opens, and no trouble is shown meanwhile |
| S35 | the page's own question hangs, and a later one is answered: the page opens                       |
| S36 | a sign-in's own `/me` comes after Erin is known: what she typed is kept, and saved as hers       |
| S37 | a 401 that comes after Erin is known does not sign her out                                       |
| S38 | a guard: Ada signed in, Erin signs in by a link with `/me` failing: not handed Ada's copy        |
| S39 | a guard: told to Erin, then Zoe signs in the same way: no page is named to her                   |
| S40 | fix 4: as S36, for a second finish whose first answer was lost                                   |
| S41 | fix 4: a page that is slow in coming, and `/me` before it: "Loading the page…" is said once      |

## Mutations

Each ran alone on a frozen copy of the source, never on the worktree, against `copy.test.ts` (C8 at 3,000
evenings for each property). The unmutated copy was green in the same run, 88 tests. The labels are this
table's: P is point 1 to 4 of the fix brief, A, C, D and E are its parts, R is a row of the table that was here
before (run again where the source changed), X is another row of it on the same path. 61 mutations, all red.
P3b was green until C5 gained its last row (the lead); it and R28 to R32 ran after that.

| Mutation                                                          | Red                                                   |
| ----------------------------------------------------------------- | ----------------------------------------------------- |
| P1a E1 old rule: any refusal at a later try stays maybe-there     | C4                                                    |
| P1b E1 inverted: only non-content refusals settle                 | C2, C4, C8                                            |
| P1c E1 only 400 settles (413 dropped)                             | C4                                                    |
| P1d E1 every refusal settles at once                              | C2, C4, C8                                            |
| P2b R3 sign-in re-arms a pending retry without clearing it        | C8                                                    |
| P3a save carries no owner                                         | C1, C2, C4, C5, C8                                    |
| P4a someone_else treated as a refusal, not as signed out          | C5                                                    |
| P4b another signs in and the typing is kept                       | C5, C8                                                |
| P4d 401 comes back as a timed retry, not asked                    | C5                                                    |
| C1 a link's lost page keys are a difference                       | C3, C6, C9                                            |
| C2 a link is never a link to a page                               | C6, C9                                                |
| C3 a field left out of sent is no difference                      | C6                                                    |
| C4 a text added to sent is no difference                          | C3, C6, C9                                            |
| C5 the address is not compared                                    | C6                                                    |
| C6 the notes are not compared                                     | C6                                                    |
| D1 the device clock measures a save and its wait                  | C2, C8                                                |
| E2 a moved page says a word                                       | C4                                                    |
| E3 now() sends by a timer, not in the same turn                   | C1                                                    |
| R1 an ok answer puts its text on the page                         | C1, C2, C3, C4, C5, C8, C9                            |
| R2 an answer of a step that is over counts                        | C5, C8                                                |
| R3 saved while something is unsaved (no save on its way)          | C1, C2, C8                                            |
| R4 two at once: a change while out is planned too                 | C1, C2, C4, C5, C8                                    |
| R5 each key puts the save off                                     | C1                                                    |
| R6 what was typed meanwhile is not sent                           | C1, C2, C3, C4, C5, C8, C9                            |
| R7 what was typed meanwhile waits a full delay anew               | C1                                                    |
| R8 a failed save goes again as the newest                         | C2, C8                                                |
| R9 never again after a failure                                    | C2, C4, C5, C9                                        |
| R10 no bound on how often: always two seconds                     | C2                                                    |
| R11 published is not said                                         | C2, C3                                                |
| R12 published is gone with the next save                          | C3                                                    |
| R13 what was there before is not known again (rule 6, third case) | C3, C9                                                |
| R14 a discarded draft is begun again                              | C3, C8                                                |
| R15 a change and back is sent                                     | C1, C4                                                |
| R16 a change taken back is called saved: notice kept              | C4, C8                                                |
| R17 a moved page is sent again at a change                        | C3, C4                                                |
| R18 a moved page is sent again when asked                         | C3                                                    |
| R19 a refused save is tried again by itself                       | C4, C8                                                |
| R20 what was typed during a refused save waits for the next key   | C4, C8                                                |
| R21 try now twice sends twice                                     | C8                                                    |
| R22 saved is said at once                                         | C7                                                    |
| R23 the same words are said again                                 | C7                                                    |
| R24 a sent address is never sent                                  | C1, C8, C9                                            |
| R25 meta always sent                                              | C1, C2                                                |
| R26 no release on a first save                                    | C1, C2, C3, C4, C5, C8, C9                            |
| R27 no base_revision on a first save                              | C1, C2, C3, C4, C5, C8, C9                            |
| X1 given up, the page stays as it was typed                       | C5, C8                                                |
| X2 after a sign-in the save goes at once, each time               | C5                                                    |
| X3 a save on its way is not unsaved (out is not counted)          | C1, C8                                                |
| R32 a session that ends is told to no copy (gone with fix 2)      | C5, and S19 in the browser                            |
| R28 any 409 is carried on from                                    | C3, C4, C8, C9                                        |
| R29 a lost save is taken for somebody else's                      | C2, C8, C9                                            |
| D1 a 401 counts its try                                           | C5 (the 401, then 403 row); C8 does not find it       |
| D2 nobody is asked after a 401                                    | C5; C8 does not find it                               |
| C1b a 403 settles at a later try                                  | C4, C8, T2                                            |
| C2b `address_taken` stays maybe-there                             | r2c K1                                                |
| G3 the missing answer is in `Saving`                              | type error: `svelte-check`, 4 in `copy.ts` at `#take` |
| G1 `before` back in `#take`                                       | not run: equivalent (the lead's ruling)               |

"Who is there is not asked before the second try", a row of the older table, names a mechanism that is gone;
A1 puts such a question back, and is red.

In the app, against `saving.spec.ts` at 1280 (the 15 of the first pass, then fix 1's; each red unless a row says otherwise):

| Mutation                                         | Red                                                                          |
| ------------------------------------------------ | ---------------------------------------------------------------------------- |
| A page that is left sends nothing                | S6                                                                           |
| What was typed is not found again at its page    | S6, S10 (measured 2027-01-01)                                                |
| A notice of a left page stays for ever           | S7                                                                           |
| A page closed with a notice keeps it             | S7                                                                           |
| The tab closes without a word                    | S6                                                                           |
| The browser asks with all saved                  | S6                                                                           |
| The one who signed in is told to no copy         | S10, S11 (measured 2027-01-01)                                               |
| A hidden tab waits                               | S12                                                                          |
| The focus is lost with "Try now"                 | S3                                                                           |
| The focus is lost with "Close"                   | S11                                                                          |
| The title of a page is shown to nobody signed in | S20 (measured 2027-01-01; S10 stays green, its page is the open one)         |
| The document of a 409 is dropped                 | S4, S7 (measured 2027-01-01; S5 and S8 stay green, their words are the same) |
| The outline is what was read, not what was typed | S2, S5, S6, S8                                                               |
| The word is not said                             | S1                                                                           |
| The app has the tests' hands                     | S0                                                                           |

Fix 1's mutations, each run alone on a frozen copy of the source at 1280, the unmutated copy green in the same
session (measured 2027-01-01). Each red on the reason named:

| Mutation                                                                   | Red                                            |
| -------------------------------------------------------------------------- | ---------------------------------------------- |
| B1: an unsaved copy is handed out to whoever is signed in (no owner check) | S18 (Ada's words shown to Erin)                |
| B2: no title, link or server words to nobody known (both guards removed)   | S20 (Secret launch shown to nobody)            |
| B3: what was given up is not emptied when the session ends                 | S17 (the page's name shown to nobody)          |
| B4: a saved copy with a notice is given up as somebody else's              | S23 (two lines where one stands)               |
| E3: `now()` sends by a timer, not in the same turn                         | S22 (nothing sent while the browser asks)      |
| F: the sign-in sentence is not said aloud with the given-up line           | S24                                            |
| G2: `&& !app.signedOut` put back in `<Notices open>`                       | none: all 26 green, so the cut is safe with B2 |

Five were green at first, each by a weak test that is mended. A sign-in that is refused again was retried
at once and C5 waited too long to see it; leaving and hiding were told from the ordinary wait only once the
tests stopped the clock; no test left a page with its notice still up; and Playwright answers the browser's
question by itself when nothing listens.

### Fix 2: the browser's mutants were not run

The tables above are fix 1's, and were measured on its source. After the cut, `B1`, `B3`, `B4`, `E3`, `F`, `G2`,
the mutants of leaving, hiding, focus, title and a 409's document, and one for each new row **were not run
again**: the step that sets them up was refused by the session's permission check, and was not done another way.
What stands for the new rows is the column above, red on the old source or a guard.

### Fix 2: the measured mutants

Each alone on a frozen copy of `packages/editor/src` (node_modules linked), the test files that can see `copy.ts`
run: `copy.test.ts` and `c8-model.test.ts`, 115 tests. Measured 2027-01-02 (UTC date). Every mutant is red; the
unmutated copy was green in the same setup, 115 tests, none skipped. The script and the raw results are in the
session scratch folder, not in the repo.

| Mutation | Red in                     | What it is                                                            |
| -------- | -------------------------- | --------------------------------------------------------------------- |
| P1a      | C4, C8, C9                 | E1 old rule: any refusal at a later try stays maybe-there             |
| P1b      | C2, C4, C5, C8, C9         | E1 inverted: only the non-maybe refusals stay maybe-there             |
| P1c      | C4                         | E1 413 is maybe-there too (a content refusal kept)                    |
| P1d      | C2, C4, C5, C8, C9         | E1 every refusal settles at once                                      |
| P2b      | C8                         | R3 a sign-in re-arms a pending retry without clearing it              |
| P3a      | C1, C2, C4, C5, C8         | save carries no owner                                                 |
| P4a      | C5, C8                     | someone_else treated as a refusal, not as signed out                  |
| P4b      | C5, C8                     | another signs in and the typing is kept                               |
| P4d      | C5, C8                     | 401 comes back as a timed retry, not asked                            |
| D1       | C5                         | D: a 401 counts its try                                               |
| D2       | C5, C8                     | nobody is asked after a 401                                           |
| C1       | C6, C9                     | a link's lost page keys are a difference                              |
| C2       | C6, C9                     | a link is never a link to a page                                      |
| C3       | C6                         | a field left out of sent is no difference                             |
| C4       | C3, C6, C9                 | a text added to sent is no difference                                 |
| C5       | C6                         | the address is not compared                                           |
| C6       | C6                         | the notes are not compared                                            |
| D1t      | C1, C2, C3, C4, C5, C8, C9 | the device clock measures a save and its wait                         |
| E2       | C3, C4                     | a moved page says a word                                              |
| E3       | C1                         | now() sends by a timer, not in the same turn                          |
| R1       | C1, C2, C3, C4, C5, C8, C9 | an ok answer puts its text on the page                                |
| R2       | C5, C8                     | an answer of a step that is over counts                               |
| R3       | C1, C2, C3, C4, C5, C8, C9 | saved while something is unsaved (no save on its way)                 |
| R4       | C1, C2, C4, C5, C8, C9     | two at once: a change while out is planned too                        |
| R5       | C1, C2, C4, C5, C8, C9     | each key puts the save off                                            |
| R6       | C1, C2, C3, C4, C5, C8, C9 | what was typed meanwhile is not sent                                  |
| R7       | C1                         | what was typed meanwhile waits a full delay anew                      |
| R8       | C2, C8                     | a failed save goes again as the newest                                |
| R9       | C2, C4, C5, C8, C9         | never again after a failure                                           |
| R10      | C2                         | no bound on how often: always two seconds                             |
| R11      | C2, C3                     | published is not said                                                 |
| R12      | C3                         | published is gone with the next save                                  |
| R13      | C3, C9                     | what was there before is not known again (rule 6, third case)         |
| R14      | C3                         | a discarded draft is begun again                                      |
| R15      | C1, C4                     | a change and back is sent                                             |
| R16      | C4, C8                     | a change taken back is called saved: notice kept                      |
| R17      | C3, C4                     | a moved page is sent again at a change                                |
| R18      | C3                         | a moved page is sent again when asked                                 |
| R19      | C4, C5, C8, C9             | a refused save is tried again by itself                               |
| R20      | C4, C8, C9                 | what was typed during a refused save waits for the next key           |
| R21      | C1, C8                     | try now twice sends twice                                             |
| R22      | C7                         | saved is said at once                                                 |
| R23      | C7                         | the same words are said again                                         |
| R24      | C1, C4, C8, C9             | a sent address is never sent                                          |
| R25      | C1, C2                     | meta always sent                                                      |
| R26      | C1, C2, C3, C4, C5, C8, C9 | no release on a first save                                            |
| R27      | C1, C2, C3, C4, C5, C8, C9 | no base_revision on a first save                                      |
| R28      | C4, C9                     | any 409 is carried on from                                            |
| R29      | C2, C8, C9                 | a lost save is taken for somebody else's                              |
| X1       | C5                         | given up, the page stays as it was typed                              |
| X2       | C5                         | after a sign-in the save goes at once, each time                      |
| X3       | C1, C8                     | a save on its way is not unsaved (out is not counted)                 |
| C1b      | C4, C5, C8                 | a 403 settles at a later try                                          |
| C2b      | C4, C8, C9                 | address_taken is maybe-there (a refusal after the version check kept) |

Not measured, and why. The mutants of `openPage` (asks after the read; no second look at the copy's `unsaved`;
no re-read of `app.me`; an unsaved copy handed to anybody; the owner read before the page), of `know` (`given.up`
not emptied), of `settle` (`given.up` and `app.me` not emptied) and the order of `signedIn` and `startOver`, and
R32 (a session that ends is told to no copy), are in `copies.svelte.ts`, `session.svelte.ts` and `app.svelte.ts`.
The root vitest config has no Svelte plugin, so no unit file can load those modules (`app.test.ts` could not import
them), and they are seen only by the browser rows. Not run here: a browser run needs a build of the demo per mutant.
The order of `signedIn` and `startOver` in `know` is not seen by any input: they touch disjoint state (the copies
and `given.up`, against the schema, lists, people, `app.link` and `app.people`), and both end in a `redraw` that reads
only the focus.

## Measured

The package is 9.0 KB larger than before this task, 2.6 KB gzipped (182,371 bytes, and 75,292) [M]. C8's 6,000
evenings take about 2 seconds [M, 2027-01-01], well under the 20 seconds the file's C8 may take.

## Gaps in the spec, and what was done

1. **2.10 has no words for a save that failed, was refused or was stopped.** _Done:_ rule 5's. They say
   what is true of the text, not what went wrong inside.
2. **The server's `stale` says "while you were away"** to somebody who never left. _Done:_ shown as it is. 30
   owns that moment, and its words should replace it.
3. **2.3 says "Saved" is in the top bar, and a phone's bar has no place for it.** _Done:_ beside the menu; the
   title gives way.
4. **Whose text an unsent change is when another person signs in** is not said. _Done:_ rule 8. It is told,
   not kept: keeping it is gap 11 of the split.
5. **A first save that comes very late can undo a discard.** It names `base_revision` and no draft. When its
   answer was lost and the draft was discarded meanwhile, with the live page unchanged, the server cannot
   tell it from a new first save, and the discarded text is back as a draft. Nothing is published by it. The
   editor cannot see this; 28's lock makes the case rarer. _Pick:_ accept.
6. **A save that a sign-in gives up is not waited for.** The copy gives up the typing and its wait for the
   answer, but the request is still on its way, so the next save may go out beside it (rule 2). If it arrives
   after the sign-in the server refuses it (`someone_else`); if before, it is the one who typed it. No text is
   stored under another's name, and C8 checks that. C8's first run found the breach (seed 5, with others).
   _Pick:_ accept, and rule 2 says so. Waiting for it needs a field the copy does not have, an answer still
   owed, so it is left.
7. **Another person signs in, in another tab, as a page opens.** Between `/me` and the reading of the page the app
   still knows the first one, so the copy is theirs, and what the second one types before the next question is
   answered is refused and given up. The window's focus asks, so it is seconds of typing at most, and nothing is
   stored or shown under a wrong name. _Pick:_ accept.

8. **The newest question decides, also when it hangs or fails.** A sign-in's own `/me` is answered, and a question asked just
   after it, by a focus, gets no answer: the button says "One moment…" until that one is cut, 30 seconds later. An
   older answer may name somebody who has left, so it is not taken instead. _Pick:_ accept.

   Lines of `spec.md` that should change: 2.10 gains rule 5's sentences; 2.3 says that the word is absent
   until the first change, and that "Not saved yet" stands in a line under the bar.

## Found on the way

"You're signed in here as erin@… now" stood in the page screen's grid without a place and pushed the title
to the bottom of the window. At a page it now stands in the line (S11).

`sessions.test.ts` S9d (task 09) went red on every branch on 2026-12-31, by the calendar. Mended in #316.

## Not built here

The lock, kept saves and saved points; the device; choosing between two versions; undo; redraw; any control.

## Done when

- [ ] `pnpm verify` is green, and `saving.spec.ts`, `page.spec.ts` and the specs of the app at all widths.
- [ ] The state above is all there is: no other variable of the app knows whether something is saved.
- [ ] No other code puts anything into a page's content than `change`, and giving up (rule 8), which puts back what was saved.
