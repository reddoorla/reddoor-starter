# Task 01: read the schema, and validate a document against it

Phase 0, item 2 of the plan (reddoorla/reddoor-workspace
`plans/2026-12-23-reddoor-cms/plan.md`; spec section 3, "Validation on every
write"). Package: `packages/core`. Test-first: write each test, watch it fail,
then make it pass.

## What to build

All under `packages/core/src/schema/`, exported from `packages/core/src/index.ts`.

### `loadSchema(input): Schema`

```ts
loadSchema({ customTypes: unknown[], slices: unknown[] }): Schema
```

- `customTypes` are Prismic custom type models (`fixtures/caltex/customtypes/*/index.json`):
  `{ id, label, repeatable, status, json: { <tab name>: { <field id>: Field } } }`.
- `slices` are shared slice models (`fixtures/caltex/slices/*/model.json`):
  `{ id, type: "SharedSlice", name, variations: [{ id, name, primary, items }] }`.
- A field is `{ type, config? }`. Types the fleet uses, all of which must be
  typed: `UID`, `Text`, `StructuredText`, `Image`, `Link`, `Select`, `Boolean`,
  `Number`, `Color`, `Date`, `Timestamp`, `Group` (`config.fields`), `Slices`
  (`config.choices`: `{ <slice id>: { type: "SharedSlice" } }`).
- The result is a plain typed object: `types` (by id: label, repeatable, the
  tabs in order, every field with its tab) and `slices` (by id: name,
  variations by id with `primary` and `items` fields).
- Throws `SchemaError` (exported) with a message naming the model and field for:
  a model with no `id`; a field with no `type`; a field type not in the list
  above; a `Slices` choice naming a slice that was not passed in; two models
  with the same id.

### `emptyValue(field): unknown`

Prismic's empty form for each field type, because Prismic's rendering helpers
test for exactly these:

| Type                                                            | Empty                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------- |
| `Text`, `Select`, `Color`, `Number`, `Date`, `Timestamp`, `UID` | `null`                                                  |
| `Boolean`                                                       | `config.default_value` if it is a boolean, else `false` |
| `StructuredText`, `Group`, `Slices`                             | `[]`                                                    |
| `Image`                                                         | `{}`                                                    |
| `Link`                                                          | `{ link_type: "Any" }` (no `id`, no `url` key)          |

### `validateDocument(schema, doc, options?): ValidationResult`

```ts
validateDocument(
  schema,
  { type: string, data: Record<string, unknown> },
  options?: { isOwnAsset?: (url: string) => boolean },
): { ok: boolean; errors: Issue[]; unknown: string[] }
// Issue = { path: string; code: string; message: string }
```

`path` is slash-separated from `data`, e.g. `slices/2/primary/heading`,
`slices/0/items/1/link`, `body_group/0/title`. `ok` is `errors.length === 0`.
It never throws on bad data and never changes `doc`.

Rules (each error has the `code` shown):

1. `unknown_type`: `doc.type` is not in the schema.
2. `bad_shape`: a known field's value is neither its type's empty form nor its
   type's shape:
   - `Text`, `Color`, `Select`, `UID`, `Date`, `Timestamp`: a string or `null`.
     A `Select` string must be one of `config.options` (`bad_option` if not).
   - `Number`: a finite number or `null`. `Boolean`: a boolean.
   - `StructuredText`: an array of blocks (rule 4).
   - `Image`: `{}` or an object with a string `url` and `dimensions`
     `{ width, height }` numbers; `alt` string or `null` when present.
   - `Link`: an object with string `link_type` one of `Any`, `Web`, `Document`,
     `Media`. `Web` and `Media` have a string `url` unless empty; `Document`
     has a string `id` unless empty.
   - `Group`: an array of objects, each validated against `config.fields`.
   - `Slices`: an array of slices (rule 3).
     A field the document simply does not have is fine (no error).
3. Slices: each has string `slice_type` and `variation`, an object `primary`,
   and `items` an array of objects when present. `slice_not_allowed` when the
   slice type is not in that zone's `choices`; `unknown_variation` when the
   variation is not in the slice's model. `primary` and each item are validated
   against the variation's fields. A slice has a string `id` (`bad_shape` if
   missing or not a string).
4. Rich text blocks: `type` must be one of `paragraph`, `heading1` to
   `heading6`, `preformatted`, `list-item`, `o-list-item`, `image`
   (`unknown_block`). `embed` is refused as `unknown_block`: Prismic's renderer
   writes an embed's `html` into the page unescaped, and no fleet model uses
   embeds. Text blocks have a string `text` and `spans` an array;
   each span has `type` one of `strong`, `em`, `hyperlink`, `label`
   (`unknown_span`), and integer `start` and `end` with
   `0 <= start < end <= text.length` (`span_range`; lengths are UTF-16 units,
   which is JavaScript's `.length`). A `hyperlink` span's `data` is a Link and
   is checked as one.
5. `bad_link_scheme`: every web address in a link, anywhere in `data`
   (a Link field, a hyperlink span, an image block's `linkTo`, **and inside
   fields the schema does not know**), must be a relative path beginning `/`
   or `#`, or parse with scheme `http:`, `https:`, `mailto:` or `tel:`.
   Leading whitespace and control characters are stripped before the test the
   way a browser strips them, so `" java\tscript:alert(1)"` is refused. Walk
   the whole of `data` for any object that has a string `link_type` and a
   string `url`.
6. `foreign_asset`: when `options.isOwnAsset` is given, an Image field's `url`
   (and an image block's `url`) for which it returns false.
7. `hidden_character`: any string anywhere in `data` (known field or not)
   containing U+200B, U+200C, U+2063 or U+2064.
8. A key of `data`, of a slice's `primary`, of an item, or of a group row that
   the schema does not have is **not** an error: its path goes in `unknown`.
   Rules 5 and 7 still apply inside it.

## Tests that are the gate

In `packages/core/src/schema/*.test.ts` (vitest). Load fixtures with
`node:fs` from `fixtures/caltex/` (path from `import.meta.dirname`).

1. `loadSchema` on CalTex's two custom types and nine slices succeeds; the
   schema has types `home` and `page`; `page`'s slice zone allows exactly the
   slice ids its model's `choices` lists; every variation of every slice model
   is present.
2. Each `SchemaError` case above, one test each.
3. `emptyValue` for every type in the table; the `Link` empty value has
   neither an `id` nor a `url` key.
4. **All five CalTex documents in `fixtures/caltex/content/documents.json`
   validate with `ok: true` and zero errors.** If one does not, the rule is
   wrong, not the document: these are what Prismic serves today. Report any
   `unknown` paths in the PR body; do not hide them. The fixture documents'
   slices already carry Prismic's `id`.
5. One test per error code, made by copying a real CalTex document
   (`structuredClone`) and breaking one thing: the test asserts the `code` and
   the exact `path`.
6. Link schemes: `javascript:alert(1)`, `JaVaScRiPt:alert(1)`,
   `" javascript:alert(1)"`, `"java\tscript:alert(1)"`, `data:text/html,x`,
   `vbscript:x` are refused in a Link field, in a hyperlink span, and in a
   field the schema does not know; `https://x.test/`, `mailto:a@b.test`,
   `tel:+15551234`, `/contact`, `#top` pass.
7. `validateDocument` does not mutate its input (deep-equal to a clone taken
   before).

## Mutations to run before opening the PR

Run each, record in the PR body whether a test went red, then undo it:

| #   | Mutation                                                        | A test must go red                                          |
| --- | --------------------------------------------------------------- | ----------------------------------------------------------- |
| M1  | Rule 5 stops walking unknown fields                             | test 6 (unknown field)                                      |
| M2  | Rule 5 does not strip whitespace/control characters             | test 6                                                      |
| M3  | `span_range` accepts `end > text.length`                        | test 5                                                      |
| M4  | `slice_not_allowed` check removed                               | test 5                                                      |
| M5  | `emptyValue` for `Link` returns `{ link_type: "Any", url: "" }` | test 3                                                      |
| M6  | Rule 7 only checks known fields                                 | a test you write for a hidden character in an unknown field |

## Not in this task

Reading a document from a database, filling in links, the hidden-character
encoder, `isOwnAsset` itself. No new runtime dependency: this is plain
TypeScript.

## Done when

`pnpm verify` passes in `reddoor-cms/`, the mutation table is filled in, and
the work is committed on the task branch. Do not weaken a test to make it
pass; if a rule here looks wrong against the fixtures, stop and say so.
