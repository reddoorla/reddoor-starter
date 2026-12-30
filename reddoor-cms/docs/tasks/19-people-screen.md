# Task 19: the People screen

Phase 1 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections 2,
2.7, 2.9, 2.10 and 7). Packages: `packages/editor`; one line of the gate in `packages/core`, and the
demo's tests. It stands on tasks 12, 15 and 18, and adds no route to the API.

The person who uses this runs a small organization's site, opens it twice a year, and is often on a
phone. Two questions bring them: "let Erin in" and "Erin has left".

Marks: **[M]** measured on 2026-12-30 in this worktree (Node 24, Svelte 5, Playwright's Chromium).
**[I]** inferred.

## Files

| File, in `packages/editor/src/` unless it says otherwise | What                                                                         |
| -------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `People.svelte`, `Person.svelte`                         | New. The list with its invites and the form; one person                      |
| `LinkOnce.svelte`                                        | New. The dialog of a link that is shown once                                 |
| `Roles.svelte`, `NameLine.svelte`, `Came.svelte`         | New. The radio group; a name with "Change"; who came by whose invites        |
| `people.ts`                                              | New. Words and who may touch whom. No state, no browser                      |
| `people.svelte.ts`                                       | New. The last lists, whom to look at, and `write`. Imports no `session`      |
| `everybody.svelte.ts`                                    | New. `EverybodyLoad`: reads both lists, and looks again while a mail is sent |
| `addresses.ts`                                           | `/cms/people` and `/cms/people/:id`, both `landings`                         |
| `api.ts`                                                 | `ask` and `send` may be `quiet`; `send` knows `PATCH`                        |
| `session.svelte.ts`                                      | `forgetPeople()` beside each `forget()`                                      |
| `App.svelte`, `Account.svelte`, `load.svelte.ts`         | The menu and routes; one's own name; `done` may return nothing               |
| `app.css`                                                | One block                                                                    |
| `packages/core/src/gate/gate.ts`                         | `CMS-Quiet` (rule 5)                                                         |
| `apps/demo/tests/passkeys/server.ts`                     | For tests: `/mail`, `/add`, `/crowd`, `/sign-in`, `/hold`                    |
| `apps/demo/tests/e2e/site.ts`, `people.spec.ts`          | New. The fixture and tests P                                                 |

## The rules

1. **Addresses.** `/cms/people` and `/cms/people/:id` are rows of the gate's table through
   `addresses.ts`, open like the others, and landings. One person has no route of the API: the screen
   reads `GET /users` and finds them. It reads `GET /invites` too, because both screens share one load.
2. **The menu** has "People" after "Pages" for a publisher and an admin. Anybody else at the address
   reads "You need to be a publisher to see this." with a link to Pages, and only `/me` is asked.
3. **The list** has the name (or the address), address, role, last sign-in, "Waiting for an admin to
   confirm", and the sign-in link that is out. One's own row says "you" and leads to Account.
4. **Invites** stand above. "Send again" stands beside a mail that failed, "Make a new link" beside an
   invite whose link was handed over: both are the same `POST`, and the older link ends. "Cancel" asks.
   Where `can_cancel` is false, one sentence takes the place of both.
5. **While a mail is `sending`** both lists are read again after 2, 4, 8, 16 and 32 seconds, and then no
   more. The rows stay the same elements, so the focus stays. Only a mail that came to its end is said,
   and "on its way" goes when it failed.
   These reads carry `CMS-Quiet: 1`, and the gate does not count them as activity. The header can only
   make a session shorter, so nobody gains by sending it.
6. **Inviting** opens on the list's own screen. The roles are those one may give, Editor first chosen.
   The four sentences are `ROLES`, shared with Account.
7. **A link is shown once,** in `LinkOnce`, from a variable of the screen alone. Every way out ends it:
   "Close", Escape, Back, another screen, a sign-out, the end of the session, another person found
   signed in, and `pagehide`, because a browser may keep the page whole for Back. A hidden tab keeps it:
   the person goes to their mail to paste it. Reading the list again keeps it too. When the clipboard
   refuses, the link is selected and the words say which keys to press; the error is not shown. The
   focus goes to the link's field, so an Enter still held down does not press "Close".
8. **One person:** who, role, signing in, remove. What one may not do is one sentence, not a dead button.
9. **A role** asks first when it is lower or makes an admin. The list is read before the `PATCH`; if the
   role is no longer the one that was on the screen, nothing is sent and rule 17 speaks.
10. **"Send Erin a new sign-in link"** says it is on its way, or shows rule 7's dialog.
11. **The lost phone** is one question. The passkeys go, and then the new link is offered.
12. **Whom to look at.** After that, and after a removal, the screen lists who came by that person's
    invites (`created.by`), each a link. It stays until the person leaves People, not only that screen:
    looking at the first one must not lose the rest. Several removals add up. Oneself is left out.
13. **Removing** asks by name, then lands on the list. A removal answered after the person went Back is
    told there too.
14. **Held:** why, "Confirm" and "Remove". No sign-in link is offered before.
15. **One's own name** is changed under Account. It asks `/me` first, and is not sent when somebody else
    is signed in by then.
16. **`sign_in_again`** is drawn in place. The screen under it is hidden and not taken down, so what was
    typed or picked is there after. Nothing is repeated by itself.
17. **Somebody else changed this.** `not_found`, `changed`, `not_allowed` and `held` read the lists again,
    drop the picked role, and say so with what is true now.
18. **Refusals** have the server's words. Those with a `field` stand at the address.
19. **A write whose answer was lost.** The lists are read, and what the write would have made is looked
    for. Found, it is done; an invite's link that never arrived is said to be made, with "Make a new
    link". Not found, or the lists are lost too: "We don't know if that went through. Check your
    connection, then try again." A second `DELETE` that finds nothing is the first one's work.
20. **Whose act it is** is settled at the press: whom it is about, their name, the role, and the lists of
    rule 12 are taken before the first wait.

## What later tasks may reuse

- **`LinkOnce`** for a token that is shown once. **`write`** for a write whose answer may be lost.
- **`ask(path, signal, true)`** for anything the editor asks for on a timer.
- **`site.ts`** in the demo's tests. It repeats helpers of `sign-in.spec.ts`, which was in review and so
  was not touched. Merge them in a task that opens that file anyway.

## Settled; do not re-rate

- **Names are cut at 40 letters** in our sentences and buttons. The whole name is the row's own, and the
  address stands in every question. "Erin (confirmed admin)" is a name in the name's place; the role
  stands in its own.
- **A role changed by two admins in the same moment:** between the read and the `PATCH` is one round
  trip, and the last one wins. The API has no compare; see gap 3.
- **A press is sent with the browser's cookie.** If another tab signs somebody else in within that
  moment, the server judges it as theirs. Only one's own name is checked first, since there the target
  itself would change.
- **A reload forgets rule 12's list.** The people are still in the list.

## The tests that are the gate

**A1** `sveltekit/src/editor.test.ts` and `routes.test.ts`: the two rows. **G**, `core/src/gate/gate.test.ts`:
`CMS-Quiet`. **U1, U6, U8, U9**, `editor/src/app.test.ts`: addresses, landings, the words, the header.

**P**, `apps/demo/tests/e2e/people.spec.ts`, at 1280, 900 and 390, one server and one empty site each:

| Test     | Shows                                                                                         |
| -------- | --------------------------------------------------------------------------------------------- |
| P1       | Mail: the form, a wrong and a taken address, the invite, the first sign-in in another browser |
| P2, P3   | A failed mail told by itself, focus kept, sent again; five looks and no activity              |
| P4, P5   | The link is nowhere else, then or later; every way out of it                                  |
| P6, P7   | A clipboard that refuses; Enter held down                                                     |
| P8       | The answer that held the link is lost                                                         |
| P9       | A sign-in link by hand; the lost phone, whom to look at, one link that works                  |
| P10      | Cancelling                                                                                    |
| P11, P12 | A publisher; a viewer and an editor                                                           |
| P13      | A role up, to admin, and down                                                                 |
| P14, P15 | A removal, two removals, Back; nobody let in, and an answer after Back                        |
| P16      | Held                                                                                          |
| P17      | "Sign in again" at each write that asks                                                       |
| P18      | The connection lost at each write, before the server and after it                             |
| P19      | Two admins at once                                                                            |
| P20      | Names: markup, a sentence of ours, 200 letters, the longest address                           |
| P21, P25 | One's own name; somebody else signed in at the moment of a press                              |
| P22, P23 | A sign-in link by mail, failed, too many, slow; the lists failed and slow                     |
| P24, P26 | By keyboard alone; a row that goes with the focus in it                                       |
| P27, P28 | 500 people; another person's lists are never drawn                                            |

Older rows that follow the new screen: `editor.spec.ts` used `/cms/people` as its mistyped address and has
`/cms/peoples` now (B2, B7, B29); `sign-in.spec.ts` S1 and Q1 have "People" in an admin's menu, and B20 the
sentence shared with rule 6.

`look()` runs axe with its planted violation, and checks sideways scroll, native scrollbars, 44 pixels,
and that each id is in the document once. `SHOTS=<folder>` keeps a picture of each.

## Mutations

Each was named first and run at 1280 on a frozen copy, one at a time, on the tests named. The unmutated
copies were green in the same run.

| Mutation                                                                                             | Red               |
| ---------------------------------------------------------------------------------------------------- | ----------------- |
| The gate does not hear `CMS-Quiet`; the app does not send it; it looks for ever                      | P3                |
| No look by itself; each look is said; what became of a mail is not said                              | P2                |
| The rows are made anew at each look; a row that goes takes the focus along                           | P2; P26           |
| "On its way" stays beside a mail that failed (list; one person); one that failed at once is not said | P2; P22           |
| The link in what is said; in a title; in the history; in storage                                     | P4                |
| The link in the words of a clipboard's failure; that failure is not caught                           | P6                |
| The link outlives `pagehide`; it is kept for the next visit                                          | P5                |
| The focus stays on "Close"; Enter held down sends the form                                           | P7                |
| A lost answer is a failure and no more                                                               | P8, P18           |
| The second `DELETE`'s 404 is somebody else's; a lost answer "didn't go through"                      | P18               |
| A publisher is offered every role; Cancel where it can't                                             | P11               |
| "People" in everybody's menu; the lists are asked for anybody                                        | P12               |
| A wrong address is not marked at its field                                                           | P1, P11           |
| Cancelling asks nothing                                                                              | P10               |
| No question for admin; for a lower role; its opener does not get the focus back                      | P13               |
| The role is sent blind; the old pick stays after a change; a 404 has the server's words              | P19               |
| The lost phone shows nobody to look at                                                               | P9                |
| Whom to look at is lost at the first look; stays after People; only one removal counts               | P9, P14; P14; P14 |
| A removal answered after Back is not told                                                            | P15               |
| A removal lands in the next person's list; one's own name goes to whoever is signed in               | P25               |
| The name in memory stays as it was                                                                   | P21               |
| Signing in again drops what was typed; repeats the press                                             | P17               |
| A link is offered for somebody held                                                                  | P16               |
| The lists stay after a session's end; for another person                                             | P28               |
| The lists are not kept for Back                                                                      | P1, P27           |
| One's own row leads to one's own screen                                                              | P1                |

All 51 are red. Two were green at first. The clipboard's failure held the link and P6 read only how its
words begin: it looks for the token now. Taking the list's screen down during "Sign in again" lost
nothing, because what was typed is the component's own: the hiding there was needless and is gone. One
person's screen needs it, for the name being typed.

## Measured

| What                                       | Result [M]                                  |
| ------------------------------------------ | ------------------------------------------- |
| 500 people, from the answer to all rows in | 63 to 68 ms, on this machine                |
| How long that list is                      | 30,389 px at 1280 and 900; 44,373 px at 390 |

That is 34 screens at 1280 and more than 50 on a phone. The browser's own search finds a name, and Back
returns to the row that was pressed (P27). The sites this is for have fewer than 20 people [I]. A search is
worth its place from about 50.

## Gaps in the spec, and what was done

| #   | The gap                                                                     | Here, and the pick                                                                                           |
| --- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 1   | A sign-in link that somebody made for another admin, and that was used      | It is only in the log, which has no screen. Pick: the activity screen names it, and rule 12 links there then |
| 2   | A handed-over link that was closed too soon, or never arrived               | "Make a new link" beside the invite. Pick: keep. Without it the only way is to cancel and type it all again  |
| 3   | Two admins change one role in the same moment                               | The list is read first. Pick: leave it. An `If-Match` on `PATCH /users/:id` would close it                   |
| 4   | How the server knows a request on a timer                                   | `CMS-Quiet`. Pick: keep, and use it for every later timer                                                    |
| 5   | "That didn't go through" is not true when the server did it                 | Rule 19's words on People. Pick: the same words wherever a write is not safe to repeat                       |
| 6   | How long whom-to-look-at stays: the ruling says until they leave the screen | Until they leave People. Pick: keep, or the list is gone when the first name is pressed                      |
| 7   | `/invites` is read on one person's screen, which draws none                 | One load for both screens. Pick: keep; Back then has both                                                    |
| 8   | The role sentences were in the second person in Account ("you can")         | One wording, "can". Pick: keep                                                                               |

**Lines of `spec.md` to change:**

- Section 2, "One app menu": right as it is for who sees People. "Leads an admin on to tokens, settings
  and activity" is not built.
- Section 2.1, "they land on": People and one person are among the app's own screens.
- Section 2.7, "Pending invites": "Make a new link" beside an invite that was handed over; each ends the
  one before. "Each has Cancel" is only where the person may.
- Section 2.7, "take all of somebody's passkeys away" and "Removing someone": the screen then lists who
  came by that person's invites, until People is left.
- Section 2.7, "Changing someone's role": it asks first when it is lower or makes an admin.
- Section 2.10, new rows for People: not a publisher; somebody else changed this; nobody here; an answer
  that was lost ("We don't know if that went through…"); a link that was made and did not arrive; a
  clipboard that refuses; signing in again, with what was typed kept.
- Section 5's list of the API, and section 7, "What counts as activity": what the editor asks for on a
  timer says so with the header `CMS-Quiet`.

## Not built here

- A search in the list; tokens, settings and activity; a name for a passkey.
- "You're signed in here as … now", which task 18's second fix brings to every screen.

**Not verified:** Safari, Firefox and a real phone; a screen reader; a real mail; a deployed site.

## Done when

`pnpm verify` is green, the browser tests are green at the three widths, every mutation is red, and the
screenshots have been looked at.
