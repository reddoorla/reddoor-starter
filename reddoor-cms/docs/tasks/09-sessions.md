# Task 09: people and sessions

Phase 1, item 1 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections
2.1, 2.7, 3, 5.1 and 7; decisions D21 and D36; threat rows 5 and 7). Stands on tasks 08 (the gate) and
13 (reading). Packages: `packages/core` and `packages/sveltekit`. No screens.

The sessions are our own code (D21). A person has a row; a session has a row, found by the hash of a
token that is in a cookie and nowhere else. `createCms` now asks those rows who a request is from.
**No route signs anybody in yet.** Tasks 10 and 11 call `startSession`.

Marks: **[M]** measured on 2026-12-29 in this worktree (Node 24, sqld 0.24.32). **[I]** inferred.

## Files

| File                                                         | Change                                                                                                                 |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `packages/core/src/db/0003-people.ts`                        | New. The tables `people` and `sessions`, with four triggers                                                            |
| `packages/core/src/db/migrations.ts`, `schema.ts`            | The migration in the list, and the types of its tables                                                                 |
| `packages/core/src/sign-in/people.ts`                        | New. The one form of an address; adding a person                                                                       |
| `packages/core/src/sign-in/sessions.ts`                      | New. Starting, reading, prolonging, ending; `identify`                                                                 |
| `packages/core/src/gate/gate.ts`, `routes.ts`                | A row may be `quiet`, and the gate says so to `identify`                                                               |
| `packages/core/src/reading/documents.ts`                     | `changed.name`                                                                                                         |
| `packages/sveltekit/src/sessions.ts`                         | New. The four routes                                                                                                   |
| `packages/sveltekit/src/create-cms.ts`, `routes.ts`          | `createCms` passes the real `identify`; one line for the rows                                                          |
| `packages/editor/src/pages.ts`                               | `changedBy` shows the name                                                                                             |
| `apps/demo/tests/sessions/server.ts`, `playwright.config.ts` | New. The real `createCms` over a database that can be written, for B. Its `/plant` sets a raw-named cookie for B4 only |
| `apps/demo/tests/e2e/sessions.spec.ts`                       | B1 to B4                                                                                                               |
| `packages/sveltekit/src/body.ts`, `writing.ts`               | `readBody(context)` takes the gate's second look; the writing route passes its context                                 |
| `docs/security.md` of the starter                            | The A07 line                                                                                                           |
| Six test files of `packages/core/src/db/`                    | They run the first two migrations, which is what they are about                                                        |

## What task 10 calls

All from `@reddoorla/cms-core`. None is exported to a site.

```ts
normalEmail(given: string): string | undefined
normalName(given: string | null, max = 200): string | null | undefined
addPerson(tx, { email, name: string | null, role, by }, now?): Promise<string | undefined>
startSession(tx: Transaction<Database>, personId, cookie: string | null, now?): Promise<string | undefined>
```

```ts
const cookie = await db.kysely.transaction().execute(async (tx) => {
  const id = await addPerson(tx, { email, name: null, role: "admin", by: "system:setup" });
  if (id === undefined) throw new AddressTaken(); // rolls back the rest
  // … the passkey, and the setup code or the invite used up …
  const set = await startSession(tx, id, request.headers.get("cookie"));
  if (set === undefined) throw new Refused(); // rolls back the rest: nobody is signed in
  return set;
});
return Response.json(body, { headers: { "Set-Cookie": cookie } });
```

Every write's body goes through `readBody(context)` (rule 18), never `request.json()`: it is the one reader that
asks again who sent the write once the body is here.

- **`normalEmail`** never throws. Undefined is "this is no address": answer 400. Look a person up by
  `email = normalEmail(given) and removed_at is null`, never by what was typed.
- **`addPerson`** gives the id, or undefined when somebody who is not removed has the address. It throws
  when the address is none, when the name is refused, and when the database does. A name is refused, with one
  fixed error (`This name can't be used.`) that repeats none of it, when it has a control character (a NUL or a
  line break among them), half of a surrogate pair, or more than 200 code points after the trim. Code points:
  200 emoji are taken, and 201 letters are not. The role is refused by the database. Check the address before,
  for a 400. An empty name becomes null.
- **`normalName`** (rule 8) is the check `addPerson` makes of a name, and is exported beside `normalEmail`. A name
  it cannot use is **undefined**: answer 400. Null is a blank one, so `normalName(x) ?? null` would lose the refusal.
- **`startSession`** gives a whole `Set-Cookie` value, or undefined when the person is held, removed or
  unknown. Then it has written nothing, and **the caller must refuse and not answer "signed in"**. It throws
  only when the database does. It sends every statement on `tx`. A query on `db.kysely` inside that
  transaction would wait for ever.
- **Send the cookie only after the commit**, as above: a token whose row was rolled back signs nobody in.
- **`endSessionsOf(tx, personId)`** is for whoever removes, holds **or changes the role of** somebody (rule 14),
  in the same transaction: tasks 12 and the restore.
- **Never `stillAllowed` or `readBody` inside a transaction.** Both ask `db.kysely`, and would wait for ever. Read
  the body first, and read the person's `role`, `held` and `removed_at` again on `tx` where the moment of rule 18
  matters. The same warning is in the comment on `stillAllowed` in `gate/routes.ts`.
- **`startSession`** is called from a write route only: the gate checks no origin on a GET.
- `by` is a person's id, or `system:` and what it was.

## The rules, and how each could be attacked

### The tables

1. **`people`**: `id`, `email`, `name` (null is allowed), `role`, `held`, `created_at`, `created_by`,
   `removed_at`. The database refuses an address that is not in rule 6's characters and case, an empty or
   untrimmed name, one over 200 characters, and any other role.
2. **An address is one person's, among those not removed**, by a partial unique index. _Attack: two
   requests at once for one address._ `addPerson` is one statement; of eight at once, one adds.
3. **Nobody is ever deleted.** Removing sets `removed_at`. Triggers refuse a delete, a change of id, and a
   `REPLACE` or `UPDATE OR REPLACE` that would push a person out; the table has no rowid. _Attack: empty the
   table, so that setup opens for whoever asks._ No statement of ours can. Somebody with the write token can
   drop the trigger (spec section 3).
4. **`sessions`**: `hash`, `person_id`, `started_at`, `seen_at`. A session of nobody is refused.
5. **Times are compared as text,** so the table refuses one that is not 24 characters, and a session seen
   before it started. _Attack: a time that sorts after every other never ends._

### People

6. **One form of an address:** the space around it cut, then printable ASCII only, then lower case, then
   the shape a browser's own email field takes, with a dot in the domain, 64 characters before the `@` and
   254 in all. **Anything outside ASCII is refused**, and refused before lower case is made, because the Kelvin
   sign becomes a plain `k` there. A domain with other letters is given as `xn--…`. _Attack: a second
   account that looks like the admin's, or an address that turns into theirs; a line break that adds a mail
   header._ Dots and `+` are kept: only the mail server knows whether they matter.
7. **`addPerson`** stores that form, and its error does not repeat what was given.
8. **A name is trimmed**, and blank is null. `normalName` refuses one with a control character, a line or paragraph
   separator (U+2028, U+2029), a bidi control (U+202A to U+202E, U+2066 to U+2069), or no visible character (one
   that is ignorable, a space, a control or U+2800: `\p{Default_Ignorable_Code_Point}`, `\p{Z}`, `\p{C}`), and one of
   more than 200 code points, with one fixed error. A name may still hold quotes, commas and angle brackets:
   whoever writes it into a mail header quotes it. _Attack: a name that hides text, or turns it around, or adds a
   header._

### A session

9. **The token is 32 random bytes** in base64url, new at each start and never taken from a request.
   The row holds its SHA-256. _Attack: read a backup or a copy of the database._ A hash of 256 random bits
   signs nobody in. _Attack: plant a session of one's own before the person signs in._ It ends at their
   sign-in, and the token changes.
10. **The cookie** is `__Host-cms-session`, `Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax`, and is
    sent once. _Attack: a script on the page, or another host of the same domain._ A script can neither read
    nor replace it (B1). The name is read only after spaces and tabs are cut (rule 11). _Attack: a cookie whose
    name starts with a no-break space or a byte 0xA0._ A browser keeps that as part of the name, so
    `\u00a0__Host-cms-session` is another cookie: the prefix does not cover it, and another host of the domain
    may set it. `trim()` would have taken it for ours; B4 plants one in Chromium.
11. **A cookie that cannot be a token asks the database nothing.** The name must come exactly once, in its
    own case, with 43 characters of the alphabet. Two of the name are nobody, whichever is right.
    Only spaces and tabs are cut from the start of a pair, and nothing else: `trim()` also cuts U+00A0, U+FEFF,
    the vertical tab and the form feed, and a browser reads `\u00a0__Host-cms-session` as another name (rule 10).
    S2 holds the cases: each of those before the name is nobody; one before another name still works.
    _Attack: a second cookie beside the real one, so that two readers disagree._
12. **One statement finds the session and its person, on every request**, by two primary keys. Unknown,
    ended, too old, held and removed are all nobody, and the answer is the same 401.
    _Attack: find out which it was._ The answers are equal byte for byte but for the nonce; the time was not
    measured, and to try one must hold a token that was good.
13. **30 days from the start whatever happens, 7 days idle, or 1 day for a publisher and an admin.** At
    the limit itself it has ended. Any other role than viewer and editor gets the 1 day.
14. **The role is the one the person has now.** An editor idle for 2 days who is made a publisher is signed
    out. _Attack: keep an old role._ Nothing about the person is in the session. **Whoever holds a person,
    removes them or changes their role calls `endSessionsOf` in the same transaction** (task 12). Why: a session
    that is over for being idle would work again under a lower role. S6's last two lines show it: a viewer is
    let in again on the second day, because nothing ended the session when the role changed.
15. **A session seen more than 5 minutes ahead of now is over**, because two servers' clocks differ a little
    and a clock that was wrong must not make a session last for years. A mark never moves back.
16. **A request marks the session as seen when the last mark is more than 5 minutes old.** So it ends up to
    5 minutes sooner than 7 days after the last request, and never later. A request that a page elsewhere, or the
    browser ahead of a click, makes marks nothing: its `Sec-Fetch-Site` is `cross-site` or `same-site`, or it has
    a `Sec-Purpose` header (`prefetch`, `prerender`). A request with none of these counts as it did (A4).
    _Attack: another site keeps an admin in for 30 days by a page of its own._ Somebody who only follows links from
    mail or chat, and never clicks in what opens, is not prolonged; a reload of such a page counts as the link did.
    What a page elsewhere can still do, after A3 (`Cross-Origin-Opener-Policy: same-origin`, rule 14 of
    `docs/tasks/08-gate.md`): one mark for each window it gives up, by a link that is clicked or by sending itself there.
17. **When the mark cannot be written the person stays signed in**, and the error is reported. While another
    connection holds the write lock, the mark waits, up to 2 seconds over `file:` and up to 5 over a server, and
    **every other request on that `Db` waits behind it, the site's pages included** (lock probe, 2026-12-29: a
    public page took 2,031 ms over `file:` and 5,022 ms over sqld while a mark was held; three signed-in reads took
    2,033 ms over `file:`, all answered 200, with one busy error reported; over sqld they took 5,031 to 5,044 ms, and
    the mark went through when the server ended the held lock at 5 s). Marks are made one after another (A1, S9b,
    S9c). A request whose mark is due waits for the marks before it; those that came before a mark failed do not try
    again, and the next request after it does, and may wait as long again. S9d: four people asked while a write held
    the lock over `file:`, each answered within 2.6 s of the first, and one failure reported (measured 2,006 to 2,024 ms
    in three runs, 2026-12-29). The figure is not tight on purpose: the busy budget is 2 s, and the rest is slack for a loaded machine. A database server that takes a
    statement and never answers holds every request on that `Db`; that is older than this task (`concurrency: 1`,
    no timeout of ours).
18. **A mark brings nothing back.** It is an `UPDATE` with rule 12's whole condition in it, so it finds no
    row, or none that is good. _Attack: a request in flight while the person signs out or is removed._
    That request is answered, as it was let in before; the next is not (S10, S11).
    **A write is checked again once its body is here** (A3). Every body is read by `readBody(context)`, which
    takes the gate's `stillAllowed` once the body is in: the same three checks as the first look (nobody, the
    kind of credential, the role), and a different person than the first look's is nobody. So a write whose body
    took its time is refused if the person was removed, held, lowered or signed out meanwhile (H13). What is left
    is the moment between that look and the write's own transaction: a person removed in that moment is written
    for. Nothing in this task closes that moment.
19. **`startSession`** writes the row only for a person who is neither held nor removed. Then it ends the
    session of the cookie that came, whoever's that was, and deletes this person's that are over.
20. **`endSession`** ends every session the cookie has a token of, two of the name included. _Attack: end
    somebody else's._ Whoever holds a token may use it, so may end it. It looks first and writes only when one is
    there (A2): a sign out with a token nobody has takes no write lock (S22). A signed-in person's own sign-out still
    waits for the lock (gap 8).
21. **`endSessionsOf`** ends all of one person's.
22. **A route may be `quiet`**: a request to it is no sign that somebody is at work. The gate hands that to
    `identify(credential, quiet)`. The four routes below are, but for sign out, which never asks. A request from
    another site, or a prefetch, is quiet on every route (rule 16, A4). So is one the browser makes for a part
    of a page: `Sec-Fetch-Dest` is there and is neither `empty` nor `document` (task 11, rule 36). A stored page
    with an animated picture asked 398 times in 6 seconds, with nobody there.
    **Whatever the editor app asks for by itself, on a timer, must be quiet too**, or a tab left open keeps
    an admin in for 30 days.
23. **Nobody is signed in** by a bearer token (phase 5), over a database opened `readOnly`, and over one
    without the two tables. The first two ask nothing. The gate answers
    **401**, as before this task; open routes, the site's own pages and `createClient` are untouched.
    _Attack: a copy of a database holds live sessions._ That is why a copy for reading signs nobody in.
    The last is reported once for each `createCms`, not for each request (A7). Every other failure is a 500: a
    database that is down must not look like "signed out".
24. **No statement, error, log or answer has the token in it** (S19, S20, H10).

### The routes

| Route                                       | Needs      | Answers                                                                 |
| ------------------------------------------- | ---------- | ----------------------------------------------------------------------- |
| `GET /cms/api/v1/me`                        | `signedIn` | `{ person: { id, name, email, role }, session: { ends_at, can_stay } }` |
| `POST /cms/api/v1/auth/stay`                | `signedIn` | The same, after prolonging                                              |
| `POST /cms/api/v1/auth/sign-out`            | `open`     | `{}`, and the cookie cleared                                            |
| `POST /cms/api/v1/auth/sign-out-everywhere` | `signedIn` | `{}`, and the cookie cleared                                            |

25. **`/me` does not prolong.** `ends_at` is when the session ends if nothing is done. `can_stay` is false
    when that is the end of the 30 days, which staying cannot move.
26. **Staying prolongs at once**, without rule 16's 5 minutes, and is a 500 when it could not.
27. **Signing out needs no session**, so it is open. A session that is over, or whose person is held, still
    has a cookie to clear; a 401 there would leave it. The answer is the same whether there was one or not.
    _Attack: sign somebody out from another site._ The gate's origin check covers open writes, and the browser
    does not send the cookie with one (B2). _Attack: many of them._ Each with 43 characters is one
    `SELECT` by primary key, and a `DELETE` only when a session is there (A2); see gap 8.
28. **Signing out everywhere** ends this session too.
29. **`createCms` gained no option.** What it is given under the name `identify` is not looked at.
30. **What fails is the gate's 500**, with the cookie left as it is: "signed out" is only said when it is so.

### Who changed a page

31. **`changed` is `{ by, name, at }`** in `GET /documents` and `/documents/:id`, and so in what a write answers.
    `name` is the person's, or their email when they have none, removed people included; null when `by` is no
    person. The list is still one statement.

## Settled; do not re-rate

- D21: our own sessions, and a column for the role.
- Our hash of the token is a plain SHA-256: a password needs a slow one, 256 random bits do not.
- Two statements for `/me`: the gate's, then the answer's. A session that ends between them is a 401.
- A request refused for its role still marks the session as seen. The person was at work.

## Tests

T1, T2, P3 to P6 and S over `file` and `sqld`; H over `file`; B in Chromium at three widths.

| Test   | Shows                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1     | Good rows are taken; 28 bad people and 12 bad sessions are refused                                                                                                                                                                                                                                                                                                                                                              |
| T2     | A delete, a new id and every kind of `REPLACE` are refused, and the table is as it was                                                                                                                                                                                                                                                                                                                                          |
| T3     | A database of tasks 01 to 08 gains the two tables                                                                                                                                                                                                                                                                                                                                                                               |
| P1     | 8 addresses in all their spellings, and one of 254 characters                                                                                                                                                                                                                                                                                                                                                                   |
| P2     | 39 that are none; a million characters at once                                                                                                                                                                                                                                                                                                                                                                                  |
| P3–6   | Added whole; an address again after a removal; 8 at once; what is refused, without repeating the address                                                                                                                                                                                                                                                                                                                        |
| S1     | The cookie to the letter, the row, and that the token is not in the database                                                                                                                                                                                                                                                                                                                                                    |
| S2     | 37 cookie headers that send no statement (4 of them a no-break space, a vertical tab, a form feed, a byte-order mark before the name; 2 with a no-break space after the cookie); 6 odd ones that work                                                                                                                                                                                                                           |
| S3     | Unknown, ended, old, held and removed: alike, and no row changes                                                                                                                                                                                                                                                                                                                                                                |
| S4–5   | Both limits for each role, a millisecond on each side                                                                                                                                                                                                                                                                                                                                                                           |
| S6–7   | A role that changes; a clock that goes back                                                                                                                                                                                                                                                                                                                                                                                     |
| S8–9   | When a mark is written, by counting statements; a mark that fails                                                                                                                                                                                                                                                                                                                                                               |
| S9b    | A mark that fails is not tried again by those who waited for it: three people at once send one update, one asked while it was under way sends none, and the next request marks                                                                                                                                                                                                                                                  |
| S9c    | Two people at once are both marked                                                                                                                                                                                                                                                                                                                                                                                              |
| S9d    | Four people asked while a write holds the lock, over `file:`: each answered within 2.6 s of the first, one failure reported (the figure is not tight; see rule 17)                                                                                                                                                                                                                                                              |
| S10    | Signed out, removed, held or given a higher role exactly between the look and the mark                                                                                                                                                                                                                                                                                                                                          |
| S11    | 12 rounds of ending and prolonging at once on two connections                                                                                                                                                                                                                                                                                                                                                                   |
| S12–15 | Starting: what ends and what stays; for nobody; in a transaction that fails; 8 at once                                                                                                                                                                                                                                                                                                                                          |
| S22    | Signing out with a token nobody has sends no delete, even while a write is held elsewhere; a good one still ends                                                                                                                                                                                                                                                                                                                |
| S16    | Ending by cookie, with two and with 300 of them, and all of one person's; a no-break space before the name ends nothing                                                                                                                                                                                                                                                                                                         |
| S17    | Staying, to the last day                                                                                                                                                                                                                                                                                                                                                                                                        |
| S18–21 | Tokens and copies; what statements and errors hold; no tables; the cookie that clears                                                                                                                                                                                                                                                                                                                                           |
| G      | The gate says `quiet` for `GET` and `HEAD`, and for no other row; for `Sec-Fetch-Site` cross-site and same-site, `Sec-Fetch-Dest` neither `empty` nor `document` (task 11, rule 36), and `Sec-Purpose`, and for no other header; `stillAllowed` on an open route is undefined, and for the others it asks again with `quiet` and refuses as the first look did (401 nobody, a kind of credential, a different person, 403 role) |
| H1–12  | The routes through `createCms`: whole answers, limits, origins, threat row 5 (H7), failures, races, bearer tokens                                                                                                                                                                                                                                                                                                               |
| H13    | A write whose body is slow is checked again once it is here: removed, held, a viewer, signed out: 401, 401, 403, 401; nothing written; a control: the same body from a good editor is made (201)                                                                                                                                                                                                                                |
| H13b   | A body that is bad in itself is a 400, whoever sent it, and the second look is not asked first                                                                                                                                                                                                                                                                                                                                  |
| H14    | Another site's request, or a prefetch, leaves `seen_at`; the editor's own moves it                                                                                                                                                                                                                                                                                                                                              |
| D14    | Names in the list and the page, by one statement                                                                                                                                                                                                                                                                                                                                                                                |
| P7, E2 | P7c: a name that shows nothing, a line or paragraph separator, or a bidi control is refused; `normalName`. Names with a control character, a lone surrogate, or over 200 code points are refused with one error; 200 emoji are taken; a NUL in an address or a name made in SQL is refused                                                                                                                                      |
| B1     | Chromium keeps the cookie on `http://127.0.0.1` with every attribute; a script cannot touch it; sign out removes it                                                                                                                                                                                                                                                                                                             |
| B2     | A page of another site can neither read `/me` nor end the session, by `fetch` or by a form                                                                                                                                                                                                                                                                                                                                      |
| B3     | Signing in again ends the old session                                                                                                                                                                                                                                                                                                                                                                                           |
| B4     | A cookie named with a raw no-break space (byte 0xA0) is not ours: nobody is signed in by it, and beside a real one it changes nothing (Chromium, one width)                                                                                                                                                                                                                                                                     |
| B5     | A page elsewhere that opens the editor by a click: its window is closed for it (`Cross-Origin-Opener-Policy`), at one width                                                                                                                                                                                                                                                                                                     |

**What each browser does with the cookie on `http://127.0.0.1`** [M, by hand, with Playwright's builds]:
Chromium 161 and Firefox 162 keep it. **WebKit 27.2 drops it**, on `127.0.0.1` and on `localhost`. Over https on
`127.0.0.1` WebKit keeps it, sends it and clears it. So nobody can sign in with Safari on a developer's machine
without https; the deploy is not affected.

**Cost** [M, `file:`]: a request with a session asks one statement, 0.1 ms. A list of 1,000 pages is read
in 14 ms, names included.

## Mutations

93, each on a frozen copy that was green before and after. All are red. Round 2 adds 8 more, below. Round 1 (2026-12-29) adds the undoing of each fix below, one at a time in the worktree; each turned its row red. Round 2 replaced the `marking` flag of round 1 (rule 17), so the round-1 A2 line below is the one that flag had; the round-2 fixes are listed after it:

- **A1** cut by `trim()` (sessions.ts): S2, S16, and B4 in Chromium.
- **A2** the mark without `!marking` (sessions.ts): S9b.
- **A3a** `readBody` without the second look (body.ts): H13.
- **A3b** the second look not checking the person (gate.ts): the stillAllowed row that turns a token into a person, and the one with another person.
- **A3c** the second look asked without `quiet` (gate.ts): the stillAllowed row that counts the asks.
- **A4a** `cross-site` or `same-site` prolongs (gate.ts): G, H14.
- **A4b** `Sec-Purpose` prolongs (gate.ts): G.
- **A5a** control characters not refused (people.ts): P7.
- **A5b** name measured in UTF-16 units (people.ts): P7.
- **A5c** no NUL check on the name (0003-people.ts): E2.
- **A6** no NUL check on the address (0003-people.ts): E2, for an address whose NUL comes after the `@`: the GLOB reads a text only up to its NUL, so the check in the table is the only one that refuses it.
- **A7** a report for each request (sessions.ts): H9.

A8 is a cut, not a check, so it has no row here.

Round 2 (2026-12-29) undoes each of its fixes one at a time, each on the worktree, and runs the rows of its file, `file:` and `sqld` alike. Each turned red:

- **A1, no turns** (sessions.ts: the mark runs at once, not in turn): S9b (both engines), S9d.
- **A1, no count of failures** (sessions.ts: no `failures !== failuresBefore` check): S9b (both engines), S9d.
- **A1, the count taken after the `find`** (sessions.ts): S9b (both engines), S9d.
- **A2** (sessions.ts: `endSession` deletes without the lookup): S22 (both engines).
- **A3** (headers.ts: no `Cross-Origin-Opener-Policy`): B5 at 1280. The header sets of gate, immutable, create-cms-extra, preview and the e2e preview compare the whole set, and so turn red too.
- **A4, separators allowed** (people.ts: `\p{Zl}` and `\p{Zp}` not refused): P7c (both engines).
- **A4, bidi controls allowed** (people.ts): P7c (both engines).
- **A4, no visible-character check** (people.ts): P7c and the `normalName` row (both engines).

| Where                | Mutation, and the tests it turned red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessions.ts`, 53    | held person let in (H7, S10, S3); removed person let in (H7, S10, S3); no 30 days (H3, S17, S5); 30 days, one ms long (H3, S17, S5); idle, one ms long (H1, S17, S4, S6); high role idles 7 days (H1, S10, S17 and 2 more); low role idles 1 day (H1, H10, H3 and 7 more); publisher is a low role (H1, S4, S6); no check of a clock gone back (S12, S7); clock slack, one ms short (S7); mark does not look at the person (S10, S17, S3, S6); mark writes a row that is gone (H10, H11, H3 and 10 more); mark moves back (S7); mark at exactly 5 minutes (S8); mark at each request (S8); quiet marks (H1, H10, S8); never marks (H10, H2, S10 and 5 more); mark that fails throws (H10, S9); mark that fails says nothing (H10, S9); two cookies: the first (S2); shape not checked (S2); token of any length (S2); token not anchored (S2); cookie name loose (S2); token stored plain (S1, S10, S12 and 7 more); hash cut short (H1, H10, H11 and 27 more); token not random (H4, H5, S1 and 3 more); cookie: no HttpOnly (H4, H5, H9 and 20 more); cookie: no Secure (H4, H5, H9 and 20 more); cookie: SameSite None (H4, H5, H9 and 20 more); cookie: a session cookie (S1, S10, S11 and 16 more); cookie: 7 days (S1, S10, S11 and 16 more); cookie: no prefix (H4, H5, H9 and 21 more); starts for a held one (S13); starts for a removed one (S13); refused start ends the old one (S13); start keeps the old one (S14, S15); start keeps the dead ones (S12); start deletes everybody's dead ones (H5, H8, S12 and 2 more); sign out ends the first of two (S16); ending all ends none (H10, H5, S10 and 2 more); ending all ends everybody's (H5, S16); stay writes only after 5 minutes (H3, S17); can_stay always (H3, S17); can_stay at the edge (S17); ends_at past 30 days (H3, S17); ends_at of a high role (H1, S1, S4, S6); a token may be a session (S18); a copy signs in (H9, S18); no table throws (H9, S20); any failure is nobody (H10, S20); any missing table is nobody (S20); a missing table is not reported (H9, S20) |
| `people.ts`, 9       | email: case kept (P1, P3, P4, P5); email: space kept (P1, P3, P4); email: any letter (P2); email: 255 (P2); email: local of 65 (P2); email: no dot needed (P2); email not normal when added (P3, P5); taken address of a removed person (P4); name not trimmed (P3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `0003-people.ts`, 15 | table: email in any case (T1); table: email with a space (T1); table: empty name (T1); table: any role (P6, T1); table: any held (T1); table: hash of any length (T1); table: a time cut short (T1); table: seen before start (T1); table: session of nobody (T1); index: address unique for ever (D14, P4, T2); trigger: delete (T2); trigger: id (T2); trigger: replace by id (T2); trigger: replace by email (T2); trigger: replace by update (T2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `gate.ts`, 2         | gate never says quiet (G, H1, H10); gate always says quiet (G, H10, H2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `documents.ts`, 3    | name: email alone (D14, H8); name: no email (D14, H8); name of another (D14)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| The routes, 8        | /me prolongs (H1); /me is open (H11, H12, H9, routes); sign out needs a session (H10, H4, H6 and 2 more); sign out leaves the cookie (H4, H5, H9); sign out leaves the row (H10, H4, H9); sign out writes to a copy (H9); everywhere ends this one alone (H10, H5); /me of nobody is a 200 (H11)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `create-cms.ts`, 2   | createCms signs nobody in (H1, H10, H11 and 8 more); createCms has an option (routes)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `pages.ts`, 1        | editor shows the id (app.test)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Gaps in the spec, and what this does

| #   | The gap                                                                           | Here                                                                                                                                                                                            |
| --- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Whether signing out needs a session                                               | No (rule 27)                                                                                                                                                                                    |
| 2   | A clock that goes back                                                            | More than 5 minutes ends the session. The other way is to let it live, and then a clock that was once a year ahead makes one last a year                                                        |
| 3   | What an address may hold                                                          | ASCII alone (rule 6). A person whose address has other letters before the `@` cannot be invited. These are rare [I]                                                                             |
| 4   | People who are held and later confirmed                                           | Their old sessions would work again if they were left. **Whoever holds a person must call `endSessionsOf`**; the restore ends all                                                               |
| 5   | "Last sign-in" in People (2.7)                                                    | Not kept here: a session's row goes when it ends. Pick: task 10 and 11 write an audit row for each sign-in, and task 12 reads the last                                                          |
| 6   | Names for viewers: they may not see People                                        | They do see the name, or email, of who changed a page, as ruled                                                                                                                                 |
| 7   | Rows of sessions that are over, of people who never come back                     | They stay. They sign nobody in. Phase 4's scheduled function should delete them, as it does old `limits`                                                                                        |
| 8   | A limit on signing out, which is open                                             | None. A token nobody has costs one `SELECT` that finds nothing, and takes no write lock (A2). A signed-in person's own sign-out waits for the lock. Pick: leave it; a limit would write as much |
| 9   | The app's warning compares `ends_at` with the browser's clock, which may be wrong | Task 18 should take the time from the answer's `Date` header                                                                                                                                    |
| 10  | The tests' signed-in server has people with no session                            | `/me` is a 401 there, though its other routes answer. Task 18 should test on `tests/sessions/server.ts`, which has real ones                                                                    |
| 11  | Signing out over a database without the tables                                    | With a cookie that could be a session, a 500. Without one, 200                                                                                                                                  |

**Lines of `spec.md` to change:**

- Section 3, the row "Sign-in": the names and columns of `people` and `sessions` (rules 1 to 4), and that removing
  is a mark. "Fifteen triggers" gains four, and "three tables have no hidden row number" gains these two.
- Section 5.1, the row "Sign-in": `POST /auth/stay`, `/auth/sign-out` and `/auth/sign-out-everywhere`. The row
  "Documents": `changed` gives the id, the name (or email, or null) and when; its "until there are people" goes.
- Section 7, "Sessions": rules 15 and 16, that `/me` does not prolong, and that quiet routes exist.
- Section 7, the routes that need no sign-in: signing out joins them. The same in D36's second line in `decisions.md`.
- Section 15: the restore must call `endSessionsOf`, or delete every row of `sessions`, before it holds people.
- `phase-1-split.md`, 09: passkeys are made by task 10; "`GET /me` is in no list" is out of date.

**What task 12 should log:** a sign-in (tasks 10 and 11 write it), signing out everywhere, and every
change of a role, hold or removal, with how many sessions it ended. Not one sign out, not staying, not an idle end.

## Not built here

- Any route that signs in; passkeys, links, codes, setup, invites; the People API; audit rows.
- Screens. The editor app does not ask for `/me` yet.
- Bearer tokens (phase 5). Deleting old rows (phase 4).

## Done when

- `pnpm verify` and the browser tests pass on Node 24 with `SQLD_BIN` set.
- The table of mutations is all red.
