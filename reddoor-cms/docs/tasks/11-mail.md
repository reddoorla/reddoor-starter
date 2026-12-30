# Task 11: mail, emailed sign-in links and codes

Phase 1, item 1 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections
1, 2.1, 2.10, 5.1 and 7; decisions D21, D33 and D36). Stands on task 10 (setup, links and passkeys).
Packages: `packages/core` and `packages/sveltekit`. The API only: the screens are task 18's, and an
invite's own mail is task 12's.

Somebody who has an account asks for a mail, and signs in with its link or by typing its code. An invite
that came by mail can be finished without a passkey.

Marks: **[M]** measured on 2026-12-30 in this worktree (Node 24, sqld 0.24.32). **[I]** inferred. **[R]**
read on the service's own page.

## Files

| File                                                                       | Change                                                                                       |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `packages/core/src/db/0005-emailed-links.ts`, `migrations.ts`, `schema.ts` | New table `emailed_links`; an index on `limits.window_ends_at`                               |
| `packages/core/src/sign-in/mail.ts`                                        | New. The adapter's shape, `resend`, what can be a sender, the words of the mail              |
| `packages/core/src/sign-in/secret.ts`                                      | New. The site's secret, and a key from it for each purpose                                   |
| `packages/core/src/sign-in/emailed.ts`                                     | New. Mailing, the look at a link, a try of a code, signing in                                |
| `packages/core/src/sign-in/captured-mail.ts`, `testing.ts`                 | New, for tests: mail that goes nowhere                                                       |
| `packages/sveltekit/src/mail.ts`, `preview.ts`                             | New: the four routes and their limits. `waitUntilOf` finds the platform's `waitUntil`        |
| `packages/sveltekit/src/routes.ts`, `create-cms.ts`, `index.ts`            | The options `mail` and `secret`; `mail_set_up` in `/health`; the exports                     |
| `apps/demo/src/env.ts`, `src/lib/server/cms.ts`, `playwright.config.ts`    | `CMS_SECRET`, `RESEND_API_KEY`, `CMS_MAIL_FROM`, all optional. A test server never has a key |
| `apps/demo/tests/passkeys/server.ts`, `tests/e2e/mail.spec.ts`             | The server may have captured mail. The browser tests                                         |

**Task 10's code that changed, each for a ruling:** `links.ts` (an invite says whether it was mailed;
`continueInvite`), `own-passkeys.ts` (the only passkey), `audit.ts` (`invite_continued`; `how`), `setup.ts`
(`holds128Bits` is now in `secret.ts`), and in `packages/sveltekit/src/passkeys.ts` `without_passkey`, the
route `invite/continue`, and `openRoutes`, lifted out so that both files count and refuse alike. **Task 08's
gate:** rule 36.

## The routes: what task 18 calls and gets

All under `/cms/api/v1`, on the editor's host, `POST` with `Content-Type: application/json`.

| Route                        | Send            | Get                                                                                                           |
| ---------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------- |
| `GET /health`                |                 | `{database, mail_set_up}`. **This is where the signed-out screens learn whether there is mail**               |
| `POST /auth/email`           | `{email, to?}`  | `{}`, always the same. `to` is the page they wanted                                                           |
| `POST /auth/link`            | `{token}`       | `{state, email}`; `state` is `usable` or `expired`                                                            |
| `POST /auth/link/finish`     | `{token}`       | `{}` and the cookie                                                                                           |
| `POST /auth/code`            | `{email, code}` | `{}` and the cookie                                                                                           |
| `POST /auth/invite`          | `{token}`       | As in task 10, and `without_passkey`: whether to offer "Continue without a passkey"                           |
| `POST /auth/invite/continue` | `{token}`       | `{}` and **no cookie**: then `POST /auth/email` with the address that `/auth/invite` gave, and ask for a code |

| Status | `code`                   | When                                                                                        |
| ------ | ------------------------ | ------------------------------------------------------------------------------------------- |
| 400    | `bad_email`, `bad_code`  | What can be no address or no code. `field` is `email` or `code`. Nothing is counted         |
| 401    | `code_refused`           | Wrong, expired, used, no account, held: one answer                                          |
| 403    | `not_allowed`            | A token was sent                                                                            |
| 404    | `not_found`              | The site has no mail (the four new `/auth` routes above `/auth/invite`)                     |
| 409    | `needs_passkey`          | `invite/continue` for a link that was handed over, an admin's sign-in link, or with no mail |
| 410    | `link_expired`           | `link/finish` for one that is over: "Send a new one"                                        |
| 410    | `link_used`, `link_over` | An emailed link that is used or unknown is `link_used`. An invite's are task 10's           |
| 429    | `too_many`               | `Retry-After: 600`; for an address's 20 codes or 30 mails a day, `86400`                    |
| 503    | `read_only`              | The database is a copy to read                                                              |

**The page of the link is `/cms/sign-in`,** with the token and `to` in its fragment:
`#token=…&to=%2Fcms%2Fpages%2Fa`. It is no address of the editor app yet, so a link leads to a 404 until task
18 adds it. That page must:

- read the fragment, take it out of the address bar, and call `/auth/link`; it signs in on the button alone;
- **show the address it signs in, before the button.** Somebody could be sent a link to the sender's own account;
- hold `to` against the same pattern again before it goes there (`readTo`, rule 16): a fragment can be written
  by anybody. Only the path is sent and carried, never a query.

The code is typed with its address, so the tab that asked keeps the address in memory.

## What task 12 calls

- `mail` of `createCms` is in `RouteParts`: `mail.send({to, subject, text, key})`, plain text, with the
  invite's `id` as `key`. A failure rejects. Report a `MailFailed` as it is, and no other error of an adapter:
  it may repeat the address.
- **`invites.emailed` is 1 only for a link that went by mail to `invites.email`, and was shown to nobody.**
  "Continue without a passkey" trusts it. If the mail failed and the link is shown instead, set it to 0 first.
- The link's origin is `editorOrigin`, its token in the fragment, as here.
- "Last sign-in" stays the last of the four actions task 10 names. `invite_continued` is none of them.
- Removing or holding somebody ends their emailed links by itself: each use reads the person again. A new role
  is what they come in with. On removal, task 12 also deletes the person's emailed links by id, though each is
  refused anyway.
- **Taking somebody's passkeys away ends their unused mails and links inside core**: `endUnusedWaysOf(tx, personId, now)`
  (`sign-in/links.ts`), which calls `endUnusedLinks`, is called by `endWaysIn` in `sign-in/manage.ts` and by
  `removePasskey`, so removal shares it. Neither is exported from `sign-in/index.ts`, as nothing outside core calls
  them. That person is neither held nor removed, so their live mails and links work until it does. A new sign-in link
  that ends the older ones with it also ends their unused mails. Task 12 also ends the unused invites and sign-in links
  that person made (rule 11 of `12-people.md`).
- A hold makes a link answer 410 and does not end it: one released within ten minutes works again. Only the restore
  holds anybody, and it empties the table.
- Mail that goes after the answer is given to the platform by `goesOn(request, work, report)` (`preview.ts`), as the
  routes here do, and task 12's people routes too. A `waitUntil` may throw at once: `goesOn` catches that and reports
  it, and the answer stays 200. `waitUntilOf` is private to `preview.ts`. Without the platform's `waitUntil` Netlify
  stops the function and the mail is lost.

## The rules, how each is attacked, and the row that shows it fails

### The table

1. **`emailed_links`**: an id of ours, the SHA-256 of the link's token, the keyed hash of the code, the person,
   the end, the tries, when used. The database refuses a row with an odd value (T1). _Attack: read the table.
   Neither hash gives its token or code back (A1, D5)._
2. **One row is one mail, and using either uses up both.** _Attack: the link, then its code (L1, C1), or both at
   once (L5)._
3. **It ends 10 minutes after it was made,** to the millisecond, for both (L2).
4. **It is deleted by the first ask a day after its end.** Until then the link can say whose it was (L2, M4).

### Where there is mail

5. **`createCms({mail, secret})`.** A key with no sender, a sender that is none, or mail with no secret stops
   the start, in a sentence that repeats no value (D1, N6). So does a weak secret where there is no mail.
6. **With no mail the four routes are not in the table,** so each is the 404 of any address with no route (D2).
   Neither option can switch signing in off, and neither opens anything without a mail that arrives.
7. **The secret holds 128 bits, judged as the setup code is** (K1). Each purpose has a key of its own by HKDF:
   `emailed code`, `address in a limit`. Section 9's build hook takes another name. _Attack: a hash made for one
   purpose used for another (K2); a code's hash moved to another row (C11)._ A new secret ends the codes that are
   out, not the links.

### The adapter and the words

8. **`{from, send({to, subject, text, key})}`.** `send` rejects when the mail was not taken. `key` is the row's id.
9. **`resend(key, from)`** makes one `POST` to `https://api.resend.com/emails` with `Authorization`,
   `Idempotency-Key` and `User-Agent` (a 403 without one) **[R]**. 10 seconds; a redirect is not followed, so the
   key and the token go to nobody else (N2 to N5). A 429 says that its limit on mails is reached (N7). No key, no
   mail (N1). A live send was not tried.
10. **The sender is an address, or a plain name and an address** (V1, V2). _Attack: a line break that adds a
    header._ The value is ours, not a stranger's; a wrong one should still show at the start.
11. **Plain text only.** Resend rewrites links for its click count in the HTML body **[R]**; it does not say
    outright that it leaves plain text alone. _Attack: a click counter that holds every token._ Click tracking
    should also be off on the sending domain.
12. **Nothing a stranger typed is in the mail but `to`, inside the link,** and the link's origin comes from the
    code (A7). _Attack: `Host` and `X-Forwarded-Host` of another site, so that the token is sent there; words of
    a stranger's in a mail from us._
13. **The words** are one snapshot (V3): what it is for, that it lives 10 minutes, that whoever did not ask may
    ignore it, that nobody from Reddoor will ask for the code or the link. _Attack: "read me the code"._ Words
    are all there is against that: a code is not bound to the browser that asked (settled below).

### Asking

14. **One answer** for an address with an account, without one, held and removed: status, headers and body (A2).
15. **Nothing about the account is asked before the answer.** Before it, three statements on `limits`, the same
    three for everybody (rule 17). After it, the work: the old rows go and the mail is made (A3). The work starts
    250 ms after the answer is made and is given to `waitUntil`, which the Netlify adapter hands over as
    `platform.context`; where there is none it runs on (A4), and one that throws is reported (A8).
    _Attack: time the answers (Measured, below)._
16. **`to` is a path at or under `/cms`,** of letters, digits, `.`, `_`, `~`, `-` and `/`, no segment `.` or
    `..`, at most 300; anything else is dropped without an error (Y3 to Y5, A5). _Attack: an address that leads
    away after signing in._
17. **5 mails to one address and 20 from one network in 10 minutes,** looked at before the answer, the network
    first, so that one that is over costs no address its five (M1 to M3). **30 mails to one address in a day,**
    taken after those two, so a mail they refuse does not count (M6). The address is counted under a keyed
    hash: a plain one could be tried against every address. _Attack: twelve at once on two servers (M3); capitals
    and spaces (M1); a new IPv6 address each time (M2); 720 mails a day to one address (M6)._ What was sent works
    on. Windows are fixed (D36), so up to 9 can come around the moment one ends. **The price of the day's 30:** a
    stranger who knows one address can use up that person's mails for a day. The person then comes in by a passkey
    or an admin's link. Each mail they caused did reach the person and works for 10 minutes. A site with mail needs
    a mail plan above 30 a day for each person who has an account.
18. **A stranger fills nothing** (M5). Table below.
19. **A mail that failed has no row** (F1): a code nobody got cannot be guessed. The failure is reported before
    the row is deleted, as the delete can fail for the same reason (F2). Only words of ours are reported. Tried
    once. A database that fails sends nothing (F3).

### The link

20. **`/auth/link` spends nothing,** however often (L1): a scanner that opens the page, scripts and all, uses
    nothing up (B2). Used, unknown, held and removed have one answer at both steps (L3). It does tell whoever
    holds a token its address, which was in the same mail.
21. **`/auth/link/finish` signs in, once.** _Attack: eight browsers on two servers (L4)._
22. **An expired one signs nobody in** and says so (L2).

### The code

23. **8 characters of 32:** the digits and the letters but I, L, O and U (Y1, W1). Capitals, spaces, dashes and
    invisible characters are forgiven; O is read as 0, I and L as 1, U as V (Y1, C1). What can be
    no code is a 400 for every address and no try (Y2, C2).
24. **A try is counted, then compared,** on every live mail of the person, in one statement. _Attack: thirty at
    once on two servers: five are compared (C6, C7); twenty at once with the right one last is refused (C13).
    Three mails, and so three times the tries: one try counts on each (C5)._
25. **After five wrong ones the code is dead and its link is not** (C4). _Attack: a stranger kills somebody's
    codes. The link works on, and so does a passkey._
26. **20 wrong codes a day for an address,** with an account or without, counted before the look and given back
    when right (C9, C10). Over it, even the right code is a 429 and is not compared.
27. **One 401 for every refusal** (C3, C8), **and none sooner than 250 ms** (C12). A try writes to the table only
    where there is a live mail, and that could be timed: see Measured.

**What a year of guessing gives.** At most 9 mails of one person are live at once (rule 17). 20 tries a day are at
most 7,320 a year, each compared with at most 9 codes of 2^40: 7,320 × 9 / 2^40 = 6.0 × 10^-8, **one in 16.7 million
for one account in one year.** Whoever does it sends that person mails all year.

### Signing in

28. **One transaction:** the mail is used up, the person's other unused mails are used up too, the person read
    again, the session, the audit row (`signed_in`, the object the mail's id, `how` `link` or `code`). The cookie
    is sent after it. A sign-in by mail leaves a link an admin handed over, as that is for saving a passkey. A handed
    link's finish and a passkey's removal end both, the unused mails and the unused links (`endUnusedLinks`).
    _Attack: three mails, and the first signs in: the second and third are refused (L9); the person held or removed,
    the mail used, ended or deleted after the look (L7); a removal beside the asking (F5); the session's or the
    audit's insert failing: nothing is spent (F4)._
29. **It goes to the mail's person, whoever is signed in there,** and that session ends (L6). They come in as they
    are now (L8). It counts as recent for adding a passkey, under 15 minutes (L8).

### The doors

30. **Only a POST, from the editor's origin, as JSON, with no bearer token** (D3, B3). _Attack: a page elsewhere that
    signs its visitor in to the attacker's account, or uses a mail up._
31. **The link, finish, code and continue routes count in task 10's 300 tries in 10 minutes** (M5). Asking has
    rule 17's own. Bodies are read with the small limit (A6).
32. **Over a database that can only be read** (D4): each of these routes is a 503 and nothing runs after it. One
    that was opened to write and refuses: 500 and a report for asking, finish, code and continue, with an account or
    without; `/auth/link` only reads, and answers.
33. **No address, token, code, or hash of one is in an audit row, an answer that is not its own, or a report, and no
    address or code is hashed without a key** (D5, which plants each, fails each insert, and has a control).

### What task 10 does now

34. **"Continue without a passkey"** only for an invite that was mailed, and only while there is mail; else a 409 that
    spends nothing (I2). It makes the account, uses the link up and writes `invite_continued`, in one transaction
    (I1, F4), and signs nobody in. A used, expired or unknown one is refused as before (I3). _Attack: a link handed
    over in a chat, then a sign-in for whoever saw it (I2); six at once, or beside a passkey (I4)._ The holder of the
    link gets no session: the code goes to the address.
35. **With mail the only passkey can go** (P1), still only after a recent sign-in.

### The gate

36. **A request with `Sec-Fetch-Dest` that is neither `empty` nor `document` is `quiet`** (gate.test.ts, `quiet`).
    _Attack: a stored page with an animated picture that asks 398 times in 6 seconds and keeps an admin signed in._

## What a stranger can leave behind

| Table           | By asking                                                                                                          | By trying codes                                                       | What clears it                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | ----------------------------------------- |
| `limits`        | One row for the network, two for each address, one of them kept a day: 41 in 10 minutes (M5), 2,880 a day kept [I] | One for each address, kept a day: 300 in 10 minutes, 43,200 a day [I] | The first ask of anybody after its window |
| `emailed_links` | At most 5 in 10 minutes for an address with an account, none for another                                           | None                                                                  | The first ask a day after its end         |
| All others      | None                                                                                                               | None                                                                  |                                           |

"Network" is an IPv4 address or an IPv6 /64.

## Measured

200 times for each kind of address, in turn, over HTTP to a server on this machine; the mail takes 100 ms. The last
column is the chance that one answer for an account took longer than one for none; 0.5 is no difference. [M]

| Database | What                                             | Account, median | None, median | Chance   |
| -------- | ------------------------------------------------ | --------------- | ------------ | -------- |
| file     | The answer to an ask                             | 4.32 ms         | 4.33 ms      | 0.50     |
| sqld     | The answer to an ask                             | 6.68 ms         | 6.56 ms      | 0.53     |
| file     | A wrong code, with a live mail and without       | 253.92 ms       | 253.91 ms    | 0.51     |
| sqld     | A wrong code, with a live mail and without       | 256.30 ms       | 256.18 ms    | 0.54     |
| file     | The slowest other request while the work is done | 3.76 ms         | 1.43 ms      | **0.79** |
| sqld     | The slowest other request while the work is done | 8.54 ms         | 8.38 ms      | 0.51     |

Without rule 27's 250 ms a wrong code was 2.79 against 1.93 ms over a file (0.81), and 6.44 against 6.19 over sqld
(0.58). The last pair is gap 4: over a file the work itself holds the process up a little.

## Settled; do not re-rate

- A code is not bound to the browser that asked: it is what lets a phone's mail be typed on a desk. So somebody can be
  talked out of a code. The words, 10 minutes, and one use are what there is.
- Anybody can have 5 mails in 10 minutes, 30 a day, sent to an address with an account, and use up its 20 codes a day. Links and
  passkeys work on.
- A right code also counts one try on the person's other live mails.
- A mail that Resend took after our 10 seconds were over arrives with a link that does not work. They ask again.
- `/auth/email` never says that a mail failed, as that would say there is an account.
- A code that was right is given back even if the person was held in that moment.

## Tests

| File                                                                          | Rows                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/sveltekit/src/mail.test.ts`                                         | Through `createCms`, over a file and over sqld: A1 to A10 asking; M1 to M8 limits and what is left; L1 to L9 the link; C1 to C15 the code; I1 to I5 an invite without a passkey; P1 the only passkey; F1 to F5 failures; D1 to D5 the start, the doors, a copy to read, planted values |
| `packages/core/src/sign-in/mail.test.ts`                                      | T1 the table; W1 800 codes; Y1 to Y5 what can be a code and a page; K1, K2 the secret; V1 to V3 the sender and the words; N1 to N7 Resend, with a `fetch` that goes nowhere                                                                                                            |
| `packages/core/src/gate/gate.test.ts`, `routes.test.ts`, `create-cms.test.ts` | Rule 36; the five new routes, and that four are gone without mail; `/health`                                                                                                                                                                                                           |
| `apps/demo/tests/e2e/mail.spec.ts`                                            | In Chromium: B1 an emailed invite continued without a passkey, then a code typed in the same tab; B2 the link in another browser, its token in no request before the button; B3 a page of the public host can use neither. At 1280 only, as there is no screen                         |

No mail left any test. W1 runs over a file alone, as it asks nothing of the database that differs.

## Mutations

The first 84 were made by the author, in a frozen copy; none was said to survive. That was wrong: one had been
switched off, and review found nine more that stayed green. Each has a row now. With the fix after round 1, 54 were
made in place, over a file, one at a time beside a green run of the unchanged tree: **47 are red [M]**.

Seven stayed green. Two change nothing: an empty text added to an error, and ending the person's other mails twice.
Three have a row now: `/health` says `mail_set_up` with the database down too (D2); the tables' indexes (M8); a right
code given back to the count before the sign-in (C12). One was a second cut of `editorOrigin` to its origin, which
`createCms` has already refused any other form of: the cut is gone. **One is held by no row,** as nobody can observe
it: the body of Resend's refusal is not cancelled. Round 2 made 51 more and found two gaps, closed in L9 (a handed
link outlives a sign-in by mail) and C4 (the next mail's code works beside a dead one).

## Gaps in the spec, and what this does

| #   | The gap                                                | Here, and the pick                                                                                                                                                                                                                                       |
| --- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Where signed-out screens learn whether there is mail   | `/health` says `mail_set_up`. It is no secret: the sign-in screen shows it                                                                                                                                                                               |
| 2   | "None of which looks like another", from 32 letters    | Letters and digits are 36, so four can go: I, L, O, U (Crockford's set). 2 and Z, 5 and S, 8 and B stay. Forgiving those too would halve a code's worth for each pair                                                                                    |
| 3   | A wrong code's time says who has an account            | No refusal before 250 ms (rule 27). A database slower than that shows it again: the figure should be looked at on hosted Turso                                                                                                                           |
| 4   | Work for an account may slow another request down      | Seen over a file, on one process, and not over sqld (Measured). Each look costs the person a mail, 5 in 10 minutes and 30 a day. On Netlify it could show whether a function is busy [I]. Pick: leave it; hiding it means mailing somebody for every ask |
| 5   | `limits` was to be cleared by phase 4's function (D36) | Each ask does it, as strangers add rows here. The function may still do it, for a site where nobody asks                                                                                                                                                 |
| 6   | A stranger's words in `to`                             | `/cms/call-this-number` can be put in the link of somebody's mail. Pick: leave it for now, and let 18 narrow `to` to the app's own addresses, once they are all there                                                                                    |
| 7   | Mail is taken away from a site later                   | Whoever has no passkey cannot come in. An admin's sign-in link or a new setup code brings them back. The runbook should say so                                                                                                                           |
| 8   | What a variable that is half set does                  | It stops the start, and a build runs the start: `RESEND_API_KEY` alone fails the deploy. Set all three together, in the same contexts                                                                                                                    |

**Lines of `spec.md` to change:**

- Section 1, the variables: `CMS_SECRET` also hashes addresses in limits, holds 128 bits, and is needed with mail; a new
  row `CMS_MAIL_FROM`; a key without the other two stops the start.
- Section 2.1: "Use a passkey … The only one can be removed only where there is mail". First run: setup needs its
  passkey with mail or without, so "With no mail set up," goes from that sentence. "Continue without a passkey" signs
  nobody in: the person then asks for a code.
- Section 2.10: rows for a wrong code, too many codes, too many mails for one address in a day, and a used or unknown
  emailed link.
- Section 3: a row `emailed_links` (rule 1), without a rowid; `limits` also counts mails and codes, addresses hashed.
- Section 5.1, "Sign-in": the five routes above. `/health`: it says whether there is mail.
- Section 7, "Sign-in links": 20 wrong codes a day, no refusal before 250 ms, the year's number, plain text only,
  and which unused links a sign-in, a handed link's finish or a passkey's removal ends (rule 28).
  "Limits": 300 tries and the 5 and 20 are different counts; 30 mails a day to one address, after the 5, which a
  stranger can use up for the person (rule 17). "Sessions": rule 36. "Mail": the sender.
  "Invites": only one that was mailed can be continued.
- Section 7, "Setup and recovery": the secret is judged as the setup code is (rule 7, K1), by one check that names
  its option.
- Section 14, the claim on accounts made only with a passkey: "for setup with no mail" is "for setup".
- Section 15: a restore empties `emailed_links` and `limits`, and the export leaves them out.

**Lines of `decisions.md`:** D33: the demo's three variables, and that "Continue" starts no session. D36: "Old rows of
`limits` are deleted by phase 4's scheduled function" is also done by each ask; `Sec-Fetch-Dest` beside
`Sec-Fetch-Site`. D21 could name the table.

## Not built here

- The words and the sending of an invite's mail, and anything else mailed (12, phase 2). The screens (18).
- Setting the demo's variables. Whether it may send, and from what address, is the operator's to say.
- A real mail through Resend; `waitUntil` on Netlify; the times on hosted Turso. All three wait for the deploy.

## Done when

- `pnpm verify` and the browser tests pass on Node 24 with `SQLD_BIN` set.
- Every mutation is red but those named.
