# Task 04b, fix 1: what review round 1 found

Round 1 of reddoorla/reddoor-starter#272 (head `0d7157f`). The findings and the
lead's rulings are in reddoorla/reddoor-workspace
`plans/2026-12-23-reddoor-cms/pr-reviews/272-rounds.md`. The reviewers' scripts are in
`docs/tasks/04b-importer-review-1/`. Every row marked Fix or Fold in is built. The cut is
not taken.

## What changed

| Finding            | Where                               | Change and reason                                                                                                                                                                       |
| ------------------ | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1                 | `run.ts` `checkCrops`               | A held asset's `width` and `height` are read, and every use's `rect` gets the check a fetched file gets. It runs after the check of the file name, before any request.                  |
| C2, S2             | `prepare.ts`                        | `leftoversIn` writes into the result itself. No spread into a call is left.                                                                                                             |
| C3                 | `prepare.ts` `utcTime`              | The day must be in the calendar, and the year in UTC must be 0000 to 9999. `24:00:00` is still taken: its day exists, and it means the next midnight.                                   |
| C4                 | `prepare.ts` `picturesOf`, `run.ts` | Each prepared document carries its own `pictures`. The import joins only those of the documents it writes, so a page that is not written gives no crop, alt text, credit, host or path. |
| C5                 | `run.ts` `withHeldGroups`           | A document takes the locale group of its held translations. Two held groups are `locale_split` at `documents/<index>/alternate_languages`.                                              |
| C6                 | `fetch.ts`                          | The body read is raced against the signal, and no `cancel()` is awaited. A read that fails for any reason now cancels the body.                                                         |
| C7, S6             | `prepare.ts` `storedText`           | A lone surrogate in `alt` or `credit` becomes U+FFFD and NUL is removed, before the test for a blank text.                                                                              |
| C8                 | `urls.ts`                           | The cut name is trimmed again before the extension is put back.                                                                                                                         |
| S1                 | `urls.ts`                           | An address over 2,048 characters, query included, is refused before it is parsed. `trimEnds` is a loop.                                                                                 |
| S3                 | `prepare.ts`                        | A document's assets are a `Map`, not a list searched for each use. The 5,001st asset is `too_many_assets`, and nothing after it is read.                                                |
| S7                 | `prepare.ts` `OWN_MESSAGES`         | The importer has its own message for the six validator codes whose message quotes the document.                                                                                         |
| S8                 | `urls.ts`                           | A part holding `%2f`, `%5c` or `%00`, in any case, is refused.                                                                                                                          |
| T2                 | `prepare.ts` `withOrigin`           | A string that is an address on `cms.invalid`, with or without its scheme, is `foreign_asset` at its own path.                                                                           |
| S4, S5, T1, T3, T4 | tests                               | `import-extra.test.ts` is the reviewer's file, unchanged. `import-fix1.test.ts` has the S4 and S5 rows again by name.                                                                   |
| T5, T6, T7         | tests                               | The missing assertions and the spies on `batch` and `executeMultiple` are in `import-fix1.test.ts`. Test 5 has 60 seconds.                                                              |

## Where this goes past the rulings

1. **S7, six codes and not one.** `unknown_type`, `unknown_span`, `slice_not_allowed`,
   `unknown_variation` and `bad_option` quote the document as `unknown_block` does.
2. **C5, `locale_conflict` against the database.** Taking a held group can put two
   documents of one language in it, and no index stops that. Such a document is refused at
   `documents/<index>/lang`, with rule 14's code. It is tested after `address_taken`.
3. **C5, by group.** Documents that rule 15 puts in one group stay together: when one of
   them names a held translation, all of them take its group.
4. **T2, any string.** The test is not limited to a `url` key.
5. **Public types.** `PreparedDocument` gains `alternates` and `pictures`, and
   `picturesOf` is exported, since `index.ts` exports all of `prepare.ts`.
6. **S3, one more issue.** `too_many_assets` is now listed after the issues found before
   it. It used to be left out when there was any other.

## C4 and the brief

No rule says that a document that is not written affects an asset. Two rules still let one
stop the import, and are unchanged: rule 25 step 2 (any issue of `prepareDocuments`) and
rule 21 (`asset_conflict` between two documents of one input). `unknown` and `leftovers`
still cover the whole input.

## The three classes, on the fixed source

- **A spread into a call** (`push`, `Math.max`, `concat`, `String.fromCharCode`): none. The
  spreads left build an array or an object.
- **A search inside a loop over input** (`includes`, `indexOf`, `find`): none over a list
  that grows. `segment.includes("/")` and `lastIndexOf(".")` read one bounded address.
- **A pattern with a repeated class next to `$` or another repeated class:** none that
  backtracks over long text. `REPOSITORY` runs after a length test. `ID`, `UID`, `LANG` and
  `RECT` have bounds. `ZONED` and the `/cms/media/` pattern are anchored at the start, and
  each repeat ends at a character it cannot match.

## Test changes

In `import.test.ts`, one: test 5 has a 60 second timeout (T7). No assertion changed. No row
of the reviewer's `extra.test.ts` changed.

## Not covered

- An injected `fetch` that ignores its signal and never answers still hangs. C6's ruling
  covers the body only.
- Rule 33 says the text `cms.invalid` is never in a row. An address is refused, but the words
  inside a longer text, a key, a tag or a uid are stored.
- The locale checks read before the write transaction, so two imports at once could both
  pass them. No index backs them, unlike `address_taken`.
- The four source files are now over the brief's 800-line guard.

## Mutations

Each mutant ran `import-fix1.test.ts` and `import-extra.test.ts`, then `import.test.ts` if
still green, on `file:` and on a local sqld. Both sets ran twice;
the last three test lines (a one-item list and the Select option) were added between the runs.

**The reviewer's 163:** 156 of 163 red. The rows whose text this fix moved were written
again for the new text. Green: U11, U22, P12, P13, R24 and R39 (equivalent, as the reviewer
found) and R46 (a control that does nothing). The reviewer also called P61 equivalent. It is
not: a Select with the option `/cms/media/a/b` tells it apart, and it is now red. P55 had no
rule; the count now stops the import whatever came before it, and a row pins that.

**The lines of this fix:** 162 of 165 red.

| Id   | File       | Mutation                                      | Red by                                                                                     |
| ---- | ---------- | --------------------------------------------- | ------------------------------------------------------------------------------------------ |
| X001 | urls.ts    | length limit gone                             | S1: takes an address of 2,048 characters and refuses one of 2,049                          |
| X002 | urls.ts    | length '>='                                   | S1: takes an address of 2,048 characters and refuses one of 2,049                          |
| X003 | urls.ts    | length + 1                                    | S1: takes an address of 2,048 characters and refuses one of 2,049                          |
| X004 | urls.ts    | encoded break test gone                       | S8: refuses the part ..%2Fother%2Fx                                                        |
| X005 | urls.ts    | no %2f                                        | S8: refuses the part ..%2Fother%2Fx                                                        |
| X006 | urls.ts    | no %5c                                        | S8: refuses the part ..%5Cother                                                            |
| X007 | urls.ts    | no %00                                        | S8: refuses the part %00                                                                   |
| X008 | urls.ts    | lower case only                               | S8: refuses the part ..%2Fother%2Fx                                                        |
| X009 | urls.ts    | no % before the digits                        | S8: takes the part a%252Fb                                                                 |
| X010 | urls.ts    | all of %0x                                    | S8: takes the part a%01                                                                    |
| X011 | urls.ts    | trimEnds: dots only                           | names the file ID_-a- as a                                                                 |
| X012 | urls.ts    | trimEnds: hyphens only                        | S1: trims both ends of ID_.-.a.b-.-                                                        |
| X013 | urls.ts    | trimEnds: start kept                          | names the file ID_-a- as a                                                                 |
| X014 | urls.ts    | trimEnds: end kept                            | S1: names a file with 200,000 hyphens inside it in linear time                             |
| X015 | urls.ts    | trimEnds: one from the start                  | S1: trims both ends of ID_.-.a.b-.-                                                        |
| X016 | urls.ts    | trimEnds: one from the end                    | S1: names a file with 200,000 hyphens inside it in linear time                             |
| X017 | urls.ts    | trimEnds: the pattern again                   | S1: names a file with 200,000 hyphens inside it in linear time                             |
| X018 | urls.ts    | no trim before the cut                        | S1: trims both ends of ID_.-.a.b-.-                                                        |
| X019 | urls.ts    | no trim after the cut                         | S1: names a file with 200,000 hyphens inside it in linear time                             |
| X020 | fetch.ts   | cancel awaited on a refused status            | C6: does not wait for a cancel that never settles                                          |
| X021 | fetch.ts   | cancel awaited on a failed read               | C6: ends a body that ignores the signal at the time-out, and cancels it                    |
| X022 | fetch.ts   | refused body not cancelled                    | cancels a refused body, and keeps the code when a cancel fails                             |
| X023 | fetch.ts   | failed read not cancelled                     | C6: ends a body that ignores the signal at the time-out, and cancels it                    |
| X024 | fetch.ts   | failed cancel not caught                      | fix 1, C6 (unhandled rejection)                                                            |
| X025 | fetch.ts   | no race                                       | C6: ends a body that ignores the signal at the time-out, and cancels it                    |
| X026 | fetch.ts   | never expires                                 | C6: ends a body that ignores the signal at the time-out, and cancels it                    |
| X027 | fetch.ts   | unhandled expiry                              | fix 1, C6 (unhandled rejection)                                                            |
| X028 | fetch.ts   | no signal sent                                | uses the global fetch, waits 30 seconds, and sends three options and no header             |
| X029 | fetch.ts   | another signal sent                           | the fetcher > gives asset_fetch when the signal aborts after the timeout                   |
| X030 | fetch.ts   | time-out ignored                              | C6: ends a body that ignores the signal at the time-out, and cancels it                    |
| X031 | fetch.ts   | time-out reported as asset_status             | gives asset_fetch, after one call and without the cause, for a failed call or body         |
| X032 | fetch.ts   | limit x 1.1                                   | S4: refuses a body of one byte over the limit                                              |
| X033 | fetch.ts   | limit + 1                                     | S4: refuses a body of one byte over the limit                                              |
| X034 | prepare.ts | calendar test gone                            | C3: refuses the date 2025-02-30T00:00:00+0000                                              |
| X035 | prepare.ts | NaN test gone                                 | C3: refuses the date 2025-01-01T25:00:00Z                                                  |
| X036 | prepare.ts | day of the stored time                        | C3: takes the date 2024-02-29T23:30:00-0100                                                |
| X037 | prepare.ts | day of the whole local time                   | C3: takes the date 2025-12-31T24:00:00Z                                                    |
| X038 | prepare.ts | day in the local zone                         | C3: reads the calendar in UTC, wherever it runs                                            |
| X039 | prepare.ts | year test gone                                | C3: refuses the date 9999-12-31T23:59:59-1200                                              |
| X040 | prepare.ts | YEAR not anchored                             | C3: refuses the date 9999-12-31T23:59:59-1200                                              |
| X041 | prepare.ts | YEAR any length                               | C3: refuses the date 9999-12-31T23:59:59-1200                                              |
| X042 | prepare.ts | YEAR takes a leading +                        | C3: refuses the date 9999-12-31T23:59:59-1200                                              |
| X043 | prepare.ts | YEAR takes a leading -                        | C3: refuses the date 0000-01-01T00:00:00+0100                                              |
| X044 | prepare.ts | the validator's message for unknown_type      | S7: repeats no text of a document in a message                                             |
| X045 | prepare.ts | the validator's message for unknown_block     | S7: repeats no text of a document in a message                                             |
| X046 | prepare.ts | the validator's message for unknown_span      | S7: repeats no text of a document in a message                                             |
| X047 | prepare.ts | the validator's message for slice_not_allowed | S7: repeats no text of a document in a message                                             |
| X048 | prepare.ts | the validator's message for unknown_variation | S7: repeats no text of a document in a message                                             |
| X049 | prepare.ts | the validator's message for bad_option        | S7: repeats no value of a Select                                                           |
| X050 | prepare.ts | own messages unused                           | S7: repeats no text of a document in a message                                             |
| X051 | prepare.ts | validator's messages lost                     | S7: repeats no text of a document in a message                                             |
| X052 | prepare.ts | report: path without its document             | lists every problem of every document, and returns no row beside an issue                  |
| X053 | prepare.ts | step 1 not reported                           | lists every problem of every document, and returns no row beside an issue                  |
| X054 | prepare.ts | step 3 not reported                           | lists every problem of every document, and returns no row beside an issue                  |
| X055 | prepare.ts | surrogates kept                               | C7, S6: stores a well-formed alt text and credit with no NUL                               |
| X056 | prepare.ts | only the first surrogate                      | C7, S6: stores a well-formed alt text and credit with no NUL                               |
| X057 | prepare.ts | surrogate removed                             | C7, S6: stores a well-formed alt text and credit with no NUL                               |
| X058 | prepare.ts | every surrogate half, pairs too               | C7, S6: stores a well-formed alt text and credit with no NUL                               |
| X059 | prepare.ts | NUL kept                                      | C7, S6: stores a well-formed alt text and credit with no NUL                               |
| X060 | prepare.ts | only the first NUL                            | C7, S6: stores a well-formed alt text and credit with no NUL                               |
| X061 | prepare.ts | NUL to a space                                | C7, S6: stores a well-formed alt text and credit with no NUL                               |
| X062 | prepare.ts | other controls removed                        | C7, S6: stores a well-formed alt text and credit with no NUL                               |
| X063 | prepare.ts | blank tested before the NUL goes              | C7, S6: stores a well-formed alt text and credit with no NUL                               |
| X064 | prepare.ts | blank counts                                  | takes texts and the address from the first use that has them, and none from a Media link   |
| X065 | prepare.ts | empty counts                                  | takes texts and the address from the first use that has them, and none from a Media link   |
| X066 | prepare.ts | text type test gone                           | takes texts and the address from the first use that has them, and none from a Media link   |
| X067 | prepare.ts | alt raw                                       | C7, S6: stores a well-formed alt text and credit with no NUL                               |
| X068 | prepare.ts | credit raw                                    | C7, S6: stores a well-formed alt text and credit with no NUL                               |
| X069 | prepare.ts | last alt in a document wins                   | takes texts and the address from the first use that has them, and none from a Media link   |
| X070 | prepare.ts | limit gone                                    | S3: stops at the 5,001st picture, and reads no document after it                           |
| X071 | prepare.ts | limit '>'                                     | S3: stops at the 5,001st picture, and reads no document after it                           |
| X072 | prepare.ts | limit a document                              | S3: stops at the 5,001st picture, and reads no document after it                           |
| X073 | prepare.ts | limit at the picture's path                   | S3: stops at the 5,001st picture, and reads no document after it                           |
| X074 | prepare.ts | reads on after the limit                      | S3: stops at the 5,001st picture, and reads no document after it                           |
| X075 | prepare.ts | stops at any refusal                          | lists every problem of every document, and returns no row beside an issue                  |
| X076 | prepare.ts | asset not recorded                            | tells pages apart by type and language, and checks the address before the group            |
| X077 | prepare.ts | picture not recorded                          | holds the limits of 2,000 documents and 5,000 pictures, and ids of 64 letters              |
| X078 | prepare.ts | a picture a use                               | takes texts and the address from the first use that has them, and none from a Media link   |
| X079 | prepare.ts | pictures of the documents before              | takes texts and the address from the first use that has them, and none from a Media link   |
| X080 | prepare.ts | use not recorded                              | a refused file > is named at its first use                                                 |
| X081 | prepare.ts | file name of its own segment                  | takes texts and the address from the first use that has them, and none from a Media link   |
| X082 | prepare.ts | assets in another order                       | takes texts and the address from the first use that has them, and none from a Media link   |
| X083 | prepare.ts | pictures empty                                | holds the limits of 2,000 documents and 5,000 pictures, and ids of 64 letters              |
| X084 | prepare.ts | alternates empty                              | C5: puts a later translation in the group of the held ones                                 |
| X085 | prepare.ts | uses shared with the document                 | C4: gives each document its own view of a picture, and the first of each in all            |
| X086 | prepare.ts | uses array shared                             | C4: gives each document its own view of a picture, and the first of each in all            |
| X087 | prepare.ts | alt of the first document only                | C4: gives each document its own view of a picture, and the first of each in all            |
| X088 | prepare.ts | credit of the first document only             | C4: gives each document its own view of a picture, and the first of each in all            |
| X089 | prepare.ts | alt of the last document                      | C4: gives each document its own view of a picture, and the first of each in all            |
| X090 | prepare.ts | credit of the last document                   | C4: gives each document its own view of a picture, and the first of each in all            |
| X091 | prepare.ts | uses of the first document only               | C4: gives each document its own view of a picture, and the first of each in all            |
| X092 | prepare.ts | later document replaces                       | C4: gives each document its own view of a picture, and the first of each in all            |
| X093 | prepare.ts | stand-in accepted                             | T2: refuses an address on the stand-in host that is already in the input > https://cms.... |
| X094 | prepare.ts | stand-in by its start                         | T2: refuses an address on the stand-in host that is already in the input > HTTPS://CMS.... |
| X095 | prepare.ts | stand-in by its text                          | T2: refuses an address on the stand-in host that is already in the input > HTTPS://CMS.... |
| X096 | prepare.ts | stand-in by origin                            | T2: refuses an address on the stand-in host that is already in the input > http://cms.i... |
| X097 | prepare.ts | stand-in by a suffix                          | T2: refuses an address on the stand-in host that is already in the input > and no other... |
| X098 | prepare.ts | no base: a protocol-relative address passes   | T2: refuses an address on the stand-in host that is already in the input > //cms.invali... |
| X099 | prepare.ts | base is the stand-in: relative refused        | holds the limits of 2,000 documents and 5,000 pictures, and ids of 64 letters              |
| X100 | prepare.ts | unparsable refused                            | T2: refuses an address on the stand-in host that is already in the input > and no other... |
| X101 | prepare.ts | stand-in under another code                   | T2: refuses an address on the stand-in host that is already in the input > https://cms.... |
| X102 | prepare.ts | list index lost                               | T2: refuses an address on the stand-in host that is already in the input > https://cms.... |
| X103 | prepare.ts | lists not walked                              | tells pages apart by type and language, and checks the address before the group            |
| X104 | prepare.ts | only the first level                          | tells pages apart by type and language, and checks the address before the group            |
| X105 | prepare.ts | origin not put in front                       | tells pages apart by type and language, and checks the address before the group            |
| X106 | prepare.ts | path without the key                          | T2: refuses an address on the stand-in host that is already in the input > https://cms.... |
| X107 | prepare.ts | stand-in type test gone                       | T2: refuses an address on the stand-in host that is already in the input > https://cms.... |
| X108 | prepare.ts | stand-in under a url key only                 | T2: refuses an address on the stand-in host that is already in the input > https://cms.... |
| X109 | prepare.ts | origin before a string of any key             | S7: repeats no value of a Select                                                           |
| X110 | prepare.ts | origin before any path                        | takes a relative address inside a picture                                                  |
| X111 | prepare.ts | the checked copy is stored                    | keeps what is not a file, a link's own words, and every key of a file                      |
| X112 | prepare.ts | the stored data is checked                    | tells pages apart by type and language, and checks the address before the group            |
| X113 | prepare.ts | leftovers replaced by a spread                | C2: lists 199,998 leftovers, as many as the validator lets through                         |
| X114 | prepare.ts | leftover paths without their document         | writes every column, with one reading of the clock                                         |
| X115 | prepare.ts | leftovers gone                                | writes every column, with one reading of the clock                                         |
| X116 | prepare.ts | assets of all documents: only the first's     | takes texts and the address from the first use that has them, and none from a Media link   |
| X117 | prepare.ts | rewrite path                                  | S1: takes an address of 2,048 characters and refuses one of 2,049                          |
| X118 | prepare.ts | stand-in path                                 | T2: refuses an address on the stand-in host that is already in the input > https://cms.... |
| X119 | run.ts     | held crops not checked                        | C1: checks each crop of a held picture against its size                                    |
| X120 | run.ts     | fetched crops not checked                     | a refused file > is named at the use whose crop is outside                                 |
| X121 | run.ts     | crop before the held name                     | C1: tests a held picture's name before its crop                                            |
| X122 | run.ts     | only the first use                            | a refused file > is named at the use whose crop is outside                                 |
| X123 | run.ts     | stops at a use with no crop                   | a refused file > is named at the use whose crop is outside                                 |
| X124 | run.ts     | x not counted                                 | a refused file > is named at the use whose crop is outside                                 |
| X125 | run.ts     | y not counted                                 | C1: checks each crop of a held picture against its size                                    |
| X126 | run.ts     | width not counted                             | a refused file > is named at the use whose crop is outside                                 |
| X127 | run.ts     | height not counted                            | C1: checks each crop of a held picture against its size                                    |
| X128 | run.ts     | width '<'                                     | C1: checks each crop of a held picture against its size                                    |
| X129 | run.ts     | height '<'                                    | C1: checks each crop of a held picture against its size                                    |
| X130 | run.ts     | width and height swapped                      | C1: checks each crop of a held picture against its size                                    |
| X131 | run.ts     | either side is enough                         | a refused file > is named at the use whose crop is outside                                 |
| X132 | run.ts     | null width passes                             | a refused file > with no size takes no crop                                                |
| X133 | run.ts     | null width test gone                          | **green**, equivalent: a crop is at least 1 wide, so it never fits in 0                    |
| X134 | run.ts     | null height test gone                         | **green**, equivalent: a crop is at least 1 high, so it never fits in 0                    |
| X135 | run.ts     | crop at the first use                         | a refused file > is named at the use whose crop is outside                                 |
| X136 | run.ts     | crop code                                     | a refused file > is named at the use whose crop is outside                                 |
| X137 | run.ts     | held conflict code                            | a refused file > is named at its first use when another name is held, and keeps an Asse... |
| X138 | run.ts     | pictures of every document                    | C4: lets a page that is not written change nothing about a picture                         |
| X139 | run.ts     | wanted from the whole input                   | C4: lets a page that is not written change nothing about a picture                         |
| X140 | run.ts     | groups not adopted                            | C5: puts a later translation in the group of the held ones                                 |
| X141 | run.ts     | adopted group not used                        | C5: puts a later translation in the group of the held ones                                 |
| X142 | run.ts     | adopted by the page, not its group            | C5: keeps pages of one new group together when one of them names a held page               |
| X143 | run.ts     | held id for its group                         | C5: puts a later translation in the group of the held ones                                 |
| X144 | run.ts     | only the first 50 translations                | C5: finds translations and groups past the first 50                                        |
| X145 | run.ts     | translations not made unique                  | C5: asks for each translation and each group once                                          |
| X146 | run.ts     | translations of the first page only           | C5: puts a later translation in the group of the held ones                                 |
| X147 | run.ts     | stops at a translation not held               | C5: puts a later translation in the group of the held ones                                 |
| X148 | run.ts     | split not refused                             | C5: refuses a page whose translations are held in two groups                               |
| X149 | run.ts     | split judged by the page's own group          | C5: puts a later translation in the group of the held ones                                 |
| X150 | run.ts     | first held group wins                         | **green**, equivalent: the test above it lets through only the same group                  |
| X151 | run.ts     | adopted under the page's id                   | C5: puts a later translation in the group of the held ones                                 |
| X152 | run.ts     | split code                                    | C5: refuses a page whose translations are held in two groups                               |
| X153 | run.ts     | split path                                    | C5: refuses a page whose translations are held in two groups                               |
| X154 | run.ts     | group index among the new                     | C5: refuses a page whose translations are held in two groups                               |
| X155 | run.ts     | held languages not read                       | C5: refuses a second page of one language in a held group                                  |
| X156 | run.ts     | held languages of the first 50                | C5: finds translations and groups past the first 50                                        |
| X157 | run.ts     | held languages of the old groups              | C5: finds translations and groups past the first 50                                        |
| X158 | run.ts     | group names not made unique                   | C5: asks for each translation and each group once                                          |
| X159 | run.ts     | language clash not refused                    | C5: refuses a second page of one language in a held group                                  |
| X160 | run.ts     | new pages not added to the taken              | C5: refuses a second page of one language in a held group                                  |
| X161 | run.ts     | clash without the language                    | C5: puts a later translation in the group of the held ones                                 |
| X162 | run.ts     | clash without the group                       | writes at most 50 rows a statement, and finds more than 50 held rows                       |
| X163 | run.ts     | clash code                                    | C5: refuses a second page of one language in a held group                                  |
| X164 | run.ts     | clash path                                    | C5: refuses a second page of one language in a held group                                  |
| X165 | run.ts     | groups before the address test                | C5: tests a held address before a held group                                               |
