# Task 02, fix 2: the database layer after review round 2

Review round 2 of reddoorla/reddoor-starter#268 was dirty on all three lenses,
and four of its six distinct defects were caused by fix 1. So this fix is kept
small, and its source change is already written and measured by the lead: you
apply it exactly, then write the tests and run the mutations. Work only in
`packages/core/src/db/`. The reviewers' scripts and proposed tests are in
`docs/tasks/02-db-review-2/*.txt`; use them as starting text, and delete that
folder in your commit once its tests are in the real test files.

## What the lead measured (do not re-decide)

- **The claim stays on the raw client.** The ruling offered two designs: send
  the claim and the release through `db.kysely`, or keep the raw client and
  patch it. Both were built and run. Both pass the correctness reviewer's fuzz
  at 150 of 150 runs (15 bad runs before) and its four proposed tests. But
  through `db.kysely` every claim attempt carries the dialect's 2,000 ms busy
  retry: with another handle holding a write transaction for 3 s, a
  `migrate(…, { claimMs: 300 })` was still waiting at 2,962 ms, where the
  patched raw client gave `MigrationClaimError` at 309 ms. The deadline must
  hold, so the raw client stays, with two changes: `TRANSACTION_ACTIVE` is
  "not granted", and a busy release heals the connection.
- **The URL is parsed and rebuilt.** `canonicalDbUrl(url)` returns the URL the
  client is given, built from the parsed parts, so the client never parses
  text our check did not. All 129 URLs and values in the security reviewer's
  lists were run through it: 112 refused with a fixed message, 17 accepted,
  and no refusal echoes any part of the input.
- **Refusals echo nothing, not even the scheme.** `"SECRET:foo"` used to print
  `SECRET` as the scheme. There are now four fixed messages.
- **`tls=0` only on a loopback host**, so a token is never sent in clear to a
  remote host.
- A `file:` path is not a secret. `file:/nonexist/SECRET` is accepted, and the
  client's own "unable to open" error names the path. That is settled.

## The source change

Apply this patch exactly (the lead gives you a copy as a file; `git apply` it
from the repository root). Make no other change to `open.ts`, `migrate.ts` or
`dialect.ts`, except one that a test in this brief proves is needed; report
any such change as a departure, with the test.

```diff
diff --git a/reddoor-cms/packages/core/src/db/dialect.ts b/reddoor-cms/packages/core/src/db/dialect.ts
index e757271..fd727fe 100644
--- a/reddoor-cms/packages/core/src/db/dialect.ts
+++ b/reddoor-cms/packages/core/src/db/dialect.ts
@@ -19,9 +19,10 @@ import {
 // @libsql/client 0.8 and ships a second native build beside the current 0.18.
 //
 // One connection per Db: open.ts sets `concurrency: 1`, so every query runs on
-// the client's one SQLite connection. A second call on the same Db waits for an
-// open transaction (92 ms behind a 100 ms transaction, measured); it does not
-// run beside it.
+// the client's one SQLite connection. A second Kysely call on the same Db waits
+// for an open Kysely transaction (92 ms behind a 100 ms transaction, measured);
+// it does not run beside it. A raw db.client call made while a transaction is
+// open on a file: Db does not wait: the client refuses it (TRANSACTION_ACTIVE).
 //
 // Foreign keys: we set no pragma. A local file: connection enforces them by the
 // client's default, and reconnect() keeps that. The remote server's default is
@@ -33,8 +34,11 @@ import {
 // A busy error is retried here instead, asynchronously.
 //
 // After one SQLITE_BUSY the connection is poisoned: later writes on it report
-// success and are lost. reconnect() heals it, so every busy error is followed by
-// healAfterBusy() before the retry or the final throw.
+// success and are lost. reconnect() heals it, so a busy error from a statement
+// run outside a transaction, or from beginning one, is followed by
+// healAfterBusy() before the retry or the final throw; migrate.ts does the same
+// for its claim and its release. A busy error inside an open transaction is
+// neither retried nor healed here: the transaction ends and the caller sees it.
 //
 // reconnect() closes anything open on db.client. A caller that uses
 // db.client.transaction() directly must not run Kysely queries on the same Db
@@ -144,9 +148,9 @@ class LibsqlDriver implements Driver {
     const conn = connection as LibsqlConnection;
     const transaction = conn.transaction;
     conn.transaction = undefined;
-    if (transaction === undefined || transaction.closed) return;
+    if (transaction === undefined) return;
     try {
-      await transaction.rollback();
+      if (!transaction.closed) await transaction.rollback();
     } catch {
       // A rollback error must not replace the error that caused the rollback.
     }
diff --git a/reddoor-cms/packages/core/src/db/migrate.ts b/reddoor-cms/packages/core/src/db/migrate.ts
index 9152a2e..5487485 100644
--- a/reddoor-cms/packages/core/src/db/migrate.ts
+++ b/reddoor-cms/packages/core/src/db/migrate.ts
@@ -100,6 +100,9 @@ async function tryClaim(
     });
     return result.rowsAffected > 0;
   } catch (error) {
+    // This Db's one connection is inside a transaction (another migrate() on
+    // this Db, or the app's own): not granted, ask again at the next poll.
+    if ((error as { code?: unknown }).code === "TRANSACTION_ACTIVE") return false;
     if (!isBusy(error)) throw error;
     await healAfterBusy(db.client);
     return false;
@@ -112,7 +115,9 @@ async function releaseClaim(db: Db, holder: string): Promise<void> {
       sql: "DELETE FROM cms_migration_claim WHERE holder = ?",
       args: [holder],
     });
-  } catch {
+  } catch (error) {
+    // Without the heal, this handle's later writes report success and are lost.
+    if (isBusy(error)) await healAfterBusy(db.client);
     // The claim expires on its own. A failed release must not change the outcome.
   }
 }
@@ -138,11 +143,12 @@ async function acquire(
   now: () => Date,
   claimMs: number,
   deadline: number,
+  started: number,
 ): Promise<boolean> {
   for (;;) {
     if (await tryClaim(db, holder, now, claimMs)) return true;
     if (await allApplied(db, ids)) return false;
-    if (now().getTime() >= deadline) {
+    if (now().getTime() >= deadline || performance.now() - started >= claimMs) {
       if (await tryClaim(db, holder, now, claimMs)) return true;
       throw new MigrationClaimError(claimMs);
     }
@@ -205,13 +211,15 @@ export async function migrate(
   await ensureBookkeeping(db);

   // One deadline for the whole run, shared by every wait, including a wait
-  // after a lost claim.
+  // after a lost claim. It ends on the injected clock or on real elapsed time,
+  // whichever comes first, so a stopped or backwards clock cannot wait forever.
   const deadline = now().getTime() + claimMs;
+  const started = performance.now();
   const appliedHere: string[] = [];
   let next = 0;
   try {
     for (;;) {
-      if (!(await acquire(db, holder, ids, now, claimMs, deadline))) break;
+      if (!(await acquire(db, holder, ids, now, claimMs, deadline, started))) break;
       try {
         while (next < migrations.length) {
           const migration = migrations[next];
diff --git a/reddoor-cms/packages/core/src/db/open.ts b/reddoor-cms/packages/core/src/db/open.ts
index 5972b4f..ccc6145 100644
--- a/reddoor-cms/packages/core/src/db/open.ts
+++ b/reddoor-cms/packages/core/src/db/open.ts
@@ -22,48 +22,80 @@ export interface OpenDbOptions {

 const IN_MEMORY =
   "In-memory databases are not supported: two connections to one in-memory database do not share data. Use a file: URL.";
-const TOKEN_IN_URL = "Pass the token as authToken, not in the URL.";
-const LOCAL_SERVER_PREFIXES = ["http://127.0.0.1:", "http://localhost:", "http://[::1]:"];
+const BAD_FILE =
+  "Unsupported file: database URL. Use file: followed by a plain path to the database file, with no host, query or fragment.";
+const BAD_URL =
+  "Unsupported database URL. Use file:<path>, libsql://<host>, or http:// on 127.0.0.1, localhost or [::1] for a local server. Pass the token as authToken, not in the URL; the only query allowed is tls=1, or tls=0 on a local host.";
+const NOT_A_STRING = "The database URL must be a string.";
+const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

-// The scheme is the text before the first ':' (at most 16 characters). The
-// message never includes the rest of the URL, which may hold a token.
-function refuseScheme(url: unknown): never {
-  const text = typeof url === "string" ? url : typeof url;
-  const colon = text.indexOf(":");
-  const scheme = (colon === -1 ? text : text.slice(0, colon)).slice(0, 16);
-  throw new Error(
-    `Unsupported database URL scheme ${JSON.stringify(scheme)}: use file: or libsql:`,
-  );
+// Every refusal is one of the fixed messages above. None echoes any part of
+// the URL, which may hold a token.
+function hasControl(text: string): boolean {
+  for (const character of text) {
+    const code = character.codePointAt(0) ?? 0;
+    if (code <= 0x1f || code === 0x7f) return true;
+  }
+  return false;
 }

-function checkUrl(url: string): void {
-  const accepted =
-    url.startsWith("file:") ||
-    url.startsWith("libsql:") ||
-    LOCAL_SERVER_PREFIXES.some((prefix) => url.startsWith(prefix));
-  if (!accepted) refuseScheme(url);
-
-  if (url.startsWith("file:")) {
-    let decoded: string;
-    try {
-      decoded = decodeURIComponent(url);
-    } catch {
-      throw new Error(IN_MEMORY);
-    }
-    const rest = decoded.slice("file:".length);
-    const queryAt = rest.indexOf("?");
-    const path = queryAt === -1 ? rest : rest.slice(0, queryAt);
-    const query = queryAt === -1 ? "" : rest.slice(queryAt + 1);
-    if (path === "" || path.includes(":memory:") || query.includes("mode=memory")) {
-      throw new Error(IN_MEMORY);
-    }
-    return;
+// Returns the path the client is given, as file:<path>.
+function checkFileUrl(url: string): string {
+  let rest = url.slice("file:".length);
+  if (rest.startsWith("//")) {
+    const slash = rest.indexOf("/", 2);
+    const authority = slash === -1 ? rest.slice(2) : rest.slice(2, slash);
+    if (authority !== "" && authority !== "localhost") throw new Error(BAD_FILE);
+    rest = slash === -1 ? "" : rest.slice(slash);
+    if (rest.startsWith("//")) throw new Error(BAD_FILE);
   }
+  let decoded: string;
+  try {
+    decoded = decodeURIComponent(rest);
+  } catch {
+    throw new Error(BAD_FILE);
+  }
+  if (decoded.trim() === "" || /:memory:/i.test(decoded) || /mode=memory/i.test(decoded)) {
+    throw new Error(IN_MEMORY);
+  }
+  if (/[?#]/.test(rest) || hasControl(decoded) || /^file:/i.test(decoded)) {
+    throw new Error(BAD_FILE);
+  }
+  return `file:${rest}`;
+}

-  const queryAt = url.indexOf("?");
-  if (queryAt !== -1 && /authtoken/i.test(url.slice(queryAt + 1))) {
-    throw new Error(TOKEN_IN_URL);
+// Returns the URL the client is given, rebuilt from the parsed parts, so the
+// client never parses text this function did not.
+function checkServerUrl(url: string): string {
+  if (!url.startsWith("libsql://") && !url.startsWith("http://")) throw new Error(BAD_URL);
+  if (url.includes("@") || url.includes("\\")) throw new Error(BAD_URL);
+  let parsed: URL;
+  try {
+    parsed = new URL(url);
+  } catch {
+    throw new Error(BAD_URL);
   }
+  const loopback = LOOPBACK_HOSTS.has(parsed.hostname);
+  const ok =
+    parsed.hostname !== "" &&
+    !url.includes("#") &&
+    (parsed.pathname === "" || parsed.pathname === "/") &&
+    (parsed.search === "" ||
+      parsed.search === "?tls=1" ||
+      (parsed.search === "?tls=0" && loopback)) &&
+    (parsed.protocol === "libsql:" || loopback);
+  if (!ok) throw new Error(BAD_URL);
+  return `${parsed.protocol}//${parsed.host}${parsed.search}`;
+}
+
+/**
+ * Checks a database URL and returns the one the client is given. Exported for
+ * the tests; openDb is the only caller.
+ */
+export function canonicalDbUrl(url: unknown): string {
+  if (typeof url !== "string") throw new TypeError(NOT_A_STRING);
+  if (url === ":memory:") throw new Error(IN_MEMORY);
+  return url.startsWith("file:") ? checkFileUrl(url) : checkServerUrl(url);
 }

 // Whitespace, or a control character (U+0000 to U+001F, U+007F). The value
@@ -76,7 +108,8 @@ function hasWhitespaceOrControl(text: string): boolean {
   return false;
 }

-function checkToken(token: string): string {
+function checkToken(token: unknown): string {
+  if (typeof token !== "string") throw new TypeError("authToken must be a string.");
   const trimmed = token.trim();
   if (trimmed === "" || hasWhitespaceOrControl(trimmed)) {
     throw new Error("authToken contains whitespace or control characters.");
@@ -85,8 +118,7 @@ function checkToken(token: string): string {
 }

 export function openDb(options: OpenDbOptions): Db {
-  const { url } = options;
-  checkUrl(url);
+  const url = canonicalDbUrl(options.url);
   const authToken = options.authToken === undefined ? undefined : checkToken(options.authToken);

   // concurrency: 1 keeps every query on one SQLite connection (see dialect.ts).
```

What it does, by finding:

1. C1, T1: `releaseClaim` heals after a busy `DELETE`.
2. C2: `rollbackTransaction` always calls `close()`; it skips only the
   `rollback()` on a transaction that is already closed.
3. C3, S6, T3: the wait also ends when real elapsed time
   (`performance.now()`) passes `claimMs`.
4. C4, S5, T2: `tryClaim` treats the client's `TRANSACTION_ACTIVE` as "not
   granted".
5. C5, T10: the two false header sentences in `dialect.ts` are corrected.
6. S1 to S4, S10, T4, T5: `canonicalDbUrl` and the `typeof` check on
   `authToken`.

## Tests to add or change

Do not weaken or skip an existing assertion. The only existing assertions you
may change are the ones this fix changes the behaviour of; list each under
"Test changes" in your report. Those are: the tests that expect
`Unsupported database URL scheme "…"` (now `BAD_URL`, or `BAD_FILE` for a
`file:` URL), and the tests that expect the old `Pass the token as authToken,
not in the URL.` as the whole message (it is now a sentence inside `BAD_URL`).
Write the four messages in the test file as literals, copied from `open.ts`;
do not import them.

### `open.test.ts`

A. **A table over `canonicalDbUrl`, one row per URL, asserting the exact
message** (`toThrow` with the full literal, and the error's class), and
that `String(error)`, `error.message` and `error.stack` do not contain the
input's distinguishing text (`SECRET` where the row has one):

- `IN_MEMORY` (an `Error`): `":memory:"`, `"file::memory:"`,
  `"file:?mode=memory"`, `"file:x1?MODE=memory"`, `"file:%3amemory%3a"`,
  `"file:"`, `"file:   "`, `"file:\t"`, `"file:%20"`, `"file://"`,
  `"file://localhost"`, `"file::MEMORY:"`.
- `BAD_FILE` (an `Error`): `"file:file:%253amemory%253a"`,
  `"file:file:x2%3fmode=%256demory"`, `"file://LOCALHOST"`, `"file://?"`,
  `"file://localhost?"`, `"file://localhost?tls=1"`, `"file:?tls=0"`,
  `"file:#"`, `"file:file:"`, `"file:FILE:x"`,
  `"file:file:%3fcache=shared"`, `"file:?authToken=a"`,
  `"file:file:/x5%3fvfs=memdb"`, `"file:x6.db?mode=ro"`, `"file:x7?"`,
  `"file:x3%00.db"`, `"file:x%1f.db"`, `"file:x%7f.db"`, `"file:////x"`,
  `"file://localhost//x.db"`, `"file://SECRET@h/x"`,
  `"file://u:SECRET@/x"`, `"file://SECRET/x"`,
  `"file:x.db?authToken=SECRET"`, `"file:x.db?tls=SECRET"`,
  `"file:x.db?SECRET"`, `"file:x.db#SECRET"`, `"file:%zzSECRET"`,
  `"file:x?mode=SECRET"`.
- `BAD_URL` (an `Error`): every URL under "--http accept only" in
  `security-urls.ts.txt` that is not in the accepted list below; every
  loopback query in `security-leaks.ts.txt` (the `L + q` list, with
  `L = "http://127.0.0.1:1"`); the four userinfo and bad-port URLs after
  it; every non-`file:` URL in its "--open only" list except the long
  `"libsql://" + "SECRET".repeat(170000)` (accepted: a long host name is
  not a secret); the URLs in `security-ui.ts.txt`; and `"FILE:x.db"`,
  `"HTTP://127.0.0.1:80"`, `"LIBSQL://db.example"`, `"libsql:db.example"`,
  `"libsql://"`, `"libsql://db.example?tls=0"`,
  `"libsql://db.example/path"`, `"http://localhost:8080#"`,
  `"http://localhost:8080/x"`, `"https://db.example"`, `"x"`, `""`.
- `The database URL must be a string.` (a `TypeError`): `5`, `null`,
  `undefined`, `{ toString: () => "SECRET" }`, `["file:SECRET"]`,
  `new URL("https://u:SECRET@h/")`.

B. **A table of accepted URLs and what `canonicalDbUrl` returns:**

| Input                           | Returns                         |
| ------------------------------- | ------------------------------- |
| `file:./x4.db`                  | `file:./x4.db`                  |
| `file:c%20d.db`                 | `file:c%20d.db`                 |
| `file:%253amemory%253a`         | `file:%253amemory%253a`         |
| `file:/abs/x.db`                | `file:/abs/x.db`                |
| `file:///abs/x.db`              | `file:/abs/x.db`                |
| `file://localhost/abs/x.db`     | `file:/abs/x.db`                |
| `file:/nonexist/SECRET`         | `file:/nonexist/SECRET`         |
| `http://127.0.0.1:80`           | `http://127.0.0.1`              |
| `http://127.0.0.1:8080`         | `http://127.0.0.1:8080`         |
| `http://LOCALHOST:8080`         | `http://localhost:8080`         |
| `http://127.1:8080`             | `http://127.0.0.1:8080`         |
| `http://0x7f.1:8080`            | `http://127.0.0.1:8080`         |
| `http://[::1]:8080`             | `http://[::1]:8080`             |
| `http://localhost:8080/`        | `http://localhost:8080`         |
| `http://localhost:8080?`        | `http://localhost:8080`         |
| `http://localhost:8080?tls=0`   | `http://localhost:8080?tls=0`   |
| `http://localhost:8080?tls=1`   | `http://localhost:8080?tls=1`   |
| `libsql://db.example`           | `libsql://db.example`           |
| `libsql://db.example:443/`      | `libsql://db.example:443`       |
| `libsql://db.example?tls=1`     | `libsql://db.example?tls=1`     |
| `libsql://127.0.0.1:8080?tls=0` | `libsql://127.0.0.1:8080?tls=0` |
| `libsql://localhost:8080?tls=0` | `libsql://localhost:8080?tls=0` |
| `libsql://[::1]:8080?tls=0`     | `libsql://[::1]:8080?tls=0`     |

If a row's "Returns" is wrong for the patch as given, stop and report the
row; do not change the code or the row.

C. **Through `openDb`:** one refused row from each of the four messages throws
the same message from `openDb({ url })`; `openDb` with
`file://localhost<absolute temp path>` creates the file at that path and a
second handle opened with `file:<the same path>` reads the row the first
wrote; `authToken` of `5`, `null`, `{ a: "SECRET" }`, `["SECRET"]`,
`{ trim: () => "SECRET" }`, `Buffer.from("SECRET")` and `true` each throw a
`TypeError` with exactly `authToken must be a string.` (and `undefined`
still opens).

D. **The tests lens's tests**, from `tests-extra.test.ts.txt` (its index is
the table at the top of `tests-extra-tests.md.txt`): bring in every X test
except X9, X10, X11 and X12, which tables A and B replace. Where one
asserts a message this fix changed, update it to the new literal and list
it under "Test changes". From `tests-defects.test.ts.txt` bring in Y1 to
Y6, with Y3 to Y6 asserting the new fixed messages.

E. **The correctness lens's four tests**, from
`correctness-proposed.test.ts.txt`, into `migrate.test.ts` (the
`INSERT OR ROLLBACK` one may go in `open.test.ts`). Add a fifth beside "a
frozen now()": a clock running backwards
(`now` returns one millisecond earlier on each call, starting at
`new Date(10_000)`) with a live claim and `claimMs: 300` ends in
`MigrationClaimError` inside 3 s.

F. **A migrate waiting while the app uses the same `Db`** (from
`correctness-same-db.mjs.txt`, second case): a claim row held by `'dead'`
that expires in 1 s; a loop running 30 ms Kysely transactions on the same
`Db`; `migrate(db, [one], { claimMs: 3000 })` resolves with
`applied: ["1"]`.

G. **T9:** the test near `migrate.test.ts:517` ("a failed release does not
change the outcome") tests nothing, because the claim table has been
recreated by then. Replace its mechanism: wrap `db.client.execute` so a
statement starting with `DELETE FROM cms_migration_claim` rejects with
`new Error("release failed")`, and assert `migrate` still resolves with its
result, and that a failing `up` still rejects with its own error.

### `remote.test.ts` (S7, S8, S9)

H. `spawn` gets `{ env: { PATH: process.env.PATH ?? "" } }`. The child is
killed when the test process exits: register `process.once("exit", …)`
that kills it, and remove the listener when `withSqld` finishes. A wrong
binary fails fast: listen for the child's `error` event and reject at once
with `sqld could not be started` (no 15 s wait). Add one test that runs
whether or not `sqld` is installed: `withSqld` given a binary path that
does not exist rejects inside 2 s. If `withSqld` reads the binary from a
module constant, give it an optional second parameter for the path.

## Mutations to run before reporting

Run each against the finished tests; record red or not in a table. A mutation
no test turns red is a gap: add a test, or say why it is equivalent.

| #   | Mutation                                                                                                                            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- |
| G1  | `releaseClaim`: remove the heal                                                                                                     |
| G2  | `tryClaim`: remove the `TRANSACTION_ACTIVE` line                                                                                    |
| G3  | `acquire`: remove `\|\| performance.now() - started >= claimMs`                                                                     |
| G4  | `acquire`: `performance.now() - started >= claimMs * 2`                                                                             |
| G5  | `rollbackTransaction`: restore `\|\| transaction.closed` in the early return                                                        |
| G6  | `rollbackTransaction`: call `rollback()` even when closed (remove the `if (!transaction.closed)`); say if equivalent                |
| G7  | `canonicalDbUrl`: remove the `typeof url` check                                                                                     |
| G8  | `canonicalDbUrl`: remove the `":memory:"` line                                                                                      |
| G9  | `checkFileUrl`: accept any authority (remove the `localhost` check)                                                                 |
| G10 | `checkFileUrl`: remove `if (rest.startsWith("//")) throw`                                                                           |
| G11 | `checkFileUrl`: remove each of the three `IN_MEMORY` conditions in turn (three mutants), and drop each `i` flag (two)               |
| G12 | `checkFileUrl`: remove each of the three `BAD_FILE` conditions in turn (three mutants)                                              |
| G13 | `checkFileUrl`: test `rest` instead of `decoded` for control characters                                                             |
| G14 | `checkFileUrl`: return `url` instead of `` `file:${rest}` ``                                                                        |
| G15 | `hasControl`: `< 0x1f`; and drop `\|\| code === 0x7f`                                                                               |
| G16 | `checkServerUrl`: remove the prefix check; and accept `https://`                                                                    |
| G17 | `checkServerUrl`: remove the `@` test; remove the backslash test (two mutants; say if either is equivalent, with the URL you tried) |
| G18 | `checkServerUrl`: remove each of the five `ok` conditions in turn (five mutants)                                                    |
| G19 | `checkServerUrl`: allow `?tls=0` without `loopback`                                                                                 |
| G20 | `checkServerUrl`: `loopback` by `startsWith("127.")`; and add `"0.0.0.0"` to the set                                                |
| G21 | `checkServerUrl`: return `url` instead of the rebuilt URL                                                                           |
| G22 | `openDb`: pass `options.url` to `createClient` instead of the returned URL                                                          |
| G23 | `checkToken`: remove the `typeof` check                                                                                             |
| G24 | `remote.test.ts`: remove the `error` listener (the bad-binary test must go red or time out)                                         |

## Not in this fix

- A timeout on remote requests (C6): accepted for now, recorded in the PR.
- T11 (trimming `isBusy`'s guards and one duplicate test) and the dead
  "does not clear before commit" rule: left as they are.
- No new dependency, no change outside `packages/core/src/db/` and
  `docs/tasks/`.

## Done when

- `pnpm verify` passes in `reddoor-cms/`.
- With `SQLD_BIN` set (the lead gives the path), the remote tests run and
  pass, including the bad-binary one.
- The mutation table is filled in, with every row red or explained.
- `docs/tasks/02-db-review-2/` is deleted in the same commit.
- One commit, not pushed, with the message and trailer lines the lead gives.

## Report (under 300 words)

Test counts before and after; the mutation table; "Test changes" (each
existing assertion changed, and why); departures from this brief, each with
its reason; anything you could not do.
