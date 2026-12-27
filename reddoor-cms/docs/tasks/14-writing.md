# Task 14: writing a new page and a saved draft

Phase 1, item 4 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections
2.2, 3, 5.1, 7 and 8; decisions D35 and D36; threat row 2). Stands on task 08 (the gate) and task 13
(reading). Packages: `packages/core` and `packages/sveltekit`. No screens.

- `POST /cms/api/v1/documents` makes a page: a document and its draft.
- `PUT /cms/api/v1/documents/:id/draft` saves a draft, or starts one on a page that has none.

Both need `editPage`, so an editor or above, a full token with that role included. Everything sent is
checked on every write, and a write is made whole or not at all.

Marks: **[M]** measured on 2026-12-26 in this worktree (Node 24, sqld 0.24.32, Chromium).
**[I]** inferred. What fix 1 changed was measured on 2026-12-27, on a machine shared with other work.

## Files

| File                                                                                                       | Change                                                                   |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `packages/core/src/writing/documents.ts`                                                                   | New. `createWriter`: the order of a write, its transaction               |
| `packages/core/src/writing/check.ts`                                                                       | New. What a page may hold; `Refusal`                                     |
| `packages/core/src/writing/stored.ts`                                                                      | New. The stored form of a page's data, and what is wrong or odd in it    |
| `packages/core/src/schema/validate.ts`                                                                     | `MAX_VALUES` is exported; an option names the root. Nothing else changes |
| `apps/demo/tests/unit/draw.test.ts`                                                                        | New. Tests D: what is taken is drawn                                     |
| `packages/core/src/writing/index.ts`                                                                       | New. The exports below                                                   |
| `packages/core/src/schema/messages.ts`                                                                     | New. The words said instead of the validator's, out of `prepare.ts`      |
| `packages/core/src/import/prepare.ts`                                                                      | Uses that file. Nothing else changes                                     |
| `packages/core/src/index.ts`                                                                               | One line                                                                 |
| `packages/sveltekit/src/body.ts`                                                                           | New. `readBody`, for every later route that is sent JSON                 |
| `packages/sveltekit/src/writing.ts`                                                                        | New. The two rows                                                        |
| `packages/sveltekit/src/routes.ts`                                                                         | Two lines                                                                |
| `packages/sveltekit/src/routes.test.ts`                                                                    | Two names                                                                |
| `apps/demo/tests/signed-in/cms-sveltekit.ts`                                                               | The tests' own server may write its folder                               |
| `core/src/writing/writing.test.ts`, `sveltekit/src/writing.test.ts`, `apps/demo/tests/e2e/writing.spec.ts` | New. Tests W, B and E                                                    |

```ts
export interface Writer {
  create(input: Record<string, unknown>, who: Who): Promise<WriteAnswer>;
  save(id: string, input: Record<string, unknown>, who: Who): Promise<WriteAnswer>;
}
export function createWriter(options: ClientOptions): Writer;
export type WriteAnswer = { document: WrittenDocument } | { refused: Refusal };
export type WrittenDocument = DocumentDetail & { unknown: string[] };
export interface Refusal {
  status: 400 | 404 | 409;
  code: string;
  message: string;
  field?: string;
  document?: DocumentDetail | { id: string; title: string };
  release?: { id: string; name: string } | null;
}
```

## The rules

### The body

1. **At most 1,000,000 bytes, counted as they come.** `Content-Length` is not looked at: missing, false or
   odd, the count is right. Past the limit nothing is kept and the answer is 413 `too_large`. What is
   still coming is read and dropped up to 10 MB, then cut off: when it was cut off at once, Chromium
   showed a broken connection and never the 413 [M, E18].
2. It is UTF-8 and one JSON object, else 400 `bad_json` or `bad_body`. A body that breaks off is
   `bad_json` too. Of a key given twice the last counts, for the checks and for what is stored alike.
3. **Nowhere in it**, by field: a NUL or half a surrogate pair (`bad_text`), a key `__proto__` or one with
   such a character (`bad_key`; SvelteKit's serialiser throws on a `__proto__` key, so the page could not be
   built), a number that JSON reads as Infinity (`bad_number`; it would be stored as null), or more than 100 levels
   (`too_deep`).
4. A key of the body that the call does not know is refused by name, so that `relase` is not lost.

### A new page: `{ type, uid?, lang?, release, data?, meta? }`, answered 201

5. `type` is in the schema. `lang` is one of the site's, and the main one when left out. So is `data`: a page
   of nothing but empty fields.
6. `documents.uid` stays null until the page is published; the address is in the draft. The draft has
   version 1 and no base. The page is a locale group of its own.
7. **A type that is not repeatable has one page in each language**, an archived one included, else 409
   `only_one` with that page.

### A save: `{ version | base_revision, data, release?, uid?, meta? }`, answered 200

8. **It says what it began from, one of two ways.** `version` is that of the draft. `base_revision` starts a
   draft: it is the live revision (`live.revision` of `GET /documents/:id`), or null when nothing is
   live. Neither or both is a 400.
9. The new version is the document's `last_draft_version` plus one, which is stored with it. So no
   number comes twice, after a discard included.
10. What is left out stays: `uid`, and `meta`. A started draft takes both from the revision it begins
    from: what is live, else the newest that is not a refused save. `data` is always sent whole.

### The address

11. `uid` is 1 to 100 of `a-z 0-9 - _`, with a letter or digit at each end, and not `cms`, `preview` or `index`
    (the gate answers the first two; a page prerendered at `/index` is written to the home page's file
    [I]). A type with no UID field has none. **One that does not change is not looked at**, since an
    imported one may have other letters. An address inside `data` is refused.
12. **It is free** when no other page of that type and language has it, live or in its draft, archived
    ones included. Else 409 `address_taken`, with that page's id and title.

### What a page may hold

**What is stored is exactly what was checked, and any page that can be stored can be read by the client and
drawn by the demo's components.** `checkData` gets there in this order, on a new page and on a save alike:

- First, `storedForm` goes through the data by the schema and makes its stored form (rules 14 and 15), noting on the way
  what is wrong (16), what is odd (17, 18) and which pictures there are (19).
- Second, that form is written as JSON. This text is what is stored, and nothing changes it after.
- Third, the validator reads that text (13), then its size is looked at (15).
- Fourth, what is wrong is refused. What is odd is refused unless the page holds it already.
- Last, the pictures are looked up, in the transaction.

The rules it holds to:

13. **The validator of task 01 runs on what will be stored**, with each picture's address made whole. The first
    error is the answer: its code, `data/` and its path as the field, cut to 200 characters, and a message that
    repeats nothing of the page. The data itself is `data`, and a field called `data` is `data/data`.
14. **A link to a document keeps `link_type`, `id`, `key`, `text`, `variant` and `target`**, and the rest is dropped,
    unchecked. This is done only where the schema has a link: a Link field, a hyperlink's `data`, a picture's
    `linkTo`. Anything else that has `link_type: "Document"` and an `id` is refused (`bad_key`), because the client
    takes it for a link and drops or renames what is in it.
15. **Every field that is left out is stored in its empty form, at every depth**: the page, the rows of its groups, the
    groups in those, a slice's `primary` and the rows of its `items`. A slice without `primary` or `items` gets both.
    A Boolean takes its
    model's default on a new page alone. On a save it is `false`, since a field that has come to the model must not
    switch something on that nobody touched: who adds a row or a slice sends its defaults.
    They come after what was sent, whose order stays; so saving what was read changes no byte. A value that is there
    is never replaced: `null` for a list is still refused. An address (`uid`) is not filled. A slice of an unknown
    type or layout is not filled either, and the validator refuses it by name. The limits hold for the filled page:
    200,000 values, slices, depth, and 999,900 bytes, so that it can always be sent back (`too_large`, field
    `data`).
16. **What stops a page from being drawn or a site from being built is refused, and never kept:**

- a link's `text`, `target` or `variant`, a block's `direction`, or a slice's `slice_label` or `version`, that is not
  text or null; any other plain key that is not text, a number or null; an `edit` that is not an object (`bad_shape`);
- `text`, `spans` or `items` on an image block (`bad_key`): Prismic's `asTree` then reads it as a text or a list. An
  embed is refused whole by the validator;
- a web link on the site itself that cannot be read: `/100%`, `/\[`, `https://<the site>/100%` (`bad_address`).
  SvelteKit ends the build at one [M], and at one on `http://sveltekit-prerender`, its own name for the site [M].

17. **A link, a picture and a text have the keys below and no other** (`bad_key`). A component that spreads one onto
    an element would otherwise take `href`, `style`, `src`, `srcset` or a handler from it. The keys are those of
    Prismic's types and of CalTex's five pages. Two of them, a picture's `id` and a file's `name`, may still hold a
    `%` that ends a build when they are spread [M]: a site's component writes the attributes it wants by name.

    | Of                        | Keys                                                          |
    | ------------------------- | ------------------------------------------------------------- |
    | Every link                | `link_type`, `key`, `text`, `variant`, `target`               |
    | A web link, and           | `url`                                                         |
    | A link to a file, and     | `id`, `url`, `name`, `kind`, `size`, `width`, `height`        |
    | A link to a page, and     | `id`                                                          |
    | A picture, and a view     | `id`, `url`, `alt`, `copyright`, `dimensions`, `edit`         |
    | A picture in a field, and | its views, each an object or null, by any name                |
    | A picture in a text, and  | `type`, `linkTo`                                              |
    | `dimensions`              | `width`, `height`                                             |
    | `edit`                    | `x`, `y`, `zoom`, `background`                                |
    | A block of text           | `type`, `text`, `spans`, `direction`                          |
    | A span                    | `type`, `start`, `end`; and `data` in a hyperlink and a label |
    | A label's `data`          | `label`                                                       |

18. **A page keeps what is odd if it holds it already**, and gains none: an unknown field (`unknown_field`), a key
    outside rule 17's lists (`bad_key`), an address in `data` (`bad_body`), a `linkTo` with no known `link_type`
    (`bad_shape`), and any of these with a `/` in its key (`bad_key`, at what holds it, because the paths in the
    answer are joined with one).
    - **Held** means in the base revision or in the draft as it is, in the same place, with the same value whatever the
      order of its keys.
    - **The place** is the way to it by the schema: fields by name, a slice by its type and layout, a block and a span by
      their type, a link by its kind, a view by its name. It leaves out the numbers of rows, slices, blocks and spans. So what
      is odd goes with its row or block when that is moved or duplicated, and nowhere else: an `href` kept on an empty
      link is refused on a web link, on another field and in another kind of block.
    - The answer lists the paths of all that is kept in `unknown`.
    - What the importer takes and this keeps or lets through: a null view of any name, a file with an empty `url`, a key
      such as `only` on a link, a view's name with a `/`, an address inside `edit`, text in `data.uid`. Each is saved back
      unchanged [M, W25].
19. **Every address of a picture or a file is of an asset we hold**, under its own file name, written as the
    client writes it: no domain, no signature, and only a crop and a focal point that it would read
    (`foreign_asset`). A crop lies inside the picture (`bad_rect`). A file with no address yet, null or `""`, is taken. A
    picture's `linkTo` is a link, and may go anywhere a link may.
20. **`meta`** is notes by field path, each `{ sample?: string, decorative?: true }` with at least one of
    the two. Nothing else is taken.

### The order of a save, and the refusals

21. All of it, reads and answer included, is in **one write transaction**. It takes the database's
    one write lock before it reads, so a second save sees the first one's version. The answer is read inside
    it: read after, it could be another person's draft, with their version, and the next save would
    overwrite that.
22. After the shape of the body, the first of these that fails answers:

    | #   | When                                                                                                         | Answer                                          |
    | --- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
    | 1   | No document has the id                                                                                       | 404 `not_found`                                 |
    | 2   | It is archived                                                                                               | 409 `archived`                                  |
    | 3   | Its type is not in the schema                                                                                | 409 `unknown_type`                              |
    | 4   | A token: there is a draft and `release` is not the one it is in; or none and no `release`                    | 409 `in_other_release`, with `release`, or null |
    | 5   | There is a draft of another version                                                                          | 409 `stale`, with `document`                    |
    | 6   | Anyone: `release` is named and is not the draft's                                                            | 409 `in_other_release`, with `release`          |
    | 7   | There is no draft, and `base_revision` is not what is live, or the newest revision is a publish or unpublish | 409 `published`, with `document`                |
    | 8   | There is no draft for the `version`, otherwise                                                               | 409 `discarded`, with `document`                |
    | 9   | A person starts a draft and names no release                                                                 | 400 `bad_body`, field `release`                 |
    | 10  | The release is not there                                                                                     | 404 `not_found`, field `release`                |
    | 11  | It is scheduled or publishing                                                                                | 409 `release_scheduled`, with `release`         |
    | 12  | It is published or closed                                                                                    | 409 `release_closed`, with `release`            |
    | 13  | Rules 11, 13 to 18 and 20, then 12, then the assets of 19                                                    | 400, or 409 `address_taken` with `document`     |

    A new page has 4, 9, the content, 10 to 12, `only_one`, `address_taken` and its pictures.

23. `document` and `release` stand beside `error`: `{ error: { code, message, field? }, document }`.
    `document` is what `GET /documents/:id` gives, but for `address_taken` and `only_one`, which give `{ id, title }`.
24. **A write into an approved release takes the approval back**: `open`, with the outcome, who and when, and the
    recorded versions emptied. The review's note stays.
25. **What throws** (a database that stays busy for 2 seconds, a statement that fails, a connection opened for
    reading) leaves nothing behind, and is the gate's 500.

## Settled; do not re-rate

- One field an error. The first is enough to act on, and the spec's error has room for one.
- A person's script as text in a text field is text. Svelte escapes it, and `{@html}` is task 16's.
- A busy database is a 500 that says "Try again", not a code of its own.
- No audit row: the draft holds who and when, and the spec asks for a row at publishing.
- 1 MB is 80 times CalTex's largest page (12 KB) [M].

## Tests

`file` and `sqld` for W1 to W6; `file` for the rest. Each compares whole answers or exact status, code
and field; those that refuse compare every row of six tables before and after.

| Test | Shows                                                                                                                                                                |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1   | A new page: the whole answer, equal to the reader's, and its row                                                                                                     |
| W2   | Saves by a person and a token: 5 to 8 to 9, what is left out stays, live is untouched                                                                                |
| W3   | Starting from what is live, from the newest revision that is no refused save, and from nothing                                                                       |
| W4   | 6 saves at once on one connection, 8 on four, 4 starts: one wins, the rest get `stale` with the winner's draft                                                       |
| W5   | 3 new pages at once with one address, and 3 Homes: one of each                                                                                                       |
| W6   | A statement that fails half way leaves nothing, the approval included; the next write works                                                                          |
| W7   | A lock held for 2 seconds: it throws `SQLITE_BUSY`; freed while a save waits, the save is made                                                                       |
| W8   | Rule 22's table, 30 rows, each whole                                                                                                                                 |
| W9   | Rule 24, and that open, in review and failed releases are left alone                                                                                                 |
| W10  | Addresses: 6 good, 22 bad, 4 taken, by a new page and by a save; other types and languages                                                                           |
| W11  | One Home in each language                                                                                                                                            |
| W12  | Bodies of a wrong shape, by field                                                                                                                                    |
| W13  | Notes                                                                                                                                                                |
| W14  | Threat row 2: 12 spellings in 8 places and 18 more, each in a new page and in a save; in a link to a page they are dropped                                           |
| W15  | Unknown fields: kept, moved, duplicated, changed, copied elsewhere, dropped and brought back                                                                         |
| W16  | Pictures: 21 addresses in an image and a file, nested ones, crops                                                                                                    |
| W17  | Links to a page                                                                                                                                                      |
| W18  | CalTex's five pages are saved back byte for byte                                                                                                                     |
| W19  | A connection for reading                                                                                                                                             |
| W20  | Rule 14: 10 things that look like a link to a page; a link in each of its places, stored alike with and without what is dropped                                      |
| W21  | Rule 15 at every depth, on a new page and a save, each saved twice more with no byte changed; 20 values that are not filled                                          |
| W22  | Rule 15's limits: 330,000 and 12,000 empty rows, and 330,000 of 300 fields; 999,900 bytes and one more                                                               |
| W23  | Rule 17: 14 kinds of object, each whole, then with each of 11 other keys and one with a slash                                                                        |
| W24  | Rule 16, and 16 values near it that are taken                                                                                                                        |
| W25  | Rule 18: 13 pages through the importer, saved back unchanged, and those with something odd refused as new ones; 11 moves refused, 2 taken; 6 pages that are not kept |
| W26  | Rule 13's fields; 40,000 wrong keys under a name of 400,000 characters                                                                                               |
| B1   | Through the hook: the exact answers, and `GET` equal to what the write said                                                                                          |
| B2   | Every role as a person and as both kinds of token; another origin; another content type                                                                              |
| B3   | Exactly 1,000,000 bytes and one more; no, false and odd `Content-Length`; a body without end                                                                         |
| B4   | 25 bodies that are not plain JSON; 499,000 levels; a key given twice                                                                                                 |
| B5   | A broken database: no word of it in the answer                                                                                                                       |
| D1   | The demo's own loaders, client and components draw a page and a Home of nothing but empties, with every slice and layout                                             |
| D2   | The same of a full page and a full Home with each field in turn left out: 33 and 51                                                                                  |
| E17  | From a page in Chromium: planted scripts, a foreign picture and three 409s; the page is as it was                                                                    |
| E18  | 3 MB from a browser is answered 413; a page of another host cannot write                                                                                             |

E17 and E18 write nothing that stays, because E14 lists the same server's documents.

A real write was therefore tried once by hand, with a test since deleted [M]: from a page in Chromium, at
three widths, a new page is a 201, and of five saves sent at once one is a 200 and four are `stale`.

**D by chance** [M]: pages with one to three random changes, by a script that is not kept. Before fix 1, 11 of 844
that were taken could not be drawn. After it, of 2,009 taken, all were drawn, and saved back with no byte changed.

How long the largest bodies take, in all, over `file:` with other work beside it [M]: 985 KB of text 0.1 s; of
pictures, the slowest found that is taken, 0.3 to 0.8 s; refused ones up to 0.6 s. Round 1 measured 0.75 to 1.4 s
for the slowest, not the 0.45 s written here before. **Twenty such bodies at once hold a colleague's save for 7 s**
(13 s in round 1). A limit on how often one may write belongs to phase 2's autosave task. Hosted Turso ends a
transaction after 5 seconds; that is not tried here.

## Mutations

Run on a frozen copy, the unmutated copy green in the same runs. All were run again on fix 1. M41 and M45 went with
the code they changed; M76 on are of fix 1.

| #    | Mutation                                           | Tests                                                      | Result |
| ---- | -------------------------------------------------- | ---------------------------------------------------------- | ------ |
| M1   | Run a write with no transaction                    | W4, W5, W6, W9                                             | red    |
| M2   | Do not compare the version                         | B1, W4, W8                                                 | red    |
| M3   | Do not compare base_revision                       | W3, W8                                                     | red    |
| M4   | Next version is the draft's plus one               | W2, W3                                                     | red    |
| M5   | Do not write last_draft_version                    | W2, W10, W14, W15, W25                                     | red    |
| M6   | Let a token leave the release out                  | B1, W8                                                     | red    |
| M7   | Let a person name another release                  | W8                                                         | red    |
| M8   | Write into a scheduled release                     | W8                                                         | red    |
| M9   | Write into a publishing release                    | W8                                                         | red    |
| M10  | Write into a finished release                      | W8                                                         | red    |
| M11  | Leave an approval standing                         | W9                                                         | red    |
| M12  | Leave recorded_versions                            | W9                                                         | red    |
| M13  | Look for an address among live pages only          | B1, W5, W10                                                | red    |
| M14  | Look for an address among drafts only              | W10                                                        | red    |
| M15  | Look for an address in every language              | W10                                                        | red    |
| M16  | Look for an address in every type                  | W10                                                        | red    |
| M17  | Count the page itself                              | B1, W2, W3, W10, W15, W18, W20, W21, W23, W24, W25         | red    |
| M18  | Allow cms, preview and index                       | W10                                                        | red    |
| M19  | Let a second Home be made                          | W5, W11                                                    | red    |
| M20  | Write an archived page                             | W8                                                         | red    |
| M21  | Say discarded for published                        | W8                                                         | red    |
| M22  | Count a refused save as the newest                 | W8                                                         | red    |
| M23  | Begin from a refused save                          | W3                                                         | red    |
| M24  | Drop the base revision's notes                     | W3                                                         | red    |
| M25  | Empty the notes when a save has none               | W2                                                         | red    |
| M26  | Start every draft in Next publish                  | W8                                                         | red    |
| M27  | Ignore a key it does not know                      | W12, W26                                                   | red    |
| M28  | Ignore readOnly                                    | W19                                                        | red    |
| M29  | Fill no field                                      | D1, D2, W1, W2, W3, W4, W14, W15, W16, W17, W20, W21, W22  | red    |
| M30  | Answer from outside the transaction                | B1 to B4, and all of W but W12 and W19                     | red    |
| M31  | Ignore the validator's errors                      | B4, W9, W14, W16, W21, W24, W26                            | red    |
| M32  | Take any key and any unknown field                 | B4, W14, W15, W16, W20, W23, W24, W25                      | red    |
| M33  | Know what is kept by its place alone               | W15, W25                                                   | red    |
| M34  | Know it by its value alone                         | W15, W25                                                   | red    |
| M35  | Do not tell a slice by its layout                  | W15                                                        | red    |
| M36  | Compare with the order of the keys                 | W15                                                        | red    |
| M37  | Compare with the live page alone                   | W15, W25                                                   | red    |
| M38  | Compare with the draft alone                       | W15                                                        | red    |
| M39  | Name a key with a slash by its path                | W14, W23                                                   | red    |
| M40  | Allow any key on a link, a picture and a text      | W14, W16, W20, W23, W25                                    | red    |
| M42  | Store a page link as it was sent                   | W14, W17, W20                                              | red    |
| M43  | Do not look at a Media link's address              | W16                                                        | red    |
| M44  | Do not look at a picture's address                 | W16                                                        | red    |
| M46  | Do not ask whether the asset exists                | W16                                                        | red    |
| M47  | Do not compare the file name                       | W16                                                        | red    |
| M48  | Take any query on a picture                        | W16                                                        | red    |
| M49  | Take a crop outside the picture                    | W16                                                        | red    |
| M50  | Take a crop outside its width                      | W16                                                        | red    |
| M51  | Take an address in data                            | W14, W25                                                   | red    |
| M52  | Take any note                                      | W13                                                        | red    |
| M53  | Take decorative: false                             | W13                                                        | red    |
| M54  | Say the validator's own words                      | W14                                                        | red    |
| M55  | Do not check the pictures of a new page            | W16                                                        | red    |
| M56  | One byte more                                      | B3                                                         | red    |
| M57  | One byte fewer                                     | B3                                                         | red    |
| M58  | Trust Content-Length                               | B3                                                         | red    |
| M59  | Read a body without end                            | B3, which never ends                                       | red    |
| M60  | Stop reading at the limit                          | B3                                                         | red    |
| M61  | Decode loosely                                     | B4                                                         | red    |
| M62  | Allow a list                                       | B4                                                         | red    |
| M63  | Allow **proto**                                    | B4                                                         | red    |
| M64  | Do not look at the keys' text                      | B4                                                         | red    |
| M65  | Allow NUL                                          | B4                                                         | red    |
| M66  | Allow half a surrogate pair                        | B4                                                         | red    |
| M67  | Allow 1e999                                        | B4                                                         | red    |
| M68  | Do not bound the depth                             | B4                                                         | red    |
| M69  | Need only see to save                              | B2, are the ones named                                     | red    |
| M70  | Answer 200 to a new page                           | B1, B2, B3, B4                                             | red    |
| M71  | Leave the page out of a 409                        | B1                                                         | red    |
| M72  | Empty the address when it is not sent              | B1, W2, W3, W10, W18                                       | red    |
| M73  | Start a draft over one that is there               | W4, W8                                                     | red    |
| M74  | Take a picture's message from the validator        | W16                                                        | red    |
| M75  | Hide an error from inside                          | B5, W6, W7                                                 | red    |
| M76  | Check what was sent, and store the stored form     | D1, D2, W14, W21, W24                                      | red    |
| M77  | Store what was sent                                | D1, D2, W1, W2, W3, W4, W14, W15, W16, W17, W20, W21, W22  | red    |
| M78  | Do not refuse what stops a page                    | W20, W24, W25                                              | red    |
| M79  | Cut a page link wherever one seems to be           | W20                                                        | red    |
| M80  | Take a row that looks like a page link             | W20                                                        | red    |
| M81  | Take a text or picture that looks like a page link | W25                                                        | red    |
| M82  | Do not cut a hyperlink                             | W17, W20                                                   | red    |
| M83  | Do not cut a picture's linkTo                      | W20                                                        | red    |
| M84  | Do not fill the rows of a group                    | W14, W15, W20, W21, W22                                    | red    |
| M85  | Do not fill a slice's primary                      | D1, D2, W15, W20, W21                                      | red    |
| M86  | Do not fill a slice's items                        | W20, W21                                                   | red    |
| M87  | Fill before what was sent                          | W21                                                        | red    |
| M88  | Fill the address in data                           | B3, W1, W2, W3, W4, W14, W15, W16, W17, W18, W20, W21, W22 | red    |
| M89  | Fill a field over what was sent                    | W21                                                        | red    |
| M90  | Fill without end                                   | W22                                                        | red    |
| M91  | Let a filled page be larger than a body            | W22                                                        | red    |
| M92  | One byte fewer in a filled page                    | W22                                                        | red    |
| M93  | Take any value as text                             | W24, W25                                                   | red    |
| M94  | Take a number as text                              | W24                                                        | red    |
| M95  | Refuse a number where one may be                   | W18, W23, W24                                              | red    |
| M96  | Let an image block have a text                     | W24, W25                                                   | red    |
| M97  | Let an image block have spans                      | W25                                                        | red    |
| M98  | Let an image block have items                      | W25                                                        | red    |
| M99  | Take a linkTo that is no link                      | W24, W25                                                   | red    |
| M100 | Take an edit that is no object                     | W24                                                        | red    |
| M101 | Look at no address                                 | W24, W25                                                   | red    |
| M102 | Look at no escape in an address                    | W24, W25                                                   | red    |
| M103 | Look at no anchor                                  | W24                                                        | red    |
| M104 | Look at another site's address too                 | W23, W24                                                   | red    |
| M105 | Do not look inside dimensions                      | W20, W23                                                   | red    |
| M106 | Do not look inside edit                            | W16, W18, W20, W23, W24, W25                               | red    |
| M107 | Do not look inside a view                          | W16, W20, W23, W25                                         | red    |
| M108 | Do not look inside a label                         | W20, W23                                                   | red    |
| M109 | Give every span a data                             | W24                                                        | red    |
| M110 | Do not tell a link by its kind                     | W25                                                        | red    |
| M111 | Do not tell a block by its kind                    | W25                                                        | red    |
| M112 | Do not tell a view by its name                     | W25                                                        | red    |
| M113 | Tell a row by its number                           | W15                                                        | red    |
| M114 | Tell a span by its number                          | W25                                                        | red    |
| M115 | Do not cut the field                               | W26                                                        | red    |
| M116 | Do not cut the body's field                        | B4                                                         | red    |
| M117 | Call the data "data" while checking                | W22, W26                                                   | red    |
| M118 | Name the root "data" when it is too large          | W22                                                        | red    |
| M119 | Take any key of a slice                            | W24                                                        | red    |
| M120 | Take any version of a slice                        | W24                                                        | red    |
| M121 | Work out each path at once                         | W26, which runs out of memory                              | red    |

**Found by them:** Of fix 1's, M90, M97, M98, M109, M114 and M116 were green at first; W22, W24, W25 and B4 were widened.
Before that, M22 and M74 were green at first; W8 and W16 were widened. M56 first changed only what is
kept in memory, and now moves the limit itself.

## Gaps in the spec, and what this does

**The lead's ruling, 2026-12-26: each stands as built**, and none is re-rated in review. On 1: a save that starts a
draft must say what it began from, or a stale tab undoes a publish in silence. On 9: the narrower set is for new
addresses alone; an imported one stays as it is. The same holds for 14 to 16, ruled 2026-12-27, and for refusing a value that breaks a page even
where an imported page holds it. On 14: the task that sets a site's build up gives it handlers that warn on those two and
fail on the rest.

| #   | The gap                                                                                                                                              | Here                                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **A save that starts a draft has no `version` to send.** Two tabs on a live page, one saves and publishes, and the other's save would undo it unseen | `base_revision` in its place (rule 8). Not caught: a page off the site that was published and taken off again meanwhile                                                       |
| 2   | "Unchanged from the draft's base revision", when the model lost a field that only the draft holds: the page could never be saved again               | The draft's own value counts too. It was checked when it was written                                                                                                          |
| 3   | A page with no base revision, but an older one                                                                                                       | Begins from the newest revision that is not a refused save, as the reader shows it                                                                                            |
| 4   | No codes for an archived page, a type that is gone, a finished release or a second Home                                                              | 409 `archived`, `unknown_type`, `release_closed`, `only_one`                                                                                                                  |
| 5   | How `published` is told from `discarded`                                                                                                             | By the reason of the newest revision. **Phase 2's discard must write the outgoing draft as a revision** (section 8 says so) with another reason than `publish` or `unpublish` |
| 6   | A person who names a release other than the draft's                                                                                                  | Refused as a token's is, after `stale`                                                                                                                                        |
| 7   | A person who starts a draft and names none                                                                                                           | 400: the 409 is for tokens                                                                                                                                                    |
| 8   | What an approval leaves when it is taken back                                                                                                        | Rule 24                                                                                                                                                                       |
| 9   | Which characters an address has                                                                                                                      | Rule 11, narrower than the importer                                                                                                                                           |
| 10  | The shape of `meta`                                                                                                                                  | Rule 20. The editor's task may widen it. That a note's field is there is not checked                                                                                          |
| 11  | "Kept and reported": where                                                                                                                           | `unknown`, in a write's answer alone                                                                                                                                          |
| 12  | "A picture's address is one of this site's assets" says nothing of a link to a file                                                                  | The same rule                                                                                                                                                                 |
| 13  | How large a body may be                                                                                                                              | Rule 1                                                                                                                                                                        |
| 14  | What a web link to a page or an anchor that is not there does                                                                                        | It stops the build [M], and cannot be known when it is written. **Not caught here.** The site's `prerender.handleHttpError` and `handleMissingId` can warn instead            |
| 15  | An Image field's `thumbnails`                                                                                                                        | `loadSchema` drops them, so a missing view cannot be filled. No model of the demo has one                                                                                     |
| 16  | What a Date, a Timestamp or a Color holds                                                                                                            | Any text, as the validator has it. The demo draws none                                                                                                                        |

**Lines of `spec.md` to change:** section 5.1, `PUT /documents/:id/draft` "carries `version`, or
`base_revision` when it starts a draft"; its table of 409s gains gap 4's four; section 3's sentence on
unknown fields gains "or from the draft as it is", and that a key outside rule 17's lists is kept the same way; and
that every write, not only a new page, fills the fields left out.

## Not built here

- **Keeping the refused save** as a `conflict` revision, the lock (`locked`) and autosave: phase 2. The
  409s here say the save was refused, and never that it was kept.
- Duplicate, discard, move, unpublish, restore; making a release.
- Checks (alt text, headings), and any warning when a live page's address changes.
- An audit row.
- A limit on how often one person may write: phase 2's autosave task.

## Done when

- `pnpm verify` and the browser tests pass on Node 24 with `SQLD_BIN` set.
- The table of mutations is all red.
