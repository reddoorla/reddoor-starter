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

| File, in `packages/editor/src/` unless it says otherwise | What                                                                                    |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `addresses.ts`                                           | `landings`, the four new addresses, `needsSignIn`, `landingAt`                          |
| `app.svelte.ts`                                          | Takes the token out of the address; `land()`; who, until when; the sentence of rule 14  |
| `session.svelte.ts`                                      | New. `askWho`, `know`, `signIn`, `endSession`, and the timer of the warning             |
| `act.svelte.ts`                                          | New. `Act`: the one way in for what a press came to                                     |
| `passkey.ts`                                             | New. `Ceremony`: the browser's half of a passkey; `prompting`: whether a prompt is open |
| `api.ts`                                                 | `send`, with `ask` over it; `refusal`, `serverNow`, and `LONGEST`, the 30 seconds       |
| `SignIn.svelte`, `SignInForm.svelte`                     | New. The page of an emailed link; the form. `SignedOut.svelte` is gone                  |
| `Invite.svelte`, `Setup.svelte`, `SavePasskey.svelte`    | New                                                                                     |
| `Account.svelte`, `Dialog.svelte`, `SignInAgain.svelte`  | New                                                                                     |
| `Ending.svelte`, `Busy.svelte`                           | New. The warning; "One moment…" and the words of a failure                              |
| `App.svelte`, `when.ts`, `app.css`                       | The menu, the screens, the window's focus; `clock`; the looks                           |
| `load.svelte.ts`                                         | The limit of a screen's question; `done` may be left out                                |
| `Frame.svelte`                                           | A 401 of the preview ends the session through `endSession`                              |
| `packages/editor/build.ts`, `index.d.ts`                 | `landings` is exported too                                                              |
| `packages/core/src/sign-in/emailed.ts`                   | `readTo(given, landings)`                                                               |
| `packages/sveltekit/src/mail.ts`                         | Passes the editor's `landings`                                                          |
| `apps/demo/tests/passkeys/server.ts`                     | `/times` moves the stored times, for tests alone                                        |
| `apps/demo/tests/signed-in/cms-sveltekit.ts`             | Stands in for the CMS package in the tests' build of the demo, and only there           |
| `apps/demo/tests/e2e/sign-in.spec.ts`                    | New. The rows of the gate, below                                                        |

## The rules

1. **Addresses.** `/cms/sign-in`, `/cms/invite`, `/cms/setup` and `/cms/account` are rows of the gate's
   table through `addresses.ts`, open like the others: the page holds nothing of anyone's.
2. **The token leaves the address first,** when the module loads, before anything is asked, with
   `replaceState`; from `/cms/sign-in/#token=…` too. It is in memory alone: not in storage, a title,
   `history.state` or what is said. The history entry keeps only that there was a link, so a reload says
   "Open the link again". A link opened in a tab that is at its page already changes the fragment and
   loads nothing; it is read too. **A link goes with the person it was opened by:** at the end of a
   session, if somebody was signed in, and when somebody else is, unless its own page is the one on the
   screen, since they may be signing in with it. Opened by nobody, it stays while the tab does.
3. **One form,** `SignInForm`, in place of a screen that says 401 and at `/cms/sign-in`. In place, the
   address does not change, and that screen is drawn again after. It is made anew for each address and
   each link. From the menu's "Sign in" the person returns to where they pressed it, for that sign-in
   alone. `land()` replaces the entry, so Back never comes to a used link. Somebody signed in who comes
   to `/cms/sign-in` with no link is taken on at once.
4. **`/health` decides what leads.** Mail: the email, "Send me a link", then "Use a passkey". No mail:
   the passkey, and whom to ask. Unknown or failed: the passkey alone, and what failed.
5. **After asking** the screen is the same for every address. The code goes with the address that was
   asked for. The server takes spaces, dashes and small letters; the field changes nothing. "Too many
   mails … use the last one you got" shows the code's field too, or there would be no place for it.
6. **An emailed link** says "Sign in as erin@…", and "If that isn't your address, close this page",
   before its button. Only the button signs in. When it ended or was used between the look and the
   press, the page looks again and says which. A link that is used, unknown or expired **before it
   was pressed**, opened by somebody signed in, takes them where it led. After a press that was refused, the
   sentence and the form stay, whoever is signed in, unless rule 18 finds that the press had signed in
   the link's person.
7. **`to` is one of `landings`,** on the server and in the page, from one list. Anything else is left
   out, and the person lands on the list. This closes gap 6 of task 11.
8. **An invite** says for whom and what it is. "Continue without a passkey" is there only for
   `without_passkey`; it makes the account, and the form then asks for the mail by itself. A used link has
   its sentence and the form; one that is over for another reason has its sentence and "If you have an
   account already, sign in.", with a link to `/cms/sign-in`, for everybody, so it tells nothing. Somebody
   signed in goes to `/cms` when the link was used before they pressed anything, and when the page has none; after
   a press, rule 6's last sentence holds here too.
9. **Setup** asks first whether it is open, by a `POST /setup` with a list for a body: 404 when closed,
   400 when open, and no try is counted (task 10). Closed, the heading and the tab say so.
10. **A press is an `Act`.** One at a time; the buttons are off by `aria-disabled`, because `disabled`
    drops the focus. An answer to a screen that is gone is dropped, but a sign-in or a sign-out has
    happened and still counts, wherever the person is by then. After half a second it shows "One
    moment…", and says it too unless a passkey's prompt is open: the person is looking at that.
11. **A passkey's prompt.** The options are asked for on the press. A refused prompt keeps them for the
    next press, for 4.5 of their 5 minutes and for the same question alone. They go when they were
    answered, when the device says it has a passkey already, and after a removal on Account: they name
    passkeys that may be gone. A passkey that the device made, and whose saving got no answer or
    `sign_in_again`, is sent again: another prompt would leave a dead passkey. A sign-in keeps no answer;
    it prompts again. `signalUnknownCredential` is not called.
12. **Account.** Adding and removing may answer `sign_in_again`: the form comes in place, says why, and
    returns to Account. The action is not repeated by itself. Removing asks first, and the question
    says that invites and sign-in links nobody has used yet will stop working. After a removal with
    others left, the note is "The passkey is removed. You're signed out everywhere else. Look at the
    ones that are left, and remove any you don't know."; with none left, its first two sentences. A
    copied passkey may have added one of its own, and that one stays when the copy is removed. On a
    device that has one the words are "This device has a passkey already.", with no "Sign in with it.".
    The list is not read again because `/me` was.
13. **The session's end.** The page asks `/me` when it starts, when the tab is seen again, when the window
    gets the focus, each hour, and two minutes ahead; that is no activity. Only the answer to that last
    question warns, and when that question fails the warning comes too; a question that failed is asked
    again after 30 seconds. The time is the server's, by the `Date` header. The warning takes no focus and
    stays. At 30 days it has no button and says why. After the end comes the form, in place. **With no
    connection** the session ends on the screen all the same, once `/me` fails and the end has passed by
    the server's clock; a later `/me` that answers brings the screens back.
14. **Somebody else.** A `/me` with another person's id, or a 401, forgets every list, and draws every
    screen anew. So does the first `/me` that answers after one that failed while nobody was known: what
    was drawn then was for nobody in particular. An answer to a question from before a sign-in, or from
    before "Stay signed in", is dropped. **A change of person is said, and stays:** "You're signed in here
    as bob@example.com now, not erin@example.com.", at the top of `main`, above the screen, and in
    the live region. It goes when another screen is opened, at a sign-in and at the session's end. It does not
    come for a sign-in on this page: the person knows.
15. **The menu** has "Account" once somebody is known, "Sign in" once nobody is, and neither before.
16. **Words.** The server's `message`, when it is there; for an answer with no sense, "The site didn't
    answer as it should. Try again in a minute." "Check your connection" only when no answer came. A
    field is `aria-invalid` only when the server refused what was typed, not for a lost connection or "too
    many", and is described by its own form's error and no other. A live region that lies behind a dialog
    cannot be heard, so the dialog has the same one.
17. **Whose act it is, is settled at the press.** Two windows may have two people, and the click that
    brings the focus may be the click on the button. "Add a passkey" takes the address on the screen as it
    is pressed, whatever `/me` answers meanwhile. Options that were fetched for another address open no
    prompt and are dropped; `/me` is asked, and rule 14's sentence says the rest, or, if `/me` got no answer,
    that it didn't go through. Options kept from a
    refused prompt are the earlier person's: the prompt opens at once, and the server refuses the finish
    with `challenge_over`. On `challenge_over` `/me` is asked first. Another person than the one at the
    press: the refusal stands, never "saved". The same person: the list is read, and "The passkey is
    saved." is said only if it has one more.
18. **A finish that arrived, whose answer was lost.** Pressed again, it gets `link_used` (an invite, an
    emailed link), `code_refused` (a mailed code) or `not_found` (setup, closed by the first). For these
    `/me` is asked. (Not for a code, when the person known is already the one it was mailed to: nothing
    tells a wrong code from a lost answer, and the refusal stands.) It counts as a sign-in only when `/me` names
    that address: the link's or invite's, the one the code was mailed to, the one typed at setup, compared trimmed
    and in small letters. Else the server's refusal stands. A passkey sign-in names no address, so its
    refusals stand, and another prompt gets in.
19. **Every question ends after 30 seconds,** a screen's as well as a press's, as one that got no answer:
    words, and "Try again" or the button again. A link whose look ended so still works on the next try.
    An answer is dropped when its question is over, not because it was cut. While a screen waits it says
    so after half a second; the form and setup say "One moment…".
20. **A dialog opens with the focus on its way out,** "Keep it": an Enter held down on what opened it
    presses nothing of the question.

## What task 19 may reuse

- **`Dialog`**: draw it when the question is asked, stop at `onclose`. Focus (rule 20), Escape and what
  is said are its own. `<Dialog title="Remove Erin?" close="Keep" onclose={…}>…</Dialog>`.
- **`SignInAgain`**: for any 403 `sign_in_again`. Hand `refused` to `Act.run`, take that code, draw it in
  place, with `to` the screen's own address. `Account.svelte` shows the whole of it.
- **`Act` and `Busy`** for every button that writes, and `send` under it. `Busy` takes an `id` only from
  the form whose field is described by it.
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
- **A passkey the server never took may stay on a device,** when options were kept from a refused prompt
  and another person signed in from another window since. Asking `/me` before the prompt would cost
  Safari its fresh gesture. Nothing is saved to anybody's account, and nothing says it was.
- **Somebody signed in who presses "Sign in" on another person's used link stays on the page,** with
  the sentence and the form. They asked to be that person; to be taken on would look as if they were.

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

The rows that hold one rule or one mutation each, in the same file:

| Rows        | Show                                                                                                                                                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| I1 to I4    | The menu's "Sign in" over a form in place; a link gone with its person; a used link while signed in; the words of an invite that is over                                                                                                                                                               |
| I5, I6      | What a prompt keeps, and for how long; a finish whose answer was lost: passkey, emailed link, mailed code, setup, and an add                                                                                                                                                                           |
| I7 to I9    | The list is not read again; the server's own words for a 500; 30 seconds without an answer                                                                                                                                                                                                             |
| I10 to I12  | Two people in two windows, with the window's focus and without; answers out of order; the end with no connection                                                                                                                                                                                       |
| I13 to I21  | The dialog's focus, one error to one field, invalid fields, "One moment…", words, titles, the Enter key's name, a slash before the token                                                                                                                                                               |
| Q1 to Q4    | The form in place and the form at `/cms/sign-in`, from one to the other: each lands where it should                                                                                                                                                                                                    |
| S1 to S13   | `/me`: each hour, again after a failure, two minutes ahead with no connection, late after a sign-out, failed at a sign-in; somebody else; the 30 days                                                                                                                                                  |
| K2 to K7    | Account: a passkey removed elsewhere, the question without the failure before it, `/me` failing, "Sign out everywhere"                                                                                                                                                                                 |
| A2, A3, A6  | A used link does not come back after signing out; where "Sign in" was pressed counts once; Back to a link that was left                                                                                                                                                                                |
| C4 to C6    | A press after the session ended elsewhere; "One moment…" comes, and goes                                                                                                                                                                                                                               |
| P2, P4, P7  | After a refused passkey the device is asked anew, with new options; a browser that fails is not "cancelled"                                                                                                                                                                                            |
| F2, F3, F10 | A new link leads where the expired one did; mail taken away since; nobody sent to the admin while `/health` is unknown                                                                                                                                                                                 |
| V2          | An invite used between look and press: the form has its address                                                                                                                                                                                                                                        |
| T2          | Somebody else finished the setup first                                                                                                                                                                                                                                                                 |
| N1 to N10   | Two people: the click that brings the focus; an invite, a link and a code of Erin's while another is signed in, their answers lost too; her link used elsewhere; an invite's page whose link is gone; a wrong code; the sentence of rule 14, where it stays and when it goes                           |
| R1 to R4    | A used link pressed again once its person is known; a look that failed first; no answer to `/me` at the press; the sentence after a lost answer                                                                                                                                                        |
| X1, X1b     | Options kept from a refused prompt, then another person: never "saved", and their passkeys as they were                                                                                                                                                                                                |
| X3 to X12   | An invite's finish lost; a link's look that never answers; an add that took too long; an expired link while signed in; Account after another person's options; a list drawn while `/me` failed; a passkey removed and added at once; a wrong code at "Sign in again"; the form while `/health` is slow |

`look()` is called on 45 screens and states: axe with its planted violation, no sideways scroll or
native scrollbar, 44 pixels, no words that lie over others or are cut, at 100% and 200% text, and at
320 wide too, with an address of 209 characters. `SHOTS=<folder>` keeps a picture of each.

`editor.spec.ts`, `page.spec.ts` and `mail.spec.ts` follow the new form and the token's leaving.

## Mutations

Each was named first and run on the tests named, one at a time, with the file put back after; the
unmutated tests are green. All are red.

| Mutation                                                               | Red                        |
| ---------------------------------------------------------------------- | -------------------------- |
| The token stays in the bar                                             | B13, B14                   |
| The token in `history.state`; in what is said                          | B13                        |
| A new link in the same tab is not read                                 | B14                        |
| A reload says nothing (link; invite)                                   | B14; B4                    |
| The page takes any `to`                                                | B15                        |
| The server takes any path of the editor; one with no `/`               | U6                         |
| `/cms/sign-in` is a landing                                            | U1, U6, A1                 |
| The link signs in by itself; does not say whose                        | B13, B26                   |
| Mail offered while `/health` is unknown; failed                        | B17                        |
| Mail offered where there is none                                       | B1                         |
| The sentence names the address                                         | B11                        |
| Too many mails leaves no place for a code                              | B12                        |
| "Continue" always; it asks for no mail                                 | B2; B16                    |
| Options asked for ahead of the press                                   | B2                         |
| Options dropped on a refusal                                           | B2, B7, B10                |
| Options kept too long; for another address                             | B7; B8                     |
| Two prompts at once; a busy button is `disabled`                       | B7                         |
| A lost finish prompts anew                                             | B5                         |
| A refused passkey blames the connection                                | B9                         |
| An answer to a screen that is gone acts                                | B18                        |
| A sign-in, a sign-out, forgotten when its screen is gone               | B18; B29                   |
| Removal with no question; the dialog loses the focus                   | B20                        |
| The action repeats after signing in again                              | B22                        |
| The device's time; the warning takes the focus                         | B23                        |
| It warns without asking; goes by itself                                | B23                        |
| A button at 30 days                                                    | B24                        |
| `/me` is not asked when the tab is seen                                | B24, B25                   |
| Another person's lists are kept                                        | S8                         |
| "Account" shown to nobody                                              | B19                        |
| A late 401 ends the new session                                        | B30                        |
| No words where no cookie is kept                                       | B27                        |
| The connection is blamed for a wrong code                              | B1, B11                    |
| A 429 is a refusal; an answer with no `Date`                           | U7                         |
| The sign-in page is not made anew for an address; for a link           | I1, Q1, Q2; B14            |
| A link stays after its person's session; after somebody else signs in  | I2 S5, I2 S12; I2 S6       |
| A link goes though it is its own page; at every 401, whoever was known | I2 S6; B2, B4, B13, A2, A6 |
| A used link leaves somebody signed in at the form (emailed; invite)    | I3 P7; I3, B3              |
| An expired link does                                                   | X7                         |
| An invite that is over says nothing of an account                      | I4                         |
| Options kept though the device has a passkey; after a removal          | I5 P3b; X10                |
| Options, or the made answer, kept after a refused sign-in              | P2 P4                      |
| A made passkey dropped at `sign_in_again`                              | I5 P8                      |
| `link_used`, `code_refused`, `not_found` do not ask `/me`              | I6, X3; I6; I6             |
| A lost add is refused; `challenge_over` always says "saved"            | I6 P10; X6                 |
| Account reads again whenever `/me` answers                             | I7                         |
| A 500 blames the connection                                            | I8                         |
| A screen's question has no limit; its cut answer is dropped            | I9                         |
| Setup, the form, say nothing while they wait                           | I9; X12                    |
| `/me` is not asked on the window's focus                               | I10, I2 S6                 |
| The options are not compared; `/me` is not asked after                 | I10 S1; X8                 |
| An answer from before "Stay signed in" counts                          | I11 P15                    |
| A `/me` that failed at the start is forgotten                          | X9                         |
| No end without a connection; an end at any failure                     | I12; S3                    |
| A `/me` that failed is not asked again                                 | S2                         |
| A late `/me` signs in again after a sign-out                           | S5                         |
| The dialog's focus is on the question                                  | I13                        |
| Two errors with one `id`                                               | I14                        |
| Every error marks the field invalid; none does                         | I15; B1, B11               |
| "One moment…" is not said; is said over a prompt                       | I16; I16 P12               |
| The token is lost with the slash                                       | I21                        |
| "Sign out everywhere" signs out here alone                             | K7                         |
| A 401 to a press leaves the screen                                     | C4                         |
| Where "Sign in" was pressed is kept after landing                      | A3                         |
| Options are compared with the address at the prompt, not at the press  | N1                         |
| A wrong code at "Sign in again" counts, the person being known already | X11                        |
| Any refused second finish counts, whoever `/me` names                  | N8, X11                    |
| Somebody signed in is taken from an invite that a press found used     | N9                         |
| The same for an emailed link                                           | N4                         |
| A sign-in on this page is said as a change of person                   | N2                         |
| "Saved" by another person's longer list                                | X1                         |
| An invite's page with no link keeps somebody signed in                 | N10                        |
| Another screen keeps the sentence of a change                          | N1b                        |
| The refusal stands for a link too, its person being known already      | R1                         |
| The sentence of a change stays after a sign-in                         | R4                         |
| Nothing is said when the options are another's and `/me` got no answer | R3                         |

Five first survived, or were red for the wrong reason: the token in `history.state` and in what is
said (B13 looked only after signing in), the form after an invite's reload (B4 read the heading alone),
the device's time (B23 looked before `/me` had answered), and a forgotten sign-out (B29's list said 401
itself). The tests were mended, and these are the results since.

Green, and right to be: landing keeps the link. The session's end clears it too.

Named and not run: "the code goes with what is in the email field now". While the code is asked for
there is no email field, so the two cannot differ.

## Measured

| What                                                 | Result [M]                             |
| ---------------------------------------------------- | -------------------------------------- |
| Press to prompt, options fetched, server on the desk | 114 to 161 ms                          |
| Press to prompt with kept options                    | 0.1 to 0.2 ms, inside the press itself |

Taken on an invite's page (B10). On a site it is a round trip and a cold start more. Safari's own patience is not measured: only
Chromium is here. If Safari refuses the first press, the person reads "Nothing was saved" and the
second opens the prompt at once.

## Gaps in the spec, and what was done

| #   | The gap                                               | Here, and the pick                                                                                                                               |
| --- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Passkeys have a `name`, and nobody gives one          | Rows are told apart by when they were made and last used. Pick: let 19 or later send a name, such as the device's, when one is saved             |
| 2   | Nothing says whether setup is open                    | Rule 9's list for a body. Pick: leave it. A field in `/health` would tell every stranger                                                         |
| 3   | The browser's own history                             | It may record an address with its token when the page loads, before any script runs. The token works once and for 10 minutes; an invite's 7 days |
| 4   | "This device has a passkey already. Sign in with it." | Closed. On Account, to somebody who is signed in, it is "This device has a passkey already."                                                     |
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
- Section 2.10, also: the sentence for a change of person; "If you have an account already, sign in.";
  "The site didn't answer as it should. Try again in a minute."; 30 seconds without an answer.
- Section 7, "Sessions": the page asks `GET /me` when the tab is seen again, when the window gets the
  focus, each hour, and at the warning. With no connection it ends the session on the screen by itself.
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
