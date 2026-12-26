# Task 04b, fix 5: round 5's test rows

Round 5 reviewed fix 4 and `1c14557` alone. Its source lens was clean (one `decision`, settled). Its
tests lens found no wrong behaviour in the code and six surviving mutants, five of them real. This
fix adds the reviewer's own six rows as `import-extra5.test.ts`. No source line changes.

| Id  | Reviewer's label                | Mutant                                             | What the mutant would do                                                                 | Row that turns it red                                             |
| --- | ------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| D10 | major (test gap)                | A list under a Document link's key copied unwalked | Inside a file, `text: [{ url: "//evil.example/x.jpg" }]` stored                          | walks a list under a key, inside a file and outside one           |
| D02 | major (test gap)                | `inFile` always true under a link                  | A link outside a file with an address under `text` refused                               | judges no address under a key of a link that is not inside a file |
| D04 | major (test gap)                | The walk given its own `assets` map                | One id with two files, the second under a link's `text`, stored with no `asset_conflict` | counts a file under a key as one of the import's files            |
| D06 | major (test gap), by the letter | The key filter removed                             | Absent keys written as `undefined`; 30,000 links read `too_large`                        | adds no key that a link does not have                             |
| O18 | major (test gap), of fix 3      | `linkTo` let past deeper in a file                 | `edit: { linkTo: { url: "//evil.example/x.jpg" } }` stored                               | is let past as a file's own key, and not deeper in the file       |
| D07 | minor                           | The filter drops empty values                      | `text: ""` loses its key                                                                 | keeps a key whose value is empty or null                          |

The lead ran each of the six against the new file in the reviewer's copy, after an unmutated run
passed (6 of 6): all six are red. The import suite is 350 tests on `file:`.

The reviewer's scripts and results are in `04b-importer-review-5/`.
