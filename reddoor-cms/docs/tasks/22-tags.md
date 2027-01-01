# Task 22: tags

Phase 2 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections 2.8, 3, 6 and
10; decisions D5, D6, D9). Packages: `packages/core`, and the demo's tests. It stands on task 16. It adds
no route, no package and no option.

On a preview, each text carries the place it came from, in signs that nobody sees: the document's id and
the path of the field. Task 23 reads them from the page and so knows what a person points at, with no
change to the site's components. This task puts them in, takes them out again, and keeps them out of the
database and off the published site.

Which signs was decided by trial B (`evidence/phase-2/trials/2027-01-01-tags-and-keyboard/RESULT-B.md`), in
three browsers. Marks: **[M]** measured on 2027-01-01 in this worktree (Node 24, Playwright's Chromium).
**[T]** measured by trial B and not again here. **[I]** inferred.

## First: where the tags land

Each field of the demo's five pages, with every place its tag is in, in the page as it was sent, in the
live page and in the open menu **[M]** (T1 holds the list). Each is also in the page's JSON script and in
`__data.json`.

| Page            | Field                                                                                                          | Where                                                    |
| --------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| all five        | Home's `logo/alt`, `background_image/alt`                                                                      | `alt` of an `img`                                        |
| all five        | Home's `navigation/0` to `3`, `label`                                                                          | `h1` in the menu, only while it is open                  |
| all but Home    | `title/0`                                                                                                      | `h1`, and in the head: `<title>`, `og:title`'s `content` |
| `/`             | `slices/0/primary/`: `title_image/alt`; `subtitle`                                                             | `alt`; `h3`                                              |
| `/aed-programs` | `slices/0/primary/background_image/alt`; `slices/1/primary/cards/`: `0` to `4` `label`, `1` and `2` `icon/alt` | `alt`; `h3`, `alt`                                       |
| `/our-story`    | `slices/0/primary/`: `image/alt`; `body/0`, `body/1`                                                           | `alt`; `p`                                               |
| `/community`    | `slices/0/primary/`: `subheader/0`; `body/0`, `body/2`                                                         | `h3`; `p`                                                |
| `/contact`      | `slices/0/primary/`: `heading`; `body/0`                                                                       | `h3`; `p`                                                |

Where a value is used as something else than words, in the demo's components **[M]**:

| Use                     | Value                                                     | Can it hold a tag                                                           |
| ----------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------- |
| `<title>`, `og:title`   | `meta_title`, else `title`                                | Yes, every page. 23 takes it out of the head (split, gap 3)                 |
| `description` and `og:` | `meta_description`                                        | Yes, once one is filled; none is today. 23, as above                        |
| `alt`                   | the Image's `alt`; in `SiteLogo` `logo.alt` or the mark's | Yes. That is what finds a picture                                           |
| `href`                  | a Link, through `asLink`                                  | No: a Link's own keys are never tagged                                      |
| `id`, comparison        | `slice.variation`; a span's `label`                       | No: neither is a field                                                      |
| `class`                 | none of the content                                       | In `EveryKind` and `CtaBanner` (fixtures) a Select: no, by its type         |
| key                     | the index; `CONTACT`'s constants; in `EveryKind` the row  | No                                                                          |
| JSON                    | the page's data, in its script and `__data.json`          | Yes, all of it, even `logo_mark/alt`, which nothing draws. 23 skips scripts |

## Files

| File                                                                                     | Change                                                        |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `packages/core/src/tags.ts`, exported as `@reddoorla/cms-core/tags`                      | New. `encode`, `strip`, `pathsIn`. A browser can load it      |
| `packages/core/src/client/tagging.ts`                                                    | New. Which fields, which texts, which path. Not exported      |
| `packages/core/src/client/client.ts`                                                     | `createPreviewClient` tags what it read (2 lines)             |
| `packages/core/src/schema/validate.ts`, `import/clean.ts`                                | Rule 9                                                        |
| `packages/core/src/writing/check.ts`                                                     | The notes of a page (`meta`) refuse hidden characters too     |
| `apps/demo/tests/fixture-slices/`                                                        | New. The fixture slices of the split's gap 5, and the endings |
| `apps/demo/tests/signed-in/{cms-sveltekit,slices,drafts}.ts`                             | The tests' build knows them; two pages use them               |
| `apps/demo/playwright.browsers.config.ts`                                                | New. The same tests in Firefox and WebKit                     |
| `tags.test.ts`, `client/tagging.test.ts`, `apps/demo/tests/e2e/tags.spec.ts`             | New. Tests A, B and T                                         |
| `preview.test.ts` (core, sveltekit), `validate`, `clean`, `clean-extra`, `writing` tests | New rows; the preview's compare words without their tags      |
| `apps/demo/tests/e2e/preview.spec.ts`, `page.spec.ts`                                    | V1, V6, V9 and P3 allow for the tag                           |

In common with task 24 (#317): `page.spec.ts` alone, one line of P3. `packages/editor` is not touched.

## The public API

```ts
// @reddoorla/cms-core/tags. It imports nothing.
function encode(path: string): string; // "" for a path that cannot be written
function strip(text: string): string;
function pathsIn(text: string): string[]; // in order; a page's title may be made of two fields
```

Paths, as 23 gets them, with `<id>` a document's: `<id>/title/0` (a rich text's block),
`<id>/slices/1/primary/cards/2/label`, `<id>/slices/1/primary/cards/2/icon/alt`,
`<id>/slices/0/primary/picture/Phone/alt` (a view), `<id>/slices/0/primary/body/3/alt` (a picture in a rich
text), `<id>/slices/0/items/1/note`. After the id they are the steps into `data`, and B6 walks each one.

## The rules

### The signs

1. **A tag is** U+034F, each letter of the path with 0xE0100 added, U+034F. Letters are U+0020 to U+007E, so
   the signs are U+E0120 to U+E017E. A path with any other letter gives no tag.
2. **`strip` takes out whole tags and nothing else.** A tag that was cut, by a selection that ends inside it,
   stays and is refused on save (rule 9).
3. **`strip(tagged) === text`, for every text.** It holds because a text with one of the signs in it gets
   no tag: a piece of an old tag could join the new one.

### Where a tag goes

4. **Only a preview is tagged.** `createPreviewClient` tags what a call read, when that call shows a preview.
   `createClient` has no way to. The content is that call's own copy, so nothing that is kept is changed.
   It happens in `load`, so the server and the browser draw the same text.
5. **The field's type decides first.** Tagged: `Text`; each block of a `StructuredText`; the `alt` of an
   `Image`, of its views, and of a picture in a rich text. Inside `Group`, and in a slice's `primary` and
   `items`. Never: `UID`, `Select`, `Boolean`, `Number`, `Color`, `Date`, `Timestamp`, a `Link`'s own keys,
   and what the model does not know.
6. **Then its looks.** A `Text` may hold a class, an address or an id all the same. No tag for a text that is
   blank; has no letter (numbers, prices, dates, phone numbers); is a CSS colour; or starts with `<`. Nor
   for a single word that is a number with its unit, an address, an email or a domain, is small letters,
   digits, `-` and `_` alone, or has an underscore, or a digit and ten letters or more. **When in doubt, no
   tag:** a missing one costs a tap in the panel, a wrong one breaks the preview. On CalTex it costs six
   alts of one small word (`aed`, `a`, `one`, `ct`) and no text [M].
7. **The tag stands after the last letter**, before the white space a text ends with. A span that reaches the
   last letter grows over it, so the tag is inside the last bold or link and never a text of its own.
8. **What `fetchLinks` brought** is tagged as its own document's. Nothing here throws: content may be of any
   shape, and what is not of its field's shape stays as it is.

### What can be saved

9. **`HIDDEN_CHARACTER` gains U+034F and U+E0120 to U+E017E**, exactly the signs of rule 1. The validator
   refuses them in every text and key, by every route; the importer takes them out and moves the spans.

   | Kept, though beside them            | It is in                                       |
   | ----------------------------------- | ---------------------------------------------- |
   | U+FE00 to U+FE0F                    | Emoji (U+FE0F), and forms of signs and letters |
   | U+E0020 to U+E007F                  | Flags of regions, such as Texas and Scotland   |
   | U+E0100 to U+E011F                  | Rare forms of Chinese and Japanese letters     |
   | U+E017F to U+E01EF, U+200D, U+0301… | Not ours; joined emoji; accents                |

   **Why real text never holds the refused ones.** U+E0120 to U+E017E can only choose a registered form of a
   Chinese or Japanese letter. The register (Unicode's IVD, version of 2022-09-13) has 39,303 forms, which
   use U+E0100 to U+E011F and none above [M]. Unicode's lists of emoji and of standard variations hold none
   of them, and no U+034F [M]. U+034F shows nothing. It changes only how accents are sorted and joined, in a
   few scholars' texts, and fills space in newsletters [I]; see gap 1. CalTex's content has none [M].

**What is stored already stays saveable.** Before this change U+034F could be saved. No site is live on the
CMS, and the demo is seeded anew at each build. An import cleans the new signs as it cleans U+200B: H21
imports such a page, and what it stored passes the validator, while what it was given does not.

## Who takes over what

| Here                                                       | Later                                                                                        |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Tags in `<title>` and the head's `content`                 | 23 takes them out, after each redraw                                                         |
| A tag in any attribute but `alt` (`title` in `EveryKind`)  | 23: dropped for the session, and reported                                                    |
| A copied text holds its tag, or a part of it               | 23 strips what is copied; 25 and 27 what is typed or pasted, with `strip` and rule 9's signs |
| The fixture slices draw, and every kind of field is in one | 27, 34, 38 and 42 add what they need to `fixture-slices/`                                    |

## Settled; do not re-rate

- **The choice of signs.** Trial B, in three browsers.
- **A Text of one small word has no tag** (`contact`). Rule 6: it cannot be told from an option or an anchor.
- **The server's code holds the encoder**, and with it the signs. T5 searches what the public is given.
- **"Without tags" in the tests is the public page** of a document with no draft. There is no switch.

## The tests that are the gate

- **A1 to A7** `tags.test.ts`: the signs, written by hand; `strip` over emoji, flags, accents, cut tags and
  20,000 seeded texts; what is words and what is not; 1 MB texts.
- **B1 to B6** `tagging.test.ts`: each type at each depth, where every value looks like words; spans, and
  5,000 seeded blocks drawn by `@prismicio/client` as before; odd shapes; CalTex, path by path.
- **C14, C15** `preview.test.ts`, over a file and over sqld: every call of a preview tags, live pages too;
  what is published is byte for byte what `createClient` gives; the site's `linkResolver` sees no tag.
- **`hidden characters`** `validate.test.ts`; **H1, H3, H11, H21** the importer; **W27** `writing.test.ts`: create and
  save, by a person and by a key, in a text, a block, a group, the address and the notes; nothing is stored.

`tags.spec.ts`, on the five pages and two of fixtures:

| Row | What                                                                                                                   | Its plant, which must go red                                                    | Three browsers |
| --- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------- |
| T1  | The first list above, exactly                                                                                          | It is a whole list                                                              | no             |
| T2  | Each text and `alt` is the same as sent and as live, and the console is silent                                         | Another word sent; the tag left out of what is sent                             | **yes**        |
| T3  | The whole page, the menu and an open answer: same bytes of picture, and the same words for a screen reader, tags aside | 0.5 pixels of letter-spacing. The page taken twice is the same                  | **yes**        |
| T4  | The box of every line of text, each 8 pixels from 320 to 1440 wide                                                     | The tag after the last space, where the proof of concept had it: all widths red | **yes**        |
| T5  | No sign, no way of writing one and no encoder in `build` and in SvelteKit's `client` and `prerendered`                 | Eleven planted files; and the server's code, where the encoder is               | no             |

**In Firefox and WebKit:** `playwright test --config playwright.browsers.config.ts tags.spec.ts`, on GitHub's
runners at 1280, 900 and 390, since only Chromium is installed here. The first run was red by the tests
alone: Firefox answers a second visit with a 304; WebKit on Linux warns of a header no page of ours needs;
and Firefox gives a box of no size at the end of a page or not, with no tag on it too. T4 therefore looks
at the page without tags twice, and says which boxes moved.

## Mutations

Each ran alone on a frozen copy, with the unmutated copy green in the same run.

| Mutation                                                      | Red                      |
| ------------------------------------------------------------- | ------------------------ |
| The shift is 0xE0101                                          | A1, A3, A6               |
| `strip` takes a tag with one end; an empty one                | A2; A2                   |
| `strip` takes the first tag alone                             | A4, B6                   |
| A path with other letters is written                          | A1, B5                   |
| The tag goes after the white space                            | A3, B3                   |
| A text that holds a sign is tagged                            | A2                       |
| Looks are not asked; one-word looks are asked of all          | A5, B6; A6, B6           |
| Each look alone is dropped (nine)                             | A5, each                 |
| White space at the start is looked at                         | A5                       |
| Spans do not move: their end; their start; at the last letter | B3, each                 |
| A Select, a UID and a Color, a Link's text are tagged         | B1, each                 |
| A view, a picture in a rich text, `items` are not             | B1, each                 |
| What `fetchLinks` brought is not tagged, or as the page's     | B2, C14                  |
| An unknown type throws                                        | B1, B2, B4, C14, C15     |
| Published content is tagged                                   | C15, T3, T5              |
| A preview is not tagged                                       | C14, C15                 |
| U+034F, the first or the last sign can be saved               | A1, H1, W27, `hidden`    |
| U+E011F or U+E017F is refused                                 | `hidden`                 |
| The importer counts a sign as one unit                        | H3, H11, H21             |
| The importer's search has no `u`                              | The module does not load |
| A note, or a note's path, may hold a tag                      | W27                      |
| A slice's type is looked up without `own`                     | **green**                |

The last is the same program: the prototype's entries have no `variations`. `own` stays, as everywhere.
Two more were green at first. A rule for emails did nothing that the rule for domains did not, and is gone.
White space at the start had no row, and has one.

"Published content is tagged" was also built whole: T5 then finds all five pages and their data.

## Gaps in the spec, and what was done

1. **U+034F comes with text pasted from a newsletter,** and that save is then refused with words about an
   invisible character. _Done:_ refused, as U+200B is. _Pick:_ 25 and 27 take out every hidden character at
   a paste, not only whole tags.
2. **The split's gap 17 says that U+E0120 and on choose rare forms of Japanese letters.** No registered form
   does (rule 9). _Done:_ its ruling stands, and costs no real text.
3. **A Link's own `text` is words, and the spec does not name it.** The demo draws none. _Done:_ no tag.
   _Pick:_ 34, which builds the link's fields, adds it if the panel should be found from a button.
4. **A `Text` that holds HTML** (`<p>…`) may be drawn with `{@html}`. _Done:_ no tag. It is for the panel.
5. **The address and the names of people, releases and files are not `data`.** _Done:_ an address takes no
   sign by its own pattern. Names of people and releases are not checked; no preview draws them.
6. **A database written before this change** could hold U+034F. None is live. _Pick:_ nothing to build.

Lines of `spec.md` that should change. Section 6, "Tagging": the looks are rule 6's, a span to the last letter
grows over the tag, and views and a rich text's pictures are tagged too. Section 3, "Validation on every
write": "in `data`, and in the notes".

## Found on the way

The demo's `/fonts/PPMori-SemiBold.otf` is a 404, with or without tags: bold text falls back to another font.
The site's real fonts stay untested here, as in trial B.

`sessions.test.ts` S9d (task 09) is red on this base (11a7401), by the calendar. #316 mends it on the build branch.

## Not built here

Finding a field, and taking tags out of the page (23); editing (25, 27); what a screen reader says aloud.

## Done when

- [ ] `pnpm verify` is green, and the demo's browser tests at all widths.
- [ ] The lead has seen T2, T3 and T4 green in Firefox and WebKit.
