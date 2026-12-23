# Task 01, fix 4: the schema validator after review round 4

Round 4 of reddoorla/reddoor-starter#267 reviewed fix 3 only. It found one
defect, caused by fix 3, and tests missing for four security checks. This fix
changes two things in `packages/core/src/schema/validate.ts` and adds tests.
Change nothing else in the source.

## The defect

`fail` keeps adding to its `seen` set after the cap of 100 errors is reached,
so a small document can exhaust the heap. Input: 62 nested objects with
256-character keys, around one object of 40,000 keys `"\u200b<n>": "\u200b"`
(0.61 MB of JSON, inside every limit). With a 1 GB heap the process dies with
`FATAL ERROR: Reached heap limit`. Before fix 3 the same input took 104 ms.
The reviewer's scripts are at
`/tmp/claude-0/s/036623489099/scratchpad/r4-267-a/repro/` (`mem2.mjs`,
`mem.mjs`), read-only.

## The two source changes

1. The first line of `fail` is `if (ctx.overflow) return;`. Once
   `too_many_errors` has been recorded, nothing more is recorded or
   remembered. (Read the function first: if the flag has another name, use
   it; if `too_many_errors` is recorded by a path that this early return would
   now block, keep that one path working.)
2. Remove the dead guard on the document span limit (the `before` variable
   near line 327): keep only `if (ctx.spanTotal > MAX_DOCUMENT_SPANS)` and the
   `fail` call. `fail` already drops the repeat.

## Tests

Paste every test from
`/tmp/claude-0/s/036623489099/scratchpad/r4-267-b/extra-tests.md` into
`validate.test.ts` under clear names (the link_type table for a typed `url`;
the two view tests; the own-asset address table; two rich text fields of 26
blocks of 100 spans; 100 bare images give no `too_many_errors`; the exact
argument `isOwnAsset` receives; both errors for a bad `link_type` with a bad
`url`; the data root against a field named `data`). Replace the weak
`url: 5` view row the reviewer named (near line 1635) with a `{ url: {} }`
row asserted with `toEqual`. Delete the first of the two overlapping "never
throws" tables (near line 1526) only after checking every one of its values
is in the second (near line 1750); if one is missing, add it to the second
first.

And for the defect, two tests:

- **Bounded after the cap.** Build the reviewer's input (62 nested objects
  with 256-character keys around one object of 40,000 keys `"\u200b<n>"` with
  the value `"\u200b"`; read `mem2.mjs` for the exact shape). Assert:
  `ok` is false; at most 101 errors; the last is `too_many_errors`; and the
  call returns in under 2,000 ms (measure with `performance.now()`; on the
  fixed code it takes about 90 ms).
- **Nothing is recorded after the cap.** 150 distinct errors followed by one
  more of a code that does not occur in the first 100: the result has exactly
  101 entries and none has that code.

## Mutations to run before reporting

| #   | Mutation                                                                   |
| --- | -------------------------------------------------------------------------- |
| H1  | The early return in `fail` removed                                         |
| H2  | The early return placed after the `seen` insertion                         |
| H3  | The typed `url` check runs only when `link_type` is `"Web"` (Link, linkTo) |
| H4  | The empty-view `continue` becomes `break`                                  |
| H5  | "Empty view" widened to a view with no `url`                               |
| H6  | The own-asset check runs only for `https:`                                 |
| H7  | The own-asset check lower-cases the url before the callback                |
| H8  | The span total is reset for each rich text field                           |
| H9  | The cap is tested before de-duplication                                    |
| H10 | The typed `url` check moved after the `link_type` return                   |
| H11 | The de-duplication key is built from the raw path                          |

For H1, say what the "bounded" test did on the mutant (failed on time, or the
worker died): either counts as red.

## Done when

`pnpm format && pnpm verify` passes in `reddoor-cms/`, three runs of three;
the mutation table is filled in; CalTex's five documents still validate with
0 errors and 0 unknown; one commit on the branch, not pushed. Report as short
tables only: test count before and after, the mutation results with the test
that went red, and every departure from this brief with its reason. If a rule
cannot be met, stop that item and say so; do not bend a test.
