# Task 05, fix 1: round 1 of review on reddoorla/reddoor-starter#271

You apply a measured patch to `d3115fa` on the task branch, check it, and commit it. Nothing here
is left for you to design. The findings and rulings are in
`plans/2026-12-23-reddoor-cms/pr-reviews/271-rounds.md` of the workspace repository.

## What to do

1. From the repository root, at `d3115fa` with a clean tree:
   `git apply --check /tmp/claude-0/s/703445527122/scratchpad/f05-1/fix-1.patch`, then the same
   without `--check`. If the check fails, stop and say so; do not merge by hand.
2. In `reddoor-cms/`, on Node 24 and with `SQLD_BIN` set to a local sqld: `pnpm install
--frozen-lockfile`, then `pnpm verify`. Expect 17 files and 1,495 tests passing (it was 15 and
   1,327). Without an sqld, 10 of the new rows are skipped; do not report from such a run.
3. `git status` must show exactly the seven files below, and no edit to `client.test.ts`,
   `sign.test.ts` or `packages/sveltekit/src/index.test.ts`.
4. Commit as your instructions say.

Departures: none expected. Report any.

## What changes

Paths are under `reddoor-cms/packages/core/src/`.

| Finding              | File                                   | Change                                                                                                                                                                                                                                              |
| -------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C-1                  | `client/client.ts`, `client/errors.ts` | `data` and `tags` are read with `cast(… as blob)`, not `as text`. `parseStored` decodes the bytes as strict UTF-8 and parses them. A failure throws `StoredDataError`                                                                               |
| C-2                  | `client/client.ts`                     | The two link-target statements select `data` only for the types in `read.fetch`; the statement for links inside fetched data selects none                                                                                                           |
| C-3                  | `client/client.ts`                     | `prismicDate` rewrites only an ISO date and time with a zone, on a day the calendar has. Other text is returned as stored                                                                                                                           |
| C-4                  | `client/client.ts`                     | `sortDocs` runs on the stored rows, before the envelopes are made, and compares the stored dates                                                                                                                                                    |
| C-5                  | `client/client.ts`                     | A type, uid, id or lang holding half a surrogate pair matches nothing. No statement is sent                                                                                                                                                         |
| C-8                  | `client/params.ts`                     | A key other than `field` and `direction` in an ordering object is refused: `orderings: the key "directon" is not supported.` It comes before the other ordering refusals. A key holding `undefined` counts as absent, as rule 14 has it for options |
| S1                   | `client/routes.ts`                     | `lang` is encoded as `uid` is. A filled part that is empty, `.` or `..` makes the address null                                                                                                                                                      |
| S2                   | `client/params.ts`                     | A `fetchLinks` name already listed is skipped                                                                                                                                                                                                       |
| S4                   | `media/sign.ts`                        | A signature that is no string is false. The declared type is unchanged                                                                                                                                                                              |
| S3, T1 to T6         | `client/client-extra.test.ts`          | The tests reviewer's 94 rows, two of them changed (below)                                                                                                                                                                                           |
| S5, T7, and each fix | `client/client-fix1.test.ts`           | 74 new rows                                                                                                                                                                                                                                         |

## C-1: why the process died

SQLite takes `CAST(blob AS TEXT)` without checking the bytes, so the result is a TEXT value that
is not UTF-8. The native driver, `libsql` 0.9.30, turns a TEXT value into a Rust string in
`src/value.rs:237` with `unwrap()`, which panics on it. A `file:` database runs the driver inside
Node, so the panic ends the process and no `catch` sees it. Over sqld the panic is in the server's
request, which answers HTTP 500. The column's own bytes were never the trouble. Measured with one
statement a process, on `{"name":"<FF>"}`:

| Stored how        | Read as                         | `file:`      | sqld     |
| ----------------- | ------------------------------- | ------------ | -------- |
| bound as bytes    | `cast(data as text)`            | process ends | HTTP 500 |
| bound as bytes    | `data`, or `cast(data as blob)` | 12 bytes     | 12 bytes |
| `cast(? as text)` | `data`, or `cast(data as text)` | process ends | HTTP 500 |
| `cast(? as text)` | `cast(data as blob)`            | 12 bytes     | 12 bytes |

So dropping the cast is not enough, and the cast to `blob` covers both ways of storing. The driver
hands back an `ArrayBuffer` on both. It costs nothing against sqld's response limit, which counts
stored bytes: 9.95 MB of plain rows fit either way, and 10.00 MB against 9.70 MB of CalTex's.

**What a caller gets.** A rejected promise: an `Error` named `StoredDataError`, `code`
`INVALID_STORED_JSON`, message `The published data of document "X" cannot be read as UTF-8 JSON.`
(or `tags`). The same for bytes that are UTF-8 and not JSON. The row is not skipped, because rule 12
keeps `NotFoundError` for "nothing matches", and the brief wants a fault to show at the build
(decision 5): a skipped row would be a 404 for a published page, or a page gone from the sitemap.
One such row rejects any call whose rows include it. A page that only links to it is served, unless
`fetchLinks` asks for its type or its `tags` are the bad column. The class is not exported, since
rule K1 fixes the exports; callers read `code`.

## Before and after

The reviewers' own scripts, unchanged, on `d3115fa` and on the patched copy.

| Finding | Reproduction                                    | Before                                   | After                           |
| ------- | ----------------------------------------------- | ---------------------------------------- | ------------------------------- |
| C-1     | page linking to a bad-bytes row, `file:`        | process ends                             | page returned, link filled      |
| C-1     | the same, sqld                                  | `LibsqlError`, HTTP 500                  | page returned, link filled      |
| C-1     | reading the bad-bytes row itself, both          | process ends; HTTP 500                   | `INVALID_STORED_JSON`           |
| C-2     | page linking to 12 documents of 1 MB, sqld      | `RESPONSE_TOO_LARGE`                     | returned, 12 links              |
| C-3     | `Draft 3`                                       | `2001-03-01T00:00:00+0000`               | `Draft 3`                       |
| C-3     | `7`                                             | `2001-07-01T00:00:00+0000`               | `7`                             |
| C-3     | `2026-01-01 09:00:00`                           | `2026-01-01T09:00:00+0000`               | as stored                       |
| C-3     | `2026-02-30T00:00:00Z` (new)                    | `2026-03-02T00:00:00+0000`               | as stored                       |
| C-4     | `a` at `.100Z`, `b` at `.900Z`, first date desc | `a b`                                    | `b a`                           |
| C-5     | `getByUID("thing", "\ud800")`, sqld             | `LibsqlError`, HTTP 400                  | `NotFoundError`                 |
| C-8     | `{ field, directon: "desc" }`                   | sorted ascending                         | `QueryError`                    |
| S1      | lang `/evil.example`, `/:lang/:uid`             | `//evil.example/L1`, host `evil.example` | `/%2Fevil.example/L1`, our host |
| S1      | lang `\evil.example`, the same route            | `/\evil.example/BS`, host `evil.example` | `/%5Cevil.example/BS`, our host |
| S1      | lang `x?y#z`, the same route                    | `/x?y#z/Q`                               | `/x%3Fy%23z/Q`                  |
| S1      | uid empty, `/:uid/about`                        | `//about`, host `about`                  | null                            |
| S1      | uid `..`, `/x/:uid`                             | `/x/..`                                  | null                            |
| S2      | 5,000 repeated names, 2,000 blocks              | 11.3 s                                   | 9 ms                            |
| S2      | 60,000 repeated names                           | out of memory, exit 134                  | 59 ms                           |
| S4      | `null`, `undefined`, `7`, `{}`                  | `TypeError`                              | false                           |
| S4      | the signature's bytes as an array               | true                                     | false                           |

Three results that also moved, each a consequence of a ruling:

- **C-1.** JSON followed by a NUL and more text, which the table accepts, read as the JSON alone
  over `file:` and threw a `SyntaxError` over sqld. Now both give `INVALID_STORED_JSON`.
- **C-5.** Over `file:` the driver turned a lone half into U+FFFD, so `a\ud800` found a document
  whose uid is `a` and U+FFFD. Now it finds nothing.
- **C-4.** Stored dates compare as text, as the default order of rule 20 already does. Two dates
  with different zones therefore no longer sort by instant. Writers use `toISOString()`.

## Existing and extra rows changed

- `client.test.ts`, `sign.test.ts`, `packages/sveltekit/src/index.test.ts`: none. All 199 rows pass.
- The reviewer's `extra.test.ts`: 92 of 94 rows passed as written. Two pinned what S1 changes, an
  empty uid on `/x/:uid` and on `/x/:uid?`: both expected `/x/` and now expect null. The comment
  at the top saying where to put the file is gone too.
- With `r.document_id = d.id` dropped from `loadAlternates` (S3 and T1), one extra row goes red.

## Mutations of the changed lines

Run over `client.test.ts`, `client-extra.test.ts`, `client-fix1.test.ts` and `sign.test.ts`, with
sqld. 58 of 59 are red. **M18 stays green because it changes nothing a test can see:** V8's `Date`
refuses an ISO date with anything after its zone, so the next line returns the text as stored. A
search of 347,053 endings found none it accepts. The anchor stays, so that the pattern does not
lean on that.

| #   | Finding | Mutation                                        | Result            | Failing rows by file                       |
| --- | ------- | ----------------------------------------------- | ----------------- | ------------------------------------------ |
| M1  | C-1     | Read data as text again                         | red, 164 failing  | client-extra 55, client 109                |
| M2  | C-1     | Read data with no cast                          | red, 164 failing  | client-extra 55, client-fix1 1, client 108 |
| M3  | C-1     | Read tags as text again                         | red, 165 failing  | client-extra 55, client-fix1 1, client 109 |
| M4  | C-1     | Read tags with no cast                          | red, 164 failing  | client-extra 55, client-fix1 1, client 108 |
| M5  | C-1     | Decode bad bytes to U+FFFD instead of refusing  | red, 6 failing    | client-fix1 6                              |
| M6  | C-1     | Let the decoder's or the parser's own error out | red, 8 failing    | client-fix1 8                              |
| M7  | C-1     | Name the wrong column for data                  | red, 8 failing    | client-fix1 8                              |
| M8  | C-1     | Name the wrong column for tags                  | red, 2 failing    | client-fix1 2                              |
| M9  | C-1     | Another code                                    | red, 8 failing    | client-fix1 8                              |
| M10 | C-1     | No error name                                   | red, 8 failing    | client-fix1 8                              |
| M11 | C-2     | Load every target's data                        | red, 5 failing    | client-fix1 5                              |
| M12 | C-2     | Load no target's data                           | red, 12 failing   | client-extra 2, client-fix1 5, client 5    |
| M13 | C-2     | Load all targets' data once fetchLinks is given | red, 4 failing    | client-fix1 4                              |
| M14 | C-2     | Load the data of targets inside fetched data    | red, 2 failing    | client-fix1 2                              |
| M15 | C-2     | Parse data that was not loaded                  | red, 42 failing   | client-extra 3, client-fix1 26, client 13  |
| M16 | C-3     | No shape test                                   | red, 8 failing    | client-fix1 8                              |
| M17 | C-3     | No start anchor                                 | red, 1 failing    | client-fix1 1                              |
| M18 | C-3     | No end anchor                                   | green, equivalent |                                            |
| M19 | C-3     | Zone optional                                   | red, 1 failing    | client-fix1 1                              |
| M20 | C-3     | Only Z as a zone                                | red, 4 failing    | client-fix1 3, client 1                    |
| M21 | C-3     | Colon in the zone required                      | red, 1 failing    | client-fix1 1                              |
| M22 | C-3     | Seconds required                                | red, 1 failing    | client-fix1 1                              |
| M23 | C-3     | Exactly three digits of fraction                | red, 1 failing    | client-fix1 1                              |
| M24 | C-3     | A space in place of T                           | red, 1 failing    | client-fix1 1                              |
| M25 | C-3     | No test that the date can be read               | red, 2 failing    | client-fix1 2                              |
| M26 | C-3     | No calendar test                                | red, 2 failing    | client-fix1 2                              |
| M27 | C-3     | Cut at 19 characters again                      | red, 1 failing    | client-fix1 1                              |
| M28 | C-3     | Calendar test on the instant, not the day       | red, 3 failing    | client-fix1 3                              |
| M29 | C-4     | Order on the written dates again                | red, 2 failing    | client-fix1 2                              |
| M30 | C-4     | The two dates swapped                           | red, 6 failing    | client-fix1 2, client 4                    |
| M31 | C-4     | No ordering                                     | red, 36 failing   | client-extra 15, client-fix1 3, client 18  |
| M32 | C-5     | No test for ill-formed text                     | red, 2 failing    | client-fix1 2                              |
| M34 | C-5     | Refuse whole pairs too                          | red, 2 failing    | client-fix1 2                              |
| M35 | C-5     | High halves only                                | red, 2 failing    | client-fix1 2                              |
| M36 | C-5     | Low halves only                                 | red, 2 failing    | client-fix1 2                              |
| M37 | C-5     | Do not test the type                            | red, 2 failing    | client-fix1 2                              |
| M38 | C-5     | Do not test the uid                             | red, 2 failing    | client-fix1 2                              |
| M39 | C-5     | Do not test the id                              | red, 2 failing    | client-fix1 2                              |
| M40 | C-5     | Do not test the lang                            | red, 2 failing    | client-fix1 2                              |
| M41 | C-8     | No refusal of unknown keys                      | red, 1 failing    | client-fix1 1                              |
| M42 | C-8     | Refuse a key that holds undefined               | red, 1 failing    | client-fix1 1                              |
| M43 | C-8     | Ignore case in the known keys                   | red, 1 failing    | client-fix1 1                              |
| M44 | C-8     | Refuse direction                                | red, 7 failing    | client-extra 4, client-fix1 1, client 2    |
| M45 | C-8     | Let a key that holds null through               | red, 1 failing    | client-fix1 1                              |
| M46 | S1      | Allow an empty part                             | red, 6 failing    | client-extra 2, client-fix1 4              |
| M47 | S1      | Allow .                                         | red, 3 failing    | client-fix1 3                              |
| M48 | S1      | Allow ..                                        | red, 3 failing    | client-fix1 3                              |
| M49 | S1      | Refuse ... too                                  | red, 1 failing    | client-fix1 1                              |
| M50 | S1      | Encode nothing                                  | red, 21 failing   | client-extra 2, client-fix1 6, client 13   |
| M51 | S1      | :lang as stored again                           | red, 4 failing    | client-fix1 4                              |
| M52 | S1      | :lang? as stored again                          | red, 3 failing    | client-fix1 3                              |
| M53 | S1      | :uid not checked                                | red, 4 failing    | client-extra 1, client-fix1 3              |
| M54 | S1      | :uid? not checked                               | red, 4 failing    | client-extra 1, client-fix1 3              |
| M55 | S1      | :lang not checked                               | red, 2 failing    | client-fix1 2                              |
| M56 | S1      | :lang? not checked                              | red, 2 failing    | client-fix1 2                              |
| M57 | S2      | List a repeated name again                      | red, 1 failing    | client-fix1 1                              |
| M58 | S2      | Compare with the last name only                 | red, 1 failing    | client-fix1 1                              |
| M59 | S4      | No type test                                    | red, 1 failing    | client-fix1 1                              |
| M60 | S4      | Refuse only null and undefined                  | red, 1 failing    | client-fix1 1                              |

The S5 mutants, on lines this fix does not change:

| #   | Finding | Mutation                           | Result            | Failing rows by file    |
| --- | ------- | ---------------------------------- | ----------------- | ----------------------- |
| S5a | S5      | in for hasOwn: an ordering's type  | red, 1 failing    | client-extra 1          |
| S5b | S5      | in for hasOwn: an ordering's field | red, 1 failing    | client-extra 1          |
| S5c | S5      | in for hasOwn: a fetchLinks type   | red, 2 failing    | client-fix1 1, client 1 |
| S5d | S5      | in for hasOwn: a fetchLinks field  | red, 2 failing    | client-fix1 1, client 1 |
| S5e | S5      | in for hasOwn: a fetched field     | red, 1 failing    | client-extra 1          |
| S5f | S5      | in for hasOwn: a sorted field      | green, equivalent |                         |
| S5g | S5      | 65 characters in an asset id       | red, 1 failing    | client-extra 1          |
| S5h | S5      | No end anchor on a stored address  | red, 3 failing    | client-extra 3          |
| S5i | S5      | Shorter prefix for a file          | red, 1 failing    | client-extra 1          |

S5f changes nothing: a plain object inherits only functions and objects, and the sort key takes
only text, numbers, booleans and arrays.

## Not in the patch, for the lead

- **`docs/tasks/05-client.md` still states the old rules.** Rule 5 says `CAST … AS TEXT`; rule 13
  (ill-formed text), 17 (`:lang` as it is; empty and dot parts), 19 (what counts as a date), 21
  (the new refusal, and which dates are compared) and 23 to 24 (when a target's data is read) need
  a sentence each.
- **Other text columns.** `documents.uid`, `lang`, `type`, `locale_group`, `id` and the two dates
  are still read as text. Bytes bound to `uid` come back as an `ArrayBuffer` and do no harm to the
  process, but `cast(x'ff41' as text)` written into it ends the process (`file:`) or gives HTTP 500
  (sqld), measured at the driver. That takes hand-written SQL; a bound value cannot do it.
  Covering it means casting and decoding seven more columns in two statements.
