# Task 02, fix 1: the database layer after review round 1

Review round 1 of reddoorla/reddoor-starter#268 was dirty on all three lenses.
This brief is the whole fix. Work only in `packages/core/src/db/` (and
`packages/core/src/index.ts` if an export changes). The reviewers' 13 extra
tests and tried fixes are in `docs/tasks/02-db-review-1/*.txt`; use them as
starting text, and delete that folder in your commit once its tests are in the
real test files.

Three facts the lead measured on `@libsql/client` 0.18.0 (libsql 0.5.29), which
settle the design. Do not re-decide them:

- A local `file:` statement runs synchronously. `PRAGMA busy_timeout = 1500`
  blocked the event loop for 1,507 ms with 0 timer ticks. So **no
  `busy_timeout` pragma anywhere**: the lock holder may be in this process.
- Foreign keys are on by default on a fresh `file:` connection, and still on
  after `client.reconnect()`. So **no `PRAGMA foreign_keys` either**.
- After one `SQLITE_BUSY`, the connection is poisoned: later writes on it
  report success and are lost. `await client.reconnect()` heals it.

## The design

### `dialect.ts`

1. Remove both pragmas, the `#ready` field and the `init()` body (`init` is an
   empty async method). `acquireConnection` no longer calls `init`.
2. Export `async function healAfterBusy(client: Client): Promise<void>`: when
   `client.protocol === "file"` it awaits `client.reconnect()`; otherwise it
   does nothing.
3. `retryBusy(operation, client)`: on a busy error, first `healAfterBusy`,
   then, if `client.protocol !== "file"` or 2,000 ms have passed since the
   first attempt (`BUSY_BUDGET_MS = 2_000`), rethrow the busy error; otherwise
   sleep 20 ms and try again. A non-busy error is rethrown at once, untouched.
   It wraps exactly two things, as now: an autocommit `client.execute` and
   `client.transaction("write")`. Statements inside a transaction are never
   retried.
4. `isBusy(error)`: true only when `error.code === "SQLITE_BUSY"` (drop the
   message regex). Keep it exported.
5. A failed commit keeps its error. `commitTransaction` does not clear the
   connection's transaction before committing. `rollbackTransaction` does
   nothing when the connection holds no transaction or the transaction's
   `closed` is true, and otherwise rolls back inside `try { … } catch {}` then
   closes: a rollback error never replaces the error that caused it. Remove
   the "No libSQL transaction is open" throw.
6. Simplify: `begin()`, `take()` and `asLibsqlConnection` become one settable
   field and a cast. Do not export `LibsqlDialect`'s driver or connection
   classes beyond what `open.ts` imports. Keep one `sleep` (export it from
   `dialect.ts`, import it in `migrate.ts`).
7. Rewrite the header comment so every sentence is true: one connection per
   `Db` (`concurrency: 1` stays in `open.ts`; with it a second call on the
   same `Db` waits for an open transaction, measured 92 ms behind a 100 ms
   transaction); foreign keys rely on the client's default locally and on the
   server's default remotely (to be confirmed on hosted Turso when the demo
   database exists); why there is no `busy_timeout`; why a busy error is
   followed by `reconnect()`; and that `reconnect()` closes anything open on
   `db.client`, so a caller using `db.client.transaction()` directly must not
   run Kysely queries on the same `Db` beside it.

### `open.ts`

8. The URL is checked in this order, and no error message ever contains the
   URL's query string, its userinfo or the token:
   - not a string that starts with `file:`, `libsql:`, or `http://127.0.0.1:`,
     `http://localhost:` or `http://[::1]:` (a local `sqld`, for tests):
     `Unsupported database URL scheme "<scheme>": use file: or libsql:`, where
     `<scheme>` is only the text before the first `:` (at most 16 characters).
   - `file:` and, after `decodeURIComponent` (a URL that fails to decode is
     refused the same way), the part before any `?` contains `:memory:` or is
     empty, or the query contains `mode=memory`: the existing in-memory error.
   - not `file:` and the URL contains `authToken` (any case) in its query:
     `Pass the token as authToken, not in the URL.`
9. `authToken`, when given, is trimmed; if the result is empty or contains
   whitespace or a control character (`/[\s\x00-\x1f\x7f]/`), throw
   `authToken contains whitespace or control characters.` The value is never
   in the message.
10. `close()` is
    `try { await kysely.destroy() } finally { if (!client.closed) client.close() }`.
11. A doc comment on `readOnly`: it is advisory. It makes `migrate()` refuse;
    it does not stop a Kysely write on a `file:` database. Remotely the
    read-only token is the control.

### `migrate.ts`

12. `claimMs` defaults to **20,000** (Netlify's synchronous functions get 60
    seconds; a claim plus a wait must fit well inside). Before touching the
    database: if `claimMs` is not a finite number, or is below 1 or above
    `MAX_CLAIM_MS = 600_000`, throw `RangeError` naming the allowed range.
13. The holder is `randomUUID()`, or `${options.holder}:${randomUUID()}` when
    the caller gave one.
14. `tryClaim` goes through `db.client.execute` (raw SQL with `?` arguments),
    not Kysely, so the dialect's retry is not inside it. It reads `now()`
    itself on every call. A busy error is caught: `healAfterBusy(db.client)`,
    then return false. Any other error is thrown.
15. A claim row counts as expired, and is taken over, when any of these holds:
    `expires_at < now`; `expires_at > now + MAX_CLAIM_MS` (a far-future or
    garbage value); `length(expires_at) <> 24`. All three in the one atomic
    statement's `WHERE`.
16. The wait loop: try the claim; if not granted, read the applied ids, and if
    every id in the list is applied return them as `skipped`; if `claimMs` has
    passed since the start, try the claim **one last time** and throw
    `MigrationClaimError` only if that fails too; otherwise sleep 100 ms and
    go round again. A busy error from reading the applied ids is treated as
    "not all applied yet".
17. Each migration's transaction starts by extending our own claim:
    `UPDATE cms_migration_claim SET expires_at = <now + claimMs> WHERE holder = <me>`.
    If it changes 0 rows, the claim was lost: throw an internal `ClaimLostError`
    inside the transaction (it rolls back), catch it outside, and go back to
    the wait loop at step 16 with the same deadline. Then, still inside the
    transaction, re-read whether this migration's id is in `cms_migrations`;
    if it is, skip it (add to `skipped`) without running `up`.
18. Releasing the claim (`DELETE … WHERE holder = <me>`) is in `finally` and
    its own errors are swallowed.
19. One line of doc on `Migration.up`: use the `tx` it is given; a query on
    `db.kysely` inside `up` waits for the transaction that is running `up`,
    forever.

### A local-server test

20. Add `src/db/remote.test.ts`. It finds a `sqld` binary from the environment
    variable `SQLD_BIN` or on the `PATH`, and the whole file is
    `describe.skipIf` when there is none (CI has none: that is expected, and
    the skip must show in the reporter as skipped, not passed). It starts
    `sqld --db-path <temp dir> --http-listen-addr 127.0.0.1:<free port>` as a
    child process, waits until `GET /health` answers, and kills it afterwards.
    Against `http://127.0.0.1:<port>` it runs: `migrate` with the real list
    then a typed insert and read through Kysely; a second `migrate` returns
    `skipped`; a transaction that throws rolls back; a deferred foreign key
    violation at commit rejects with `/FOREIGN KEY/i`; a foreign key violation
    is refused (server default); two `openDb` handles calling `migrate`
    together both resolve with one row per id.
    Never use `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` or `TURSO_FLEET_USAGE`,
    and contact no host but 127.0.0.1.
    A binary is at
    `/tmp/claude-0/s/036623489099/scratchpad/sqld/libsql-server-x86_64-unknown-linux-gnu/sqld`
    for your own run; do not commit that path.

## Tests to add or change (in `open.test.ts` and `migrate.test.ts`)

Every test from `02-db-review-1/extra.test.ts.txt` (T1 to T13), given a clear
name and normal formatting, with these changes: T5 expects the holder to match
`/^me:/` and uses `claimMs: 5000`; T10 expects `1970-01-01T00:00:20.000Z`; T6
finds the holder inside `up` (it now has a suffix) and changes it to `other`,
and expects `ClaimLost` handling not to delete `other`'s row: the run ends in
`MigrationClaimError` with a small `claimMs`, and `other`'s row is unchanged.

Also:

- **Busy, then heal** (the round's critical finding): handle A holds a write
  transaction for 300 ms; handle B does an autocommit insert meanwhile (it is
  retried); afterwards a third handle C reads both rows. Then B inserts again
  and C sees that row too.
- **Busy past the budget**: A holds a write transaction for 2,600 ms; B's
  insert rejects with `code: "SQLITE_BUSY"` after about 2 s; after A commits,
  B inserts a row and C reads it (the connection was healed before the throw).
- **Old and new deploy** (T12), run 20 times in a loop.
- **`migrate` behind a lock**: A holds a raw write transaction for 500 ms;
  `migrate(b, list, { claimMs: 3000 })` resolves with the list applied.
- **Claim lost mid-run**: two migrations; the first one's `up` deletes the
  claim row and inserts `other`'s live claim (through `tx`). Expect
  `MigrationClaimError` with `claimMs: 300`, the first migration applied (its
  transaction committed before the loss was seen) or not applied, whichever
  rule 17 gives: state it in the test name and assert `cms_migrations`
  exactly. The second migration's `up` never ran.
- **A bad claim row is taken over**: one row each for `expires_at` of
  `9999-12-31T23:59:59.999Z`, `garbage`, an empty string, and `now + 601 s`;
  and **a live claim is not**: `now + 599 s` gives `MigrationClaimError` and
  the row unchanged.
- **Last try after the deadline**: a claim that expires 50 ms before a
  `claimMs: 400` deadline is taken over, not refused (drive time with `now`).
- **`claimMs` validation**: a table of `0`, `-1`, `NaN`, `Infinity`, `1e15`,
  `600_001`, `"5"`: each rejects with `RangeError` and the database file has
  no bookkeeping tables afterwards.
- **A failed release does not replace the outcome**: `up` succeeds and drops
  `cms_migration_claim` through `tx`... if SQLite refuses that inside the
  transaction, instead close `db.client` inside the last `up`'s final
  statement is not possible either; then stub `db.client.execute` to reject
  for the `DELETE` only (wrap the `Db`). Expect the normal result. And with
  an `up` that throws `Error("boom")`, expect `/boom/`.
- **Rollback of a missing transaction**: `INSERT OR ROLLBACK` on a duplicate
  key inside a Kysely transaction rejects with `/UNIQUE/`.
- **`openDb` URL table** (exact messages asserted): refused as in-memory:
  `file::memory:`, `:memory:` (unsupported scheme, since it has no scheme:
  assert that message), `file::memory:?cache=shared`, `file:%3Amemory%3A`,
  `file:///:memory:`, `file:`, `file:x.db?mode=memory`; refused as scheme:
  `https://db.example/?authToken=SECRET`, `postgres://u:SECRET@h/db`, `x`,
  `http://example.com:8080`; refused as token in URL:
  `libsql://db.example?authToken=SECRET`, `libsql://db.example?AUTHTOKEN=SECRET`.
  For every row whose input contains `SECRET`, assert the message does not.
  Accepted (opens and closes): a `file:` path in the temp directory.
- **`authToken` table**: `"a b"`, `"a\nb"`, `"\u0000"`, `"   "` each throw the
  whitespace message, and the message does not contain the value; `" tok \n"`
  with a `file:` URL opens.
- **`close()`**: `db.client.closed` is true after `close()` on an unused `Db`
  and on a used one; calling `close()` twice does not throw.
- **Foreign keys** (replaces test 9): assert `PRAGMA foreign_keys` reads 1 on
  a fresh `Db` and again after `db.client.reconnect()`, and that a breaking
  insert rejects with `/FOREIGN KEY/`. Say in the test's comment that this
  guards the client's default; there is no pragma of ours to remove.
- **Wrong-reason fixes**: `migrate.test.ts` near line 61, replace the bare
  `rejects.toThrow()` with `/no such table/i`; near line 126, also assert the
  other holder's claim row is unchanged; near line 166 and in the read-only
  test, close every handle.
- **The claim's contents and release** (T5, T6), **partly applied while
  waiting** (T7), **mixed skip and apply** (T8), **order over three** (T9),
  **the row and `up` are atomic** (T11) as in the saved file.

Every test closes its handles and removes its temp directory. No test sleeps
longer than 3 s. Run the two `file:` suites five times in a row; they must
pass five of five.

## Mutations to run before reporting

Apply each by hand, run the suite, record red or green, restore. A mutation
that stays green needs a new test or a one-line reason it is equivalent.

| #   | Mutation                                                          |
| --- | ----------------------------------------------------------------- |
| F1  | `healAfterBusy` does nothing                                      |
| F2  | `retryBusy` rethrows on the first busy error (no retry)           |
| F3  | `BUSY_BUDGET_MS` is 30,000                                        |
| F4  | `retryBusy` does not heal before the final throw                  |
| F5  | `commitTransaction` clears the transaction before committing      |
| F6  | `rollbackTransaction` lets a rollback error escape                |
| F7  | `close()` does not close the client when no query ran             |
| F8  | The in-memory check uses the raw URL, not the decoded one         |
| F9  | The scheme error prints the whole URL                             |
| F10 | A token in a `libsql:` URL is accepted                            |
| F11 | `authToken` is not trimmed; is not checked                        |
| F12 | `claimMs` is not validated                                        |
| F13 | The default `claimMs` is 60,000                                   |
| F14 | A caller's holder gets no suffix                                  |
| F15 | A busy `tryClaim` throws instead of returning false               |
| F16 | Each of the three expiry conditions removed, one at a time        |
| F17 | No last try after the deadline                                    |
| F18 | The claim is not extended inside the transaction                  |
| F19 | A lost claim (0 rows) is ignored                                  |
| F20 | The applied id is not re-read inside the transaction              |
| F21 | A release error escapes                                           |
| F22 | The claim is released with no `WHERE holder`                      |
| F23 | `every` becomes `some` in the "all applied" check                 |
| F24 | The `cms_migrations` row is written after the transaction commits |
| F25 | `now()` is read once, outside the loop                            |

The eight mutations of the first brief (M1 to M8) are re-run too; M6 is now
"not applicable: no pragma" with the foreign key test named.

## Not in this fix

Remote busy retry (the server queues writers; a remote busy error goes to the
caller). The content tables. Hosted Turso. Any change outside
`packages/core/src/db/`, `packages/core/src/index.ts` and `docs/tasks/`.

## Done when

`pnpm format && pnpm verify` passes in `reddoor-cms/`; the `file:` suites pass
five runs of five; `SQLD_BIN=<the path above> pnpm exec vitest run
packages/core/src/db/remote.test.ts` passes, and without `SQLD_BIN` it reports
skipped; the mutation table is filled in; one commit on the branch, not
pushed, with the trailer lines given in your instructions. Report as a short
table only: test counts, the mutation results, and every place you departed
from this brief with the reason. If a rule cannot be met with SQLite or the
client as they are, stop and say so with the evidence instead of bending a
test.
