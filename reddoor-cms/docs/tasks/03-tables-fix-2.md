# Task 03, fix 2: what review round 2 found (tests only)

Round 2 of reddoorla/reddoor-starter#270 (three lenses, a full round, head
`c9672d8`, Node 24.24.0): the correctness and security lenses found no source
defect; the tests lens was dirty. The record is in reddoorla/reddoor-workspace
`plans/2026-12-23-reddoor-cms/pr-reviews/270-rounds.md`; the reviewers' scripts
are in `docs/tasks/03-tables-review-2/` as `.txt`.

**This fix changes no source.** `packages/core/src/db/0002-tables.ts` and
`schema.ts` must be byte for byte what they are at `c9672d8`.

## What the tests lens found

1. **major.** 26 trigger mutants that lose or alter rows are killed only by E1,
   the test that compares the stored SQL text. Examples: `assets_no_delete`
   given `WHEN OLD.hidden_at IS NULL` (a hidden asset is then deleted);
   `revisions_no_update` given `WHEN OLD.reason <> 'publish'`;
   `releases_standing_no_delete` given `WHEN OLD.name = 'Next publish'` (rename,
   then delete); `assets_id_stays` with `RAISE(FAIL` (a many-row update keeps
   the first row's change). E3 updates with no `WHERE`, so only the first row
   is tried.
2. **major.** 21 CHECK mutants are killed only by E1: a flag accepting 0.5
   (12), a `NOCASE` listed column (3), an extra listed word (6).
3. **minor.** Fix 1's Result section calls `RAISE(FAIL` on `assets_id_stays`
   equivalent; it is not (finding 1). It lists `STRICT` and `WITHOUT ROWID` on
   `limits` as having no rule; the brief's rule "no `STRICT`, no
   `WITHOUT ROWID`" (for the twelve other tables) is the rule.
4. **minor.** Test 19b's name says "after the probe's statements" but it runs
   none.

In numbers: 1,422 mutants; 921 killed by a behaviour test, 200 only by the
schema-reading tests 2, 3 and E2, 299 only by E1, 2 survived. Of those 301: 49
equivalent, 143 with no rule, 109 real. The reviewer's `extra2.test.ts` kills
all 109.

## What to do

1. **Fold in every row of `docs/tasks/03-tables-review-2/tests-extra2.test.ts.txt`**
   as `packages/core/src/db/tables-extra2.test.ts` (it is typed and lint-clean
   as written; it passes on the source as it is). Do not thin it out.
2. **Test 19b:** make it do what its name says: run the probe's accepted
   statements committed (not rolled back) on one database, then the five plain
   inserts. If a statement cannot follow another (a key already taken), give it
   fresh ids rather than dropping it, and say which.
3. **In `docs/tasks/03-tables-fix-1.md`'s Result section**, correct the two
   claims of finding 3 in place, in one line each, marked "corrected in fix 2".
4. `git rm -r docs/tasks/03-tables-review-2` (it is committed in the parent, so
   history keeps it).
5. `pnpm exec prettier --write` on every file you touched.

## Mutations to run before reporting

Keep a clean copy of `0002-tables.ts` outside the tree; restore by copying it
back. For each, run the database tests **with E1 excluded**
(`pnpm exec vitest run packages/core/src/db -t '^(?!.*E1 )'`, or a scratch copy
of `tables-extra.test.ts` without E1: say which you used and prove on one
mutant that E1 really was excluded) and record the behaviour test that went
red:

| #   | Mutation                                                                                                                     |
| --- | ---------------------------------------------------------------------------------------------------------------------------- |
| H1  | `assets_no_delete`: add `WHEN OLD.hidden_at IS NULL`                                                                         |
| H2  | `revisions_no_update`: add `WHEN OLD.reason <> 'publish'`; then the same on `audit_no_update` with `WHEN OLD.result <> 'ok'` |
| H3  | `releases_standing_no_delete`: `WHEN OLD.standing = 1` to `WHEN OLD.name = 'Next publish'`                                   |
| H4  | `assets_id_stays`: `RAISE(ABORT` to `RAISE(FAIL`                                                                             |
| H5  | Each of the 6 CHECKs on 0 or 1: `IN (0, 1)` to `BETWEEN 0 AND 1`                                                             |
| H6  | One listed-text CHECK of each of the 6: add `COLLATE NOCASE` to the column in the CHECK                                      |
| H7  | `setup_codes_no_delete`: add `WHEN OLD.user_id IS NULL`                                                                      |
| H8  | `revisions_no_delete`: add `WHEN OLD.id > 1`                                                                                 |

Then run the round 2 reviewer's mutants again with
`docs/tasks/03-tables-review-2/tests-gen.mjs.txt` and `tests-run.mjs.txt`
(adapt the paths) and report: killed by behaviour, killed only by E1,
survived. The reviewer's 109 real ones must all be killed by a behaviour test
now; list any that are not.

## Done when

- `SQLD_BIN=<path> pnpm verify` passes on Node 24.24.0, no test skipped.
- Every H row is red with E1 excluded.
- `git diff c9672d8 -- packages/core/src/db/0002-tables.ts packages/core/src/db/schema.ts`
  is empty.
- One commit, not pushed.

## Report (under 300 words)

Tests before and after; the H table; the re-run in numbers; "Test changes"
(any existing test you changed, and why); anything in this brief that turned
out false, plainly.
