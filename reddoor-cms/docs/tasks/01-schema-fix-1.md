# Task 01, fix round 1: what the three-lens review found

Review round 1 of reddoorla/reddoor-starter#267 was dirty on all three lenses.
This brief is the whole fix. Test-first: for every item, write the failing
test with the exact input given, watch it fail, then fix. Files are in
`packages/core/src/schema/`.

## A. Restructure: two passes, so nothing is skipped

`validateDocument` runs two independent passes and merges their issues:

1. **The generic pass** walks the whole of `doc.data` (when it is an object),
   whatever the schema says and whatever else is wrong (unknown type, a
   rejected slice, a bad shape). It applies rules G1 to G4 below.
2. **The schema pass** is the existing field-by-field validation.

An `unknown_type` document, a slice with a disallowed type, an unknown
variation or a missing `variation` must still report generic-pass issues
inside it.

### Generic-pass rules

- **G1 depth.** Both passes stop at depth 64 and report `too_deep` at that
  path once, without descending. No input may make `validateDocument` throw:
  test `{ x: [[[…]]] }` nested 5,000 deep, objects nested 20,000 deep, and a
  cyclic object (the existing cycle guard may be replaced by the depth cap).
- **G2 every `url` key.** Wherever any object has a key named `url`:
  `undefined` and `null` are fine; a string must pass the scheme test; any
  other type is `bad_shape` at `<path>/url`. This replaces "an object with a
  string `link_type` and a string `url`". The scheme test: after stripping,
  a relative address (begins `/` or `#`) passes; otherwise it must match one
  of the four schemes **and** `URL.canParse(cleaned)` must be true.
- **G3 hidden characters** in every string value **and every object key**.
- **G4 `linkTo`.** Wherever any object has a key `linkTo` that is not `null`
  or `undefined`, it must be an object (`bad_shape` otherwise); its `url` is
  then covered by G2.

## B. Schema-pass fixes

- **Links.** For every `link_type`, `url` and `id` must each be absent or a
  string (`bad_shape`).
- **Embed blocks are refused.** Remove `embed` from the allowed block types:
  it is `unknown_block`. Prismic's renderer writes an embed's `html` into the
  page unescaped, and no fleet model uses embeds. Update rule 4 in
  `docs/tasks/01-schema.md` to say so.
- **Image blocks** are validated like an Image field (string `url`,
  `dimensions`, `alt`), with `foreign_asset`.
- **`foreign_asset`** is checked whenever `url` is a string, even if the rest
  of the image is malformed, and on every nested object inside an Image
  field's value that has a string `url` (Prismic's responsive views).
- **`label` spans** need `data` to be an object with a string `label`.
- **`doc.type`**: never `JSON.stringify` it. Print it only when it is a
  string, else its `typeof`.
- **`loadSchema`** throws `SchemaError` for: a model, variation, tab-less
  field or slice whose id is `""`, `__proto__`, `constructor` or `prototype`;
  a slice model with no id; the same field id in two tabs of one type; two
  variations with the same id in one slice.

## C. Delete

- `scanValue`'s `hidden` parameter and the `scanUnknown` wrapper, if the
  restructure leaves them unused; the unreachable branch after the block-type
  returns and `TEXT_BLOCK_TYPES`; the redundant `typeof` in `isInteger`.
- The public export of `FIELD_TYPES` and `FieldType` if nothing outside
  `types.ts` uses them.

## D. Regression tests, with these exact inputs

Each must be `ok: false` with the code shown, in a Link field, a group row
and a hyperlink span where it applies:

| Input                                                                                                                                                              | Code                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| rich text `[{type:"embed",oembed:{type:"rich",embed_url:"https://x",html:"<img src=x onerror=alert(1)>"}}]`                                                        | `unknown_block`                                                       |
| `{link_type:"Document",id:"x",url:["javascript:alert(1)"]}`                                                                                                        | `bad_shape` at `…/url`                                                |
| image block with `linkTo:{id:"x",url:"javascript:alert(1)"}`                                                                                                       | `bad_link_scheme`                                                     |
| image block with `linkTo:{link_type:"Web",url:["javascript:alert(1)"]}`                                                                                            | `bad_shape`                                                           |
| image block with `linkTo:"javascript:alert(1)"`                                                                                                                    | `bad_shape`                                                           |
| image block `{type:"image",url:["https://evil/t.gif"],dimensions:{width:1,height:1}}`                                                                              | `bad_shape`                                                           |
| span `{type:"label",start:0,end:3}`                                                                                                                                | `bad_shape`                                                           |
| unknown field `{q:{url:"javascript:alert(1)"}}`                                                                                                                    | `bad_link_scheme`                                                     |
| `data` itself being `{link_type:"Web",url:"javascript:alert(1)"}`; the same keys directly on a slice's `primary`, an item, a group row, and the slice              | `bad_link_scheme`                                                     |
| a slice with a disallowed type, with an unknown variation, and with no `variation`, each with `primary:{l:{link_type:"Web",url:"javascript:alert(1)"},t:"\u200b"}` | the slice's code **and** `bad_link_scheme` **and** `hidden_character` |
| `{type:"nope",data:{x:{link_type:"Web",url:"javascript:alert(1)"},t:"\u200b"}}`                                                                                    | `unknown_type`, `bad_link_scheme`, `hidden_character`                 |
| `doc.type` a cyclic object, and a BigInt                                                                                                                           | `unknown_type`, no throw                                              |
| Link urls `https://`, `http://[`, `https:`, `https://a b.test/`                                                                                                    | `bad_link_scheme`                                                     |
| key `"a\u200b"`                                                                                                                                                    | `hidden_character`                                                    |
| Image field with an extra view `sq:{url:"https://evil/x",dimensions:{width:1,height:1}}` and `isOwnAsset` false for it                                             | `foreign_asset`                                                       |
| Image with foreign `url` and bad `dimensions`                                                                                                                      | `bad_shape` and `foreign_asset`                                       |

## E. Tests the suite lacked (a rule could be deleted with every test green)

1. **Rule 2 shapes**: one `test.each` table of [field type, bad value, exact
   path, code] on a small synthetic schema: Image (`url` not a string,
   `dimensions` missing, `dimensions.width` a string, `alt` a number), Link
   (`link_type` missing, not one of the four, `url` a number, `id` a number),
   Number (a string, `NaN`, `Infinity`), Boolean (`null`, a string), Select
   (a number), StructuredText (an object), Slices (an object), Text, Color.
2. **Groups**: a bad Text inside a real group row of the home document (exact
   path); a group that is an object; a row that is a string.
3. **Slices**: a synthetic variation whose `primary` and `items` have
   different fields: a bad value in an item is reported at
   `slices/0/items/0/<field>` and a field that exists only in `primary` is
   `unknown` when it appears in an item; `primary` a string; `items` an object.
4. **Rich text**: hyperlink `data` that is not a Link shape (a string;
   `link_type` missing); `start` negative; `start` 1.5; `text` a number;
   `spans` an object.
5. **`foreign_asset`**: an image block; and `isOwnAsset: () => true` giving no
   errors on the five real documents.
6. **Hidden characters**: `test.each` over all four characters.
7. **`loadSchema` output**, compared with the raw model for `page` and one
   slice with items: the tab names in order, each field's tab, `repeatable`,
   a Group's inner field ids, a variation's `items` field ids.
8. The five real documents: `expect(result.unknown).toEqual([])`.
9. The refused cases of the whitespace test (` javascript:`, `java\tscript:`)
   must be what goes red when stripping is removed, not only the allowed ones.

## Mutations to run and record (each must turn a test red)

Group rows not validated; a non-array group accepted; items validated against
`primary`'s fields; Image dimensions unchecked; hyperlink `data` unchecked;
`0 <= start` dropped; non-integer offsets accepted; the image-block
`foreign_asset` check deleted; `isOwnAsset`'s result ignored; G4 deleted;
U+200C removed from the pattern; U+2064 removed; the loader drops Group inner
fields; the loader drops variation `items`; `repeatable` always false; G1
removed (the deep test must fail, not hang the suite: give it a timeout);
generic pass skipped for `unknown_type`; generic pass skipped inside a
rejected slice; `embed` allowed again; `URL.canParse` dropped; the stripping
removed (a _refused_ case must go red).

## Done when

`pnpm format && pnpm verify` passes, all five real CalTex documents still
validate with zero errors and zero unknown, every mutation above is recorded
with the test that went red, and the work is one commit on the branch.
