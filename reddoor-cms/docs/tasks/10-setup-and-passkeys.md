# Task 10: setup, hand-over links and passkeys

Phase 1, item 1 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections
2.1, 2.7, 3, 5.1 and 7; decisions D21 and D36). Stands on task 09 (people and sessions). Packages:
`packages/core` and `packages/sveltekit`. The API only: the screens are task 18's.

From here somebody can sign in. The first admin comes in with the setup code, everybody else with a link
that was handed to them, and each saves a passkey on the way. They return with the passkey.

Marks: **[M]** measured on 2026-12-29 in this worktree (Node 24, sqld 0.24.32). **[I]** inferred.

## Files

| File                                                                         | Change                                                                                           |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `packages/core/src/db/0004-passkeys.ts`, `migrations.ts`, `schema.ts`        | New tables `passkeys` and `challenges`, and their types                                          |
| `packages/core/src/sign-in/challenges.ts`                                    | New. Making a challenge, and using it up                                                         |
| `packages/core/src/sign-in/passkeys.ts`                                      | New. The options, the shape of an answer, the checks, the rows, signing in                       |
| `packages/core/src/sign-in/setup.ts`, `links.ts`, `own-passkeys.ts`          | New. The three ways to come by a passkey                                                         |
| `packages/core/src/sign-in/arrive.ts`, `audit.ts`, `refused.ts`              | New. The shared end of setup and links; the audit row; the one kind of refusal                   |
| `packages/core/src/sign-in/people.ts`, `sessions.ts`                         | `addPerson` may be given the id; `sessionOn` reads a session on a transaction                    |
| `packages/core/src/limits/address.ts`                                        | `countedAddress`                                                                                 |
| `packages/core/src/sign-in/authenticator.ts`, `packages/core/src/testing.ts` | New, for tests: a device that makes and signs answers. Exported as `@reddoorla/cms-core/testing` |
| `packages/sveltekit/src/passkeys.ts`, `routes.ts`, `create-cms.ts`           | New: the eleven routes. One line in the table. The option `setupCode`                            |
| `apps/demo/src/env.ts`, `src/lib/server/cms.ts`                              | `CMS_SETUP_CODE`, optional                                                                       |
| `apps/demo/tests/passkeys/server.ts`, `tests/e2e/passkeys.spec.ts`           | New. Real passkeys in a browser                                                                  |

`@simplewebauthn/server` is pinned at 14.2.1, the newest. `pnpm audit` finds nothing [M]. GitHub lists three
advisories for it, and none is for 14.2.1: GHSA-j3h4-m3m2-7p7j and GHSA-2g3p-m8c9-hhwh (14.0.1, fixed in
14.0.2; both are about certificates, rule 13), and GHSA-6hxq-p678-4hr2 (before 13.3.2).

## The routes: what task 18 calls and gets

All under `/cms/api/v1`, on the editor's host, with `Content-Type: application/json`. `options` goes to
`PublicKeyCredential.parseCreationOptionsFromJSON` or `parseRequestOptionsFromJSON`; `answer` is the
credential's `toJSON()`. `name` is what the person calls the passkey, and may be left out.

| Route                          | Send                     | Get                                                                |
| ------------------------------ | ------------------------ | ------------------------------------------------------------------ |
| `POST /setup`                  | `{code, email}`          | `{options}`                                                        |
| `POST /setup/finish`           | `{code, answer, name?}`  | `{}` and the cookie                                                |
| `POST /auth/invite`            | `{token}`                | `{kind, email, without_passkey}`; `kind` is `invite` or `sign_in`  |
| `POST /auth/invite/passkey`    | `{token}`                | `{options}`                                                        |
| `POST /auth/invite/finish`     | `{token, answer, name?}` | `{}` and the cookie                                                |
| `POST /auth/passkey`           | `{}`                     | `{options}`                                                        |
| `POST /auth/passkey/finish`    | `{answer}`               | `{}` and the cookie                                                |
| `GET /me/passkeys`             |                          | `{passkeys: [{id, name, created_at, last_used_at}]}`, oldest first |
| `POST /me/passkeys`            | `{}`                     | `{options}`                                                        |
| `POST /me/passkeys/new/finish` | `{answer, name?}`        | 201 `{id}`                                                         |
| `DELETE /me/passkeys/:id`      |                          | `{}`                                                               |

**One path is not as ruled.** `POST /me/passkeys/finish` cannot stand beside `DELETE /me/passkeys/:id`: the
gate refuses a table where one path finds two rows, whatever their methods (task 08, rule 7).

| Status | `code`                                                                | When                                                                        |
| ------ | --------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 400    | `bad_answer`, `bad_name`, `bad_email`                                 | What was sent cannot be used. `field` says which. Nothing was used up       |
| 400    | `bad_text`                                                            | A text in the body has a NUL, or half a surrogate pair. Nothing was used up |
| 400    | `challenge_over`                                                      | Over 5 minutes, used, or made for something else. Ask for options again     |
| 400    | `passkey_refused`                                                     | A new passkey that failed a check. Ask for options again                    |
| 401    | `passkey_refused`                                                     | This passkey signs nobody in. One answer for every reason                   |
| 401    | `not_signed_in`                                                       | `/me/*` without a session                                                   |
| 403    | `wrong_code`                                                          | Not the setup code                                                          |
| 403    | `sign_in_again`                                                       | The session is 15 minutes old or more                                       |
| 403    | `not_allowed`                                                         | A token was sent                                                            |
| 404    | `not_found`                                                           | Setup is closed; or no such passkey of one's own                            |
| 409    | `address_taken`, `passkey_known`, `only_passkey`, `too_many_passkeys` | As they say                                                                 |
| 410    | `link_used`, `link_over`                                              | The two sentences of spec 2.10 and 2.1                                      |
| 413    | `too_large`                                                           | A passkey route's body is over 100,000 bytes. Nothing was used up           |
| 429    | `too_many`                                                            | With `Retry-After: 600`                                                     |
| 503    | `read_only`                                                           | The database is a copy to read                                              |

A prompt that was cancelled is an error in the browser. Nothing was used up: ask for options again. A device
that holds a passkey for the account already gives `InvalidStateError` under Account, and under a sign-in link.

## What tasks 11 and 12 call

- **Task 11:** `startSession` as task 09 says, then `writeSignInAudit(tx, personId, "signed_in", …)`; its
  `detail` says `{"how":"passkey"}` for now, so give it a way to say `code` or `link`. `countedAddress(request)`
  is what a limit counts by. `findLink` reads an emailed invite too; "Continue without a passkey" is a new end
  for it. That task needs `invites.emailed`, which `findLink` does not give yet.
- **Task 12:** an invite's row is `hash`, the SHA-256 in hex of a token of 43 base64url characters (32 random
  bytes); `email` as `normalEmail` gives it; `expires_at` as `toISOString()` gives it; `role`, and `user_id`
  null. A sign-in link has `role` null and `user_id`. Cancelling deletes the row. "Last sign-in" is the last
  audit row of that `actor` whose action is `setup_used`, `invite_used`, `link_used` or `signed_in`.
- **Using a sign-in link ends the person's other unused sign-in links** in the same transaction (`endUnusedLinks`,
  L8). Task 12 does not need to end them again.
- **Removing a passkey, under Account or by an admin, also ends the unused invites and sign-in links that person made
  for others** (`endUnusedWaysOf`, `sign-in/links.ts`, rule 11 of `12-people.md`). Real invites have to be sent again.
  Using a handed link does not: it ends only what is for its person.
- **Removing a person must also delete the unused invites for their address** (`email`, `user_id` null), with
  their unused sign-in links. `findLink` refuses such an invite only while the account stands: after the removal
  it would work again.
- **Never `stillAllowed` or `readBody` inside a transaction**: both ask `db.kysely` and would wait for ever.

## The rules, and how each could be attacked

### The tables and the challenges

1. **`passkeys`**: an `id` of our own, the credential's id (unique), whose it is, the public key, the counter,
   transports, a name of at most 60, when made and last used. The credential's id is not shown, and is in no
   path: it can be 1,364 characters, and the gate takes 64. _Attack: a row with an odd value (T1)._
2. **`challenges`**: the hash, the purpose, whom or what it is for, the person's id, setup's address, the end.
   A row whose purpose lacks what it needs is refused (T2).
3. **The migration runs over a database that has people** (before T1).
4. **Both are `WITHOUT ROWID`**, as the tables of task 09 are.
5. **A challenge is 32 random bytes, and only its SHA-256 is stored.** _Attack: read the database._
6. **It works once, right or wrong.** One `delete … returning` takes it before anything of the answer is
   checked. _Attack: the same answer twice, or eight times at once on two servers; a wrong answer, then a
   right one (C1, C1b, C2)._
7. **It works for its own purpose and for whom or what it was made.** _Attack: each of seven, used for each of
   the other six; an answer for the last setup code used with the next; a link and a person with one id (C4, E8)._
8. **It ends 5 minutes after it was made**, to the millisecond. Every options route deletes all that are over (C3).

### A passkey

9. **The library is loaded by the first passkey route.** Loading takes about 120 ms [M]. In the built site it is
   two chunks, 110 KB and 564 KB, that no entry imports [M]. _Attack: a public page that pays for it (Z1, B6)._
10. **Asked for:** discoverable, user verified, attestation `none`, ES256, EdDSA or RS256. The three are ours, not
    the library's, whose list depends on the machine.
11. **An answer's shape is checked first**, and a bad one uses nothing up. Each part is at most 10,000 characters.
    _Attack: every part missing, empty, long or of another type (X5)._
12. **The origin is exactly the editor's, and the id its host name.** _Attack: the public site, a host above,
    under or beside it, another port, `http` (X1, X4). A page of the public host cannot even ask (B5)._
13. **A certificate never reaches the library.** Only `none` with nothing in it, or `packed` with `alg` and `sig`
    alone, goes on. The library accepts a certificate made by hand (X2b), so this look is what refuses it.
    Elsewhere it reaches the network in two places: revocation lists named by a certificate, and its metadata
    service, which nobody here starts [M, read in its source]. _Attack: certificates in six formats (X2)._
14. **A prompt inside another site's page is refused** (`crossOrigin`, `topOrigin`), in both ceremonies.
15. **The browser's id for a new passkey must be the one its device signed.** The library does not compare them.
16. **The user handle is the person's id, a dot, and 12 random bytes, new for each options** (53 bytes; at most 64).
    Sign-in reads the part before the dot, which must be the owner's id. A handle with no dot, an empty one and junk
    are each one 401, and so is another person's. _Attack: a handle that is the id alone. Options asked before a
    passkey is saved, which so do not list it, make the browser replace that passkey on the device, so a stale prompt
    takes away a working one. With the handle new, the stale prompt saves a passkey of its own instead (L2, B8, H1).
    Mutations: the id alone again (H1, X4, and B8 to B10 in the browser); the part before the dot not compared (X4).
    The price: a passkey saved by a stale prompt, or by a finish that was lost on the network and pressed again, is
    dead, and a device's chooser shows it beside the good one under the same name (B9, B10; gap 12)._
17. **At most 20 a person**, looked at again inside the transaction (O4). A credential that is saved already is a
    409, whoever's it is (O6).
18. **Signing in asks for no address and names nobody.** Unknown, wrong, held, removed: one 401 (X4, S2).
19. **The counter must rise, unless it is 0 and stays 0.** The row moves by one conditional update, so of two
    copies of a passkey at once one is refused (S3).
20. **The counter, last used, the session and the audit row are one transaction.** The cookie is sent after it.

### Setup

21. **`createCms({ setupCode })`.** Unset, empty or blank: closed. The space around a code is dropped.
22. **A code that cannot hold 128 bits stops the start**, with one sentence that does not repeat it. Judged by its
    length times the bits of the smallest alphabet it fits (10, 16, 36, 64 or 94 characters); dashes hold nothing.
    So 32 hex digits pass, and a UUID does. A dash holds nothing, so a 22-character base64url code with one in it
    is refused (21 characters, 126 bits); `openssl rand -hex 32` never is. Whether it is random, nobody can tell
    from one code (K1).
23. **Open while the code's hash is not in `setup_codes`.** So a new code recovers a site that has people (E7).
24. **Closed is a 404 whatever is sent** (E2). The gate's own 415, 403 and 405 come before it, open or closed.
25. **The code is compared by hash, in constant time.** It is sent with both steps.
26. **Finishing is one transaction:** the code, the admin (`by: "system:setup"`), the passkey, the audit row, the
    session. _Attack: four at once on two servers (E4); the passkey, the audit row and the session each failing, one
    at a time (A2). The code's and the admin's inserts are not tried._
27. **A cancelled prompt spends nothing** (E5). An address that has an account is a 409, at both steps (E6).

### Links

28. **Found by the hash of its token, which comes in a body.** No GET.
29. **Three outcomes** (L3). Usable. Used: "This invite has been used. Sign in." Everything else, in one answer:
    expired, cancelled, unknown, an address that has an account, a person held or removed. Used comes before expired.
30. **Finishing is one transaction**, and reads the link again on it. _Attack: six browsers on one link (L4); the
    link cancelled, or its person held, after the last look before the transaction (L5, L6)._
31. **It goes to the link's person, whoever is signed in there.** The session that browser had ends (L7).
32. **A sign-in link gives no role and makes no account.** The person comes in as they are now (L2).
33. **It leaves the older passkeys as they are.** _For task 18's words: whoever lost a device should remove its
    passkey under Account, or whoever finds the device may still come in. Using a sign-in link ends the person's
    other unused sign-in links, and so does a removal (rule 39). Using a link touches no invite (L8, P1c)._ For task 18: ask for options when the button is pressed, never ahead of it, and run one ceremony at a time. Somebody removed and invited again has two passkeys with one address on that device, and the old one is a 401.

### One's own passkeys

34. **Any role; each sees and touches only their own.** Another's is a 404, like one that is not there.
35. **Adding and removing need a session that started under 15 minutes ago.** Exactly 15:00 is too old. Staying
    signed in does not make it younger (O3).
36. **Both steps look, and the write looks again on its transaction** (L6).
37. **Adding leaves the session as it is.**
38. **The only passkey stays, where there is no mail** (task 11, rule 35). _Attack: all three removed at once on two servers, five times over (O2)._
39. **A removal ends the person's other sessions** in the same transaction, and keeps this one. It ends their unused
    sign-in links too (L8), and the unused invites and sign-in links they made for others (P1, P1b). Real invites made
    by them have to be sent again.

### The log

40. **One row for each:** `setup_used`, `invite_used`, `link_used`, `signed_in`, `passkey_added`,
    `passkey_removed`. The actor is the person; the object an id of ours. No address, token, hash, code, challenge
    or credential's id is in it, nor in an answer or a report (A1 plants each and looks). A refused try is not logged.

### The routes

41. **The order on an open route:** closed setup, a token (403), a copy to read (503), the body, its shape, the limit.
    A passkey route keeps and parses at most 100,000 bytes, and answers 413 past that, with or without a
    Content-Length (M6). It drops what comes after, up to 10 MB, so that a browser sees the 413.
42. **Limits count by address**, an IPv6 one by its first 64 bits. An IPv4 address written as IPv6 is that one.
43. **With no address nothing is counted.** One count for all would let a stranger shut everybody out. Netlify
    always sends the header.
44. **300 tries in 10 minutes** over the sign-in and link routes and the options for adding: an office of 75 behind
    one address, twice each, at two requests a try. An address then has at most 600 challenges alive.
45. **10 wrong setup codes in 10 minutes.** Counted before the code is compared, and given back when it is right.
    _Attack: 14 at once (M3)._
46. **Over a database that can only be read** (A3): setup is a 404, the other open routes a 503, `/me/*` a 401. If
    it was opened as one to write and refuses, a route that writes is a 500, and is reported.

## Settled; do not re-rate

- A passkey of a removed person stays in its table. It signs nobody in, as nobody removed has a session.
- One look before the transaction and one on it. The first is for the answer, the second for the truth.
- A right setup code can ask for options without a limit. Whoever has it can make an admin.
- Failing to load the library, or a database that fails, is a 500 and is reported. It is never a "refused".

## Tests

`packages/sveltekit/src/passkeys.test.ts`, through `createCms`, over a file and over sqld:

| Rows             | What                                                                                                                                                                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1 to E8         | Setup: every row it writes; closed; wrong codes; a race; a cancelled prompt; addresses; recovery                                                                                                                                                                                       |
| C1 to C4         | Challenges: once; at once; both sides of 5 minutes; 42 crossings, and a control of each for itself                                                                                                                                                                                     |
| X1 to X7         | 24 bent new passkeys and 21 bent sign-ins; certificates; algorithms; bad shapes; 66 odd attestations                                                                                                                                                                                   |
| L1 to L8, H1, Z1 | Links: every row; what a sign-in link's device is told (L1, L2); other unused links (L8); 18 links that do not work, at three steps; races; changes in between; each options' handle new and the person's (H1); a used link after the others end, and a refused removal ends none (Z1) |
| S1 to S3         | Signing in; held and removed; the counter                                                                                                                                                                                                                                              |
| O1 to O7         | One's own passkeys                                                                                                                                                                                                                                                                     |
| M1 to M6         | Limits; the body a passkey route reads (M6)                                                                                                                                                                                                                                            |
| A1 to A4         | Planted values; each insert failing; a database to read; another site's page                                                                                                                                                                                                           |
| R1 to R10        | Review rows, each for a rule above: a removal looked at again; what cannot be read is no try; a right code is no try; the twenty; two links of one person; the name; a weak code; a synced passkey; tries to sign in; a removal whose audit row fails                                  |

`packages/core/src/sign-in/passkeys.test.ts`: T1, T2 (the tables), K1, K2 (the code), X2b (the library's own
view of a certificate), Z1 (when the library is loaded). `packages/core/src/limits/address.test.ts`: `counts`.
`packages/sveltekit/src/routes.test.ts`: the eleven rows.

`apps/demo/tests/e2e/passkeys.spec.ts`, in Chromium with a device it makes up: B1 setup after a cancelled prompt,
and a return; B2 an invite in a browser signed in as somebody else; B3 a second passkey, saved by a link on another device, and the removal of that one;
B4 a passkey added under Account; B5 the public host, at `www.localhost`, can neither make nor use one; B6 the built
site; B7 a sign-in link followed on the device that has the passkey is refused and spends nothing; B8 a second tab's
options, asked before the first finish, save a passkey the server refuses, and the first still signs in; B9 two links
on one new device, the older finish refused, the first passkey still signs in (the dead one is dropped from the
chooser first); B10 a slow finish, the page
reloaded and the button pressed again: the finish of the second is refused, and the first passkey signs in. At 1280 only, as there is no screen.

## Mutations

Each was made in a frozen copy, over a file, beside a run with none that was green. 82 were run: 80 are red [M].

Fix 1 (its three rows, L2 and B7, M6, L8, and R1 to R10) made 15 more, each in the worktree and restored after its rows ran. All 15 turned red on
the rows named: a link that lists no passkeys on L2 and in browser B7; the passkey routes reading 1,000,000 bytes on M6 twice (`new/finish` reads without the limit); the kept links on L8 twice (a finish keeps the other links; a removal
keeps them); R1 (a removal looks before its transaction); R2 (a body that cannot be read counts a try); R3 (a right
code counts a try); R4 (the twenty counts the site); R5 (a challenge is not bound to its link); R6 (the name is not
given); R7 (a weak code is taken); R8 (a synced passkey is refused); R9 (sign-in tries count at setup); R10 (a removal
runs without its transaction).

Fix 2 (A1 and A2 of its brief, B and C) added four mutations, each made in the worktree and restored after its rows ran.
The handle fixed again to the id alone, and taken so at sign-in, turned B8, B9 and B10 red; with the dot still
asked for nobody signs in by a handle, and most rows go red. The part before the dot not compared turned X4 red over
both (H1 stayed green: it has no other person's handle). Z1 without `used_at is null`, and with the links ended
before or after the removal's transaction, turned Z1 red over both. Counts as printed:
`pnpm exec vitest run --maxWorkers=2 packages/sveltekit packages/core/src/sign-in`, 15 files, 363 passed, 1 skipped
(364 rows, 4 of them new: H1 and Z1, over a file and over sqld); `pnpm check`, exit 0; `pnpm exec eslint .`, exit 0;
`pnpm exec prettier --check .`, all files; `passkeys.spec.ts` and `sessions.spec.ts` in the browser, 21 passed, 0
failed, 24 skipped at the other widths.

| In             | What was changed, and the tests that saw it                                                                                                                                                                                                                                                                                                                                  |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Challenges     | Purpose not looked at (C4). Subject not looked at (C4, E8). End not looked at; good at its last moment (C3). Read and not taken (C1, C2 and 12 more). Old ones not cleared (C3, E5). Stored unhashed (E1). Used up after the check: sign-in (C1, X4), link, setup, adding (C1b). The table's check of whose (T2)                                                             |
| New passkey    | Any origin; another id; verification not required; made in a frame; its id not compared; the library's algorithms (X1). Certificates let through; `packed` with any key (X1, X2). 21; the count not looked at on `tx` (O4). One saved already (O6). Discoverable only preferred (E1). Library loaded at the start (Z1)                                                       |
| Signing in     | The public origin; another id; made in a frame; the handle not compared (X4). Verification not required (A1, C1, X4), or only preferred (S1). Any counter (S3); counter not stored (S1, S3); last used (S1); no audit row (A1, S1); the credential's id in it (A1, S1). Unknown says so (O1, X4)                                                                             |
| Shape          | Any length; `rawId` not compared (X5). A bad name dropped (O5)                                                                                                                                                                                                                                                                                                               |
| Setup          | A used code not looked at (E1, E2, E7); two may use it (E4). 124 bits; a dash counts; the error repeats the code (K1). Taken address (E6). A publisher (E1, E7)                                                                                                                                                                                                              |
| Links          | Expired (L3, L5); a time that is none (L3); used (L2 to L4); held (L3, L5, L6); not marked used (L1 to L4); not read again (L4, L6); an address with an account (L3, L5); the inviter not kept (L1); no audit row (A1, A2, E1 and 4 more)                                                                                                                                    |
| One's own      | A moment over 15 minutes; any session; the finish does not look (O3); nor again on `tx` (L6). Anybody's removed (O1); the last one (O2). Other sessions go on (O1); this one ends (O1 to O3). None left out of the options (O1). No audit row (A1, O1)                                                                                                                       |
| Routes, limits | A token (O7). A copy to read (A3); setup open on one (A3, E2); closed looked at last (A3, E1, E2, E7). A right code counted; wrong ones not; compared before it is counted (M3). Tries not counted (M1, M5); adding not (M2); 301 (M1, M2); no `Retry-After` (M1 to M3). A whole IPv6 address (M5, counts); IPv4 in IPv6 (counts); no address is one for all (M4 and 9 more) |

**Two stay green, and change nothing:** `none` with a statement in it let through our own look, because the library
refuses it too; and the library not told the counter, because the update of the row refuses it (rule 19).

## Gaps in the spec, and what this does

| #   | The gap                                                                                   | Here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The ruled path of the last step under Account clashes in the gate                         | `POST /me/passkeys/new/finish`. The other way is to let the gate prefer a plain segment, which changes task 08 for one path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2   | IPv6 by 64 bits is said to start with task 11 (D36)                                       | Starts here: by whole address the limits would be nothing to an IPv6 visitor. Nothing else counts by address yet                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 3   | A request with no address                                                                 | Not counted (rule 43)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 4   | A sign-in link for somebody with 20 passkeys                                              | A 409 that spends nothing. They have to come in with one of the 20. Pick: leave it, and let task 12 offer an admin to remove a person's passkeys                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 5   | A sign-in link on a device that has a passkey already                                     | The options list the person's passkey ids, so that device gives `InvalidStateError` and makes no other (L2). Task 18 shows "This device has a passkey already. Sign in with it." One whose counter went back, because somebody copied it, is refused there and stays in the way: the link works on another device, and gap 6 is the rest                                                                                                                                                                                                                                                                                            |
| 6   | Taking a person's passkeys away                                                           | Nobody but the person can. A stolen device is met by removing the person, or by them under Account. Pick: an admin's action, in task 12                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 7   | Strangers can make the site write                                                         | Each options route writes a row and each counted route a count, up to 300 in 10 minutes an address. While another writer holds a file's lock for over 2 s, they are 500                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 8   | Setup's address is kept for 5 minutes in `challenges`                                     | It is asked for once, before the prompt. Old rows go with the next options route, not by a clock. Phase 4's scheduled function should delete them, as it does `limits`                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 9   | What a restore does with passkeys                                                         | One that was removed comes back with the copy. The restore must delete `challenges`; and its screen should say that passkeys removed since the copy work again                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 10  | "Last sign-in"                                                                            | An arrival by setup or a link is its own row and no `signed_in` beside it. Task 12 reads four actions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 11  | The demo opens its database to read                                                       | So its setup stays closed, even with a code, until the deploy gives it one it can write                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 12  | A stale prompt's passkey, saved in a device's chooser by a finish the server then refuses | The handle is new, so it saves beside the working one, and the server keeps it dead (B8, B9). A device's chooser may still offer it, and a sign-in with it is a 401. Choosing the other signs in, also straight after. For task 18: after a 401, "try the other passkey, if your device shows two". It may call `PublicKeyCredential.signalUnknownCredential` where there is one, but only when the first send of a new passkey's finish was refused for certain: never after a network error, a 5xx, `passkey_known` or a second send, since it may be saved, and never after a sign-in's 401, which somebody who is held gets too |

**Lines of `spec.md` to change:**

- Section 2.1, "Someone who has lost their passkey": the link saves a new passkey and leaves the old ones.
- Section 2.1 or 2.7: at most 20 passkeys; the only one cannot be removed; 15 minutes; a removal signs out elsewhere.
- Section 3, the row "Sign-in": the tables are `passkeys` and `challenges`, and both have no rowid. The columns are
  rules 1 and 2. `challenges` keeps setup's address for as long as a prompt is open.
- Section 5.1, the row "Sign-in": the eleven routes above, in place of `POST /setup` alone.
- Section 7, "Limits": rules 42 to 45. "Setup and recovery": how 128 bits are judged, and that it stops the start.
- Section 7, "Sign-in is our own code": attestation is not asked for, and an answer that carries one is refused.
- Section 15: delete `challenges` after a restore, and leave them out of the export.

**Lines of `decisions.md`:** D36's "counted by the first 64 bits of the address, from task 11" is from task 10 for
signing in. D21 could name the two tables.

## Not built here

- Mail, codes, and "Continue without a passkey" (11). Making or cancelling links, removing people (12). Screens (18).
- Setting `CMS_SETUP_CODE` anywhere: the lead does it on the deploy.
- Trying it on hosted Turso, or with a real phone or key.

## Done when

- `pnpm verify` and the browser tests pass on Node 24 with `SQLD_BIN` set.
- Every mutation is red but the two named.
