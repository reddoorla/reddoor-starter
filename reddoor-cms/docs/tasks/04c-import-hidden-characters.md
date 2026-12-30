# Task 04c: the importer takes hidden characters out

The validator refuses `U+200B`, `U+200C`, `U+2063` and `U+2064` anywhere in a page's data, because the
editor marks its fields with them. Prismic's writers paste them in without seeing them, and today one of them
stops a whole import (`hidden_character`). The importer takes them out of the words, and says where.

Package: `packages/core`, `src/import/` and two exported constants of `src/schema/validate.ts`.

## The change

- `src/schema/validate.ts`: `HIDDEN_CHARACTER` and `MAX_DEPTH` are exported, no more.
- `src/import/clean.ts`: new.

```ts
/** A copy without hidden characters. What needs no change is the very object given. */
export function withoutHidden(value: unknown, path: string, cleaned: string[]): unknown;
```

- `src/import/prepare.ts`: each document's `data` goes through it before step 1, so the validator, the rewrite
  and the alt texts all see the clean words. `Prepared` gains `cleaned: string[]`.
- `src/import/run.ts`: its result gains `cleaned`, passed on as `leftovers` is.

## The rules

1. Every string loses the four characters, at any depth, in lists and in objects.
2. **The value under a key `url`, `id` or `uid` is left as it is,** whatever it holds: a changed address or id would be
   another one. The validator refuses it, as today.
3. **Keys are left as they are.** A key with a hidden character is refused, as today.
4. **A rich-text block's spans move with its text.** A block is an object with a string `text` and a list
   `spans`. For each span that is an object with whole numbers `start` and `end`, each becomes itself less the number of
   hidden characters that stood before it in the old text. So a span that lay outside the text still does, and is refused.
5. A span that held only hidden characters (`start` was before `end`, and now they are equal) goes. A span that was empty
   before stays, as does one that is not of that shape.
6. `cleaned` holds the path of every string that lost something, in the form of `leftovers`
   (`documents/0/title/0/text`), in the order met. A refused import has it empty, as the other lists.
7. Nothing given is changed. A value with nothing to take out is given back as the same object, and so is
   every part of one that has none.
8. It never throws and never overflows the stack: deeper than the validator goes, a value is given back as it is, and the
   validator says `too_deep`, as today.

## Settled; do not re-rate

- The four characters are the validator's. `U+200C` has a use in Persian; the fleet has none.
- The document's tags, and everything outside `data`, are not touched.

## The tests that are the gate (`src/import/clean.test.ts`)

| Row | What                                                                                                                                                                                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | Each of the four characters, at the start, in the middle, at the end, several in a row, in a plain text, a select, a nested list, an alt text: the exact value after, and `cleaned`                                                                 |
| H2  | A text of nothing but hidden characters is `""`                                                                                                                                                                                                     |
| H3  | Spans: a hidden character before, at the first letter of, inside, just after and far after a span; two spans that touch with one between them; emoji beside it. The words each span covers are the same words as before, less the hidden characters |
| H4  | Rule 5, all three cases                                                                                                                                                                                                                             |
| H5  | Spans that are not of the shape: a number, null, `start` as text, a fraction, negative, past the end. Same as given or moved by rule 4, never a throw                                                                                               |
| H6  | `url`, `id`, `uid` and keys: unchanged, and `prepareDocuments` still answers `hidden_character` with the exact path                                                                                                                                 |
| H7  | Rule 7: the input deep-frozen; the same object back when nothing is hidden; an untouched neighbour is the same object                                                                                                                               |
| H8  | 20,000 deep, in lists and in objects: `prepareDocuments` answers `too_deep`, as before; `__proto__` made by `JSON.parse` stays a key of its own                                                                                                     |
| H9  | `prepareDocuments` whole: a document with hidden characters in a title, a rich text with a link after one, and an alt text is prepared; `data` as stored holds none, the link covers its word, `pictures[0].alt` is clean, `cleaned` is exact       |
| H10 | The whole import to a `file:` database: the result's `cleaned`, and the stored `data`                                                                                                                                                               |
| H11 | 2,000 made blocks (random text, spans and hidden characters, a named seed): for each span the words covered before, less hidden characters, equal those after; `validateDocument` takes the result                                                  |

## Mutations: each alone, each must turn a row red

only the first character goes; one of the four is not taken (four mutants); the offset counts characters at the position as before
it, for `start` and for `end` (two); only `start` moves; an emptied span stays; an already empty span goes; `url` is cleaned; `id` is cleaned; `uid` is
cleaned; keys are cleaned; `cleaned` misses lists; `cleaned` without the `documents/N` start; the input is changed in place; a new
object when nothing is hidden; no look at the depth; `run.ts` does not pass `cleaned` on; the cleaning after step 1.

## Done when

The rows are green, every mutation is red, the older import tests are unchanged but where they compare a whole result (which now has
`cleaned`), and `pnpm verify` passes.

## Mutation results

Each mutant alone, against `packages/core/src/import` (409 tests with sqld). The unmutated copy was green in the same run: 409 passed, 0 skipped.

| Mutation                                         | Red rows                                       |
| ------------------------------------------------ | ---------------------------------------------- |
| only the first character goes                    | H1, H2, H3, H11                                |
| U+200B is not taken                              | H1, H2, H3 (19 failing tests)                  |
| U+200C is not taken                              | H1, H11                                        |
| U+2063 is not taken                              | H1, H2, H11                                    |
| U+2064 is not taken                              | H1, H11                                        |
| offset counts the position of start as before it | H4, H11                                        |
| offset counts the position of end as before it   | H3, H11                                        |
| only start moves                                 | H3, H4, H5, H9                                 |
| an emptied span stays                            | H4, H11                                        |
| an already empty span goes                       | H4                                             |
| url is cleaned                                   | H6                                             |
| id is cleaned                                    | H6                                             |
| uid is cleaned                                   | H6                                             |
| keys are cleaned                                 | H6                                             |
| cleaned misses lists                             | H1, H9                                         |
| cleaned without the documents/N start            | H9, H10                                        |
| the input is changed in place                    | H7                                             |
| a new object when nothing is hidden              | H6, H7, H8                                     |
| no look at the depth                             | H8, and existing fix-1 T5 and import gate rows |
| run.ts does not pass cleaned on                  | H10                                            |
| the cleaning after step 1                        | H9, H10                                        |

All 21 mutants turned at least one test red; none survived.
