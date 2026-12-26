# Task 14: writing a new page and a saved draft

Phase 1, item 4 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections
2.2, 3, 5.1, 7 and 8; decisions D35 and D36; threat row 2). Stands on task 08 (the gate) and task 13
(reading). Packages: `packages/core` and `packages/sveltekit`. No screens.

- `POST /cms/api/v1/documents` makes a page: a document and its draft.
- `PUT /cms/api/v1/documents/:id/draft` saves a draft, or starts one on a page that has none.

Both need `editPage`, so an editor or above, a full token with that role included. Everything sent is
checked on every write, and a write is made whole or not at all.

Marks: **[M]** measured on 2026-12-26 in this worktree (Node 24, sqld 0.24.32, Chromium).
**[I]** inferred.

## Files

| File                                                                                                       | Change                                                              |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `packages/core/src/writing/documents.ts`                                                                   | New. `createWriter`: the order of a write, its transaction          |
| `packages/core/src/writing/check.ts`                                                                       | New. What a page may hold; `Refusal`                                |
| `packages/core/src/writing/index.ts`                                                                       | New. The exports below                                              |
| `packages/core/src/schema/messages.ts`                                                                     | New. The words said instead of the validator's, out of `prepare.ts` |
| `packages/core/src/import/prepare.ts`                                                                      | Uses that file. Nothing else changes                                |
| `packages/core/src/index.ts`                                                                               | One line                                                            |
| `packages/sveltekit/src/body.ts`                                                                           | New. `readBody`, for every later route that is sent JSON            |
| `packages/sveltekit/src/writing.ts`                                                                        | New. The two rows                                                   |
| `packages/sveltekit/src/routes.ts`                                                                         | Two lines                                                           |
| `packages/sveltekit/src/routes.test.ts`                                                                    | Two names                                                           |
| `apps/demo/tests/signed-in/cms-sveltekit.ts`                                                               | The tests' own server may write its folder                          |
| `core/src/writing/writing.test.ts`, `sveltekit/src/writing.test.ts`, `apps/demo/tests/e2e/writing.spec.ts` | New. Tests W, B and E                                               |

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

5. `type` is in the schema. `lang` is one of the site's, and the main one when left out. A field of the type
   that `data` leaves out is stored in its empty form.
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

13. **The validator of task 01 runs on what will be stored**, with each picture's address made whole. The first
    error is the answer: its code, `data/` and its path as the field, and a message that repeats nothing of
    the page.
14. **An unknown field is refused unless the page holds it already** (`unknown_field`): the same field, in
    the same place, with the same value whatever the order of its keys. The place leaves out a row's
    number and tells a block by its layout, so a field goes with its row or block when that is moved or
    duplicated. "Holds already" is the base revision, or the draft as it is. The answer lists such
    fields in `unknown`.
15. A key with a `/` is refused, because the paths of rule 14 are joined with it.
16. **A link, a picture and a block of text have no key that begins with `on`**, in any case (`bad_key`): a component that
    spreads one onto an element would run it. A picture's view is an object, and may be named so.
17. **Every address inside a picture or a file is of an asset we hold**, under its own file name, written as the
    client writes it: no domain, no signature, and only a crop and a focal point that it would read
    (`foreign_asset`). A crop lies inside the picture (`bad_rect`). A picture's `linkTo` is a link, and may go
    anywhere a link may.
18. **A link to a document keeps `link_type`, `id`, `key`, `text`, `variant` and `target`.** The rest is dropped, after
    it is checked.
19. **`meta`** is notes by field path, each `{ sample?: string, decorative?: true }` with at least one of
    the two. Nothing else is taken.

### The order of a save, and the refusals

20. All of it, reads and answer included, is in **one write transaction**. It takes the database's
    one write lock before it reads, so a second save sees the first one's version. The answer is read inside
    it: read after, it could be another person's draft, with their version, and the next save would
    overwrite that.
21. After the shape of the body, the first of these that fails answers:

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
    | 13  | Rules 11, 13 to 19, then 12, then the assets of 17                                                           | 400, or 409 `address_taken` with `document`     |

    A new page has 4, 9, the content, 10 to 12, `only_one`, `address_taken` and its pictures.

22. `document` and `release` stand beside `error`: `{ error: { code, message, field? }, document }`.
    `document` is what `GET /documents/:id` gives, but for `address_taken` and `only_one`, which give `{ id, title }`.
23. **A write into an approved release takes the approval back**: `open`, with the outcome, who and when, and the
    recorded versions emptied. The review's note stays.
24. **What throws** (a database that stays busy for 2 seconds, a statement that fails, a connection opened for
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

| Test | Shows                                                                                                          |
| ---- | -------------------------------------------------------------------------------------------------------------- |
| W1   | A new page: the whole answer, equal to the reader's, and its row                                               |
| W2   | Saves by a person and a token: 5 to 8 to 9, what is left out stays, live is untouched                          |
| W3   | Starting from what is live, from the newest revision that is no refused save, and from nothing                 |
| W4   | 6 saves at once on one connection, 8 on four, 4 starts: one wins, the rest get `stale` with the winner's draft |
| W5   | 3 new pages at once with one address, and 3 Homes: one of each                                                 |
| W6   | A statement that fails half way leaves nothing, the approval included; the next write works                    |
| W7   | A lock held for 2 seconds: it throws `SQLITE_BUSY`; freed while a save waits, the save is made                 |
| W8   | Rule 21's table, 30 rows, each whole                                                                           |
| W9   | Rule 23, and that open, in review and failed releases are left alone                                           |
| W10  | Addresses: 6 good, 22 bad, 4 taken, by a new page and by a save; other types and languages                     |
| W11  | One Home in each language                                                                                      |
| W12  | Bodies of a wrong shape, by field                                                                              |
| W13  | Notes                                                                                                          |
| W14  | Threat row 2: 12 spellings in 9 places and 18 more, each in a new page and in a save                           |
| W15  | Unknown fields: kept, moved, duplicated, changed, copied elsewhere, dropped and brought back                   |
| W16  | Pictures: 21 addresses in an image and a file, nested ones, crops                                              |
| W17  | Links to a page                                                                                                |
| W18  | CalTex's five pages are saved back byte for byte                                                               |
| W19  | A connection for reading                                                                                       |
| B1   | Through the hook: the exact answers, and `GET` equal to what the write said                                    |
| B2   | Every role as a person and as both kinds of token; another origin; another content type                        |
| B3   | Exactly 1,000,000 bytes and one more; no, false and odd `Content-Length`; a body without end                   |
| B4   | 24 bodies that are not plain JSON; 499,000 levels; a key given twice                                           |
| B5   | A broken database: no word of it in the answer                                                                 |
| E17  | From a page in Chromium: planted scripts, a foreign picture and three 409s; the page is as it was              |
| E18  | 3 MB from a browser is answered 413; a page of another host cannot write                                       |

E17 and E18 write nothing that stays, because E14 lists the same server's documents.

A real write was therefore tried once by hand, with a test since deleted [M]: from a page in Chromium, at
three widths, a new page is a 201, and of five saves sent at once one is a 200 and four are `stale`.

How long the largest bodies take, in all, on this machine [M]: 990 KB of text 23 ms over `file:` and 82 ms
over `sqld`; of links 203 and 257; the slowest found, 200,000 values as short numbers, 451 and 612. Hosted
Turso ends a transaction after 5 seconds; that is not tried here.

## Mutations

Run on a frozen copy, the unmutated copy green in the same runs.

| #   | Mutation                                    | Tests                                  | Result |
| --- | ------------------------------------------- | -------------------------------------- | ------ |
| M1  | Run a write with no transaction             | W4, W5, W6, W9                         | red    |
| M2  | Do not compare the version                  | B1, W4, W8                             | red    |
| M3  | Do not compare base_revision                | W3, W8                                 | red    |
| M4  | Next version is the draft's plus one        | W2, W3                                 | red    |
| M5  | Do not write last_draft_version             | W2, W10, W15                           | red    |
| M6  | Let a token leave the release out           | B1, W8                                 | red    |
| M7  | Let a person name another release           | W8                                     | red    |
| M8  | Write into a scheduled release              | W8                                     | red    |
| M9  | Write into a publishing release             | W8                                     | red    |
| M10 | Write into a finished release               | W8                                     | red    |
| M11 | Leave an approval standing                  | W9                                     | red    |
| M12 | Leave recorded_versions                     | W9                                     | red    |
| M13 | Look for an address among live pages only   | B1, W5, W10                            | red    |
| M14 | Look for an address among drafts only       | W10                                    | red    |
| M15 | Look for an address in every language       | W10                                    | red    |
| M16 | Look for an address in every type           | W10                                    | red    |
| M17 | Count the page itself                       | B1, W2, W3, W10, W15, W18              | red    |
| M18 | Allow cms, preview and index                | W10                                    | red    |
| M19 | Let a second Home be made                   | W5, W11                                | red    |
| M20 | Write an archived page                      | W8                                     | red    |
| M21 | Say discarded for published                 | W8                                     | red    |
| M22 | Count a refused save as the newest          | W8                                     | red    |
| M23 | Begin from a refused save                   | W3                                     | red    |
| M24 | Drop the base revision's notes              | W3                                     | red    |
| M25 | Empty the notes when a save has none        | W2                                     | red    |
| M26 | Start every draft in Next publish           | W8                                     | red    |
| M27 | Ignore a key it does not know               | W12                                    | red    |
| M28 | Ignore readOnly                             | W19                                    | red    |
| M29 | Do not fill the empty fields of a new page  | W1, W17                                | red    |
| M30 | Answer from outside the transaction         | B1 to B4, and all of W but W12 and W19 | red    |
| M31 | Ignore the validator's errors               | B4, W9, W14, W16                       | red    |
| M32 | Take any unknown field                      | B4, W14, W15                           | red    |
| M33 | Know an unknown field by its place alone    | W15                                    | red    |
| M34 | Know it by its value alone                  | W15                                    | red    |
| M35 | Do not tell a block by its layout           | W15                                    | red    |
| M36 | Compare with the order of the keys          | W15                                    | red    |
| M37 | Compare with the live page alone            | W15                                    | red    |
| M38 | Compare with the draft alone                | W15                                    | red    |
| M39 | Allow a slash in a key                      | W14                                    | red    |
| M40 | Allow onclick on a link                     | W14                                    | red    |
| M41 | Look for onclick in small letters alone     | W14                                    | red    |
| M42 | Store a page link as it was sent            | W17                                    | red    |
| M43 | Do not look at a Media link's address       | W16                                    | red    |
| M44 | Do not look inside a picture                | W16                                    | red    |
| M45 | Hold a picture's linkTo to this site        | W16                                    | red    |
| M46 | Do not ask whether the asset exists         | W16                                    | red    |
| M47 | Do not compare the file name                | W16                                    | red    |
| M48 | Take any query on a picture                 | W16                                    | red    |
| M49 | Take a crop outside the picture             | W16                                    | red    |
| M50 | Take a crop outside its width               | W16                                    | red    |
| M51 | Take an address in data                     | W14                                    | red    |
| M52 | Take any note                               | W13                                    | red    |
| M53 | Take decorative: false                      | W13                                    | red    |
| M54 | Say the validator's own words               | W14                                    | red    |
| M55 | Do not check the pictures of a new page     | W16                                    | red    |
| M56 | One byte more                               | B3                                     | red    |
| M57 | One byte fewer                              | B3                                     | red    |
| M58 | Trust Content-Length                        | B3                                     | red    |
| M59 | Read a body without end                     | B3, which never ends                   | red    |
| M60 | Stop reading at the limit                   | B3                                     | red    |
| M61 | Decode loosely                              | B4                                     | red    |
| M62 | Allow a list                                | B4                                     | red    |
| M63 | Allow **proto**                             | B4                                     | red    |
| M64 | Do not look at the keys' text               | B4                                     | red    |
| M65 | Allow NUL                                   | B4                                     | red    |
| M66 | Allow half a surrogate pair                 | B4                                     | red    |
| M67 | Allow 1e999                                 | B4                                     | red    |
| M68 | Do not bound the depth                      | B4                                     | red    |
| M69 | Need only see to save                       | B2, are the ones named                 | red    |
| M70 | Answer 200 to a new page                    | B1, B2, B3, B4                         | red    |
| M71 | Leave the page out of a 409                 | B1                                     | red    |
| M72 | Empty the address when it is not sent       | B1, W2, W3, W10, W18                   | red    |
| M73 | Start a draft over one that is there        | W4, W8                                 | red    |
| M74 | Take a picture's message from the validator | W16                                    | red    |
| M75 | Hide an error from inside                   | B5, W6, W7                             | red    |

**Found by them:** M22 and M74 were green at first; W8 and W16 were widened. M56 first changed only what is
kept in memory, and now moves the limit itself.

## Gaps in the spec, and what this does

**The lead's ruling, 2026-12-26: each stands as built**, and none is re-rated in review. On 1: a save that starts a
draft must say what it began from, or a stale tab undoes a publish in silence. On 9: the narrower set is for new
addresses alone; an imported one stays as it is.

| #   | The gap                                                                                                                                              | Here                                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **A save that starts a draft has no `version` to send.** Two tabs on a live page, one saves and publishes, and the other's save would undo it unseen | `base_revision` in its place (rule 8). Not caught: a page off the site that was published and taken off again meanwhile                                                       |
| 2   | "Unchanged from the draft's base revision", when the model lost a field that only the draft holds: the page could never be saved again               | The draft's own value counts too. It was checked when it was written                                                                                                          |
| 3   | A page with no base revision, but an older one                                                                                                       | Begins from the newest revision that is not a refused save, as the reader shows it                                                                                            |
| 4   | No codes for an archived page, a type that is gone, a finished release or a second Home                                                              | 409 `archived`, `unknown_type`, `release_closed`, `only_one`                                                                                                                  |
| 5   | How `published` is told from `discarded`                                                                                                             | By the reason of the newest revision. **Phase 2's discard must write the outgoing draft as a revision** (section 8 says so) with another reason than `publish` or `unpublish` |
| 6   | A person who names a release other than the draft's                                                                                                  | Refused as a token's is, after `stale`                                                                                                                                        |
| 7   | A person who starts a draft and names none                                                                                                           | 400: the 409 is for tokens                                                                                                                                                    |
| 8   | What an approval leaves when it is taken back                                                                                                        | Rule 23                                                                                                                                                                       |
| 9   | Which characters an address has                                                                                                                      | Rule 11, narrower than the importer                                                                                                                                           |
| 10  | The shape of `meta`                                                                                                                                  | Rule 19. The editor's task may widen it. That a note's field is there is not checked                                                                                          |
| 11  | "Kept and reported": where                                                                                                                           | `unknown`, in a write's answer alone                                                                                                                                          |
| 12  | "A picture's address is one of this site's assets" says nothing of a link to a file                                                                  | The same rule                                                                                                                                                                 |
| 13  | How large a body may be                                                                                                                              | Rule 1                                                                                                                                                                        |

**Lines of `spec.md` to change:** section 5.1, `PUT /documents/:id/draft` "carries `version`, or
`base_revision` when it starts a draft"; its table of 409s gains gap 4's four; section 3's sentence on
unknown fields gains "or from the draft as it is".

## Not built here

- **Keeping the refused save** as a `conflict` revision, the lock (`locked`) and autosave: phase 2. The
  409s here say the save was refused, and never that it was kept.
- Duplicate, discard, move, unpublish, restore; making a release.
- Checks (alt text, headings), and any warning when a live page's address changes.
- An audit row; a limit on how often one may write.

## Done when

- `pnpm verify` and the browser tests pass on Node 24 with `SQLD_BIN` set.
- The table of mutations is all red.
