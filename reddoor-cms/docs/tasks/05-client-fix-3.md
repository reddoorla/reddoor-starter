# Task 05, fix 3: round 3 of review on reddoorla/reddoor-starter#271

Built and measured by the lead on `8cf653a`. Round 3 reviewed fix 2 only and was dirty: fix 2
caused one behaviour defect and left 8 surviving mutants on its own lines. The findings are in
`plans/2026-12-23-reddoor-cms/pr-reviews/271-rounds.md` of the workspace repository.

## What changes

Both are in `reddoor-cms/packages/core/src/client/params.ts`.

| Finding     | Change                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R3-S1, R3-1 | Fix 2 named a field `type.field` and a publication date `document.first` or `document.last`, so a type called `document` with a field `first` or `last` was taken for a repeat of the date and dropped. A field's name is now `my.type.field`. No name that starts `my.` can equal one that starts `document.`, and a type or field id holds no dot (an ordering must have exactly three parts) |
| R3-S2       | An ordering entry that is not text, not an object and not null or undefined is refused with `QueryError` ("orderings: an entry must be a string or an object."). It went through `String()`, which runs a function's own `toString`: that could throw anything, or return a field's name and be accepted                                                                                        |

`05-client-fix-2.md` says `String(entry ?? "")` cannot throw for a value that is not an object.
That was wrong for a function, as above.

Not changed, recorded: a hole in an `orderings` list is refused as the empty name (R3-S3). Before
fix 2 a hole was passed over; an `undefined` written out was always refused. A row pins it now.

## Tests

- `client-extra3.test.ts` is the round 3 reviewer's `review/extra3.test.ts`: 12 rows, for the 8
  mutants of fix 2's lines that stayed green, and behaviour rows through `createClient` for two
  mutants that only a comparison of `readOptions`' result had caught.
- `client-fix2.test.ts` gains 10 rows: the type called `document` (the parsed options, and the
  order through the client, for `first` and for `last`), seven kinds of entry that are neither
  text nor an object, and the hole.
- No assertion in an existing test changed. `pnpm verify` with sqld: 1,553 tests (1,531 before).

## Mutations of the changed lines

Fix 2's 17 (F1 to F17) run again, and 7 new ones. 24 of 24 are red. The script is
`05-client-fix-3-mutants.py.txt`.

| #   | Finding | Mutation                                       | Result | Failing rows |
| --- | ------- | ---------------------------------------------- | ------ | ------------ |
| G1  | R3-S1   | A field's name without `my.`                   | red    | fix2: 2      |
| G2  | R3-S2   | No refusal of an entry that is not text        | red    | fix2: 7      |
| G3  | R3-S2   | Only a function is refused                     | red    | fix2: 4      |
| G4  | R3-S2   | A number is let through                        | red    | fix2: 1      |
| G5  | R3-S2   | `null` and `undefined` are refused as not text | red    | fix2, client |
| G6  | R3-S2   | A symbol and a bigint are let through          | red    | fix2: 2      |
| G7  | R3-S2   | A boolean is let through                       | red    | fix2: 1      |
