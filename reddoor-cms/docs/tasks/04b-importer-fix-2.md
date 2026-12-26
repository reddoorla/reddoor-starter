# Task 04b, fix 2: round 2's rulings

Round 2 of reddoorla/reddoor-starter#272 was dirty: two security majors that fix 1 caused, and
eight surviving mutants. The rulings are in the workspace's
`plans/2026-12-23-reddoor-cms/pr-reviews/272-rounds.md`. This fix was built by the lead session.

## What changed

| Finding   | File                                         | Change                                                                                                                                                                                                                                       |
| --------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R2-S1     | `fetch.ts`                                   | **Cut.** The file is byte for byte what it was at `cd8f9eb`: no race against the timer, and `cancel()` awaited again. Fix 1's three C6 rows are gone from `import-fix1.test.ts`. C6 is open again as a minor: reddoorla/reddoor-starter#273. |
| R2-S2, N1 | `prepare.ts`, `isStandIn`                    | One parse. An address is read alone when it parses alone, and against the site only when it does not; the host is compared without its trailing dots.                                                                                        |
| R2-S3     | `prepare.ts`, `rewrite` and `fileObject`     | Inside a picture (a file that is not a Media link), an address under `url` that has no scheme and resolves to another host is refused as `foreign_asset` at `<place>/url`. A picture's `linkTo` is a link and is left alone.                 |
| R2-S4     | `prepare.ts`, `OWN_MESSAGES`                 | `span_range` gets the importer's own message, the seventh code of S7's class.                                                                                                                                                                |
| R2-C1     | `prepare.ts`, `outerKeys`                    | `alternate_languages` with more than 200 entries (`MAX_ALTERNATES`) is `bad_document`.                                                                                                                                                       |
| N2 to N5  | `import-extra2.test.ts`                      | The round 2 tests reviewer's eight tests, folded in unchanged, with the rows of this fix after them.                                                                                                                                         |
| N6        | `04b-importer-fix-1-scripts/mutants.mjs.txt` | R31 and R47 point at names that exist. Both are red.                                                                                                                                                                                         |

## Who judges an address, and with what

The round 2 defect was two parsers reading one address. Every place the importer or task 01's
validator judges an address, after this fix:

| Place                                        | Asked about                                       | Parser                                                                                 |
| -------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `urls.ts`, `parseAssetUrl`                   | a file's address, to fetch it                     | `new URL(raw)`, no base                                                                |
| `prepare.ts`, `isStandIn` (in `withOrigin`)  | every string of the rewritten data                | `new URL(url)`; `new URL(url, site)` only when that fails                              |
| `prepare.ts`, `leavesSite` (in `rewrite`)    | a `url` inside a picture                          | the same function, and only when the address fails alone                               |
| `prepare.ts`, `ownAsset` (step 3's callback) | what the validator calls an absolute web address  | `new URL(url)`, no base; the origin must be the stand-in's                             |
| `validate.ts`, `isAbsoluteWebUrl`            | an image's `url`, and each `url` beneath an image | `URL.canParse(url)`, no base                                                           |
| `validate.ts`, `isSafeHref`                  | a link's `url`                                    | the scheme by a regular expression, after C0 controls are dropped, then `URL.canParse` |

`isStandIn` now agrees with `isAbsoluteWebUrl` and `ownAsset` on every address that parses alone,
which is what round 2's spellings were. `isSafeHref` drops control characters first: the one
spelling that only it reads as the stand-in host is in "Not covered".

## Measured

Each spelling, in a picture's `edit.url` and in a Web link, through `prepareDocuments` on contact
(`04b-importer-fix-2-scripts/spellings-probe.test.ts.txt`, run on this fix):

| Host part of the address                                                               | Picture                     | Web link           |
| -------------------------------------------------------------------------------------- | --------------------------- | ------------------ |
| `https://cms.invalid`, `https:cms.invalid`, `https:/cms.invalid`, `HTTPS:\cms.invalid` | `foreign_asset`             | `foreign_asset`    |
| `https:///cms.invalid`, `http:cms.invalid`, `https://cms.invalid:8443`                 | `foreign_asset`             | `foreign_asset`    |
| `https://cms.invalid.`, `https://cms.invalid..`, `https://CMS.INVALID`                 | `foreign_asset`             | `foreign_asset`    |
| `https://cms%2Einvalid`, `https://cms。invalid`, `https://user@cms.invalid`            | `foreign_asset`             | `foreign_asset`    |
| a leading space, a tab inside the scheme                                               | `foreign_asset`             | `foreign_asset`    |
| `//cms.invalid`, `/\cms.invalid`, a tab then `//cms.invalid`                           | `foreign_asset`             | `foreign_asset`    |
| `\\cms.invalid`, `ftp://cms.invalid`                                                   | `bad_link_scheme` (task 01) | `bad_link_scheme`  |
| `//evil.example`, `/\evil.example`, a tab then `//evil.example`                        | `foreign_asset`             | stored: a link may |
| `https:evil.example`                                                                   | `foreign_asset` (task 01)   | stored: a link may |
| `\\evil.example`                                                                       | `bad_link_scheme` (task 01) | `bad_link_scheme`  |
| nothing, or `/local`                                                                   | stored                      | stored             |
| `https://cms<U+0001>.invalid`                                                          | stored                      | stored             |

Memory, with the round 2 security reviewer's probe (`04b-importer-review-2/sec-leak.ts.txt`: 30
files of 20 MB through the fetcher, garbage collected after every fifth): 20 MB of array buffers
held at every reading, 5 to 30 files. The reviewer measured 1,178 MB held on fix 1's code after 60
files of 19 MB through `importDocuments`, and 38 MB on the code this fix returns to.

## Mutants of this fix's lines

Run with `04b-importer-fix-2-scripts/mutants.py.txt` over `mutants.json.txt`, each against the
four import test files on a `file:` database, after the unmutated run passed (321 tests).

| Id   | Mutant                                               | Result |
| ---- | ---------------------------------------------------- | ------ |
| Z01  | `parsed`: always against the site                    | red    |
| Z02  | `parsed`: never against the site                     | red    |
| Z03  | `hostOf`: trailing dots kept                         | red    |
| Z04  | `hostOf`: one trailing dot dropped                   | red    |
| Z05  | `isStandIn`: the host with its port                  | red    |
| Z06  | `leavesSite`: judges an address with a scheme too    | red    |
| Z07  | `leavesSite`: never                                  | red    |
| Z08  | `leavesSite`: every relative address                 | red    |
| Z09  | `rewrite`: refuses outside a picture too             | red    |
| Z10  | `rewrite`: not carried below the first level         | red    |
| Z10b | `rewrite`: not carried into a list                   | red    |
| Z11  | `fileObject`: `linkTo` judged as a picture's address | red    |
| Z12  | `fileObject`: a Media link judged as a picture       | red    |
| Z13  | `fileObject`: never in a picture                     | red    |
| Z14  | alternates: 200 refused                              | red    |
| Z15  | alternates: no limit                                 | red    |
| Z16  | `span_range`: the validator's message                | red    |
| Z17  | `isStandIn`: the host ends with the stand-in         | red    |
| Z18  | `isStandIn`: the host holds the stand-in             | red    |
| Z19  | `isStandIn`: never                                   | red    |
| Z20  | the refusal's path without `/url`                    | red    |
| R31  | set A, re-pointed: rect refusal at the first use     | red    |
| R47  | set A, re-pointed: index among the new documents     | red    |

Fix 1's mutants X020 to X030 were of the race in `fetch.ts`. Those lines are gone, so they no
longer match.

## Not covered

- **C6 is open again** (reddoorla/reddoor-starter#273): a `fetch` passed in whose body ignores
  the abort signal can leave an import waiting. Node's own `fetch` ends the read at the time-out.
- `https://cms<U+0001>.invalid/…` is stored, in a picture's `edit.url` and in a link. No URL parser
  reads it as an address at all (a control character is not allowed in a host); only `isSafeHref`,
  which drops the character before it looks at the scheme, lets it past as a link.
- An address with a scheme inside a picture, in a field the schema does not know, is not judged:
  the validator checks pictures only in the fields it knows. A field the schema does not know is
  rendered by no component.
- A picture's address with a scheme that is not `http` or `https` (`mailto:`, `data:`) is stored,
  as before: task 01 asks `isOwnAsset` only about web addresses.
- Task 01's validator is not changed.
