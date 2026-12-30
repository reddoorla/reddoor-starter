# Task 18: the sign-in, invite, setup and account screens

Phase 1 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections 2,
2.1, 2.8, 2.9, 2.10 and 7). Packages: `packages/editor`; one function of `packages/core`, one line of
`packages/sveltekit`, and the demo's tests. It stands on tasks 09, 10, 11 and 15, and adds no route to
the API.

Somebody who has never seen a CMS opens a link on a phone and gets in. Four addresses are new, and the
sign-in form takes the place of any screen that says 401.

Marks: **[M]** measured on 2026-12-30 in this worktree (Node 24, Svelte 5, Playwright's Chromium with
a virtual authenticator). **[I]** inferred.

## Files

| File, in `packages/editor/src/` unless it says otherwise | What                                                                          |
| -------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `addresses.ts`                                           | `landings`, the four new addresses, `needsSignIn`, `landingAt`                |
| `app.svelte.ts`                                          | Takes the token out of the address; `land()`; who, until when                 |
| `session.svelte.ts`                                      | New. `askWho`, `signIn`, `endSession`, and the timer of the warning           |
| `act.svelte.ts`                                          | New. `Act`: the one way in for what a press came to                           |
| `passkey.ts`                                             | New. `Ceremony`: the browser's half of a passkey                              |
| `api.ts`                                                 | `send`, `refusal`, `serverNow`                                                |
| `SignIn.svelte`, `SignInForm.svelte`                     | New. The page of an emailed link; the form. `SignedOut.svelte` is gone        |
| `Invite.svelte`, `Setup.svelte`, `SavePasskey.svelte`    | New                                                                           |
| `Account.svelte`, `Dialog.svelte`, `SignInAgain.svelte`  | New                                                                           |
| `Ending.svelte`, `Busy.svelte`                           | New. The warning; "One moment…" and the words of a failure                    |
| `App.svelte`, `load.svelte.ts`, `when.ts`, `app.css`     | The menu and the screens; `done` may be left out; `clock`; the looks          |
| `Frame.svelte`                                           | A 401 of the preview ends the session through `endSession`                    |
| `packages/editor/build.ts`, `index.d.ts`                 | `landings` is exported too                                                    |
| `packages/core/src/sign-in/emailed.ts`                   | `readTo(given, landings)`                                                     |
| `packages/sveltekit/src/mail.ts`                         | Passes the editor's `landings`                                                |
| `apps/demo/tests/passkeys/server.ts`                     | `/times` moves the stored times, for tests alone                              |
| `apps/demo/tests/signed-in/cms-sveltekit.ts`             | Stands in for the CMS package in the tests' build of the demo, and only there |

## The rules

1. **Addresses.** `/cms/sign-in`, `/cms/invite`, `/cms/setup` and `/cms/account` are rows of the gate's
   table through `addresses.ts`, open like the others: the page holds nothing of anyone's.
2. **The token leaves the address first,** when the module loads, before anything is asked, with
   `replaceState`. It is in memory alone: not in storage, a title, `history.state` or what is said.
   The history entry keeps only that there was a link, so a reload says "Open the link again". A link
   opened in a tab that is at its page already changes the fragment and loads nothing; it is read too.
3. **One form,** `SignInForm`, in place of a screen that says 401 and at `/cms/sign-in`. In place, the
   address does not change, and that screen is drawn again after. From the menu's "Sign in" the person
   returns to where they pressed it. `land()` replaces the entry, so Back never comes to a used link.
4. **`/health` decides what leads.** Mail: the email, "Send me a link", then "Use a passkey". No mail:
   the passkey, and whom to ask. Unknown or failed: the passkey alone, and what failed.
5. **After asking** the screen is the same for every address. The code goes with the address that was
   asked for. The server takes spaces, dashes and small letters; the field changes nothing. "Too many
   mails … use the last one you got" shows the code's field too, or there would be no place for it.
6. **An emailed link** says "Sign in as erin@…", and "If that isn't your address, close this page",
   before its button. Only the button signs in. When it ended or was used between the look and the
   press, the page looks again and says which.
7. **`to` is one of `landings`,** on the server and in the page, from one list. Anything else is left
   out, and the person lands on the list. This closes gap 6 of task 11.
8. **An invite** says for whom and what it is. "Continue without a passkey" is there only for
   `without_passkey`; it makes the account, and the form then asks for the mail by itself.
9. **Setup** asks first whether it is open, by a `POST /setup` with a list for a body: 404 when closed,
   400 when open, and no try is counted (task 10).
10. **A press is an `Act`.** One at a time; the buttons are off by `aria-disabled`, because `disabled`
    drops the focus. An answer to a screen that is gone is dropped, but a sign-in or a sign-out has
    happened and still counts, wherever the person is by then.
11. **A passkey's prompt.** The options are asked for on the press. A refused prompt keeps them for the
    next press, for 4.5 of their 5 minutes and for the same question alone. A passkey that the device
    made, and whose saving got no answer, is sent again: another prompt would leave a dead passkey.
    `signalUnknownCredential` is not called.
12. **Account.** Adding and removing may answer `sign_in_again`: the form comes in place, says why, and
    returns to Account. The action is not repeated by itself. Removing asks first, and the question
    says that invites and sign-in links nobody has used yet will stop working. After a removal with
    others left, the note is "The passkey is removed. You're signed out everywhere else. Look at the
    ones that are left, and remove any you don't know."; with none left, the old words. A copied
    passkey may have added one of its own, and that one stays when the copy is removed.
13. **The session's end.** The page asks `/me` when it starts, when the tab is seen again, each hour,
    and two minutes ahead; that is no activity. Only the answer to that last question warns, and when
    that question fails the warning comes too; a question that failed is asked again after 30 seconds.
    The time is the server's, by the `Date` header. The warning takes no focus and stays. At 30 days it has no
    button and says why. After the end comes the form, in place.
14. **Somebody else.** A `/me` with another person's id, or a 401, forgets every list, and draws every
    screen anew. An answer to a question from before a sign-in is dropped.
15. **The menu** has "Account" once somebody is known, "Sign in" once nobody is, and neither before.
16. **Words.** The server's `message`, when it is there. "Check your connection" only when no answer
    came. A live region that lies behind a dialog cannot be heard, so the dialog has the same one.

## What task 19 may reuse

- **`Dialog`**: draw it when the question is asked, stop at `onclose`. Focus, Escape and what is said
  are its own. `<Dialog title="Remove Erin?" close="Keep" onclose={…}>…</Dialog>`.
- **`SignInAgain`**: for any 403 `sign_in_again`. Hand `refused` to `Act.run`, take that code, draw it in
  place, with `to` the screen's own address. `Account.svelte` shows the whole of it.
- **`Act` and `Busy`** for every button that writes, and `send` under it.
- **The once-shown link is not built.** Nothing here shows one. 19 builds it: in memory alone, as
  rule 2, with a "Copy" that says what it did, and gone at the dialog's `onclose`.
- The place for "Change" beside the name (`PATCH /me`, task 12) is marked in `Account.svelte`.

## Settled; do not re-rate

- **Our own base64url** in `passkey.ts`, not `parseCreationOptionsFromJSON`: iOS 16 and 17 have
  passkeys and not that [I].
- **"Sign in" is the heading** where task 15 had "You're not signed in". The live region still says the
  latter, and only to somebody for whom it is news.
- **A cancelled prompt at sign-in** says "You're not signed in yet. Try again when you're ready.":
  "Nothing was saved" is for saving.
- **The warning may stay up after activity** in this tab moved the end, until the next `/me`.
- **While a dialog is open the warning's button is behind it.** Closing the dialog reaches it.
- **Back from "Sign in again" leaves Account.** It is one screen at one address; "Not now" goes back.
- **The form may push "Use a passkey" down** when `/health` answers late: the passkey is drawn at once.
- **`performance`'s navigation entry keeps the address the page was opened with**, a link's token
  included, while the page lives [M]. Only scripts of this origin can read it: the editor's, and the
  site's own code in the preview. A script in content is refused there by the gate's nonce policy;
  `PREVIEW_CSP` itself only reports.

## The tests that are the gate

**A**, `sveltekit/src/editor.test.ts`, `routes.test.ts`: the new rows. **Y3 to Y5**,
`core/src/sign-in/mail.test.ts`, and **A5**, `sveltekit/src/mail.test.ts`: `to`. **U1, U6, U7**,
`editor/src/app.test.ts`: addresses; the page and the server agree on every odd `to`; what each answer
becomes, and the server's clock.

**B**, `apps/demo/tests/e2e/sign-in.spec.ts`, at 1280, 900 and 390, one server and one empty site each:

| Test     | Shows                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------- |
| B1       | No mail: setup, wrong code, cancelled prompt, sign out, back in with the passkey; setup closed    |
| B2, B3   | An invite and its passkey, then used; an admin's link on a device that has a passkey, and one not |
| B4       | A link that is over, one that ends between look and press, a reload                               |
| B5, B6   | The connection lost at each step; a finish that arrived and whose answer was lost                 |
| B7, B8   | One prompt, focus kept, old options asked for again; options are for the address typed            |
| B9       | A passkey nobody knows; a browser with none                                                       |
| B10      | The wait from press to prompt                                                                     |
| B11, B12 | Asking for a mail, the same for all; a pasted code; too many mails                                |
| B13      | An emailed link: no token in the address at the first request, a header, storage, history, a log  |
| B14      | Expired, used, unknown, reloaded, and a new link in the same tab                                  |
| B15      | `to` in 16 odd spellings, at the page                                                             |
| B16      | "Continue without a passkey", and its mail failing                                                |
| B17      | `/health` slow, then failed, then well                                                            |
| B18, B29 | A sign-in, and a sign-out, answered after the person has gone                                     |
| B19      | The menu, and "Sign in" from Help                                                                 |
| B20, B21 | Account: add, remove, the question, the only passkey, twenty                                      |
| B22      | "Sign in again"; signing out everywhere                                                           |
| B23, B24 | The warning, on a device three hours ahead; the 30 days                                           |
| B25      | Another tab: gone on, somebody else, signed out                                                   |
| B26      | A page elsewhere opens a link to its sender's account                                             |
| B27      | A browser that keeps no cookie                                                                    |
| B28      | The form by keyboard, each stop with a ring                                                       |
| B30      | A 401 to a question from before the sign-in                                                       |

`look()` is called on 45 screens and states: axe with its planted violation, no sideways scroll or
native scrollbar, 44 pixels, no words that lie over others or are cut, at 100% and 200% text, and at
320 wide too, with an address of 209 characters. `SHOTS=<folder>` keeps a picture of each.

`editor.spec.ts`, `page.spec.ts` and `mail.spec.ts` follow the new form and the token's leaving.

## Mutations

Each was named first and run on the tests named, one at a time, with the file put back after; the
unmutated tests are green. All are red.

| Mutation                                                 | Red         |
| -------------------------------------------------------- | ----------- |
| The token stays in the bar                               | B13, B14    |
| The token in `history.state`; in what is said            | B13         |
| A new link in the same tab is not read                   | B14         |
| A reload says nothing (link; invite)                     | B14; B4     |
| The page takes any `to`                                  | B15         |
| The server takes any path of the editor; one with no `/` | U6          |
| `/cms/sign-in` is a landing                              | U1, U6, A1  |
| The link signs in by itself; does not say whose          | B13, B26    |
| Mail offered while `/health` is unknown; failed          | B17         |
| Mail offered where there is none                         | B1          |
| The sentence names the address                           | B11         |
| Too many mails leaves no place for a code                | B12         |
| "Continue" always; it asks for no mail                   | B2; B16     |
| Options asked for ahead of the press                     | B2          |
| Options dropped on a refusal                             | B2, B7, B10 |
| Options kept too long; for another address               | B7; B8      |
| Two prompts at once; a busy button is `disabled`         | B7          |
| A lost finish prompts anew                               | B5          |
| A refused passkey blames the connection                  | B9          |
| An answer to a screen that is gone acts                  | B18         |
| A sign-in, a sign-out, forgotten when its screen is gone | B18; B29    |
| Removal with no question; the dialog loses the focus     | B20         |
| The action repeats after signing in again                | B22         |
| The device's time; the warning takes the focus           | B23         |
| It warns without asking; goes by itself                  | B23         |
| A button at 30 days                                      | B24         |
| `/me` is not asked when the tab is seen                  | B23, B25    |
| Another person's lists are kept                          | S8          |
| "Account" shown to nobody                                | B19         |
| A late 401 ends the new session                          | B30         |
| No words where no cookie is kept                         | B27         |
| The connection is blamed for a wrong code                | B1, B11     |
| A 429 is a refusal; an answer with no `Date`             | U7          |

Four first survived, or were red for the wrong reason: the token in `history.state` and in what is
said (B13 looked only after signing in), the form after an invite's reload (B4 read the heading alone),
the device's time (B23 looked before `/me` had answered), and a forgotten sign-out (B29's list said 401
itself). The tests were mended, and these are the results since.

Named and not run: "the code goes with what is in the email field now". While the code is asked for
there is no email field, so the two cannot differ.

## Measured

| What                                                 | Result [M]                             |
| ---------------------------------------------------- | -------------------------------------- |
| Press to prompt, options fetched, server on the desk | 114 to 161 ms                          |
| Press to prompt with kept options                    | 0.1 to 0.2 ms, inside the press itself |

On a site it is a round trip and a cold start more. Safari's own patience is not measured: only
Chromium is here. If Safari refuses the first press, the person reads "Nothing was saved" and the
second opens the prompt at once.

## Gaps in the spec, and what was done

| #   | The gap                                               | Here, and the pick                                                                                                                               |
| --- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Passkeys have a `name`, and nobody gives one          | Rows are told apart by when they were made and last used. Pick: let 19 or later send a name, such as the device's, when one is saved             |
| 2   | Nothing says whether setup is open                    | Rule 9's list for a body. Pick: leave it. A field in `/health` would tell every stranger                                                         |
| 3   | The browser's own history                             | It may record an address with its token when the page loads, before any script runs. The token works once and for 10 minutes; an invite's 7 days |
| 4   | "This device has a passkey already. Sign in with it." | Also shown on Account, to somebody who is signed in. The words are as ruled. Pick: "This device has a passkey already." there                    |
| 5   | Help says nothing on signing in                       | Pick: a paragraph with the next change of Help. Somebody locked out can read Help                                                                |

**Lines of `spec.md` to change:**

- Section 2, the menu: "Sign in" in Account's place while nobody is signed in.
- Section 2.1: "lands on the page they asked for" is one of the app's own screens and never a sign-in
  page. The page of a link says whose account it opens, before the button. A link's page that is
  reloaded says "Open the link again".
- Section 2.1, "Continue without a passkey": the mail is then asked for by itself.
- Section 2.9, time limits: the warning takes no focus; at 30 days it has no button.
- Section 2.10, new rows: a cancelled prompt, when saving and when signing in; a device that has a
  passkey; a passkey nobody knows; a browser with no passkeys; one that keeps no cookies; "Setup is
  closed."; "Open the link again"; the only passkey; signing in again after 15 minutes; a press with
  no connection ("That didn't go through. Check your connection, then try again.").
- Section 7, "Sessions": the page asks `GET /me` when the tab is seen again, each hour, and at the warning.
- Section 7, "Emailed sign-in links and codes": the page takes the token out of the address before it
  asks for anything.

## Not built here

- People, sending invites and links, the once-shown link (19). Changing one's name (after 12).
- Typed work kept over the session's end: nothing here is typed into yet but the search, which is in
  the address. The page editor must see to its own (phase 2).

**Not verified:** Safari, Firefox and a real device with a real passkey; a screen reader; a code filled
in by a phone; the wait on a deployed site.

## Done when

`pnpm verify` is green, the browser tests are green at the three widths, every mutation is red, and the
screenshots have been looked at.
