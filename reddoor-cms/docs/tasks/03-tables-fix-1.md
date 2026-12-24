# Task 03, fix 1: what review round 1 found

Round 1 of reddoorla/reddoor-starter#270 (three lenses, head `7e4cdd9`, Node
24.24.0) was dirty on all three. The record is in reddoorla/reddoor-workspace
`plans/2026-12-23-reddoor-cms/pr-reviews/270-rounds.md`; the reviewers' scripts
are in `docs/tasks/03-tables-review-1/` as `.txt`.

The source change is already written and measured by the lead, and is already
applied, uncommitted, to `packages/core/src/db/0002-tables.ts` in your
worktree. Your work is to leave it exactly as it is, change and add the tests,
and run the mutations. Because `0002_tables` has shipped nowhere, the fix edits
it in place; there is no `0003`.

## The source change

This is the whole diff of `0002-tables.ts` (do not apply it again; check with
`git diff packages/core/src/db/0002-tables.ts` that your worktree shows exactly
this):

```diff
diff --git a/reddoor-cms/packages/core/src/db/0002-tables.ts b/reddoor-cms/packages/core/src/db/0002-tables.ts
index 59a68c2..35c6197 100644
--- a/reddoor-cms/packages/core/src/db/0002-tables.ts
+++ b/reddoor-cms/packages/core/src/db/0002-tables.ts
@@ -21,12 +21,12 @@ const statements: readonly string[] = [
 )`,

   `CREATE TABLE revisions (
-  id INTEGER PRIMARY KEY AUTOINCREMENT,
+  id INTEGER PRIMARY KEY AUTOINCREMENT CHECK (id > 0),
   document_id TEXT NOT NULL REFERENCES documents (id),
   data TEXT NOT NULL CHECK (json_valid(data)),
   meta TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(meta)),
   uid TEXT,
-  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
+  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags) AND json_type(tags) = 'array'),
   reason TEXT NOT NULL CHECK (reason IN ('import', 'edit', 'review', 'approve', 'schedule', 'publish', 'unpublish', 'restore', 'conflict')),
   release_id TEXT REFERENCES releases (id),
   author TEXT NOT NULL,
@@ -91,13 +91,13 @@ const statements: readonly string[] = [
   alt TEXT,
   decorative INTEGER NOT NULL DEFAULT 0 CHECK (decorative IN (0, 1)),
   credit TEXT,
-  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
+  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags) AND json_type(tags) = 'array'),
   store_key TEXT NOT NULL,
   replaced_by TEXT REFERENCES assets (id),
   created_by TEXT NOT NULL,
   created_at TEXT NOT NULL,
   hidden_at TEXT
-)`,
+) WITHOUT ROWID`,

   `CREATE TABLE asset_variants (
   asset_id TEXT NOT NULL REFERENCES assets (id),
@@ -172,7 +172,7 @@ const statements: readonly string[] = [
   hash TEXT NOT NULL PRIMARY KEY,
   used_at TEXT NOT NULL,
   user_id TEXT
-)`,
+) WITHOUT ROWID`,

   `CREATE TABLE limits (
   key TEXT NOT NULL PRIMARY KEY,
@@ -188,7 +188,7 @@ const statements: readonly string[] = [
   object TEXT,
   detail TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail)),
   result TEXT NOT NULL
-)`,
+) WITHOUT ROWID`,

   `CREATE UNIQUE INDEX documents_address ON documents (type, uid, lang) WHERE uid IS NOT NULL`,
   `CREATE INDEX documents_by_type ON documents (type, lang)`,
@@ -225,11 +225,27 @@ WHEN EXISTS (SELECT 1 FROM audit WHERE id = NEW.id)
 BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
   `CREATE TRIGGER assets_no_delete BEFORE DELETE ON assets
 BEGIN SELECT RAISE(ABORT, 'assets are never removed'); END`,
+  `CREATE TRIGGER assets_id_stays BEFORE UPDATE OF id ON assets
+WHEN NEW.id IS NOT OLD.id
+BEGIN SELECT RAISE(ABORT, 'assets are never removed'); END`,
+  `CREATE TRIGGER setup_codes_no_update BEFORE UPDATE ON setup_codes
+BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
+  `CREATE TRIGGER setup_codes_no_delete BEFORE DELETE ON setup_codes
+BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
+  `CREATE TRIGGER setup_codes_no_replace BEFORE INSERT ON setup_codes
+WHEN EXISTS (SELECT 1 FROM setup_codes WHERE hash = NEW.hash)
+BEGIN SELECT RAISE(ABORT, 'append-only'); END`,
   `CREATE TRIGGER releases_standing_stays BEFORE UPDATE ON releases
 WHEN OLD.standing = 1 AND NEW.standing = 0
 BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END`,
   `CREATE TRIGGER releases_standing_no_delete BEFORE DELETE ON releases
 WHEN OLD.standing = 1
+BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END`,
+  `CREATE TRIGGER releases_standing_after_insert AFTER INSERT ON releases
+WHEN (SELECT count(*) FROM releases WHERE standing = 1 AND id = 'next-publish') <> 1
+BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END`,
+  `CREATE TRIGGER releases_standing_after_update AFTER UPDATE ON releases
+WHEN (SELECT count(*) FROM releases WHERE standing = 1 AND id = 'next-publish') <> 1
 BEGIN SELECT RAISE(ABORT, 'the standing release stays'); END`,

   `INSERT INTO releases (id, name, standing, status, created_at, created_by) VALUES ('next-publish', 'Next publish', 1, 'open', '1970-01-01T00:00:00.000Z', 'system:migration')`,
```

What it does, and what was measured **[M]** on a `file:` database and on a local
`sqld` 0.24.32 with `docs/tasks/03-tables-fix-1-probe.ts.txt` (71 statements,
each in a transaction that is rolled back; 0 mismatches on both):

1. **The standing release** (finding 1). Two AFTER triggers on `releases`
   abort any insert or update that leaves anything but exactly one row with
   `standing = 1 AND id = 'next-publish'`. Refused: `REPLACE INTO releases`
   under the standing row's id or its rowid, `UPDATE OR REPLACE` setting
   `standing`, `id` or `rowid`, a rename of the standing row, and an upsert that
   clears it. Still accepted: a second ordinary release, a rename of an ordinary
   release, a status change, deleting an ordinary release, a `REPLACE` that
   writes the standing row again whole, and test 17's `UNIQUE` message for a
   second standing row.
2. **`audit`, `assets` and `setup_codes` are `WITHOUT ROWID`** (findings 2 and
   3). Round 1's lost rows all went through the hidden `rowid`: `REPLACE INTO
audit(rowid, id, …) VALUES (1, 'x', …)` deleted the row at rowid 1 without
   running a delete trigger. With no rowid there is no such statement: it fails
   `table audit has no column named rowid`.
3. **`assets_id_stays`** refuses a change of `assets.id` (finding 3:
   `UPDATE OR REPLACE assets SET id = 'a2' WHERE id = 'a1'` deleted `a2`).
4. **`setup_codes` is append-only** (finding 9): no update, no delete, no
   replace, with the message `append-only`.
5. **`revisions.id > 0`** (finding 5): an explicit `-1` made every later insert
   fail.
6. **Tags are arrays** (finding 7): `json_type(tags) = 'array'` on
   `revisions.tags` and `assets.tags`.

## Decisions taken in this fix

1. **`WITHOUT ROWID` on three tables, against the brief's rule "No `WITHOUT
ROWID`".** The ruling first named a `rowid = NEW.rowid` clause in the
   no-replace trigger. Removing the rowid removes the mechanism instead, needs
   no trigger of its own, and leaves nothing to get wrong about what
   `NEW.rowid` holds before an insert that names none **[I]**. The rule stands
   for the other twelve tables.
2. **A second insert of a used setup code is refused with `append-only`**, not
   with `UNIQUE constraint failed`. The trigger runs before the key check
   **[M]**. The setup task must store a code with
   `INSERT … SELECT … WHERE NOT EXISTS (…)`, which is accepted and stores
   nothing when the code is there **[M]**; `INSERT OR IGNORE` is refused
   **[M]**. The same holds for `audit`.
3. **Replacing an asset's row under its own id is still allowed**, as the brief
   says: it is an update.
4. **Not fixed here, recorded:** finding 6 (a revision of another document in
   `published_revision` or `base_revision`) goes to the publish task, which is
   the code that writes those columns. `data` accepting `null`, `5` or a blob
   goes to the task that writes documents. An explicit `revisions.id` of
   2^63-1 still makes the next insert fail `SQLITE_FULL`; no caller names an
   id.

## Existing tests that must change (say each under "Test changes" in your report)

- **Test 6** reads the new row back with `WHERE rowid = ?`. Three tables have
  no rowid now. Read the row back by its primary key columns instead, for every
  table (one way: build the `WHERE` from the row's own key values).
- **Test 8** accepts `'{"a":[1]}'` in every JSON column. For the two `tags`
  columns the accepted value becomes `'["a",[1]]'`, and `'{"a":1}'`, `'7'` and
  `'"a"'` are refused with `CHECK constraint failed`. The other six columns
  keep `'{"a":[1]}'`.
- **Test 11** expects `UNIQUE constraint failed: setup_codes.hash`. Take
  `setup_codes` out of its list and assert `append-only` for that duplicate in
  test 14's group.
- **Tests 14 and 16** read rows back after the transaction is rolled back, so
  those checks cannot fail (finding 8). Read inside the transaction, before the
  rollback, or run the statement outside a transaction on a fresh database.
- **Test 5** gains a row: a `revisions` insert with `id` null gets the next
  number.

Weaken nothing else. No `skip`, `todo` or `only`.

## Tests to add to `tables.test.ts`

1. **Fold in every row of `docs/tasks/03-tables-review-1/tests-extra.test.ts.txt`**
   (E1 to E5), typed, in `tables.test.ts` or beside it as
   `tables-extra.test.ts`. E1 compares the stored SQL statement by statement:
   it now expects 15 tables and 15 triggers (the 9 old ones and
   `assets_id_stays`, `setup_codes_no_update`, `setup_codes_no_delete`,
   `setup_codes_no_replace`, `releases_standing_after_insert`,
   `releases_standing_after_update`). E3 (an update of every column is refused)
   gains `setup_codes`.
2. **One test per group of the probe.** `docs/tasks/03-tables-fix-1-probe.ts.txt`
   holds 71 statements, each marked `R` (must be refused) or `A` (must be
   accepted), with its seed rows. Turn every one into a test row in a table
   named "19a. conflict clauses" or similar: seed, run the statement in a
   transaction, assert refused (with the message the probe prints: run it with
   `cp docs/tasks/03-tables-fix-1-probe.ts.txt docs/tasks/p.ts && node docs/tasks/p.ts`
   and delete `p.ts` after) or accepted, and after every accepted statement
   assert, inside the transaction: exactly one row with
   `standing = 1 AND id = 'next-publish'`; audit rows `au1` and `au2`, assets
   `a1` and `a2`, setup codes `h1` and `h2` all still there. Assert the exact
   message for each refusal (`the standing release stays`, `append-only`,
   `assets are never removed`, `CHECK constraint failed: id > 0`,
   `has no column named rowid`, `no such column: rowid`, and so on).
3. **After the probe's statements, committed:** two plain audit inserts, one
   revision insert and two asset inserts all succeed (nothing is left that
   refuses ordinary inserts).

## Mutations to run before reporting

Keep a clean copy of `0002-tables.ts` outside the tree and restore by copying
it back (never `git stash`, never `git checkout --` over uncommitted work).
Apply each by hand, run the database tests, record red or green with the test
that went red. A green needs a new row.

| #   | Mutation                                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------- |
| F1  | Remove each of the 6 new triggers, one at a time                                                            |
| F2  | Remove `WITHOUT ROWID` from `audit`, then `assets`, then `setup_codes`                                      |
| F3  | `releases_standing_after_insert`: `AFTER` to `BEFORE`; then the same for `after_update`                     |
| F4  | In each of the two after triggers: `<> 1` to `= 0`; then, apart, `<> 1` to `> 1`                            |
| F5  | In each of the two after triggers: remove `AND id = 'next-publish'`                                         |
| F6  | In each of the two after triggers: remove `standing = 1 AND`                                                |
| F7  | `assets_id_stays`: `UPDATE OF id` to `UPDATE OF filename`; then, apart, `IS NOT` to `IS`; then its message  |
| F8  | `setup_codes_no_update`: `BEFORE UPDATE ON` to `BEFORE UPDATE OF hash ON`                                   |
| F9  | `setup_codes_no_replace`: remove the `WHEN`'s `WHERE hash = NEW.hash`; then, apart, remove the whole `WHEN` |
| F10 | Each of the 4 new `RAISE(ABORT` to `RAISE(FAIL`, `RAISE(IGNORE` in turn                                     |
| F11 | `CHECK (id > 0)`: remove; then, apart, `>= 0`; then `> 1`                                                   |
| F12 | Each `json_type(tags) = 'array'`: remove; then `= 'object'`; then `<> 'null'`                               |

Then run the round 1 tests reviewer's own mutants again:
`docs/tasks/03-tables-review-1/tests-gen.mjs.txt` makes them and
`tests-run.mjs.txt` runs them (adapt the paths; a target string the patch
rewrote is reported as "target gone", not replaced). Round 1 had 1,533 mutants
and 332 survivors. Report killed, survived, gone. Every survivor on a trigger,
a CHECK, a `json_valid`, a `RAISE` or a `REFERENCES` needs a row that kills it;
for the rest (the 240 type mutants in `schema.ts` that E2 is meant to catch,
`IF NOT EXISTS`, `STRICT`, `NOCASE`, an extra `UNIQUE`) say how many E1 and E2
now kill and list what is left with a one-clause reason.

## Also in this commit

- `git rm -r docs/tasks/03-tables-review-1` (after you have folded in what you
  need from it).
- Keep `docs/tasks/03-tables-fix-1-probe.ts.txt`.
- `pnpm exec prettier --write` on every file you touched, this one included.

## Done when

- `SQLD_BIN=<path> pnpm verify` passes on Node 24.24.0 with no test skipped.
- Every F row is red, and the round 1 mutants are re-run and accounted for.
- `git diff packages/core/src/db/0002-tables.ts` against the parent shows the
  diff above and nothing else.
- One commit, not pushed.

## Report (under 300 words)

Tests before and after (count); the F table with red or green per row; the
re-run mutants in numbers; "Test changes" (each existing test you changed and
why); anything in this brief that turned out false, said plainly, with what
you did instead.

## Result

Tests in `packages/core/src/db`: 390 before (3 failing: 6, 8, 11), 400 after (all pass, none skipped). The probe file holds 77 statements, not 71: 56 refused, 21 accepted.

### F table (each row red on the final tests)

| Row                                                                                   | Result  | Killed by                                                                                                     |
| ------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------- |
| F1 drop each of the 6 new triggers                                                    | red x6  | 19a, 19c, E3, E6, 14                                                                                          |
| F2 no `WITHOUT ROWID`: audit, assets, setup_codes                                     | red x3  | 19a                                                                                                           |
| F3 after-triggers `AFTER` to `BEFORE` (insert, update)                                | red x2  | E6, 19a, migration                                                                                            |
| F4 `<> 1` to `= 0` (insert, update)                                                   | red x2  | E1 only: equivalent, the count is 0 or 1 under `releases_one_standing`                                        |
| F4 `<> 1` to `> 1` (insert, update)                                                   | red x2  | E6, 19a                                                                                                       |
| F5 remove `AND id = 'next-publish'` (insert, update)                                  | red x2  | 19a, E6                                                                                                       |
| F6 remove `standing = 1 AND` (insert, update)                                         | red x2  | 19a, E6                                                                                                       |
| F7 `assets_id_stays`: `OF filename`, `IS`, message                                    | red x3  | 19a                                                                                                           |
| F8 `setup_codes_no_update OF hash`                                                    | red     | E3, 14, 19a                                                                                                   |
| F9 `setup_codes_no_replace`: no WHERE, no WHEN                                        | red x2  | E3, 19a, 19b, 4, 5, 10, 14, 19c                                                                               |
| F10 the 6 new RAISE(ABORT) to FAIL, and to IGNORE (12 rows)                           | red x12 | IGNORE: 14, 19a, 19c, E3, E6; FAIL: 19a, 19c, E6, E3 (setup_codes update and delete FAIL: E1 only, see below) |
| F11 `id > 0`: removed, `>= 0`, `> 1`                                                  | red x3  | 19a                                                                                                           |
| F12 `json_type(tags) = 'array'`, each of the 2 uses: removed, `'object'`, `<> 'null'` | red x6  | 8, 19a                                                                                                        |

Killed only by E1 (its text pin): F4 `= 0` (equivalent, as above); F10 FAIL on `setup_codes_no_update` and `setup_codes_no_delete` (equivalent: a BEFORE trigger on the first row aborts before any row changes, so FAIL and ABORT agree). F10 FAIL on `assets_id_stays` is not equivalent, corrected in fix 2 (killed by H4). The brief's "4 new RAISE" is 6 (the two `releases_standing_*_after` triggers also raise); all 6 were run.

### Round 1 mutant re-run (1,533 mutants, re-applied to the fixed source)

Each pre-fix mutant's edit was re-applied to the fixed `0002-tables.ts`; 37 found their target rewritten by the fix (the `tags` CHECK lines, the `) WITHOUT ROWID` closings, the statement order) and are "gone". Of the rest:

- killed by a behaviour test: 1,429
- killed only by E1 (the text pin): 66. Of these, 17 are equivalent (7 BEFORE/AFTER timing on ABORT triggers, 4 FAIL on single-row BEFORE triggers, 3 trigger drops or WHEN changes shadowed by the after-update trigger, 3 NOT NULL drops on WITHOUT ROWID primary keys). 48 are left: 28 extra UNIQUE and 17 COLLATE NOCASE (no rule in the brief says these columns must differ or be case-sensitive), 2 STRICT or WITHOUT ROWID on `limits` (corrected in fix 2: the brief's rule "no `STRICT`, no `WITHOUT ROWID`" covers the twelve tables other than audit, assets and setup_codes, `limits` among them; killed by X7), 1 `revisions.data` must be an object (the brief defers the shape of `data`). The stray view is killed by E1's object inventory.
- survived: 1, `INSERT OR IGNORE` on the standing row, equivalent on a fresh database.

Rows added for survivors: test 7 (`zzz` in six CHECK lists), test 8 (`{a:1}` in every JSON column), test 5 (a zero-byte asset), test 16 (a filename update), test 17 (a multi-row update and an upsert refused whole), 19c and 19d (a multi-row insert with a used id stores none of its rows).

### Test changes (existing tests)

- 5: adds a revisions row with a null id (gets 2), and a zero-byte asset.
- 6: reads back by the row's primary key, not `rowid`.
- 7: adds `zzz` to six lists.
- 8: tags accept `'["a",[1]]'` and refuse `'{"a":1}'`, `'7'`, `'"a"'`, plus `{a:1}` in every JSON column.
- 11: `setup_codes` removed (its duplicate is refused with `append-only` in 14).
- 14: refusals run outside a transaction, so the reads after them are real; setup-code refusals added.
- 16: updates are read back inside their transaction; a filename update is accepted.
- 17: adds the multi-row cases above.
