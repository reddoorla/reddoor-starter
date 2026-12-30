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
| `people.svelte.ts`                                       | New. The last lists, whom to look at, `write`. Imports no `session`          |
| `everybody.svelte.ts`                                    | New. `EverybodyLoad`: reads both lists, and looks again while a mail is sent |
| `addresses.ts`                                           | `/cms/people` and `/cms/people/:id`, both `landings`                         |
| `api.ts`                                                 | `ask` and `send` may be `quiet`; `send` knows `PATCH`                        |
| `session.svelte.ts`                                      | `forgetPeople()` beside each `forget()`; another role starts over (rule 21)  |
| `App.svelte`, `Account.svelte`, `load.svelte.ts`         | The menu and routes; one's own name; `done` may return nothing               |
| `app.css`                                                | One block; in forced colours a focused button's outline                      |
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
   confirm", and the sign-in link that is out. One's own row says "you" and leads to Account. Each link
   is described by its address, since two people may have one name.
4. **Invites** stand above. "Send again" stands beside a mail that was sent or that failed, "Make a new
   link" beside an invite whose link was handed over: both are the same `POST`, the older link ends, and
   the row says so. While the mail is sending there is only "Cancel", which asks. Where `can_cancel` is
   false, one sentence takes the place of all of them.
5. **While a mail is `sending`** both lists are read again after 2, 4, 8, 16 and 32 seconds, and then no
   more. The rows stay the same elements, so the focus stays. Only a mail that came to its end is
   said. On one person's screen, a person who is gone is left for People, which says it once (rule 12); a
   question about them that is open goes with it. "On its way" goes when the mail failed, and nothing that is said after it goes with
   it. These reads carry `CMS-Quiet: 1`, and the gate does not count them as activity. The header can only
   make a session shorter, so nobody gains by sending it.
6. **Inviting** opens on the list's own screen. The roles are those one may give, Editor first chosen.
   The four sentences are `ROLES`, shared with Account. A refused address gets the focus.
7. **A link is shown once,** in `LinkOnce`, from a variable of the screen alone. Every way out ends it:
   "Close", Escape, Back, another screen, a sign-out, the end of the session, another person or another
   role found signed in, and `pagehide`, because a browser may keep the page whole for Back. A hidden tab
   keeps it: the person goes to their mail to paste it. Reading the list again keeps it too. When the
   clipboard refuses, the link is selected and the words say which keys to press; the error is not shown.
   The focus goes to the link's field, so an Enter still held down does not press "Close". "We can't show
   it again" stands just above "Close". Its row says that it was shown once, not that it was handed over.
8. **One person:** who, role, signing in, remove. What one may not do is one sentence, not a dead button.
9. **A role** asks first when it is lower than the one there, or makes an admin. The question for a lower
   role says which of the invites they sent stop working, and, when they are an admin now, that the
   sign-in links they made do too; an editor sends no invites, so none is named. Rule 17's look comes
   before the `PATCH`. If the person has the new role by then, it is done and nothing is sent. At success
   the new role is shown at once, with the words, so the radio and the words agree.
10. **"Send Erin a new sign-in link"** says it is on its way, or shows rule 7's dialog.
11. **The lost phone** is one question. The passkeys go, and then the new link is offered. With mail, or
    when whether there is mail is not known, whoever has the phone may read the email on it and ask for a
    sign-in link: the question says so, and that the password of that email comes first. The result says
    to send the new link once the email is safe. Those words go when the person has a passkey again; rule
    12's list stays.
12. **Whom to look at.** After that, and after a removal, the screen lists who came by that person's
    invites (`created.by`), each a link. Whoever removed them: a screen of somebody seen here who is not in
    the lists any more is left for People, which says so (rule 13), and that person is in the list once. It stays until the person leaves People, not only that screen:
    looking at the first one must not lose the rest. Several removals add up. Oneself is left out.
13. **Removing** asks by name, then lands on the list. A removal answered after the person went Back is
    told there too. While rule 12's list stays, it says "Erin was removed.", which is still true after
    Erin is invited again. A removal by another admin, seen at a look, lands there in the same way; the
    screen of the person who is gone is left, and nothing else is said of it.
14. **Held:** why, "Confirm" and "Remove". No sign-in link is offered before.
15. **One's own name** is changed under Account. It asks `/me` first, and is not sent when somebody else
    is signed in by then. An Enter held down on "Change", here and at somebody else's name, sends nothing.
16. **`sign_in_again`** is drawn in place. What was typed or picked is there after, also when the lists
    could not be read again. One person's screen is hidden for it and not taken down; the list's screen is
    taken down, and what was typed there is the component's own. An open question is closed. The words name
    the act and the button that opened it, never one inside the question: "Erin is not removed yet: press
    "Remove Erin" again.", or "Erin's phone or computer was lost or stolen" for the lost phone. They stand
    beside that button, the note is scrolled into view, and the focus is on the button. On People the words
    stand in the invite's own row, beside its "Send again" or "Make a new link"; at the top only when that
    invite is gone. Nothing is repeated by itself. Whoever comes back as another person, or with another
    role, starts over instead. Somebody who is gone while the question is open takes the screen down with
    it, the question too, and a sign-in that finishes after that says nothing: its act is gone with the
    screen (rule 12).
17. **Somebody else changed this.** "Send again" and "Make a new link" look first, by `lookFirst`: the lists
    are read, and the invite is found by its id. An invite made again has a new id, and an invite's role does
    not change, so no role is asked for. If it is gone, nothing is sent; nor if the lists cannot be read.
    "Save the role" looks by its own read, since a role that is already the one wanted is done: the person
    is found by id, and if their role is the one that was asked for, it is done and nothing is sent; if it is
    not the one that was on the screen when the question opened, nothing is sent; nor if the lists cannot be
    read. After such a look, and after the server's `not_found`, `changed`, `not_allowed`, `held` and, beside
    an invite, `address_taken`, the screen reads the lists again, drops the picked role, and says so with what
    is true now.
18. **Refusals** have the server's words. Those with a `field` stand at the address.
19. **A write whose answer was lost.** The lists are read, and what the write would have made is looked
    for. Found, it is done; an invite's link that never arrived is said to be made, with "Make a new
    link". Not found, or the lists are lost too: "We don't know if that went through. Check your
    connection, then try again." A second `DELETE` that gets a 404 proves nothing, since the invite may
    have been used meanwhile. It reads the lists and asks the same: found, it is done; not found, rule 17
    speaks; the lists are lost, the same sentence, and it may be tried again.
    Somebody else's name goes the same way. One's own asks `/me` instead of the lists, which a viewer or
    an editor may not read.
20. **Whose act it is** is settled at the press: whom it is about, their name, the role, and the lists of
    rule 12 are taken before the first wait. The role that was there is taken when the question opens: a
    look of rule 5 may draw another one behind it.
21. **One's own role is part of who one is.** When `/me` gives the same person with another role, the app
    starts over as for another person, but does not say "You're signed in here as…".

**The cut** (fix 3). A name's press has no words of its own, since `changePerson` refuses only a role
change (`manage.ts`: it returns before `refuseOld` when the role is the same), and `changeOwnName` asks no
recent sign-in; "Confirm" (`confirmPerson`) and cancel (`cancelInvite`) have no `refuseOld` either. So no
`doing` for them, and cancel's `seen` finds an invite by its email alone: an invite's id is one of its
emails'. Each of those words is a refusal that cannot come, which is worse than none.

## What later tasks may reuse

- **`LinkOnce`** for a token that is shown once. **`write`** for a write whose answer may be lost.
- **`ask(path, signal, true)`** for anything the editor asks for on a timer.
- **`site.ts`** in the demo's tests. It repeats helpers of `sign-in.spec.ts`, which was in review and so
  was not touched. Merge them in a task that opens that file anyway.

## Settled; do not re-rate

- **Names are cut at 40 letters** in our sentences and buttons. The whole name is the row's own, and the
  address stands in every question. "Erin (confirmed admin)" is a name in the name's place; the role
  stands in its own.
- **Our own words are nobody's name.** Somebody whose name is "you" or "Reddoor", in any case, is given
  by their address where we say who sent or added something.
- **Two admins in the same moment:** between rule 17's look and the write is one round trip, and the last
  one wins, for a role and for an invite. The API has no compare; see gap 3.
- **"Cancel" does not look first.** Its `DELETE` is by the invite's own random id, so it can end no other,
  and a look would call one's own lost Cancel somebody else's.
- **"Send again" beside a mail that was sent** too: a mail can arrive and be lost. It ends a link that
  may work, and the row says so.
- **The lost phone's question warns of the email and blocks nothing.** We cannot see whether the phone
  has it.
- **A press is sent with the browser's cookie.** If another tab signs somebody else in within that
  moment, the server judges it as theirs. Who is signed in is asked first only for one's own name, since
  there the target itself would change.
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
| P18      | The answer lost at each write but Confirm and a name; for the invite, before the server too   |
| P19      | Two admins at once                                                                            |
| P20      | Names: markup, a sentence of ours, 200 letters, the longest address                           |
| P21, P25 | One's own name; somebody else signed in at the moment of a press                              |
| P22, P23 | A sign-in link by mail, failed, too many, slow; the lists failed and slow                     |
| P24, P26 | By keyboard alone; a row that goes with the focus in it                                       |
| P27, P28 | 500 people; another person's lists are never drawn                                            |

Added after review:

| Test                                 | Shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P29 to P59                           | The tests lens: what 47 surviving mutations changed, each seen on the screen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| P60, P44, P65, P85, P86              | A lost answer is called done only when the lists, or `/me` for one's own name, say so                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| P61, P67 to P69                      | An act on something that somebody else changed meanwhile sends nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| P62 to P64, P76, P79                 | Words that agree with what is drawn                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| P66, P75, P77                        | What was typed, a held Enter, and a wrong address in sight                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| P70, P73                             | Another role starts over; nothing of a link or an address is left in memory after the session                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| P71, P72, P84                        | Somebody called "you"; odd addresses; two people of one name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| P74, P78, P80 to P83                 | What the lost phone's question promises; forced colours (P78: the focused button's outline is drawn); the usual visits; axe at each question                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| P87 to P93                           | Round 2: whom to look at after a lost phone; a role saved while the list is slow; the words after "Sign in again"; held; a handed-over link seen by a publisher; a removal while a question is open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| P94 to P106                          | Round 2, kill rows: a role changed or saved again by another admin; the lost phone's result with mail; "Sign in again" said once; a lost name; Send again and a lost list; our own words in any case; the roles' group; one's own name's failure; an address on one line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| P107 to P113, P115, P116, P118, P119 | Round 2, from the correctness lens: a lost Cancel and an invite made anew; a form's invite beside another admin's in the same role; the role saved while the lists are lost or slow, and a lower one picked; the lost phone with `/health` failing, and with no mail after a return; "you" removed; a link and a role changed under it; a look in flight when the role is saved; odd names after "Sign in again" (P115 and P116 say what they test: long, and markup); the words in view on a short screen                                                                                                                                                                                                                                                             |
| P122 to P140                         | Round 3, the fix brief's rows: the lower edge of the screen (P122, which replaces P120); somebody gone, with the landing on People, said once, no page error, nothing "Somebody else changed this", the list of whom to look at, and what is heard last (P123, P124, P133 to P137, P139, P140); a look asked before a role is saved (P126, replacing P114); eight invites, the words and their row's button in view (P127, replacing P117; P138, which also checks the note is in its row); somebody gone while a question is open (P128); the held button named after "Sign in again" (P129); a role after a slow list (P130); the lost phone with no mail (P131); a link made and not arrived (P132); "Sign in again" finished after the removal says nothing (P136) |
| P141                                 | Round 4: "Send again" that is not allowed any more is told at the top, where the focus goes, not in the row                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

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

Fix 1's own, at 1280, one at a time:

| Mutation                                                | Red           |
| ------------------------------------------------------- | ------------- |
| No look before "Send again"                             | P61, P67, P68 |
| The role at the press, not at the question's opening    | P69           |
| A 404 after a lost `DELETE` is a success without asking | P60           |
| `mailed` is not emptied at a press                      | P63           |
| The lost device's paragraph stands beside a passkey     | P62           |
| `know()` does not compare the role                      | P70           |
| One's own name with a lost answer is never called done  | P85           |
| The name's field sends a held Enter                     | P75           |
| The new role is not shown before the lists have it      | P76           |

Fix 2's own, at 1280 one at a time, each put back after its run (the scroll row is the one at 1280 below):

| Mutation                                                                                      | Red                                                                                                             |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `email === one.email` out of cancel's seen                                                    | P107                                                                                                            |
| `sent.by` out of the form's seen (the same role, so only that tells them apart)               | P108                                                                                                            |
| `is` replaced by `person?.role` in `askRole`                                                  | P118                                                                                                            |
| `mailUp !== false` to `mailUp`, both places                                                   | P110                                                                                                            |
| The mail's asking at `isLost` out                                                             | P119                                                                                                            |
| The held label out ("Remove" in the held section becomes "Remove Erin")                       | P91                                                                                                             |
| The words' scroll out, at 1280 (P90 at 1280 and 900 without it; the table had it at 390 only) | P90 and P122 on Person; on People P127 and P138 (fix 3). The scroll is needed at 1280 and 900, not at 390 alone |
| W2 out: the lost sentence beside a publisher's invite                                         | P92                                                                                                             |

The rows of the three tables above are red on the code before review round 1 (the writer's count was 51 mutations). Two were green at first. The clipboard's failure held the link and P6 read only how its words begin: it looks for the token now. Taking the list's screen down during "Sign in again" lost nothing, because what was typed is the component's own: the hiding there was needless and is gone. One person's screen needs it, for the name being typed.

Fix 3's own, at 1280, one at a time on a frozen copy, each run beside the unmutated copy, which was green (the rows named are the ones that were red, and the run's list is the whole of what it was given):

| Mutation                                                                 | Red                                                                           |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| The effect without `untrack`                                             | none: it survived; the component is gone before the effect runs a second time |
| No landing                                                               | P93, P123, P128, P134, P136, P139, P140                                       |
| The landing for an address never seen                                    | P14                                                                           |
| A person twice in `after.removed` (the press and the look both add them) | P135                                                                          |
| The name not kept (the name last seen is left out)                       | P93, P123, P134, P136, P139, P140                                             |
| The note only at the top                                                 | P138                                                                          |
| The note in the row and at the top                                       | P127, P138                                                                    |
| `at` not set in `tell()`                                                 | P141 (round 4)                                                                |
| The scroll line out, on People, at 1280                                  | P127, P138                                                                    |
| The scroll line out, on one person, at 1280                              | P90, P122                                                                     |
| The form's `role === as` out                                             | P125                                                                          |
| The dialog's `is` as `person.role`                                       | P130                                                                          |
| `/health` not asked when the question opens                              | P119                                                                          |

One mutation survived: the effect without `untrack`. `land()` draws at once and takes the component away before the effect could run again (round 4 read and tried it). It stays as a guard, because the effect reads and writes `after.removed`.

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
| 3   | Two admins change one role, or one invite, in the same moment               | The lists are read first. Pick: leave it. An `If-Match` on both writes would close it                        |
| 4   | How the server knows a request on a timer                                   | `CMS-Quiet`. Pick: keep, and use it for every later timer                                                    |
| 5   | "That didn't go through" is not true when the server did it                 | Rule 19's words on People. Pick: the same words wherever a write is not safe to repeat                       |
| 6   | How long whom-to-look-at stays: the ruling says until they leave the screen | Until they leave People. Pick: keep, or the list is gone when the first name is pressed                      |
| 7   | `/invites` is read on one person's screen, which draws none                 | One load for both screens. Pick: keep; Back then has both                                                    |
| 8   | The role sentences were in the second person in Account ("you can")         | One wording, "can". Pick: keep                                                                               |
| 9   | "Send again" worked, and its answer and the lists were all lost             | The next press finds the old id gone and says rule 17's words of one's own work. Nothing is sent twice       |

**Lines of `spec.md` to change:**

- Section 2, "One app menu": right as it is for who sees People. "Leads an admin on to tokens, settings
  and activity" is not built.
- Section 2.1, "they land on": People and one person are among the app's own screens.
- Section 2.7, "Pending invites": "Send again" beside a mail that was sent as well as one that failed, and
  "Make a new link" beside an invite that was handed over; each ends the one before. "Each has Cancel" is
  only where the person may.
- Section 2.7, "take all of somebody's passkeys away" and "Removing someone": the screen then lists who
  came by that person's invites, until People is left. With mail, the question about the passkeys says that
  the password of their email comes first.
- Section 2.7, "Changing someone's role": it asks first when it is lower or makes an admin.
- Section 2.10, new rows for People: not a publisher; somebody else changed this; nobody here; an answer
  that was lost ("We don't know if that went through…"); a link that was made and did not arrive; a
  clipboard that refuses; signing in again, with what was typed kept.
- Section 5's list of the API, and section 7, "What counts as activity": what the editor asks for on a
  timer says so with the header `CMS-Quiet`.

## Not built here

- A search in the list; tokens, settings and activity; a name for a passkey.

A row for a link shown once when its person is removed by another admin. One read of the lists follows right after the link is shown; if the person was removed in between, the screen is left for People and the link's dialog goes with it. A removed person's link is dead, so nothing is lost (round 4 tried it).

**Not verified:** Safari, Firefox and a real phone; a screen reader; a real mail; a deployed site.

## Done when

`pnpm verify` is green, the browser tests are green at the three widths, every mutation is red, and the
screenshots have been looked at.
