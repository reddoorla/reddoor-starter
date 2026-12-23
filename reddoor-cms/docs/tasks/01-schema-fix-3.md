# Task 01, fix 3: the schema validator after review round 3

Round 3 of reddoorla/reddoor-starter#267 reviewed fix 2 only, and was dirty.
Two of its three major findings were caused by fix 2, so this fix narrows
rather than adds. Work only in `packages/core/src/schema/`. The reviewers'
tests are outside the repo, for you to copy from:

- `/tmp/claude-0/s/036623489099/scratchpad/r3-267-b/extra-tests.md` (blocks 1
  to 3, each test named with the mutant it kills)
- `/tmp/claude-0/s/036623489099/scratchpad/r3-267-a/repro/probe.test.ts` and
  `cap.test.ts`

Put the tests into `validate.test.ts` and `load.test.ts` under clear names.
Do not create a file named after a review.

## What was wrong

1. **A `url` that is an object passes everywhere.**
   `{ img: { url: {}, dimensions: { width: 1, height: 1 } } }` gives
   `ok: true`, even with `isOwnAsset: () => false`. The same for a responsive
   view, an image block, a Link field, a hyperlink span's `data` and an image
   block's `linkTo`. The site's renderer then throws `Invalid URL` or prints
   `href="[object Object]"`. Fix 2 made the generic walk step into an object
   under a `url` key, and no typed check picked it up.
2. **500 spans still overflow the renderer.** One paragraph with 500 identical
   `strong` spans over characters 0 to 3 validates and then throws
   `RangeError: Maximum call stack size exceeded` in a production render. 460
   spans render; 480 do not.
3. **The error cap counts duplicates.** 50 image blocks `{ type: "image" }`
   plus one bad Number field return 50 errors and "more than 100 errors", and
   the Number's error is never listed, though only 51 distinct errors exist.

## The rules of the fix

A. **In a typed position, a `url` is a string or it is refused.** The generic
walk is unchanged (in a field the schema does not know, an object under a
`url` key is still walked). In these typed places a `url` that is present
and is not a string gives `bad_shape` at the path shown:

- an Image field, a responsive view, an image block: `null` or absent is
  "an image needs a string url" at the image's (or view's, or block's)
  path, as now; any other non-string, a record or an array included, is
  `bad_shape` at `<path>/url`.
- a Link field, a hyperlink span's `data`, an image block's `linkTo`:
  `null` or absent stays allowed (an empty link); any other non-string is
  `bad_shape` at `<path>/url`.
  Correct the comments at `checkUrl` and `validateImageFields` so each says
  what the code does. Exactly one error is reported for one bad url: where
  the generic walk and a typed check would both report, keep the typed one
  and make sure the same code and path are not produced twice.
  B. **Spans: at most 100 in one text block, and at most 5,000 in one
  document.** `MAX_SPANS = 100`; `MAX_DOCUMENT_SPANS = 5_000`. Over the block
  limit: `too_many_spans` at the block's `spans` path, and that block's spans
  are not read (as now). The document count adds each block's
  `spans.length` as the block is met, including a block refused by the block
  limit; when the total first passes 5,000, one `too_many_spans` at the path
  `data` with the message `a document holds at most 5000 spans`, once.
  C. **Errors are de-duplicated as they are recorded.** `fail` keeps a `Set` of
  `code + "\u0000" + path` in the context and ignores an error it has
  already recorded; the cap of 100 counts distinct errors only. Remove the
  `unique` step at the end. `too_many_errors` is added once, when a 101st
  distinct error arrives, and not when there are exactly 100. The result
  therefore holds at most 101 entries.
  D. **`isOwnAsset` is only asked about an absolute http(s) address, and never
  makes validation throw.** Call it only when `isAbsoluteWebUrl(url)`; wrap
  the call so that a callback that throws counts as "not our asset"
  (`foreign_asset`).
  E. **An empty view is an empty view.** A responsive view that is `{}` is
  skipped, as an empty image is.
  F. **Cut the duplicate check.** Remove the line in `validateImage` that calls
  `checkAssetUrl` for each view (`checkNestedAssets` reports the same code at
  the same path). Keep `checkNestedAssets`.

Nothing else changes. The limits (64 deep, 200,000 values, keys of 256), the
seven slice keys, `bad_image_url` and `duplicate_slice_id` stay as they are.
CalTex's five documents must still validate with 0 errors and 0 unknown.

## Tests

From `extra-tests.md`, every test in blocks 1, 2 and 3, adjusted where a rule
above changes the expected result (C changes the cap tests: say which you
changed and why in your report). And these, each asserting `ok`, and the exact
`code` and `path` of every error with `toEqual` on the whole list unless the
list is long:

1. Rule A as a table: for each of the six typed places, a `url` of `{}`,
   `{ url: "https://x/y.png" }`, `[]`, `["https://x/y.png"]`, `5`, `true`:
   one `bad_shape` at `<place>/url`, `ok` false. And for each place the valid
   string still passes, and `null` behaves as stated in A.
2. Rule A in an unknown field: `{ extra: { url: { url: "javascript:x" } } }`
   is still walked and gives `bad_link_scheme`.
3. Rule B: 100 spans pass; 101 give `too_many_spans` at the block and the 101
   spans are not read (use 101 `null` spans: no `bad_shape` for them); 50
   blocks of 100 valid spans pass; 51 blocks of 100 give exactly one
   `too_many_spans` at `data`; blocks refused by the block limit count toward
   the document limit.
4. Rule C: the reviewer's case (50 bare image blocks plus a bad Number) lists
   the Number's error and has no `too_many_errors`; exactly 100 distinct
   errors: 100 entries, no `too_many_errors`; 101 distinct: 101 entries, the
   last is `too_many_errors`; 150 harmless errors followed by a
   `javascript:` link: `ok` false.
5. Rule D: with `isOwnAsset: (u) => new URL(u).hostname === "own"`, image
   urls `/x.png`, `#`, `//evil/x`, `not a url` do not throw and give
   `bad_image_url` and no `foreign_asset`; a callback that always throws
   gives `foreign_asset` for `https://own/x.png` and does not throw.
6. Rule E: an image with `desktop: {}` passes; with `desktop: null` passes;
   with `desktop: { url: 5 }` is refused.
7. Rule F: a foreign url in a view, in a view's nested object, and inside an
   array under the image, each gives `foreign_asset` at that url's path,
   once.
8. The limit edges the reviewer found unseen: 199,999 values pass the limits
   pass and 200,001 do not (build the document with a flat array of short
   strings in an unknown field, and assert the error is `too_many_values` or
   whatever code the source uses, with `ok` false and a single error); a
   257-character key at `a/0/<key>` is reported at the path the source
   documents, and a 256-character one is not.
9. Slice keys: `__mapped: false`, `slice: null` and `ID: "x"` on a slice each
   give `unknown_slice_key`.
10. An image with dimensions but no url: exactly the "needs a string url"
    error. An image whose first view is `null` and second view has a `width`
    of `"1 1x, https://evil/x 2x"`: the second view is refused.
11. Images: `ftp://x/y.png` and `HTTP://X/y.png` (decide from the source
    whether upper case is accepted, and pin it); an `http://` image passes;
    a string `copyright` is not read as a view.
12. Duplicate slice ids: non-adjacent duplicates in one zone; the same id in
    two zones (pin what the source does and say which); an empty-string id.
13. Loader: a Group's inner field keeps its `label`; a non-string
    `config.label` is dropped; no label means the property is absent, not the
    field id.
14. Tighten the two cyclic tests the reviewer named so each asserts the one
    code the walk gives; remove the second `duplicate_slice_id` test if it is
    a copy of the first.

Add every new place to the existing "never throws" table.

## Mutations to run before reporting

Apply each by hand, run `validate.test.ts` and `load.test.ts`, record red or
green, restore.

| #   | Mutation                                                              |
| --- | --------------------------------------------------------------------- |
| G1  | A record `url` on an image is accepted again                          |
| G2  | An array `url` on an image is accepted                                |
| G3  | A record `url` on a Link is accepted                                  |
| G4  | A record `url` on a hyperlink span is accepted                        |
| G5  | A record `url` on `linkTo` is accepted                                |
| G6  | A record `url` on a view is accepted                                  |
| G7  | `MAX_SPANS` is 500                                                    |
| G8  | `MAX_SPANS` is 101                                                    |
| G9  | The spans of an over-limit block are read                             |
| G10 | The document span count is not kept                                   |
| G11 | `MAX_DOCUMENT_SPANS` is 5,100                                         |
| G12 | A block over the block limit does not count toward the document limit |
| G13 | The document limit error is reported for every block after it         |
| G14 | `fail` does not de-duplicate                                          |
| G15 | The cap counts before de-duplicating                                  |
| G16 | `too_many_errors` is added at exactly 100                             |
| G17 | `isOwnAsset` is called for a relative url                             |
| G18 | A throwing `isOwnAsset` escapes                                       |
| G19 | A throwing `isOwnAsset` counts as our own asset                       |
| G20 | An empty view is `bad_shape`                                          |
| G21 | `checkNestedAssets` does not descend into arrays                      |
| G22 | `checkNestedAssets` does not descend below a view                     |
| G23 | `MAX_VALUES` is 20,000; is 4,000,000 (two runs)                       |
| G24 | A broken limit returns `ok: true`                                     |
| G25 | Slice extra keys with falsy values are skipped                        |
| G26 | Slice keys are matched without regard to case                         |
| G27 | The view loop stops at the first `null` view                          |
| G28 | A Group's inner label is dropped in the loader                        |

## Done when

`pnpm format && pnpm verify` passes in `reddoor-cms/`; the mutation table is
filled in; one commit on the branch, not pushed. Report as short tables only:
the test count before and after, the mutation results with the test that went
red, the tests from `extra-tests.md` whose expectation you changed and why,
and every departure from this brief with its reason. If a rule here cannot be
met, or contradicts an existing test that is right, stop that item and say so
with the input and output; do not bend a test.
