# Task 12: people and invites

Phase 1, item 1 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections
2.1, 2.7, 5.1, 5.4, 7 and 15; decisions D21 and D36). Stands on tasks 9 to 11.
Packages: `packages/core` and `packages/sveltekit`. The API only: the screens are task 18's and 19's.

Who may come in, and as what: the list of people, their roles, invites, an admin's sign-in link, and taking
all of that away again.

Marks: **[M]** measured on 2026-12-30 in this worktree (Node 24, sqld 0.24.32). **[I]** inferred.

## Files

| File                                                                 | Change                                                                                         |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `packages/core/src/db/0006-link-mails.ts`, `migrations.ts`, `schema` | A column `mail` on `invites`: what became of the link's mail                                   |
| `packages/core/src/sign-in/actor.ts`                                 | New. Who does it and whom it is about, read inside the write's transaction; who may grant what |
| `packages/core/src/sign-in/manage.ts`                                | New. The list of people; a name, a role, a removal, a confirmation, taking passkeys away       |
| `packages/core/src/sign-in/invites.ts`                               | New. The pending invites, cancelling one, making an invite and a sign-in link, and their mail  |
| `packages/sveltekit/src/people.ts`                                   | New. The ten routes                                                                            |
| `packages/core/src/sign-in/mail.ts`, `audit.ts`, `people.ts`         | The words of two mails, `sendMail`; `writeAudit`; `readName`, `hasAccount`, `addressTaken`     |
| `packages/core/src/limits/limits.ts`                                 | `takeLimit` may be given a transaction                                                         |
| `packages/sveltekit/src/preview.ts`                                  | `goesOn`: work after the answer, given to the platform. `waitUntilOf` is now private to it     |

**Code of tasks 10 and 11 that changed only to share one function where two places had the same lines:** `links.ts`,
`setup.ts`, `own-passkeys.ts`, `emailed.ts`, and in `packages/sveltekit/src` `mail.ts` and `passkeys.ts`.

## The routes: what tasks 18 and 19 call and get

All under `/cms/api/v1`, on the editor's host. Every write with `Content-Type: application/json`, a `DELETE` too.

| Route                          | Send                                 | Get                                                           |
| ------------------------------ | ------------------------------------ | ------------------------------------------------------------- |
| `GET /users`                   |                                      | `{users}`, by address                                         |
| `PATCH /users/:id`             | `{name?, role?}`; `name` may be null | `{}`                                                          |
| `DELETE /users/:id`            |                                      | `{}`                                                          |
| `POST /users/:id/confirm`      |                                      | `{}`                                                          |
| `DELETE /users/:id/passkeys`   |                                      | `{}`                                                          |
| `POST /users/:id/sign-in-link` |                                      | 201 `{id, expires_at, link}`, or with mail `{id, expires_at}` |
| `GET /invites`                 |                                      | `{invites}`, the oldest first                                 |
| `POST /invites`                | `{email, role}`                      | 201, the same two shapes                                      |
| `DELETE /invites/:id`          |                                      | `{}`                                                          |
| `PATCH /me`                    | `{name}`, which may be null          | `{}`                                                          |

A user is `{id, email, name, role, held, created: {by, name, at}, last_sign_in, has_passkey, sign_in_link}`.
`sign_in_link` is null, or `{expires_at, mail}` of the unused one an admin made. An invite is
`{id, email, role, sent: {by, name}, expires_at, mail, can_cancel}`. `by` is an id, or `system:` and what it was;
`name` beside it is the person's, or their address, and null when `by` is no person.

`mail` is null (the link was handed over), `sending`, `sent` or `failed`: "The email couldn't be sent". Where there
is mail, read the list again some seconds after a POST. "Send again" is the same POST again.

**The address of every link is `<editorOrigin>/cms/invite#token=<token>`,** for an invite and for an admin's sign-in
link, mailed or handed over. One function makes it (`store` in `invites.ts`). Task 18 builds that page; until then it
is a 404. The page posts the token to `/auth/invite`, which says which of the two it is. **`link` is given once.**
The screen shows it until it is closed, and no list has it.

| Status | `code`                              | When                                                                                                      |
| ------ | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 400    | `bad_email`, `bad_role`, `bad_name` | With `field`                                                                                              |
| 400    | `bad_body`                          | A `PATCH /users/:id` with neither a name nor a role; a `PATCH /me` with no name; a body that is no object |
| 400    | `bad_json`                          | A body that is not JSON, or cut off on its way                                                            |
| 413    | `too_large`                         | A body of more than 1,000,000 bytes                                                                       |
| 401    | `not_signed_in`                     | Also when the session ended while the write was on its way                                                |
| 403    | `not_allowed`                       | The role, the gate's or the finer rule's. The message says which role it needs                            |
| 403    | `yourself`                          | Any `/users/:id` write on oneself                                                                         |
| 403    | `sign_in_again`                     | Rule 4                                                                                                    |
| 404    | `not_found`                         | Nobody of this id, or removed. No pending invite of this id: used, over, cancelled, or unknown            |
| 409    | `address_taken`                     | `POST /invites` for somebody who has an account, a held one too                                           |
| 409    | `invited_by_admin`                  | A publisher invites an address that an admin has invited                                                  |
| 409    | `held`                              | A sign-in link for somebody held: confirm them first                                                      |
| 429    | `too_many`                          | Rule 20, with `Retry-After: 3600`                                                                         |

What 19 offers whom: a publisher may do nothing to a publisher, an admin or themselves. `can_cancel` says it of an
invite. For a stolen device: `DELETE …/passkeys` first, then `POST …/sign-in-link`, as the first ends the second.

## What the restore (phase 4) calls and gets

- It sets `held` itself, and in the same transaction calls `endSessionsOf`; it empties `invites` and
  `emailed_links`. No route holds anybody.
- The named admin then has `GET /users` (`held`), `POST …/confirm`, `DELETE /users/:id`, `DELETE …/passkeys`. All
  three writes work on somebody held.
- Spec 15 wants each person's passkeys with their dates on that screen. This list only says whether there is one.

## The rules, how each is attacked, and the row that shows it fails

### Who

1. **Each write reads its actor again inside its own transaction,** by the cookie, and holds the role to the same table
   as the gate (`act`). _Attack: be removed, held, lowered or signed out while the request is on its way (Z2: 11 writes,
   four ways each)._ Only the lists go by the gate's look.
2. **Whom it is about is read there too.** _Attack: a publisher removes somebody who is made an admin in that moment (Z3)._
3. **A publisher touches viewers and editors,** as they are and as they would become; an admin touches all (`mayGrant`).
   The table of who may do what is X1, 180 answers, and X2 and X3, 52 more. _Attack: raise a friend to publisher (X1);
   change an admin's name to be taken for them (X1); a name that is allowed sent with a role that is not: neither is
   kept (R2)._ A token is refused on all of them (X5).
4. **A sign-in from the last 15 minutes** for a change of role from or to publisher or admin, and an invite as one; any removal; a
   sign-in link; taking passkeys away (X4, to the millisecond). _Attack: an open laptop; a session's cookie that was
   stolen yesterday._ _A session from yesterday that makes every other admin a viewer._

### People

5. **No write under `/users/:id` is for oneself** (X1). One's own name is `PATCH /me`, in any role (R4).
6. **A new role ends all their sessions,** and with a lower one the unused invites they made for roles they can no longer
   give, and, once they are no admin, the unused sign-in links they made (R1). _Attack: before being lowered, invite a
   spare address as an admin (R1, Z4)._ What they may still give stands. Links made for them stand and sign them in
   as what they are then.
7. **The role one has already is a 200 that does nothing** (R2).
8. **One admin always remains, and no count is needed for it.** Whoever touches an admin is an admin who may sign in, read
   in the same transaction (1), and is not the one touched (5). So the actor is the one who remains. _Attack: two
   admins remove or lower each other at once, on two servers. The write lock puts one second, and that one is nobody by
   then: a 401 (Z1, eight rounds)._ A count would be a check that can never fail, and so one that no test can hold.
9. **A removal** sets `removed_at` and deletes their sessions, passkeys, emailed links, the unused links for them, the
   unused invites for their address, and every unused link they made (R6 compares every table). The row keeps the name
   for history. _Attack: an invite to one's own spare address, used after the removal (R6, Z4); an old invite for the
   same address, which slept while the account stood (R6)._
10. **The address can be invited again,** and is somebody new with a new id (R6).
11. **Taking passkeys away** deletes all of them, with their sessions, their unused links and mails, and the unused
    invites and sign-in links they made for others, and leaves everybody else's (R7, R9). _Attack: keep a session, a
    link, a mail or an invite from before (R7); a sign-in link for another admin, and invites, made with a copy of the
    passkey (R9)._ Removing one's own passkey under Account takes that one alone,
    keeps this session, and ends all the rest of this (P1, P1b). The price of either is that real invites made by that person have to be sent again: gap 2.
12. **Confirming lifts a hold.** Somebody who is not held is a 200 that does nothing (R8).
13. **`GET /users`** is everybody not removed. The last sign-in is the last audit row of theirs that is `setup_used`,
    `invite_used`, `link_used` or `signed_in` (U1).

### Invites and links

14. **An invite is for a role its maker may give** (X2), **and never for an address that has an account,** held or not (L5).
    _Attack: capitals or spaces in the address (L5); an account made in that moment (Z3)._ An invite made earlier stops
    once its address has an account.
15. **One live invite for an address.** A second one cancels the first (L6), also when two come at once (Z5). **A publisher's
    does not cancel an admin's:** 409. _Attack: bring an admin's invite down to a viewer's (L6, X3)._
16. **Whose an invite is goes by its maker's role now.** An admin who was made a publisher leaves invites that any publisher
    may cancel (L6). One made by no person is an admin's (X3). So a publisher may cancel an invite that an admin made,
    once that admin is lowered: gap 8.
17. **An invite and a sign-in link live seven days** and are stored as a hash (L1, L8).
18. **A sign-in link** is an admin's to make, for somebody else, neither held nor removed. It ends their older unused links
    and mails (L8), gives no role, and is not in `GET /invites`.
19. **`GET /invites`** lists those that would work now, and nothing of the link (V1). `DELETE` finds the same ones; all others
    are one 404 (L7). _Attack: cancel somebody's sign-in link by its id (L7)._
20. **30 invites and links an hour, together, for each person.** _Attack: a stolen session that mails the world; six at once
    on two servers (L9); signing in again (L9)._ The count is made in the write's own transaction, so one that is refused
    or fails takes its count back. Over it nothing is made and nothing that is out is ended. The hour is a fixed window
    from the first (D36), and when it ends the person can go on.

### Mail

21. **With mail, nobody but the address gets the link** (L2), so nobody who invites holds a way in as somebody else.
    `emailed` is 1 from the start and stays 1 when the mail fails: the link was shown to nobody, so a mail that arrives
    after all has proven its address. **`mail` is the word for the screen,** and nothing is decided by it.
22. **The mail has nothing in it that its maker typed** but the address it goes to (L2). It names the maker by their
    address, never their name. _Attack: call oneself "Your account is locked, https://evil.co" and invite strangers (L2);
    another site in `Host` (L2)._
23. **It goes after the commit and is given to the platform** (`goesOn`, L2, L4). It ends as `sent` or `failed`. One still
    `sending` after a minute is listed as `failed`: a function that was stopped tells nobody (L2). The invite stays (L3). A
    failure is reported in words of ours, without the address (L3, S1).

### The log

24. **One row for each write below, in its transaction,** or nothing happens at all (F1). No address, token or hash is in it
    (S1). An invite that a new one replaces is `invite_cancelled` too.

| `action`           | `object`   | `detail`     |
| ------------------ | ---------- | ------------ |
| `invited`          | the invite | `{role}`     |
| `invite_cancelled` | the invite | `{role}`     |
| `role_changed`     | the person | `{from, to}` |
| `removed`          | the person | `{}`         |
| `confirmed`        | the person | `{}`         |
| `link_made`        | the person | `{link}`     |
| `passkeys_removed` | the person | `{}`         |

**What the log can still say of an invite whose row is gone:** who made it, when and for which role, and who cancelled it;
not for which address. One that was used is found by `invite_used`, which has the invite's id, and the person as its actor.
One that ended with its maker's role, removal or passkeys has no row of its own: `role_changed`, `removed`, `passkeys_removed`, or
`passkey_removed` for one's own, says why.

### Failures

25. **A write that fails half way leaves nothing** (F1), and its answer says nothing of why.
26. **A database that can only be read.** One opened as a copy signs nobody in, so every route is a 401. One that refuses
    writes: the two lists answer, every write is a 500 and a report, and no mail goes (O1).

## At 500 people

Both lists are one answer, with no pages. 500 people with 400 rows each in the log, the sign-in the oldest of them, and
500 invites; the median of nine, on this machine [M]. The names go on past 500; the time grows with the people.

| Database | `GET /users`   | `GET /invites` |
| -------- | -------------- | -------------- |
| file     | 111 ms, 124 KB | 3 ms, 83 KB    |
| sqld     | 134 ms, 124 KB | 12 ms, 83 KB   |

## Settled; do not re-rate

- A publisher sees who sent each invite, and that somebody has a sign-in link out.
- An admin with a recent sign-in can take the whole site. Every admin can; the log says who did.
- Whoever sees a handed link can use it for seven days. Where there is no mail there is no other way.
- Cancelling does not call a mail back. Its link is dead (Z6).
- An address's own existence is no secret from a publisher: they see People.
- Signing out everywhere ends no invite or link the person made. People press it out of caution, and making a link, or a publisher or an admin, needs a sign-in from the last 15 minutes. A sign-in link that a thief has used for another admin cannot be told from `GET /users`: it is in the log (`link_made`, `link_used`), and task 19 tells an admin who takes passkeys away to look at who the person invited.
- Removing one passkey leaves the others, also one that a copy of it added: taking the others too would lock people out of real devices. The owner sees it in the list with its date, and the Account screen says to look at the ones that are left. An admin's `DELETE …/passkeys` takes them all.

## Tests

| File                                     | Rows                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/sveltekit/src/people.test.ts`  | Through `createCms`, over a file and over sqld: U1 to U3, V1 and V2 the lists; X1 to X5 who may do what; R1 to R12 people; P1 to P1c one's own passkey and the links a copy made; L1 to L10 invites and links; Z1 to Z8 at once, on two connections; F1, F2, O1 failures; S1 planted secrets. 50 rows, each on both: 100 tests. O1's second half, a database that refuses writes, runs over a file alone |
| `packages/core/src/sign-in/mail.test.ts` | T2 the migration over a row that is there; V4 the roles in plain words                                                                                                                                                                                                                                                                                                                                   |
| `packages/sveltekit/src/routes.test.ts`  | The ten routes and what each needs                                                                                                                                                                                                                                                                                                                                                                       |

No browser test of its own: there is no screen, and the gate's checks of origin and type are the same for every write.
No mail left any test.

## Mutations

90, each made in a frozen copy beside a green run of the unchanged one, and all of `people.test.ts` run over a file. **87
were red at first [M].** The three that stayed green have a row now and are red: a used invite listed once its person is
gone, a sign-in link listed as an invite (both L7), and a person listed twice for a used link (L8). The races marked * were
made over sqld as well, and are red there.

**Added in fix 1 [M]:** ten more, each made alone in the worktree and run on its own row over both databases, and each red
for its reason: taking passkeys away without ending the links the person made (R9); a confirmation that lifts every hold
(R10); a name cut at 60 characters (R11); a role change that keeps the links its person made (R12); an invite for a removed
person's address not listed (L10); a list with no tie by id (V2); a removed maker not named (U3); a cancel that reads the
invite before its transaction (Z7); and for Z8, a passkey sign-in that does not look again at its passkey or person, and a
new passkey whose session is read before its transaction. Z8 makes its races with a write on the other server, placed
between the check and the write, so they do not depend on timing.

| About           | Each of these turns red                                                                                                                                                                                                                                                                                                                                                    |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| At once         | Read before the transaction: the actor * (Z1, Z2), the person * (Z3), whether there is an account * (Z3), the older invites * (Z3, Z5). A count that lets more through * (L9)                                                                                                                                                                                              |
| Who             | The actor's role not looked at (Z2). Removed people found (R5, Z3). Oneself * (X1). The person's role (X1, Z3), the new one (X1, R2), the invited one (X2). A publisher may give publisher, or viewer alone (X1 to X3). A gate row for publishers, or for tokens (X1, X5)                                                                                                  |
| Recent          | Good at 15 minutes. Not asked for: a role, or only for the role it becomes, an invite, a removal, taking passkeys, a link. Asked for every role. Publisher left out (all X4)                                                                                                                                                                                               |
| A new role      | Sessions stay * (R1, Z1). Their links all stay, all go, or only the sign-in links stay; used ones go (R1). The same role does something (R2)                                                                                                                                                                                                                               |
| A removal       | What stays: sessions, passkeys, links for them, mails, the invite for the address, links by them. A used invite goes. `removed_at` not set (all R6)                                                                                                                                                                                                                        |
| Others          | A confirmation logged twice (R8). A name given to everybody (R3)                                                                                                                                                                                                                                                                                                           |
| Invites         | An address with an account (L5). An old account blocks its address (R6). A publisher replaces an admin's (L6, X3). The older one stays * (L6, Z5), or ends though the limit is reached (L9). Cancelled by anybody; maker or role not looked at (X3). Listed: used, over, on its last millisecond, for an address with an account, a sign-in link (V1, L7). Eight days (L1) |
| Links           | For somebody held; the older ones stay (L8)                                                                                                                                                                                                                                                                                                                                |
| The limit       | 31; a day; links not counted; one count for all; refused ones count (L9)                                                                                                                                                                                                                                                                                                   |
| Mail            | `emailed` 1 where it is shown, 0 where it is mailed. The token stored plain. The link shown too. The maker's name (L2). Not given to the platform; a `waitUntil` that throws (L4). A later failure not reported (F2). Failed said sent, or not marked; the adapter's error repeated (L3). Sending for ever, or for a millisecond less than a minute (L2)                   |
| Lists           | Removed people; another order; any action as a sign-in, or `link_used` left out; a link that is over or used (U1, U2, V1, L8)                                                                                                                                                                                                                                              |
| The log, bodies | From and to turned round; no row for a cancelled, an invited, a removed, passkeys; no link's id; an address in it (R1, R6, R7, L1, L7, L8, S1). A role or an empty change not checked (R3)                                                                                                                                                                                 |

## Gaps in the spec, and what this does

| #   | The gap                                                                           | Here, and the pick                                                                                                                                                                                                                                           |
| --- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Where a failed mail of a **sign-in link** is told                                 | The rulings name only the invites' list. Here `GET /users` has `sign_in_link`. Without it an admin would never know                                                                                                                                          |
| 2   | A copied passkey may have made invites and sign-in links                          | Taking the passkeys away, and removing one's own passkey under Account, end the unused invites and links that person made, as ruled (11). The price: real invites they made have to be sent again. Pick: end them, since a copy of the passkey can make them |
| 3   | "Change roles" is an admin's in section 7's table                                 | A publisher may turn a viewer into an editor and back, by ruling 2                                                                                                                                                                                           |
| 4   | Taking passkeys away has no row in section 7's table                              | It goes by the row of the sign-in link, an admin's                                                                                                                                                                                                           |
| 5   | A new name is not in the log                                                      | The rulings do not list it. Pick: leave it                                                                                                                                                                                                                   |
| 6   | Task 09 wanted the number of ended sessions, and a row for signing out everywhere | Not in the rulings, so not done                                                                                                                                                                                                                              |
| 7   | Invites that ran out keep their row                                               | Nothing deletes them until their address is removed. At most 30 an hour for each person. Pick: phase 4's scheduled function                                                                                                                                  |
| 8   | A publisher cancels an invite an admin made, once that admin is lowered           | The maker's role is read as it is now (16), as for any maker: a publisher may cancel it. Pick: the role now, not the role then                                                                                                                               |

**Lines of `spec.md` to change:**

- 2.1: the page of both links is `/cms/invite`.
- 2.7: nobody changes their own role, removes themselves or makes a link for themselves; a sign-in in the last 15 minutes
  (rule 4); an admin can take all of somebody's passkeys away, which also ends the unused invites and links that person
  made (rule 11); a publisher may cancel an invite an admin made, once that admin is lowered (rule 16); a failed mail is
  told in the list; removal also deletes passkeys.
- 2.10: rows for `yourself`, `sign_in_again`, `invited_by_admin`, `address_taken`, `held` and too many links.
- 3: `invites.mail`, from `0006_link_mails`; "A removed person's passkeys may stay" is no longer so.
- 5.1, People: `DELETE /users/:id/passkeys` and `PATCH /me`. The 409s `invited_by_admin` and `held`; `address_taken` is
  also a person's.
- 7, "Invites": one live invite for an address, and a publisher's never replaces an admin's; a new sign-in link ends the
  older ones and the unused mails. "Limits": 30 invites and links an hour. The table: a publisher changes roles between
  viewer and editor; "Make a new sign-in link for an existing person" gains "or take their passkeys away".
- 15: the restore's screen needs each passkey's dates, which no route gives yet.

**Lines of `decisions.md`:** D36 could name the limit of 30, counted in the write's own transaction.

## Not built here

- The screens (18, 19). `/cms/invite` as an address of the app (18).
- Holding anybody, the passkeys' dates, tokens a removed person made (phase 4).
- A real mail, and `waitUntil` on Netlify: both wait for the deploy.

## Done when

- `pnpm verify` and the browser tests pass on Node 24 with `SQLD_BIN` set.
- Every mutation is red but those named.
