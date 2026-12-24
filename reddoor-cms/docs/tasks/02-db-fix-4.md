# Task 02, fix 4: the database layer after review round 4

Round 4 of reddoorla/reddoor-starter#268 reviewed fix 3 only (`4ada42f`) and
was dirty on all three lenses. The source change below is written and measured
by the lead: apply it exactly, then write the tests and run the mutations.
Work only in `packages/core/src/db/`. The reviewers' scripts are in
`docs/tasks/02-db-review-4/*.txt`, named `<lens>-<file>.txt`; use them as
starting text, and delete that folder in your commit.

## What round 4 found (do not re-decide)

- **A failed release changed `migrate`'s outcome** (correctness 1, security 1;
  caused by fix 3). Kysely's `connection()` rejects once the `Db` is closed,
  before `releaseClaimRaw`'s own catch. With
  `up: async () => { await db.close(); throw new Error("ORIGINAL") }` the
  parent rejected `ORIGINAL`; fix 3 rejected `driver has already been
destroyed`. With a close right after the last commit, `migrate` rejected
  although the migration was committed (17 of 500 on `sqld`; parent 0). The
  release wrapper now drops that rejection. Both reviewers tried it: `ORIGINAL`
  returns, 0 of 500.
- **A secret in a malformed host reached `inspect`** (security 2; in the
  parent too). `libsql://SECRET.1` passed our check, then the client rebuilt it
  as `https://SECRET.1` and Node threw `TypeError: Invalid URL` with
  `input: 'https://SECRET.1'`. The check now also parses the host as an
  `https:` URL. The lead ran 16 such hosts: all refused with nothing leaked;
  10 good URLs still accepted and opened.
- **Test gaps** (tests 1 and 2, major; the shipped code was right on every
  input): removing the lock from only the deadline claim in `acquire` passed
  303 of 303; mutants of the printable-ASCII test that let through `\x7f`,
  `\r`, `\0` or a character above U+00FF survived.
- Minors and a nit, folded in below where cheap: the `TRANSACTION_ACTIVE` line
  has no test since fix 3; scheme-character mutants of the `file:` check
  survive; L1 and L2's "row is there" assertion is vacuous because the busy
  error is faked (only the log order is evidence).
- Recorded, not changed (`decision`, settled 3): an attempt now waits for the
  lock, so back-to-back Kysely transactions on the same `Db` stretch a
  `claimMs: 300` wait (805 ms behind 100 ms transactions).

## The source change

Apply this patch exactly (`git apply` the copy the lead gives you). No other
change to `open.ts`, `migrate.ts` or `dialect.ts`.

```diff
--- a/reddoor-cms/packages/core/src/db/open.ts
+++ b/reddoor-cms/packages/core/src/db/open.ts
@@ -75,6 +75,10 @@
   let parsed: URL;
   try {
     parsed = new URL(url);
+    // The client rebuilds the URL as https:, where a host is parsed more
+    // strictly (libsql://x.1 is fine here and an invalid IPv4 address there),
+    // and Node's error for that carries the whole input.
+    new URL(`https://${parsed.host}`);
   } catch {
     throw new Error(BAD_URL);
   }
--- a/reddoor-cms/packages/core/src/db/migrate.ts
+++ b/reddoor-cms/packages/core/src/db/migrate.ts
@@ -131,8 +131,14 @@
 // The statements stay raw inside, so no 2 s busy retry is added.
 const tryClaim = (db: Db, holder: string, now: () => Date, claimMs: number) =>
   db.kysely.connection().execute(() => tryClaimRaw(db, holder, now, claimMs));
+// connection() itself rejects once the Db is closed, before releaseClaimRaw's
+// own catch is reached. A failed release must not change the outcome, so that
+// rejection is dropped here too; the claim expires on its own.
 const releaseClaim = (db: Db, holder: string) =>
-  db.kysely.connection().execute(() => releaseClaimRaw(db, holder));
+  db.kysely
+    .connection()
+    .execute(() => releaseClaimRaw(db, holder))
+    .catch(() => undefined);

 async function allApplied(db: Db, ids: readonly string[]): Promise<boolean> {
   try {
```

## Tests to add or change

Messages as literals. Do not weaken, skip or remove an existing assertion.

A. **The release cannot change the outcome** (`migrate.test.ts`), on a `file:`
database:

1.  `up: async () => { await db.close(); throw new Error("ORIGINAL"); }`:
    `migrate` rejects with message `ORIGINAL`.
2.  A close right after the last commit: one migration; wrap
    `db.client.execute` (or the transaction object Kysely's dialect uses)
    so that `db.close()` is called once the migration's transaction has
    committed and before the release. If you cannot make this deterministic
    in three tries, leave it out and say so in the report: case 1 is the
    gate, and `correctness-g-close.ts.txt` shows the sweep the reviewer used.
    When written, it asserts `migrate` resolves with `applied: ["1"]`.
3.  With a `Db` already closed before the call, `migrate` rejects (as the
    parent did); assert only that it rejects and that the message does not
    come from the release (it is the same message either way: assert
    `rejects.toThrow()` and nothing else). This row only pins "never hangs".

B. **`BAD_URL` rows** (`open.test.ts`, each also through the existing
`expectRefused` helper so `cause` and `inspect` are checked):
`libsql://SECRET.1`, `libsql://xn--SECRET`, `libsql://SECRET.0x1`,
`libsql://1.2.3.4.SECRET.5`, `libsql://SECRET..1`, `libsql://999.SECRET.1`,
`libsql://[SECRET]`, `libsql://SECRET^x`, `libsql://SECRET|x`,
`libsql://SECRET<x`, `libsql://SECRET\x7f.example`, `http://127.0.0.1:1\r`,
`http://127.0.0.1:1\0`, `libsql://db.exa\u200bmple`, `libsql://db.exa\u00e9mple`.
**Accepted rows** (input returns itself): `libsql://db-1.turso.io`,
`libsql://1.2.3.4`, `libsql://db.example:443`, `libsql://a_b.example`,
`http://[::1]:8080`.
For every accepted row in the server table, old and new, also assert that
`openDb({ url })` does not throw (close the handle after).

C. **The lock on the deadline claim** (`migrate.test.ts`): a variant of L1
where the busy error is thrown on the claim attempt made at the deadline (the
second `tryClaim` in `acquire`'s `if`). One way: another handle holds the
claim (insert a row into `cms_migration_claim` with a far `expires_at` within
the allowed window), call `migrate(db, …, { claimMs: 50 })`, and make the
wrapper reject with the busy error only on the LAST claim statement it sees
before `MigrationClaimError` (count claim statements; with `claimMs: 50` and a
fixed injected clock that jumps past the deadline after the first attempt, the
second claim statement is the deadline one). Assert the log is
`["reconnect", "insert"]`, the insert resolves, and `migrate` rejects with
`MigrationClaimError`.

D. **`TRANSACTION_ACTIVE`** (`migrate.test.ts`): open a raw
`db.client.transaction("write")` on the same `Db`, start `migrate` with
`claimMs: 400`, commit the raw transaction after 150 ms: `migrate` resolves
and applies its migration (it must not reject with `TRANSACTION_ACTIVE`). And:
`db.client.reconnect` is not called during it (the heal is for busy only).

E. **`file:` scheme characters** (`open.test.ts`), `BAD_FILE` rows:
`file:a1:x`, `file:a+b:x`, `file:a.b:x`, `file:a-b:x`, `file:A:x`.
Accepted rows (input returns itself): `file:1a:x.db`, `file:+a:x.db`,
`file:a/b+c:d.db`. Add no row with a leading space; that is not decided here.

F. **L1 and L2:** delete nothing. Add a comment above the "fresh handle reads
the row" assertion saying the log order is the evidence and the row check only
shows the insert was not dropped by the wrapper.

## Mutations to run before reporting

| #   | Mutation                                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| J1  | `releaseClaim`: remove `.catch(() => undefined)`                                                                                                     |
| J2  | `releaseClaim`: move the catch inside, i.e. `execute(() => releaseClaimRaw(db, holder).catch(() => undefined))`                                      |
| J3  | `checkServerUrl`: remove the `new URL(\`https://…\`)` line                                                                                           |
| J4  | `checkServerUrl`: move that line after the `try` block (so it throws Node's own error)                                                               |
| J5  | `acquire`: the deadline `tryClaim` calls `tryClaimRaw` directly                                                                                      |
| J6  | `acquire`: the first `tryClaim` calls `tryClaimRaw` directly                                                                                         |
| J7  | printable-ASCII class to `[\x21-\x7f]`; to `[\x20-\x7e]`; to `[^\x00-\x20]`; to `[\x21-\xff]` with `\x7f` allowed; remove `^` and `$` (five mutants) |
| J8  | `tryClaimRaw`: delete the `TRANSACTION_ACTIVE` line; and: heal on `TRANSACTION_ACTIVE` before returning false                                        |
| J9  | `checkFileUrl` scheme class: drop `0-9`; drop `+`; drop `.`; drop `-`; drop the `i` flag (five mutants)                                              |

Record red or not for each and the test that caught it. A row that is not red
needs a test, or a reason it is equivalent with the input you tried.

## Done when

- `pnpm verify` passes in `reddoor-cms/`, without and with `SQLD_BIN`.
- The db test files pass 5 times in a row with `SQLD_BIN`.
- The mutation table is filled in.
- `docs/tasks/02-db-review-4/` is deleted in the same commit.
- One commit, not pushed, with the message and trailer lines the lead gives.

## Report (under 300 words)

Test counts before and after; the mutation table; "Test changes"; departures,
each with its reason; whether A.2 was written; anything not done.
