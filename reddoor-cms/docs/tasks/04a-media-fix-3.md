# Task 04a, fix 3: what review round 3 found

Round 3 of reddoorla/reddoor-starter#269 (fix 2 only, head `be4e72a`, Node
24.24.0): the source lens was clean; the tests lens was dirty. The record is in
reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/pr-reviews/269-rounds.md`;
the reviewers' scripts are in `docs/tasks/04a-media-review-3/` as `.txt`.

## The source change (one token, already applied and uncommitted; leave it)

```diff
-      if (/^<\?xml\s/i.test(instruction) && !XML_DECLARATION.test(instruction)) return undefined;
+      if (/^<\?xml(?:\s|$)/i.test(instruction) && !XML_DECLARATION.test(instruction)) return undefined;
```

Finding 4: `<?xml?><svg width="4" height="5"/>` was accepted as SVG, though the
rule says a processing instruction whose target is `xml` must be a whole
declaration. Measured **[M]** after the change: `<?xml?>`, `<?XML?>` and
`<?xml ?>` are `asset_type`; `<?xmlfoo?>`, `<?xml-stylesheet href="a"?>`,
`<?xml version="1.0"?>`, the full Inkscape declaration and no declaration are
accepted; the 257 media tests pass.

## What the tests lens found

1. **major.** 36 mutants of `XML_DECLARATION` and its guard survive; six let
   another encoding back in: no refused row has a single-quoted encoding
   (`<?xml version='1.0' encoding='utf-16'?>`); an added `m` flag accepts
   `<?xml version="1.0"\nencoding="ISO-2022-JP"?>`; the guard's `\s` narrowed to
   a space accepts `<?xml\tversion="1.0" encoding="ISO-2022-JP"?>`.
2. **major.** Adding `EMFILE`, `EACCES`, `EIO`, `EPERM`, `ENAMETOOLONG` or `""`
   to `ABSENT` survives; only `ELOOP` is tested.
3. **major.** Trimming `height` before the 200 limit survives; only `width` is
   tested.
4. **major.** `<?xml?>` (above).
5. **minor.** `failOn: "none"` is not equivalent: an 8000 by 7000 GIF cut 2
   bytes short gives `asset_unreadable`; the mutant gives `asset_pixels`.

131 mutants, 79 killed, 8 equivalent, 43 real. The reviewer's `extra3.test.ts`
(42 rows) kills all 43 and finding 5's.

## What to do

1. **Fold in every row of `docs/tasks/04a-media-review-3/tests-extra3.test.ts.txt`**
   into `packages/core/src/media/media.test.ts` (typed and lint-clean as
   written). Do not thin it out.
2. **Add rows for finding 4:** `<?xml?>`, `<?XML?>`, `<?xml ?>` each followed by
   `<svg width="4" height="5"/>` are `asset_type`; `<?xmlfoo?>` and
   `<?xml-stylesheet href="a"?>` followed by the same root are accepted as
   `image/svg+xml`, 4 by 5.
3. `git rm -r docs/tasks/04a-media-review-3` (committed in the parent).
4. `pnpm exec prettier --write` on every file you touched.

## Mutations to run before reporting

The clean copy of `clean.ts` is
`/tmp/claude-0/s/612599367177/scratchpad/r269/lead/clean.clean.ts` and of
`store.ts` is `store.clean.ts` beside it; restore by copying back. Media tests
only, one vitest process at a time.

| #   | Mutation                                                                   |
| --- | -------------------------------------------------------------------------- |
| J1  | The guard: `(?:\s\|$)` back to `\s`; then to `(?: \|$)`; then drop the `i` |
| J2  | `XML_DECLARATION`: `'utf-8'` to `'[\w-]+'`; then `"utf-8"` to `"[\w-]+"`   |
| J3  | `XML_DECLARATION`: add the `m` flag                                        |
| J4  | `ABSENT`: add `"EMFILE"`; then, apart, `"EACCES"`; then `""`               |
| J5  | `svgSize`: pass `attributes.get("height")?.trim()`                         |
| J6  | `cleanRaster`: `failOn` to `"none"`                                        |

Then run the round 3 reviewer's 131 mutants again with
`docs/tasks/04a-media-review-3/tests-muts.mjs.txt` and `tests-run.mjs.txt`
(adapt the paths; give each run a time limit, since one mutant loops). Report
killed, equivalent (its 8), survived. Any survivor outside its 8 needs a row.

## Done when

- `SQLD_BIN=<path> pnpm verify` passes on Node 24.24.0, no test skipped.
- Every J row is red.
- `git diff be4e72a -- packages/core/src/media/clean.ts packages/core/src/media/store.ts`
  shows the one-line diff above and nothing else.
- One commit, not pushed.

## Report (under 300 words)

Tests before and after; the J table; the 131 in numbers; "Test changes";
anything in this brief that turned out false, plainly.
