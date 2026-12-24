# Task 05, fix 2: round 2 of review on reddoorla/reddoor-starter#271

Built and measured by the lead on `97d071f`. The findings and rulings are in
`plans/2026-12-23-reddoor-cms/pr-reviews/271-rounds.md` of the workspace repository.

## What changes

Paths are under `reddoor-cms/packages/core/src/client/`.

| Finding | File        | Change                                                                                                                                                                                                                                                                                                                                                      |
| ------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R2-S1   | `params.ts` | `readOptions` skips an ordering whose field is already listed. The first entry decides, so no result changes. Every entry is still checked, so a bad entry after a repeat is still refused. Fields are told apart by type and name; the two publication dates are two fields                                                                                |
| R2-1    | `client.ts` | `compareKeys` compares two numbers with `<` and `>`. `Infinity - Infinity` was `NaN`, which the sort read as "equal, and stop": the next ordering was never asked                                                                                                                                                                                           |
| R2-3    | `params.ts` | An ordering object's `field` that is not text is refused with `QueryError` ("orderings: field must be a string."). `null` and a missing `field` are still the empty name, as two existing rows pin. A `direction` that is not text is no longer passed through `String()`: it is refused by the check that follows, with the message that check already had |

The class behind R2-3, listed: `String()` on a caller's value appears three times in `params.ts`.
Two are changed here. The third, `String(entry ?? "")`, runs only when the entry is not an
object, and `String()` of a number, boolean, bigint, symbol or function does not throw.

The class behind R2-S1, listed: the options that take a list are `fetchLinks` (fix 1) and
`orderings` (here). No other option takes one.

`engines` stays `>=22`. The round 2 note named `URL.parse`; this pull request has no
`URL.parse`. `URL.canParse` in `schema/validate.ts` is task 01's and needs Node 19.9.

## Tests

- `client-extra2.test.ts` is the round 2 reviewer's `review/extra2.test.ts`, unchanged but for
  formatting: 16 rows, for the 19 mutants of fix 1's lines that stayed green.
- `client-fix2.test.ts` holds the rows for the three changes above: 20 rows. `pnpm verify` with sqld: 1,531 tests (1,495 before).
- No assertion in an existing test file changed.

## A correction to fix 1's brief

`05-client-fix-1.md` says mutant M18 (the date pattern without its end anchor) is equivalent.
It is not. A `sqld` server returns the text after a NUL, so `2026-01-01T09:00:00Z\0junk` reaches
`prismicDate` whole, and without the anchor it is rewritten as a date. The `file:` driver cuts
the text at the NUL, which hid it. `client-extra2.test.ts` has the row.

## Mutations of the changed lines

Run over every test file in `packages/core/src/client`, with sqld. 17 of 17 are red.

| #   | Finding | Mutation                                       | Result | Failing rows by file    |
| --- | ------- | ---------------------------------------------- | ------ | ----------------------- |
| F1  | R2-S1   | A listed field is not skipped                  | red    | fix2: 5                 |
| F2  | R2-S1   | A field is never added to the listed set       | red    | fix2: 5                 |
| F3  | R2-S1   | Fields told apart by name only                 | red    | fix2: 1                 |
| F4  | R2-S1   | Fields told apart by type only                 | red    | fix2, extra, client: 7  |
| F5  | R2-S1   | The two publication dates are one field        | red    | fix2: 1                 |
| F6  | R2-S1   | The last entry for a field decides             | red    | fix2: 4                 |
| F7  | R2-3    | No refusal of a field that is not text         | red    | fix2: 5                 |
| F8  | R2-3    | A missing or null field is refused as not text | red    | fix2, extra: 2          |
| F9  | R2-3    | `direction` through `String()` again           | red    | fix2: 3                 |
| F10 | R2-3    | Only an object field is refused                | red    | fix2: 2                 |
| F16 | R2-3    | Only an object or a number field is refused    | red    | fix2: 1                 |
| F11 | R2-1    | `a - b` again                                  | red    | fix2: 1                 |
| F12 | R2-1    | `a <= b ? -1 : 1`                              | red    | client: 4               |
| F13 | R2-1    | `a < b ? -1 : 1`                               | red    | fix2, client: 4         |
| F14 | R2-1    | The two signs swapped                          | red    | fix2, extra, client: 11 |
| F15 | R2-1    | Never "smaller"                                | red    | fix2, extra, client: 4  |
| F17 | R2-1    | `a >= b ? 1` for the second test               | red    | fix2, client: 4         |
