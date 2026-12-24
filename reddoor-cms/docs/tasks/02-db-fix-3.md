# Task 02, fix 3: the database layer after review round 3

Round 3 of reddoorla/reddoor-starter#268 reviewed fix 2 only and was dirty on
all three lenses. The source change below is written and measured by the lead:
apply it exactly, then write the tests and run the mutations. Work only in
`packages/core/src/db/`. The reviewers' scripts and proposed tests are in
`docs/tasks/02-db-review-3/*.txt`, named `<lens>-<file>.txt`; use them as
starting text, and delete that folder in your commit.

## What round 3 found, and what the lead measured (do not re-decide)

- **The heal ran outside Kysely's lock** (correctness 1, security 1). After a
  busy claim or release, `reconnect()` could close the connection under another
  call on the same `Db` (`CLIENT_CLOSED`), and a Kysely write could land on the
  poisoned connection between the busy error and the heal and be lost (4 of
  8,987 acknowledged writes). Both reviewers tried the same fix: run the raw
  statement and its heal inside `db.kysely.connection().execute(...)`. The
  statements stay raw inside, so there is no 2 s retry: with it,
  `claimMs: 300` behind a 3 s busy holder still gave `MigrationClaimError` at
  308 ms, the fuzz was 0 bad of 150, and the reviewers measured 0 of 12,000
  writes lost.
- **The client decodes a server URL's host after our check** (correctness 2,
  security 3): `libsql://SECRET%40evil.example` was accepted and a query error
  printed `https://SECRET@evil.example/…`. A server URL is now printable ASCII
  with no `%`, `@` or `\`.
- **`file:http://127.0.0.1:P` reached the remote client** with the token over
  plain http (security 2). A decoded `file:` path that starts with any scheme
  (`^[a-z][a-z0-9+.-]*:`) is refused. This also refuses `file:C:/x.db`;
  `file:a/b:c.db` and `file:./a:b.db` stay accepted.
- **The tests lens:** the 20 loopback query rows lost their
  `http://127.0.0.1:1` prefix, so they tested nothing past the prefix check;
  26 real surviving mutants. The shipped code refused every URL in its rows.
- Recorded, not changed: a busy release is healed and not retried, so the
  claim then lasts until it expires (correctness 3, `decision`).

## The source change

Apply this patch exactly (`git apply` the copy the lead gives you). No other
change to `open.ts`, `migrate.ts` or `dialect.ts`.

```diff
diff --git a/reddoor-cms/packages/core/src/db/migrate.ts b/reddoor-cms/packages/core/src/db/migrate.ts
index 5487485..e1925d5 100644
--- a/reddoor-cms/packages/core/src/db/migrate.ts
+++ b/reddoor-cms/packages/core/src/db/migrate.ts
@@ -86,7 +86,7 @@ WHERE cms_migration_claim.expires_at < ?
    OR cms_migration_claim.expires_at > ?
    OR length(cms_migration_claim.expires_at) <> 24`;

-async function tryClaim(
+async function tryClaimRaw(
   db: Db,
   holder: string,
   now: () => Date,
@@ -100,8 +100,10 @@ async function tryClaim(
     });
     return result.rowsAffected > 0;
   } catch (error) {
-    // This Db's one connection is inside a transaction (another migrate() on
-    // this Db, or the app's own): not granted, ask again at the next poll.
+    // A raw db.client.transaction() is open on this Db (Kysely's own
+    // transactions are waited for, above): not granted, ask again at the next
+    // poll. dialect.ts says not to mix the two; this only keeps the claim
+    // attempt itself from rejecting.
     if ((error as { code?: unknown }).code === "TRANSACTION_ACTIVE") return false;
     if (!isBusy(error)) throw error;
     await healAfterBusy(db.client);
@@ -109,7 +111,7 @@ async function tryClaim(
   }
 }

-async function releaseClaim(db: Db, holder: string): Promise<void> {
+async function releaseClaimRaw(db: Db, holder: string): Promise<void> {
   try {
     await db.client.execute({
       sql: "DELETE FROM cms_migration_claim WHERE holder = ?",
@@ -122,6 +124,16 @@ async function releaseClaim(db: Db, holder: string): Promise<void> {
   }
 }

+// Both raw statements, and the heal after a busy error, run while holding
+// Kysely's connection lock. Without it the heal's reconnect() can close the
+// connection under another call on the same Db, and a Kysely write can land on
+// the poisoned connection between the busy error and the heal, and be lost.
+// The statements stay raw inside, so no 2 s busy retry is added.
+const tryClaim = (db: Db, holder: string, now: () => Date, claimMs: number) =>
+  db.kysely.connection().execute(() => tryClaimRaw(db, holder, now, claimMs));
+const releaseClaim = (db: Db, holder: string) =>
+  db.kysely.connection().execute(() => releaseClaimRaw(db, holder));
+
 async function allApplied(db: Db, ids: readonly string[]): Promise<boolean> {
   try {
     const rows = await db.kysely.selectFrom("cms_migrations").select("id").execute();
diff --git a/reddoor-cms/packages/core/src/db/open.ts b/reddoor-cms/packages/core/src/db/open.ts
index ccc6145..4ddc2c2 100644
--- a/reddoor-cms/packages/core/src/db/open.ts
+++ b/reddoor-cms/packages/core/src/db/open.ts
@@ -58,7 +58,7 @@ function checkFileUrl(url: string): string {
   if (decoded.trim() === "" || /:memory:/i.test(decoded) || /mode=memory/i.test(decoded)) {
     throw new Error(IN_MEMORY);
   }
-  if (/[?#]/.test(rest) || hasControl(decoded) || /^file:/i.test(decoded)) {
+  if (/[?#]/.test(rest) || hasControl(decoded) || /^[a-z][a-z0-9+.-]*:/i.test(decoded)) {
     throw new Error(BAD_FILE);
   }
   return `file:${rest}`;
@@ -68,7 +68,10 @@ function checkFileUrl(url: string): string {
 // client never parses text this function did not.
 function checkServerUrl(url: string): string {
   if (!url.startsWith("libsql://") && !url.startsWith("http://")) throw new Error(BAD_URL);
-  if (url.includes("@") || url.includes("\\")) throw new Error(BAD_URL);
+  // Printable ASCII only, and no '@', '\\' or '%': the client decodes the host
+  // after this check, and new URL() strips tabs and newlines and encodes other
+  // characters, so none of those may reach it.
+  if (!/^[\x21-\x7e]*$/.test(url) || /[@\\%]/.test(url)) throw new Error(BAD_URL);
   let parsed: URL;
   try {
     parsed = new URL(url);
```

## Tests to add or change

Messages as literals, as in fix 2. Do not weaken an existing assertion.

A. **Restore the prefix.** In `open.test.ts`'s server table, every row that
came from the loopback query list must be `"http://127.0.0.1:1" + q` (20
rows: `?authToken=SECRET` … `?a=1?%61uthToken=SECRET`). Each expects
`BAD_URL`.

B. **New `BAD_URL` rows:** `libsql://db.example?tls=1&SECRET=1`,
`libsql://db.example?tls=1&tls=0`, `http://localhost.evil.example:80`,
`http://evillocalhost:80`, `http://[::]:80`, `http://localhost:80\`,
`libsql://SECRET%40evil.example`, `libsql://evil.example%2F.db.example`,
`libsql://SECRET%20x`, `libsql://bücher.example`, `http://127.0.0.1:1\n`,
`http://127.0.0.1:1\t`, `http://127.0.0.1:1 `, `http://127.0.0.1:1#SECRET`,
`http://localhost:1?tls=0&x=SECRET`.
**New `BAD_FILE` rows:** `file:http://127.0.0.1:1`,
`file:%68ttp%3a//127.0.0.1:1`, `file:libsql://h`, `file:https://h`,
`file:%66ile:%253amemory%253a`, `file:C:/x.db`.
**New accepted rows** (input returns itself): `file:a/b:c.db`,
`file:./a:b.db`, `libsql://xn--bcher-kva.example`.

C. **Nothing hangs off the error.** For every refused row that holds
`SECRET`, also assert `error.cause === undefined` and that
`inspect(error, { depth: 9, showHidden: true })` (from `node:util`) does not
contain `SECRET`.

D. **The lock, tested directly** (in `migrate.test.ts`), once for the claim
and once for the release. Wrap `db.client.execute` so the first claim
statement (SQL starting `INSERT INTO cms_migration_claim`; for the release
test, `DELETE FROM cms_migration_claim`) rejects with
`Object.assign(new Error("busy"), { code: "SQLITE_BUSY" })`, and at that
moment starts, without awaiting, `sql\`INSERT INTO t VALUES (1)\`.execute(db.kysely)`.
   Wrap `db.client.reconnect`to push`"reconnect"`to a log; the`execute`   wrapper pushes`"insert"`when it sees the`INSERT INTO t`. Assert the log
   is `["reconnect", "insert"]`, the insert resolves, `migrate` settles as it
   would have, and a fresh handle reads the row. Also bring in the reviewers'
   directed scripts as tests where they are deterministic
   (`correctness-samedb.mjs.txt`, `security-gap-directed.ts.txt`); leave the
random sweeps out.

E. **The tests lens's kill tests** from `tests-kill.test.ts.txt` (not its
`file:mode=memory` row, which the reviewer marked as its own error): a
claim error with another code (`SQLITE_FULL`) is rethrown, not swallowed; a
non-busy release error does not reconnect (an open transaction of the
app's on that handle still commits); the real-time budget is one for the
whole run, not restarted after a lost claim.

F. **Section F of fix 2** (a migrate waiting while the app runs Kysely
transactions on the same `Db`): add an assertion that it resolves inside
2,500 ms. The claim expires at 1 s, and with the lock the attempt waits its
turn instead of being refused. If this assertion fails, do not loosen it:
report the measured time.

G. **`remote.test.ts`:** `withSqld` also kills the child on `SIGINT` and
`SIGTERM`: `process.once(signal, handler)` where the handler kills the
child, removes the other listeners it added, and re-sends the signal with
`process.kill(process.pid, signal)`. Remove the listeners when `withSqld`
finishes. No new test for this; say in the report how you checked it by
hand (start the remote tests, send TERM to the worker, look for `sqld`
with `pgrep`).

## Mutations to run before reporting

| #   | Mutation                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------- |
| H1  | `tryClaim`: call `tryClaimRaw` directly, without `connection().execute`                                             |
| H2  | `releaseClaim`: call `releaseClaimRaw` directly                                                                     |
| H3  | `checkServerUrl`: drop `%` from the character class; drop `@`; drop `\` (three mutants)                             |
| H4  | `checkServerUrl`: remove the printable-ASCII test                                                                   |
| H5  | `checkFileUrl`: scheme test back to `/^file:/i`                                                                     |
| H6  | `checkFileUrl`: scheme test on `rest` instead of `decoded`                                                          |
| H7  | `checkServerUrl`: on a loopback host accept any query (`loopback \|\| …`)                                           |
| H8  | `checkServerUrl`: `parsed.search.startsWith("?tls=1")`; and `searchParams.get("tls") === "1"`                       |
| H9  | `checkServerUrl`: loopback by `hostname.endsWith("localhost")`; by `includes("localhost")`; add `"[::]"` to the set |
| H10 | `checkServerUrl`: remove `!url.includes("#")`                                                                       |
| H11 | `checkServerUrl`: `throw new Error(BAD_URL, { cause: url })` in the `catch`                                         |
| H12 | `tryClaimRaw`: return false for any error that has a `code`                                                         |
| H13 | `releaseClaimRaw`: heal on every error                                                                              |
| H14 | `acquire`/`migrate`: restart `started` after a lost claim                                                           |

Record red or not for each, and the test that caught it. A row that is not
red needs a test, or a reason it is equivalent with the input you tried.

## Done when

- `pnpm verify` passes in `reddoor-cms/`; with `SQLD_BIN` set the remote tests
  pass too.
- The db test files pass 5 times in a row.
- The mutation table is filled in.
- `docs/tasks/02-db-review-3/` is deleted in the same commit.
- One commit, not pushed, with the message and trailer lines the lead gives.

## Report (under 300 words)

Test counts before and after; the mutation table; "Test changes"; departures,
each with its reason; F's measured time; how G was checked; anything not done.
