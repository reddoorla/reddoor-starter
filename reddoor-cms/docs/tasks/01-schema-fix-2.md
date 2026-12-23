# Task 01, fix round 2: bound the input first, then close the round 2 findings

Round 2 of the review of reddoorla/reddoor-starter#267 (head `a0e7452`) was dirty: one blocker, two majors in the product code, and six majors in the tests. Two of the product findings were caused by round 1's fix (the generic pass and `unique`), so this round changes the design in one place instead of patching each walk: **the input is measured and bounded before anything else reads it.**

Work in `reddoor-cms/packages/core/src/schema/`. Test first: write each test, see it fail for the stated reason, then change the code. `pnpm verify` in `reddoor-cms/` must pass at the end. Do not change the public names (`validateDocument`, `loadSchema`, `emptyValue`, `SchemaError`, `Issue`, `ValidationResult`, `ValidateOptions`). Do not touch files outside `reddoor-cms/`.

## A. Product changes (`validate.ts`)

### A1. A limits pass runs first, and a broken limit ends the call

Add `checkLimits(data)`, run before the generic pass. It walks `data` once and stops at the first limit broken:

| Limit                                                                                                                | Value          | Code        | Path                                                                |
| -------------------------------------------------------------------------------------------------------------------- | -------------- | ----------- | ------------------------------------------------------------------- |
| Nesting depth                                                                                                        | 64 (as now)    | `too_deep`  | the path where it was met                                           |
| Values visited (every object, array, string, number, boolean and null counts one; an object seen twice counts twice) | 200,000        | `too_large` | `data`                                                              |
| Length of any key                                                                                                    | 256 characters | `bad_key`   | the parent's path (never include the long key in a path or message) |

When a limit is broken, `validateDocument` returns at once with `ok: false`, exactly that one error, and `unknown: []`. Neither the generic pass nor the schema pass runs. This is what makes them safe: after it, every later walk reads a tree of at most 200,000 values, 64 deep, with short keys. A cycle meets the depth limit; an object referenced many times over meets the size limit. Remove the depth test from `scanGeneric` and `checkNestedAssets` only if every test still passes with it gone; otherwise leave them.

### A2. At most 100 errors

`fail` adds nothing once 100 errors are held. When that happens the result's last error is `{ path: "data", code: "too_many_errors", message: … }` (101 entries at most). Keep `unique`, and fix its comment: one pass can also report the same code at the same path twice.

### A3. A slice has only the keys Prismic serves

In `validateSlice`, any own key other than `id`, `slice_type`, `slice_label`, `variation`, `version`, `primary`, `items` is an error: code `unknown_slice_key`, path that key (but a key longer than 60 characters is cut to 60 in the path). This is the blocker: `@prismicio/svelte`'s `SliceZone` spreads a slice whose `__mapped` is truthy as component props, so a nested `slice` key replaced the validated one and carried an embed's html to `{@html}`. A list of unknown keys is not enough there, so it is an error, not an `unknown` entry.

### A4. Images

In `validateImageFields` (an Image field, an image block, and each view):

- `url` must be a string that is an absolute `http:` or `https:` address (`URL.canParse(url)` and the parsed protocol is one of the two). Anything else, `""`, `/x.png`, `#`, `//evil/x`, `mailto:x`, `tel:1`, null and missing included: `bad_shape` at the image's path for a missing or non-string url (as now), and `bad_image_url` at the image's path for a string that is not absolute http(s).
- `dimensions.width` and `.height` stay finite numbers (as now).

In `validateImage`, the keys `id`, `url`, `alt`, `copyright`, `dimensions`, `edit` are the image's own. Every other own key is a responsive view: its value must be an object (`bad_shape` at that key's path otherwise; `null` is allowed and skipped), and it is checked with `validateImageFields`, and its `url` with `isOwnAsset`. Keep `checkNestedAssets` as well. An empty object `{}` is still an empty image and passes.

If any CalTex fixture document stops validating because of A3 or A4, stop and report the document, path and value. Do not loosen the rule.

### A5. Slice ids are unique in a zone

In `validateSlices`, a string `id` already seen in the same zone: `duplicate_slice_id` at that slice's `id` path. (`SliceZone` keys its list on `id`.)

### A6. At most 500 spans in a block

In `validateBlock`, more than 500 spans: `too_many_spans` at the block's `spans` path, and the spans are not read. (3,000 identical spans overflow the renderer's stack.)

### A7. A `url` key holding an object

In `checkUrl`, an object value is not an error (it is walked like any other object; a schema field named `url` may hold a Link). A string is tested by scheme; null and undefined pass; an array, number or boolean is `bad_shape`, as now. Record this in a comment on `checkUrl`: "G2 reads a url's string; a null url is an empty link."

### A8. Comments

Line 139's comment says "an image block only"; `checkNestedAssets` uses `checkAssetUrl` too. Correct it.

## B. Tests

Put new tests in `validate.test.ts`, `load.test.ts` and `empty.test.ts`. Then move every case out of `review-round1.test.ts` into those three files, drop the cases that repeat one already there (E9 repeats `validate.test.ts`'s scheme table; the "refused or allowed" table repeats the section D scheme test; the last `describe` repeats `empty.test.ts`), and delete `review-round1.test.ts`. No test file is named after a review. The count of distinct cases must not fall except for those duplicates; say in the report how many moved and how many were dropped as duplicates.

Assert the exact `code` and `path` unless a row says otherwise. Use `test.each` tables.

**B1. Limits (A1, A2).**

- 65 levels deep: exactly one error, `too_deep`, with its exact path; 64 levels: no `too_deep`.
- An object `a` with `a.x = a; a.y = a` (two references in a cycle): returns within the test's 2 second timeout, one error, `too_deep` or `too_large`.
- `let v = {}; for 24 times: v = { a: v, b: v }` (shared references): returns within 2 seconds, one error `too_large`.
- `{ ["k".repeat(17000)]: Array(10000).fill("\u200b") }`: within 2 seconds, one error `bad_key`, and `JSON.stringify(result).length < 1000`.
- A key of exactly 256 characters passes the limit; 257 is `bad_key`.
- 300 bad Text fields in one document (use an unknown-free model or the generic pass, e.g. 300 strings each holding `\u200b`): exactly 101 errors, the last `too_many_errors`.
- Three different bad fields: the exact list of three errors (this kills "dedupe by code alone" and "dedupe by path alone"). One image missing both url and dimensions: say exactly what is reported.

**B2. Never throws, outside the generic pass.** Each returns a result, with the stated outcome:

- `type: "constructor"`, `type: "toString"`, `type: "__proto__"` → `unknown_type`.
- A slice with `variation: "toString"` or `"constructor"` → `unknown_variation`.
- `validateDocument(schema, null)`, `undefined`, `"x"`, `42` → `unknown_type`, no throw.
- A known type with `data: null`, `data: []`, `data: "x"` → `bad_shape` at `data`.
- `data: { constructor: 1 }` on a known type → `unknown` contains `constructor`.
- A 20,000-deep Image value with `isOwnAsset` set → `too_deep`, no throw.

**B3. Shapes.** One row each, all `bad_shape` unless stated:

- A span that is `null`, `"x"`, `[]`; a block that is `null`, `"x"`; a slice that is `null`, `"x"`; a slice item that is `null`, `"x"`; a group row that is `"x"`.
- Span `type: 5`; block `type: 5`; `slice_type: 5`; slice `id: 5`.
- Span `end: 1.5`. Label span with `data: {}` and with `data: { label: 5 }`.
- `UID`, `Date`, `Timestamp`, `Text`, `Color` each given `5` (and each accepts a string and null).
- An Image field that is `"x"`; an image block `{ type: "image" }` alone (missing url and dimensions); an image with `url: null`; with `dimensions: { width: 1 }`; with `dimensions: { width: "1", height: 1 }`; with `alt: 5`.

**B4. Valid input stays valid.** One document, built in the test from a small schema written in the test (not CalTex), that uses every field type and every allowed block and span type, and asserts `errors` equals `[]` and `unknown` equals `[]`. It must include: `http:` and `https:` and uppercase `HTTPS:` link urls, `mailto:` and `tel:`, a relative `/path` and `#anchor` link, a link `url: ""`, `url: null` and no url, `linkTo: null`, link types `Any`, `Web`, `Document`, `Media`, a null Select, a null Number, a span whose `end === text.length`, a text with an emoji and a span ending at its UTF-16 length, each of `heading1` to `heading6`, `preformatted`, `list-item`, `o-list-item`, `paragraph`, `image`, a slice with `slice_label: null` and `version`, an Image with a view (`{ url, dimensions, alt, sq: { url, dimensions, alt } }`), an empty Image `{}`, and a schema field named `url` of type Link holding a Web link. A link url containing a DEL (`\u007f`) inside `https://` is accepted.

- Reverse direction: `ftp://x`, `javascript:x`, `data:x`, `vbscript:x` link urls are each `bad_link_scheme`.

**B5. Round 2's security inputs, each refused.**

- The `__mapped` slice from A3 (with the nested `slice` holding an embed) → `unknown_slice_key`; also a slice with only an extra `foo: 1` key.
- View width: Image `{ url: "https://own/a", dimensions: {width:1,height:1}, sq: { url: "https://own/b", dimensions: { width: "1w, https://evil.test/t.gif 9999", height: 1 } } }` → `bad_shape` at the view's path.
- A view with a foreign url, `isOwnAsset` set → `foreign_asset`.
- Image url `/x.png`, `#`, `//evil/x`, `mailto:x`, `tel:1`, `""` on an Image field and on an image block → `bad_image_url`.
- Two slices with `id: "a"` → `duplicate_slice_id`.
- A paragraph with 501 spans → `too_many_spans`; with 500 valid spans → no error.
- `linkTo: []`, `linkTo: 5`, `linkTo: "x"` → `bad_shape`; `linkTo: { url: "javascript:x" }` → `bad_link_scheme`.
- `url: []`, `url: 5`, `url: true` anywhere → `bad_shape`; `url: { link_type: "Web", url: "javascript:x" }` → `bad_link_scheme` (the inner one).

**B6. Loader (`load.test.ts`).**

- A slice model with no `id` → `SchemaError`.
- A variation with no `id` → `SchemaError`.
- A Boolean field's `default_value: true` survives loading and `emptyValue` returns `true` for it; with `false` or none, `false`.
- The loaded schema keeps a variation's name, a slice's name and a field's label (assert each on one small model).

## C. Mutations

After the work is green, make each change below alone, run the suite, confirm at least one test goes red, and restore. Report a table: mutation, the test that went red. If one stays green, add a test until it does not.

1. `MAX_DEPTH` 64 → 500. 2. depth `>` → `>=`. 3. Size limit removed. 4. Key limit removed. 5. Early return after a broken limit removed. 6. Error cap removed. 7. `unique` keyed on code alone. 8. `unique` keyed on path alone. 9. Slice key check removed. 10. `__mapped` added to the allowed slice keys. 11. `bad_image_url` test removed. 12. `validateImageFields` no longer called for image blocks. 13. Views no longer validated. 14. View's `isOwnAsset` check removed. 15. Duplicate id check removed. 16. Span cap removed. 17. Span cap 500 → 5000. 18. `Object.hasOwn(schema.types, …)` → `in`. 19. `Object.hasOwn(model.variations, …)` → `in`. 20. `Object.hasOwn(fields, key)` → `in`. 21. The `data` not-an-object error removed. 22. `"ftp"` added to the safe schemes. 23. `"http"` removed from the safe schemes. 24. Scheme lower-casing removed. 25. DEL no longer stripped. 26. `end <= text.length` → `<`. 27. `isInteger(end)` → `isNumber(end)`. 28. Label span data check removed. 29. `heading4` removed from the block types. 30. `"Media"` removed from the link types. 31. Null Select no longer allowed. 32. UID/Date/Timestamp cases removed from `validateLeaf`. 33. `linkTo` check accepts arrays. 34. `checkUrl` accepts arrays. 35. Loader: slice with no id accepted. 36. Loader: Boolean `default_value` dropped.

## D. Report

Give: the final test count, the mutation table, the count of cases moved and dropped as duplicates, whether all five CalTex documents still validate with 0 errors and 0 unknown, and anything in this brief you found wrong or could not do. Commit on the current branch with a message that says what changed and why; do not push.
