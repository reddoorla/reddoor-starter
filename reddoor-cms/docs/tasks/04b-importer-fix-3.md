# Task 04b, fix 3: round 3's source findings, by a redesign

Round 3 reviewed fix 2 alone. Its source lens found two stored addresses and two notes. One was in
fix 2's own lines, so the mechanism was redesigned, not patched. Built by the lead session.

## Round 3's source findings

| Id  | Reviewer's label | Finding                                                                                                                                                                                            | Caused by fix 2?          |
| --- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| S1  | major            | An image block in a field the schema knows, with `edit: { url: "https://evil.example/x.jpg" }` (or `thumb: { url }` with no dimensions), is stored. The validator judges a block's own `url` only. | No: the same at `ec0d6d0` |
| S2  | major            | A view that calls itself a Media link (`thumb: { …file, link_type: "Media", edit: { url: "//evil.example/x.jpg" } }`) is stored: fix 2 judged nothing inside a Media link.                         | A gap in fix 2's lines    |
| S3  | nit              | `edit.url` of `//site.invalid/x.jpg` is stored: it is the host fix 2 read addresses against.                                                                                                       | Yes                       |
| S4  | minor            | Fix 2's record: "each `url` beneath an image" is false for blocks, and `isSafeHref` judges every `url`, not only a link's.                                                                         | Yes                       |

## What changed

Fix 2 asked, inside a picture, "does this address with no scheme leave the site?" and left an
address with a scheme to the validator. Fix 3 asks one question inside **every file** (a picture, a
view, a Media link), at any depth, of every `url` that is not a file's own and is not under
`linkTo`: **does it stay on the site?** An address stays when it has no scheme and, read against
two different sites, lands on each. Anything else is `foreign_asset` at `<place>/url`.

- `leavesSite` and `isPicture` are gone. `staysOnSite` is new, in `prepare.ts`.
- An address with a scheme inside a file is refused by the importer, in a known field or not (S1).
- A Media link is a file like any other (S2).
- Two sites, so no host is a way through (S3).
- Every such address of a document is listed, not only the first, and a later refusal of the same
  document comes after them. `import-extra.test.ts`'s "lists every problem of every document" is
  unchanged and passes.
- No existing test changed. Fix 2's rows in `import-extra2.test.ts` are rewritten for the new rule.

This corrects fix 2's record (S4): the validator's `isAbsoluteWebUrl` judges an Image field's `url`
and each `url` beneath an Image field, and an image block's own `url`, not what lies beneath a
block. `isSafeHref` judges every object that has a `url`.

## What a file may hold under `url`, after this fix

| Address inside a file (not its own, not under `linkTo`)                          | Result                          |
| -------------------------------------------------------------------------------- | ------------------------------- |
| `/local.jpg`, nothing, `#top`, `/cms/media/<id>/<name>` of a picture of this run | taken                           |
| `//evil.example/x.jpg`, `/\evil…`, a tab then `//evil…`                          | `foreign_asset`                 |
| `//site.invalid/x.jpg`, `//other.invalid/x.jpg`                                  | `foreign_asset`                 |
| `https://evil…`, `http://evil…`, `https:evil…`, `mailto:…`                       | `foreign_asset`                 |
| `data:…`, `ftp://…`, `\\evil…`                                                   | `bad_link_scheme`, from task 01 |
| any spelling of the stand-in host                                                | `foreign_asset`, as in fix 2    |

## Mutants

Run with `04b-importer-fix-3-scripts/mutants.py.txt` over `mutants.json.txt` against the four
import test files on `file:`, after the unmutated run passed (329 tests then; 330 with the row added for round 3's T3 and T4). All 27 are red.

| Ids                    | Lines                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Z01 to Z05, Z17 to Z19 | `parsed`, `hostOf`, `isStandIn` (fix 2, unchanged)                                                                    |
| Z14 to Z16             | the alternates limit, the `span_range` message (fix 2, unchanged)                                                     |
| R31, R47               | set A, re-pointed (fix 2)                                                                                             |
| W01 to W05             | `staysOnSite`: a scheme passes; one site; the other site; either site; any address with no scheme                     |
| W06 to W10             | `rewrite` and `fileObject`: judged outside a file; not carried down; not into a list; `linkTo` judged; nothing judged |
| W11 to W14             | the issue's path; issues not reported; the list not emptied; a later refusal drops them                               |

Fix 2's Z06 to Z13 and Z20 were of `leavesSite` and `isPicture`, which are gone.

## Not covered

- C6 (reddoorla/reddoor-starter#273), as in fix 2.
- `https://cms<U+0001>.invalid/…` in a link, as in fix 2. Inside a file it is now refused (it does
  not parse, so it does not stay on the site).
- An address inside a picture's `linkTo` is a link's, and may go where a link may.
- An object with a `url` that is not inside a file and not in a field the schema knows is stored.
