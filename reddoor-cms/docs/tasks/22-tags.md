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
   blank; has no letter (numbers, prices, dates, phone numbers); is a CSS colour; starts with `<`; starts as a
   moment (a date and a time, as a computer writes one); or starts with an address that has white space in it:
   a scheme with `://`, `mailto:`, `tel:` or `sms:`, or a slash and a letter (`tel:+1 830 555 0100`,
   `/files/Price List.pdf`). Nor for a single word that is a number with its unit, an address, an email or a
   domain, is small letters, digits and `-` alone, has an underscore, has a digit and ten letters or more, or
   is eleven letters with a capital after a small one (one in eight of YouTube's ids has no digit). **When in
   doubt, no tag:** a missing one costs a tap in the panel, a wrong one breaks the preview. On CalTex it costs six
   alts of one small word (`aed`, `a`, `one`, `ct`) and no text [M].
7. **The tag stands after the last letter**, before the white space a text ends with. A span that reaches the
   last letter grows over it, so the tag is inside the last bold or link and never a text of its own.
8. **What a link to a document brought is that document's**: a `Link` field, a hyperlink span's `data`, and a
   picture's `linkTo`. Only a link whose `link_type` is `Document` and whose `id` is a string; a Web, Media or
   Any link with data of its own gets no tag. A link's own `text` is never tagged. Nothing here throws: content
   may be of any shape, and what is not of its field's shape stays as it is.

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

**Each value an import stores, and what holds it** (rule 9, for the importer). A value with no pattern of its own
is cleaned; the validator refuses a sign in any string of the data, as the last line.

| Stored value                                        | Held by                                                                                |
| --------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `id`, the ids of `alternate_languages`, picture ids | pattern `[A-Za-z0-9_-]`: refused                                                       |
| `uid`                                               | pattern of letters, digits and `._~-`: refused                                         |
| `lang`                                              | pattern `[A-Za-z0-9-]`: refused                                                        |
| `type`                                              | the schema: one of its types, and none has a sign: refused                             |
| first and last publication dates                    | pattern of a zoned time: refused                                                       |
| `tags`                                              | **cleaned** (`withoutHidden`), reported as `documents/N/tags/M`; H22                   |
| `data`: texts, alts, credits, blocks, spans         | **cleaned**, reported by path; H22b                                                    |
| a picture's file name                               | `safeFileName`: only `A-Za-z0-9._-` survive                                            |
| a `url` in `data`, and a file's address             | refused by the validator, as U+200B is. Ruled: U+034F in an imported url stays refused |

**What is stored already stays saveable.** Before this change U+034F could be saved. No site is live on the
CMS, and the demo is seeded anew at each build. An import cleans the new signs as it cleans U+200B: H21
imports such a page, and what it stored passes the validator, while what it was given does not.

## Who takes over what

| Here                                                       | Later                                                                                        |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Tags in `<title>` and the head's `content`                 | 23 takes them out, after each redraw                                                         |
| An entity that spells a sign, `&#847;`, in HTML            | 23: a path read from a page is untrusted; it selects a field that exists, or nothing         |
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
| T4  | The box of every line of text, from 320 to 1440 wide: each 8 pixels on `/endings`, each 40 on the others               | The tag after the last space, where the proof of concept had it: all widths red | **yes**        |
| T5  | No sign, no way of writing one and no encoder in `build` and in SvelteKit's `client` and `prerendered`                 | Eleven planted files; and the server's code, where the encoder is               | no             |

**In Firefox and WebKit:** `playwright test --config playwright.browsers.config.ts tags.spec.ts`, on GitHub's
runners at 1280, 900 and 390, since only Chromium is installed here. The first run was red by the tests
alone: Firefox answers a second visit with a 304; WebKit on Linux warns of a header no page of ours needs;
and Firefox gives a box of no size at the end of a page or not, with no tag on it too. T4 therefore looks
at the page without tags twice, and, only after a red, once more: a page that moves with no tag
on it is the browser's, not the tags'; it says which boxes moved.

## Mutations

Each ran alone on a frozen copy, with the unmutated copy green in the same run. Unit mutants: 84 runs of one
script (`mut.py`, the reviewers' list, with the strings of the changed source for `G19`, `G20` and `G41`, and
these added: the three link places A1 to A3, a Web link followed as A4, the tags and the data not cleaned B1
and B2, the three looks C1 to C3, the tag after white space T4a, and `E1`, the `_` put back). Unit result now:
**72 red, 12 green**. The reviewers' `B:fetchLinks` is gone from the source and is replaced by A1 to A3. "At
HEAD" runs the same list on HEAD's source and tests: 25 mutants that were green there are red now (`T5`, `T6`,
`G2`, `G4` to `G11`, `G14`, `G16` to `G18`, `G22`, `G23`, `G27`, `G32`, `G33`, `G36`, `L3`, `N3`, `K3`, `K4`).

The 12 that stay green: 8 are equivalent (a mutant that changes no output), and 4 survive with no row
and no brief line asking for one (`G26`, `G35`, `G37`, `G40`); the fixing report names them.

| Mutant                                        | At HEAD              | Now   | First red row now, or why green                                                        |
| --------------------------------------------- | -------------------- | ----- | -------------------------------------------------------------------------------------- |
| B:strip one end                               | red                  | red   | A2 strip gives back exactly the text that was tagged > a broken tag sta                |
| B:strip empty                                 | red                  | red   | A2 strip gives back exactly the text that was tagged > a broken tag sta                |
| B:leading ws looked at                        | red                  | red   | A5 what gets no tag by its looks > left                                                |
| B:meta path may hold tag                      | red                  | red   | writing > W27 takes no tag and no part of one, whatever rout                           |
| B:variations without own (equiv)              | green                | green | equivalent: the prototype has no variations (brief, settled)                           |
| T1 path class from !                          | red                  | red   | A1 the signs > are the paths letters with 0xE0100 added, between two U                 |
| T2 no $ anchor                                | red                  | red   | A1 the signs > a path that cannot be written has none: a/é                             |
| T3 m flag                                     | red                  | red   | A1 the signs > a path that cannot be written has none: a\\n                            |
| T4 strip lazy                                 | green                | green | equivalent: a lazy group cannot pass U+034F                                            |
| T5 strip upper bound 17F                      | green                | red   | (now red) A2 strip gives back exactly the text that was tagged > a broken tag sta      |
| T6 strip lower bound 11F                      | green                | red   | (now red) A2 strip gives back exactly the text that was tagged > a broken tag sta      |
| G1 letter: L->L                               | N                    | red   | red                                                                                    |
| G2 colour no s                                | green                | red   | (now red) A5 what gets no tag by its looks > rgb(1,\\n 2, 3)                           |
| G3 colour no i                                | red                  | red   | A5 what gets no tag by its looks > RGBA(1 2 3 / 50%)                                   |
| G4 colour no end anchor                       | green                | red   | (now red) A6 what is words > Color(s) we stock                                         |
| G5 drop hwb                                   | green                | red   | (now red) A5 what gets no tag by its looks > hwb(1 2% 3%)                              |
| G6 drop color(                                | green                | red   | (now red) A5 what gets no tag by its looks > color(srgb 1 0 0)                         |
| G7 drop lab/lch                               | green                | red   | (now red) A5 what gets no tag by its looks > lab(1% 2 3)                               |
| G8 html later                                 | green                | red   | (now red) A5 what gets no tag by its looks > </p>Some words                            |
| G9 unit 1-3                                   | green                | red   | (now red) A5 what gets no tag by its looks > +2.5vmin                                  |
| G10 unit 1-5                                  | green                | red   | (now red) A6 what is words > 12Weeks                                                   |
| G11 unit no sign                              | green                | red   | (now red) A5 what gets no tag by its looks > -1.5rem                                   |
| G12 unit no i                                 | red                  | red   | A5 what gets no tag by its looks > 3D                                                  |
| G13 scheme needs nothing after                | red                  | red   | A6 what is words > Hours:                                                              |
| G14 scheme simple                             | green                | red   | (now red) A5 what gets no tag by its looks > svn+ssh:X                                 |
| G15 domain no path                            | red                  | red   | A5 what gets no tag by its looks > Example.com/Path                                    |
| G16 domain path only /                        | green                | red   | (now red) A5 what gets no tag by its looks > Example.com?q=X                           |
| G17 domain 3+                                 | green                | red   | (now red) A5 what gets no tag by its looks > Example.co                                |
| G18 domain needs no first                     | green                | red   | (now red) A6 what is words > .Hidden                                                   |
| G19 small no digit                            | n/a (source changed) | red   | A5 what gets no tag by its looks > s1                                                  |
| G20 small no -                                | n/a (source changed) | red   | A5 what gets no tag by its looks > request-info                                        |
| E1 small with _ back (equivalent)             | n/a (new mutant)     | green | equivalent: the cut of `_` is safe; the id rule still has it                           |
| G22 ten->eleven                               | green                | red   | (now red) A5 what gets no tag by its looks > Abcdefgh1X                                |
| G23 ten->nine                                 | green                | red   | (now red) A6 what is words > Abcdefgh1                                                 |
| G24 id no -                                   | red                  | red   | A5 what gets no tag by its looks > 6f1a2b3c-4D5E-6f70-8a9b-0c1d2e3f4a5                 |
| G25 hidden check on words                     | green                | green | equivalent: trailing white space holds no sign                                         |
| G26 hidden check only own signs               | green                | green | survives: U+200B, U+200C, U+2063, U+2064 in a text are tagged; no row (not asked)      |
| G27 \s test -> space                          | green                | red   | (now red) A6 what is words > Note:\xa0bring                                            |
| G29 start > end                               | red                  | red   | B3 a span goes with its words, and one to the end holds the t                          |
| G30 end > end                                 | red                  | red   | B3 a span goes with its words, and one to the end holds the t                          |
| G31 end = text.length                         | red                  | red   | B3 a span goes with its words, and one to the end holds the t                          |
| G32 end number check off                      | green                | red   | (now red) B4 what is not of its fields shape stays as it is, and nothi                 |
| G33 start number check off                    | green                | red   | (now red) B4 what is not of its fields shape stays as it is, and nothi                 |
| G34 span isRecord off                         | red                  | red   | B4 what is not of its fields shape stays as it is, and nothi                           |
| G35 own(values) off                           | green                | green | survives: prototype keys of a field; no row (not asked)                                |
| G36 own variation off                         | green                | red   | (now red) B4 what is not of its fields shape stays as it is, and nothi                 |
| G37 own type off                              | green                | green | survives: prototype types; no row (not asked)                                          |
| G38 items path primary                        | red                  | red   | B1 texts, rich texts and alt texts are tagged, at every depth                          |
| G39 view tagged when alt is view only records | green                | green | equivalent: a dimensions object has no alt                                             |
| G40 image w/o url                             | green                | green | survives: an image with alt and no url is not tagged by the mutant; no row (not asked) |
| G41 link to any type (A4 Web)                 | n/a (new mutant)     | red   | A links: only a link to a document is that documents, at eac                           |
| G42 tagged span data n                        | green                | green | equivalent: `n + 0` is the same text                                                   |
| G43 String(block.text) no trim on ws          | red                  | red   | A2 strip gives back exactly the text that was tagged > a space at the e                |
| G45 slice no variations guard                 | red                  | red   | B4 what is not of its fields shape stays as it is, and nothi                           |
| A1 Link field not followed                    | n/a (new mutant)     | red   | B2 what fetchLinks brought is tagged as its own documents                              |
| A2 hyperlink span not followed                | n/a (new mutant)     | red   | a page that a rich text or its picture links to is tagged as                           |
| A3 picture linkTo not followed                | n/a (new mutant)     | red   | a page that a rich text or its picture links to is tagged as                           |
| C1 moment look dropped                        | n/a (new mutant)     | red   | A5 what gets no tag by its looks > 2027-01-01T10:00:00Z                                |
| C2 address-begins look dropped                | n/a (new mutant)     | red   | A5 what gets no tag by its looks > tel:+1 (830) 555-0100                               |
| C3 eleven-letter id look dropped              | n/a (new mutant)     | red   | A5 what gets no tag by its looks > aBcDeFgHiJk                                         |
| T4a tag after white space                     | red                  | red   | A3 the tag stands before the white space at the end                                    |
| B1 tags not cleaned                           | n/a (new mutant)     | red   | H22 an import stores no tag in a pages own tags, and none i                            |
| B2 data not cleaned                           | red                  | red   | H22b an import stores data with no sign, or refuses it                                 |
| L1 first only                                 | red                  | red   | over file > C14 a previews every call gives tagged texts, dr                           |
| L2 not in lists                               | red                  | red   | over file > C14 a previews every call gives tagged texts, dr                           |
| L3 only with page                             | green                | red   | (now red) C16 a link that names another document, but is no link to on                 |
| L4 only with release                          | green                | green | equivalent: a preview always has a release (by type)                                   |
| L5 always                                     | red                  | red   | H22 an import stores no tag in a pages own tags, and none i                            |
| N1 no g                                       | red                  | red   | H22 an import stores no tag in a pages own tags, and none i                            |
| N2 count by unit always 1                     | red                  | red   | H3: spans follow their words > keeps the words, with emoji besi                        |
| N3 high surrogate counts late                 | green                | red   | (now red) H3: spans follow their words > counts a sign of two UTF-16 unit              |
| N4 high surrogate counts both                 | red                  | red   | H3: spans follow their words > counts a sign of two UTF-16 unit                        |
| N5 no max 0                                   | green                | green | equivalent: a negative index gives the same span                                       |
| N6 no min                                     | red                  | red   | H5: spans that are not of the shape > moves a span past the end                        |
| V1 key unchecked                              | red                  | red   | H6: url, id, uid and keys are not cleaned > prepareDocuments st                        |
| V2 upper 17D                                  | red                  | red   | A1 the signs > no tag can be saved: the validator refuses each of its s                |
| V3 lower 121                                  | red                  | red   | A1 the signs > no tag can be saved: the validator refuses each of its s                |
| V4 to 1EF                                     | red                  | red   | hidden characters > 󠅿 is taken                                                          |
| V5 drop 2063                                  | red                  | red   | hidden characters > a zero-width-style character in an unkno                           |
| V6 g flag on shared regex                     | red                  | red   | A1 the signs > no tag can be saved: the validator refuses each of its s                |
| K1 meta sample only if string                 | red                  | red   | writing > W27 takes no tag and no part of one, whatever rout                           |
| K2 code plain                                 | red                  | red   | writing > W27 takes no tag and no part of one, whatever rout                           |
| K3 meta old signs allowed                     | green                | red   | (now red) writing > W27 takes no tag and no part of one, whatever rout                 |
| K4 meta not anchored first note only          | green                | red   | (now red) writing > W27 takes no tag and no part of one, whatever rout                 |

Browser, the four T4 mutants (`e2e.sh`, `tests/e2e/tags.spec.ts -g T4 --project=1280`; the unmutated run is
green: 1 passed, 1.5 minutes):

| Mutant                                | Now                                                            |
| ------------------------------------- | -------------------------------------------------------------- |
| end sign U+2060 (`ENDS` in `tags.ts`) | red: `/endings`, 141 widths from 320                           |
| end sign U+200C                       | red: `/endings`, 141 widths from 320                           |
| end sign U+00AD                       | red: `/aed-programs`, 11 widths from 560 (the run stops there) |
| the tag after the white space         | red: `/community`, 29 widths from 320                          |

The browser rows at 1280, 900 and 390 (`tags`, `preview`, `page`, `pages`, `--fully-parallel --workers=2`):
273 passed, 15 skipped, 0 failed, before and after this change. No browser row was red before this change.

## Test changes

Older assertions that changed, old and new. Every other change here adds rows.

1. `import/clean.test.ts`, H3 "From one half of a sign": old `const half = obj(withoutHidden(block("\u{E0150}ab",
[span(1, 3), span(0, 1)]), "p", [])); expect(half).toEqual(block("ab", [span(0, 1)]));`. New: `half` takes
   one span, and each is checked alone: `expect(half(span(1, 3))).toEqual(block("ab", [span(0, 1)]))` and
   `expect(half(span(0, 1))).toEqual(block("ab", []))`. Together, a wrong count of the first gave what is right
   for the second.
2. `apps/demo/tests/e2e/preview.spec.ts`, V1: old `toContainText(heading)` (a substring). New
   `expectWords(heading, heading)`: the words exactly, tags aside (a helper in `helpers.ts`).
3. `preview.spec.ts`, V9: old `toContainText("Plant script")`. New `expectWords(..., "Plant script")`.
4. `preview.spec.ts`, V6: old `JSON.parse(strip(JSON.stringify([status, heading, links])))`, which also stripped
   the tags out of every address. New `[status, strip(heading), links with strip on each text, and each href as
it is]`.
5. `apps/demo/tests/e2e/page.spec.ts`, P3: old `toContainText(secret)`. New `expectWords(..., secret)`.
6. `tags.spec.ts`, `linesAt`: the loop now waits until the page is still and decodes every picture after each
   width (`linesAt-fixed.ts`).
7. `tags.spec.ts`, T4: the box of each line is taken at each 8 pixels on `/endings` and each 40 on the others
   (was each 8 on every page); the page without tags is looked at again only after a red, and the planted
   `/endings` check is kept.
8. `client/tagging.test.ts`, B5 "a document whose id cannot be written is not tagged": removed (a cut, rule E).
9. `tags.test.ts`, A7: the texts of the megabyte test gained six pieces; the assertion is the same.

New rows: `tags.test.ts` A2 (two signs), A5 and A6 (the looks, with `svn+ssh:X`, from G14), `client/tagging.test.ts`
(B4 slice and span; the links by place, Web, Media, Any, Document), `import/tags-sec.test.ts` (H22, C16, and H22b:
one row per stored value, 13 cases), `preview.test.ts` C14 (one address), `writing.test.ts` W27 (two), and
`clean.test.ts` H3 (the split, above).

## Counts

- Core, the client, tags, import, schema and writing folders, and `packages/sveltekit/src/preview.test.ts`, with
  sqld: 25 files, 1,629 passed. The root `vitest run`: 70 files, 4,100 passed, 2 skipped.
- Browser, as above: 273 passed, 15 skipped.
- `pnpm lint`, `pnpm check` (tsc and the two Svelte checks, 0 errors), `pnpm build`: green.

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
