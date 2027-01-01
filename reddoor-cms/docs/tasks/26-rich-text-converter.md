# Task 26: the rich-text converter

Phase 2 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec sections 3 and
10; decisions D6 and D13; `task-drafts/phase-2-split.md`, task 26 and gap 12). Package:
`packages/core` alone. It stands on the validator (task 01) and nothing of phase 2.

A rich text is stored as Prismic's JSON and typed in with Tiptap. This task turns one into the other and
back, with no screen. Task 27 mounts the editor on it.

Marks: **[M]** measured on 2026-12-30 in this worktree (Node 24). **[I]** inferred.

## Files

| File, in `packages/core/`       | What                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------- |
| `src/rich-text/convert.ts`      | New. `toEditor`, `fromEditor`, `RichTextError`                                              |
| `src/rich-text/fleet.ts`        | New. The run over Prismic's public API; prints counts                                       |
| `src/rich-text/convert.test.ts` | New. The rows below                                                                         |
| `src/schema/validate.ts`        | `MAX_SPANS` is exported, no more                                                            |
| `package.json`                  | `./rich-text`; `prosemirror-model` and `prosemirror-transform` for the tests, exact, to dev |

## The public API

```ts
// @reddoorla/cms-core/rich-text: its own way in, because the main one brings the database and sharp
export function toEditor(value: unknown): EditorNode;
export function fromEditor(doc: unknown, was: unknown): unknown[];
export class RichTextError extends Error {
  code: string;
  path: string;
} // path: "2/spans/0/data"
export interface EditorNode {
  type;
  attrs?;
  content?;
  marks?;
  text?;
} // as Tiptap's JSONContent
export interface EditorMark {
  type;
  attrs?;
}
```

`was` is the stored value, and is not optional: without it, a block nobody touched could change. Both
functions change nothing they are given, and what they answer shares objects with it.

## The rules

1. **One block is one node.** `direction` is an attribute of each, null when the block has none.

   | Prismic                   | Node         | Attributes           |
   | ------------------------- | ------------ | -------------------- |
   | `paragraph`               | `paragraph`  | `direction`          |
   | `heading1` to `heading6`  | `heading`    | `direction`, `level` |
   | `list-item`               | `bulletItem` | `direction`          |
   | `o-list-item`             | `numberItem` | `direction`          |
   | any other, and see rule 3 | `locked`     | `block`: the block   |

2. **Text.** Offsets are JavaScript's own, so UTF-16. `\n` is a `hardBreak`, one unit long, with its marks.
   Double spaces, tabs, `\r`, `U+2028` and half an emoji stay in the text. `strong` is `bold`, `em` is
   `italic`, `hyperlink` is `link` and `label` is `label`; the last two carry the span's whole `data`
   as the attribute `data`, so `target`, a page's id and every other key come back. Two neighbouring texts
   with the same marks are one, as ProseMirror has them.
3. **A block the editor cannot hold in full is locked,** and comes back as it was: a picture, preformatted
   text, an embed, an unknown kind; and a block of text whose shape or spans the validator would refuse,
   more than 100 spans included. It is never mended. A span is held when it is `strong` or `em`, or a link or
   a label with a `data` object in range. So a `javascript:` link, a wrong `link_type` and a label with no name
   stay editable, so that a person can take them off; the save is refused until then (C24, C25 for the
   `javascript:` link; a wrong `link_type` and a label with no name do the same: `bad_shape`).
4. **Back to a block,** with its keys in the order Prismic serves: `type`, `text`, `spans`, `direction`;
   `start`, `end`, `type`, `data`. A `direction` that is no text is left out, as the server refuses one.
   `U+200B`, `U+200C`, `U+2063` and `U+2064` are taken out of what is written, and each span moves with its
   letters: the validator refuses them, and a paste brings them. The comparison of rule 7 is made with them in.
5. **The order of spans** is by start, then end, then `em`, `strong`, `hyperlink`, `label`; labels with
   the same ends keep the order of their marks. The same format, with the same data, on letters that
   touch is one span, whatever the order of the keys in its data (C5, A11, A12). This is the order of every
   one of the fleet's 4,412 blocks by start and end, and of 10 of its 13 pairs with the same ends [M].
6. **Two links on one letter:** the inner one counts (the later start, then the nearer end, then the
   later in the list), since a page cannot hold a link in a link. Two different labels on one letter both stay.
7. **A block that nobody edited is given back as the stored object itself.** `fromEditor` makes every block
   of `was` as rules 4 to 6 would, and compares each block of the document with those as they are, hidden
   characters in. Blocks are matched from the start while they agree, then from the end while they agree,
   then the rest in their order; each original is given once. So it holds for a block that moved, and for an
   edit that was undone, and an edit in one place changes no other block, twins included. A clean block into
   which a hidden character was pasted is an edited block, and is written anew (C26). **Two blocks
   that say the same:** when one edit leaves a copy of a block beside it, the copy and the block are one and
   the same to `fromEditor`. The original is given once, to one of them, and the other is written anew (C24).
   It has the same letters and formats; its spans are in this converter's order and its hidden characters are
   out. C18 asks more than that and is red: an open question (#313).
   When two stored blocks say the same but are stored in different ways, and there are several edits at once, an
   untouched one can get the other's original.
8. **What is not from `was` passes the validator, or `fromEditor` throws.** It is run on the result, with
   the untouched blocks left out. The error has the validator's code, the path, and words that repeat
   nothing of the text.
9. **A text with nothing in it is `[]`:** one block, of any kind but a locked one, with no letter, unless `was`
   holds that very block, hidden characters aside. (A locked node made by hand around an empty text is `[]` too.) `toEditor([])` is a document with no block. Task 27 gives it the first kind the field allows.
10. **Every refusal is a `RichTextError`:** `not_rich_text` (a value that is no list), `not_a_document`,
    `unknown_node`, `unknown_mark`, `too_deep` (over 100 deep), or a code of the validator. What is given
    is taken to be JSON: a `BigInt` or a getter that throws is not met.
11. **No package and nothing of Node** is reached from `convert.ts`.
12. **The fleet's run:** `node packages/core/src/rich-text/fleet.ts <repository> …`. `GET` only, no token, the
    published ref, every language, three repositories at a time. It prints counts and no name or text: a kind
    or span it does not know is counted as `another kind`, and an answer that is not JSON gets one fixed
    sentence; a fault names the argument's number. A total of pages that is missing or not whole
    fails its repository. A repository that asks for a token is counted and passed over. It ends in 1 if a
    value differs, is refused, a repository failed, or no value was read. Four things are asked of each value:
    does it come back; which blocks need `was` for it; without `was`, is each letter's look the same (its block's kind and direction, the text
    without hidden characters, whether it is strong or em, its inner link's data, its labels: worked out by the
    run itself, not by the converter); and with a letter typed at the end of each block in turn, do the others stay.

## Where a value cannot come back by itself

ProseMirror keeps a set of marks for each letter, not a list of spans. So these are lost **when, and only
when, their own block is edited** [M, B1 and B6]. Rule 7 keeps them until then.

| Stored                                                            | After an edit in that block     | In the fleet, blocks [M] |
| ----------------------------------------------------------------- | ------------------------------- | ------------------------ |
| The same format on letters that touch, overlap, or twice          | One span                        | 5                        |
| Spans in another order than rule 5's                              | Rule 5's order                  | 2                        |
| A hidden character                                                | Gone, and not written (C5, C13) | 1                        |
| A link over a link                                                | Split round the inner one       | 0                        |
| A key the editor does not read on a block, or on a bold or italic | Gone                            | 0                        |
| Keys in another order; a `direction` that is null                 | Prismic's order; left out       | 0                        |

The first two can change which tag lies inside the other, not how the letters look [I]. All three kinds
the fleet has together are 8 of 4,412 blocks; typing leaves 7 with other spans than before.

## Measured: the fleet, 2026-12-30

37 repositories, none of which asked for a token; 774 documents; **2,821 values, no difference and no
refusal**, compared as text, order of keys included [M]. 4,412 blocks: 3,700 paragraphs, 471 headings of
six levels, 219 bulleted and 22 numbered items. 598 spans: 310 `strong`, 203 `em`, 75 `hyperlink` (29
with a `target`, one to a page), 10 `label`. No picture, embed, preformatted text or unknown kind, so
those rest on made values. No span is empty, past its text, or crosses another.

A text of 200 blocks and 4,000 spans (267 KB) takes 12 to 31 ms one way and 18 to 43 ms back [M].

Without `was`, each letter's look of the same values, rule 12's third check: run 2026-12-30: 37 repositories, 2,821 values, no letter changed its look [M].

## What task 27 has to do

- **Declare every node, mark and attribute above.** ProseMirror throws for an unknown node, but **drops an
  unknown attribute without a word**: without `direction`, every block with one comes back changed [M, with
  Tiptap 3.35.3's own paragraph, heading, bold and italic]. Test it with
  `schema.nodeFromJSON(toEditor(value)).toJSON()`.
- `label` needs `excludes: ""`, or a letter keeps one label. StarterKit's lists and link must be off: the
  lists nest, and its link has no `data`. StarterKit's `TrailingNode` and `Underline` are off too: the first
  would add an empty paragraph nobody typed; the second gives `unknown_mark`.
- `data` and `block` are objects. A copy to the clipboard needs them written into the HTML and read back.
- Keep `was` as the value the page holds; a later one will do too.
- A `locked` node that is not from this field can be refused by rule 8 (`unknown_block`).

## Settled; do not re-rate

- One flat node for each item, not Tiptap's nested lists: spec 10 asks for one block to one node, and
  Prismic's lists have no depth. Names of our own make a forgotten setting fail with a noise.
- The original is found by what it says, not by an id on the node: that needs nothing of the editor.
- Preformatted text is locked: spec 10 does not list it among what is edited.
- The tests use ProseMirror's own model, because documents made by hand would only show what the
  converter's author believes of it. Nothing that ships imports it.

## The tests that are the gate

| Row | What                                                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Every kind of block, and `direction`, to the whole document                                                                                                                |
| A2  | Every format, a link's `target`, a break inside bold                                                                                                                       |
| A3  | 22 blocks that are locked, each back untouched between two others                                                                                                          |
| A4  | 100 spans are not locked                                                                                                                                                   |
| A5  | The inner of two links, in both orders of the list, and with one start                                                                                                     |
| A6  | Six kinds of block that are locked, each back untouched between two others                                                                                                 |
| A7  | All four formats on the same letters, in rule 5's order                                                                                                                    |
| A8  | Two labels with equal data, as JSON gives them, are one mark                                                                                                               |
| A9  | Labels with one name and other data stay two                                                                                                                               |
| A10 | Right-to-left marks and a byte order mark are no hidden characters                                                                                                         |
| A11 | Two labels with the same data, its keys in another order, are one mark                                                                                                     |
| A12 | A link on two touching texts, its data's keys in another order, is one span                                                                                                |
| B1  | 19 ways for spans to touch, overlap, double or lie in another order: whole with `was`; exactly what is left without it                                                     |
| B2  | 11 texts: empty, spaces, breaks, `U+2028`, half an emoji                                                                                                                   |
| B3  | 8 links: web, `target`, mail, phone, relative, page, file, empty                                                                                                           |
| B4  | Lists side by side                                                                                                                                                         |
| B5  | `[]` and one empty block stay two things                                                                                                                                   |
| B6  | What the converter does not read stays while unedited                                                                                                                      |
| B7  | CalTex's 11 values                                                                                                                                                         |
| B9  | One link in two spans, its keys in another order, comes back untouched                                                                                                     |
| B10 | A long address over 10,000 line breaks is written once, not once a break (under 500 ms)                                                                                    |
| B8  | 2,000 made values the validator accepts: the round trip; each letter's look without `was`, by a second way of counting                                                     |
| C1  | One block edited: the others are the very same objects                                                                                                                     |
| C2  | Moved, deleted, copied                                                                                                                                                     |
| C3  | Two blocks that say the same                                                                                                                                               |
| C4  | Emptied is `[]`; a picture or a break alone is not                                                                                                                         |
| C5  | Hidden characters                                                                                                                                                          |
| C13 | A hidden character deleted by hand: the block is written anew, and nothing else changes                                                                                    |
| C14 | A text of one hidden character, emptied, is `[]`                                                                                                                           |
| C15 | The twin with the hidden character deleted: the clean one stays itself                                                                                                     |
| C16 | Of two blocks alike, the first edited: the second stays itself                                                                                                             |
| C17 | A block typed until it says what a later one does: the later one stays itself                                                                                              |
| C31 | 25,000 blocks that say the same, the first and the last edited: under a second                                                                                             |
| C18 | 2,000 seeds of random steps, twins included: no fault (but see rule 7)                                                                                                     |
| C19 | The first fault is named, at its place, beside blocks that are kept                                                                                                        |
| C20 | An emptied paragraph, list item or numbered item is `[]`                                                                                                                   |
| C21 | An object 100 deep anywhere in a text is refused by name                                                                                                                   |
| C22 | Four kinds of document refused by name: no type, a list item, null content, a level that is text                                                                           |
| C23 | An error is a `RichTextError`                                                                                                                                              |
| C24 | A stored bad block given back once: a copy of it is refused, with its path                                                                                                 |
| C25 | A script inside a locked block that is not from the stored value is refused                                                                                                |
| C26 | A clean block into which a hidden character was pasted is written anew                                                                                                     |
| C27 | Two blocks alike, between blocks that are edited, each get their own original                                                                                              |
| C28 | A locked block nobody edited is the very object stored                                                                                                                     |
| C29 | Data 91 deep comes back; 96 deep is too deep for the stored value                                                                                                          |
| C6  | A mark twice; attributes of others                                                                                                                                         |
| C7  | 30 documents refused, each with its exact code and path: loops, scripts, `constructor`, 101 pieces of bold                                                                 |
| C8  | Values that are no list; 20,000 deep                                                                                                                                       |
| C9  | As deep as the validator takes, it comes back                                                                                                                              |
| C10 | An error repeats nothing of the text                                                                                                                                       |
| C11 | 2,000 made values, each with 1 to 6 edits by ProseMirror's own steps: valid, each letter as the editor has it, untouched blocks the same objects, and the round trip after |
| C12 | 2,000 documents with junk put in: valid, or a `RichTextError`                                                                                                              |
| D1  | Rule 11, by following the imports                                                                                                                                          |
| D2  | What the run counts                                                                                                                                                        |
| D3  | The run counts a refusal                                                                                                                                                   |
| D4  | The run reads the published ref, every page and language, and passes over what asks a token                                                                                |
| D5  | The run ends in 1 for a failure, a refusal, or nothing read, and names no repository                                                                                       |
| D6  | A converter that drops every mark (its source changed by a loader) is caught by the letters, and ends in 1                                                                 |
| D7  | An unknown kind or span is counted as `another kind`, never printed; an answer that is not JSON gets one sentence                                                          |
| D8  | A total of pages that is missing or not whole fails its repository; 0 is an empty one                                                                                      |
| D11 | A converter that loses strong, em, links, labels, a letter's case, the inner link, the level or the direction: each ends the run in 1                                      |
| D12 | A hidden character, and equal data with its keys in another order, are no difference                                                                                       |
| D9  | A converter that fails with an error of its own ends the run in 1                                                                                                          |
| D10 | A converter that changes a block nobody edited is counted as a difference                                                                                                  |

B8, C11 and C12 name the seed that failed; `dice(seed)` makes the same case again. Every B row also goes
through ProseMirror and must pass its `check()`. The reviewers' rows are named in this file's own way; C18 is the
generator, whose last assertion is not met (rule 7). The rows take 3 seconds. C11 and C12 were also run once with
60,000 seeds each, green [M].

## Mutations

61, each made alone in a frozen copy of `schema/` and `rich-text/`; the copy without a change is green in
the same run, and **every one is red** [M].

| What was broken                                                                                                                          | Red                 |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `direction` not read; not written; written when it is no text                                                                            | A1 B7 C1 C11; C6    |
| The lists change places; preformatted text as a paragraph; `heading7`; `in` for `hasOwn`; a level in a list                              | A1 A3 B4 C7         |
| Locking: 101 spans, 100, past the end, to the last letter, from the first, before it, empty, half a letter (2), no data, an unknown kind | A3, or A2 A4 B1     |
| The outer link counts; the longer; the last in the list; only its address is kept                                                        | A5 B8; A2 B3        |
| One label a letter; a label twice is two marks; a mark one letter too far                                                                | B1 B8 C11; A2       |
| A break stays in the text; loses its marks; alike texts not joined; all joined; empty texts written                                      | A2 B1 B8            |
| Hidden characters stay; only the first goes; what is empty makes a span; a mark twice is two spans                                       | C5; C6              |
| Touching formats not joined; joined over a gap; two links that touch are one                                                             | B1; B8 C11          |
| Spans as they were met; the longer first; bold before italic; `data` on a bold                                                           | B1; C6              |
| Nothing kept as it was; an original given twice; the last original first                                                                 | A3 B1 B6 C1; C2; C3 |
| New blocks not validated; kept ones validated; the validator's own words                                                                 | C7 C12; A3 B6; C10  |
| An emptied text keeps its block; a kept empty one becomes `[]`                                                                           | C4; B5              |
| No look at the depth: of a document, a value, what it was; 64 deep and no deeper                                                         | C8; C9              |
| An unknown mark, or inline node, dropped; any node a document; marks, nodes by a plain index                                             | C7                  |
| The run misses a difference; passes over texts with a picture                                                                            | D2                  |

**Fix 1 (2026-12-30).** Run by `mut26.mjs` on frozen copies, each alone, with the unchanged copy in the same
run. With C18 left out of the run, the unchanged copy is green. C18 itself is red on the unchanged copy, so the
run with it in shows every mutant red: the table below is the run without it.

| Mutant                                                                                                                             | Red                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Hidden characters taken out of the stored side, or of the written side, before the comparison                                      | C13 C14 C15; C26                                                      |
| No match from the end; no match from the start                                                                                     | C16 C17; C24                                                          |
| Keys not sorted in marksAt; in inlineOf; in blockOf                                                                                | A11; B9; A12 B10                                                      |
| Data written out for each node (no `Map` by object)                                                                                | B10                                                                   |
| An original given twice; the last original first                                                                                   | C27                                                                   |
| New blocks not validated; kept blocks validated; a kept empty one is `[]`; the placeholder dropped; `[]` for every empty block     | C7 C10 C12 C19 C24 C25 D3 D5; A3 A6 B6 C2 C24 C29; B5 B8; C19 C24; C4 |
| Depth 75, 99, 101, 1000                                                                                                            | C7 C29                                                                |
| B5 undone (letters not compared); B6 undone (any kind printed; the parser's words printed); B7 undone (total of pages not checked) | D6; D7; D8                                                            |
| Unedited changed in the run not counted; typing's others not counted; a converter's own error swallowed                            | D10; D10; D9                                                          |

**Round 2 (2026-12-30).** The letters' check blind to strong, em, a link's data, labels, the letter, or the later start: D11.
Hidden characters not passed over, or keys not sorted in it: D12. The list of blocks alike copied for each block: C31.

Equivalent, or not reached by any row, so not red: an `attrs` that is no record; the letters' hidden
characters tested twice; a span that is an array; the joins of a break and of pieces (commutative, or after a
break); a locked block's copy without `was` (identity is kept with `was`); a null for a missing block; a mark on
an empty text that is no list (no rule says); a mark's `attrs` that is no record; a mark that reopens; an
undefined `data` key (absent in JSON); `empty: locked`; a validator path with `text` in its middle; a count of
blocks that a converter could change in a typed document (C18 covers the typing). The older mutants whose line
no longer exists were ported above, or are not kept (the refusal of a block that is no object is removed, rule 11
of the fix brief).

## Gaps in the spec, and what was done

| Gap                                                                                                | Done, and why                                                                                                                  |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1. Spec 10 says unknown kinds are locked and kept, and the validator refuses them                  | Both hold. An untouched one comes back, and the save is refused until it is deleted. The fleet has none                        |
| 2. "A field the editor did not change is never rewritten" says nothing of the field's other blocks | Rule 7 holds it for each block                                                                                                 |
| 3. What an emptied text is                                                                         | `[]`, the empty form of spec 3. An empty heading would be drawn, and read out, as a heading                                    |
| 4. What a person sees when formatting goes over 100 spans in a block                               | `too_many_spans`, by name. The sentence is task 27's                                                                           |
| 5. The limits of a whole page (5,000 spans, its size), and whose a picture is                      | Left to the server: one field does not know them                                                                               |
| 6. One published value of the fleet holds a hidden character                                       | It comes back untouched, so the validator refuses a page that holds it until that block is edited. The importer could clean it |

## Not built here

The editor, its schema, paste and the bar (27); the link dialog (36); what a field's model allows (27);
cleaning at import; tags in the text (22), which must be out of `was` before this is called.

## Done when

- The rows are green, every mutation is red, and `pnpm verify` passes.
- The fleet's run ends in 0, and its counts are in the plan's `evidence/phase-2/`.
