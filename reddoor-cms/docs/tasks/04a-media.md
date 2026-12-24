# Task 04a: the originals store and the clean-up

Phase 0, item 4 of the plan (reddoorla/reddoor-workspace
`plans/2026-12-23-reddoor-cms/`; spec sections 2.4 and 9; decision D18), first
of two parts. Package: `packages/core`, under `src/media/`. Test-first.

A store that keeps one original per key, and a function that takes the bytes of a
file nobody has checked and gives back a safe original or a named refusal. The
importer (task 04b) and the later upload task both use them.

This task stands alone. It reads no document, no database and no fixture, and it
needs nothing from task 03 or task 04b. It contacts no host.

Marks: **[M]** measured, on the trial implementation of the undivided task 04 or
in a small sharp 0.35.6 script while this file was written. **[I]** inferred.

## What to build

### Files

| File                                           | Change                                                                                   |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `packages/core/package.json`, `pnpm-lock.yaml` | `pnpm --filter @reddoorla/cms-core add sharp@^0.35.6`. `allowBuilds` already names sharp |
| `packages/core/src/media/store.ts`             | New. `OriginalsStore` and `directoryStore`                                               |
| `packages/core/src/media/clean.ts`             | New. The type check and the clean-up                                                     |
| `packages/core/src/index.ts`                   | Add `export *` from the two files above. Leave every other line                          |
| `packages/core/src/media/media.test.ts`        | New. The gate tests                                                                      |
| `docs/tasks/04a-media.md`                      | This file, with the mutation table filled in                                             |

Do them in the order listed, each with its tests first. If the two source files
pass 300 lines together, you are adding something this file does not ask for.

### The public API

```ts
// media/store.ts
export interface OriginalsStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | undefined>;
}
export function directoryStore(root: string): OriginalsStore;

// media/clean.ts
export const MAX_ORIGINAL_BYTES = 20_000_000;
export const MAX_ORIGINAL_PIXELS = 50_000_000;
export type OriginalMime =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/avif"
  | "image/gif"
  | "image/svg+xml"
  | "application/pdf";
export interface CleanOriginal {
  bytes: Uint8Array;
  mime: OriginalMime;
  width: number | null;
  height: number | null;
  sha256: string; // of `bytes`, lower-case hex
}
export type CleanErrorCode = "asset_type" | "asset_size" | "asset_pixels" | "asset_unreadable";
export type CleanResult =
  { ok: true; original: CleanOriginal } | { ok: false; code: CleanErrorCode; message: string };
export function sniffMime(bytes: Uint8Array): OriginalMime | undefined;
export function cleanOriginal(bytes: Uint8Array): Promise<CleanResult>;
```

## The rules

Was: rules 1 to 9 here are rules 10 to 18 of `04-importer.md`, in the same order.

### Making a file safe (`cleanOriginal`)

1. It never throws, whatever the bytes. Over `MAX_ORIGINAL_BYTES` is
   `asset_size`, checked before anything else.
2. The type comes from the bytes alone:

   | Type | First bytes                                                                                                                                              |
   | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | JPEG | `FF D8 FF`                                                                                                                                               |
   | PNG  | `89 50 4E 47 0D 0A 1A 0A`                                                                                                                                |
   | GIF  | `GIF87a` or `GIF89a`                                                                                                                                     |
   | WebP | `RIFF`, any four, `WEBP`                                                                                                                                 |
   | AVIF | bytes 4 to 11 are `ftypavif` or `ftypavis`                                                                                                               |
   | PDF  | `%PDF-`                                                                                                                                                  |
   | SVG  | valid UTF-8 which, after a byte-order mark, white space, `<?…?>`, comments and a plain `<!DOCTYPE …>`, begins `<svg` followed by white space, `/` or `>` |

   Anything else is `asset_type`. A doctype with an internal subset (`[`) is
   `asset_type` too, because that is where entities are declared. Skip the
   parts before `<svg` with `indexOf`, not one regular expression with nested
   repeats, which a hostile file can make very slow.

3. **SVG and PDF are stored byte for byte.** A PDF has null width and height.
   An SVG's come from its root tag: `width` and `height` when both are plain
   numbers or `px`, otherwise the last two numbers of `viewBox`, each rounded;
   null for both when neither gives numbers of at least 1. The attribute name
   must follow white space, so `stroke-width` does not match. A size is a
   decimal number of at least 1 that rounds to a safe integer, from an attribute
   of at most 200 characters; the root tag's attributes are read in order, and
   the first of a repeated name wins. On CalTex's 13
   SVGs this gives Prismic's own sizes, 13 of 13 [M].
4. The other five go through sharp. Load it inside the function,
   `const { default: sharp } = await import("sharp")`, so that importing the
   package does not load the native library [M: it does not].

   ```ts
   const options = {
     animated: mime === "image/gif" || mime === "image/webp",
     failOn: "error",
   } as const;
   const meta = await sharp(bytes, { ...options, limitInputPixels: false }).metadata();
   const pixels = meta.width * (meta.pageHeight ?? meta.height) * (meta.pages ?? 1);
   // over MAX_ORIGINAL_PIXELS: asset_pixels. Nothing has been decoded yet.
   const upright = sharp(bytes, {
     ...options,
     limitInputPixels: MAX_ORIGINAL_PIXELS,
   }).autoOrient();
   // jpeg({ quality: 90 }), png({ compressionLevel: 9, adaptiveFiltering: true }),
   // webp({ quality: 90 }), avif({ quality: 80 }), gif()
   const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
   // width: info.width; height: info.pageHeight ?? info.height
   ```

   The output keeps the type it came in. Never call `keepMetadata` or its
   relatives: sharp leaves out EXIF (a photo's location), XMP, IPTC and the
   colour profile, and converts to sRGB, unless asked. An animation with a
   stored rotation (an EXIF orientation other than 1) is `asset_unreadable`:
   sharp cannot turn an animation, so it would reverse the frames or refuse.

5. Whatever sharp throws is `asset_unreadable`. If the result is over
   `MAX_ORIGINAL_BYTES`, that is `asset_size`.
6. `sha256` is of the bytes returned, not of those that came in.

### The store (`directoryStore`)

7. A key is at most 200 characters and matches
   `^[a-z0-9-]+(\/[a-z0-9-]+)*$`. `put` and `get` both check it before they
   touch the disk, and reject with `Not a store key.` No dot is allowed, so no
   key can climb out of `root`.
8. A key's content never changes. `put` on a key that holds the same bytes does
   nothing. On a key that holds other bytes it rejects with a message
   containing `already holds other bytes`. Of two concurrent writers of
   different bytes, one is refused.
9. `put` writes to a new temporary name in the same directory (flag `wx`),
   links it into place with `link()`, which never replaces, and removes the
   temporary file in a `finally`. It makes directories as needed. `get` gives
   `undefined` for a key that is not there, and so does a key with a directory,
   or nothing, at its path. `put` on such a key rejects with
   `<key> could not be stored.`, and keeps the file system's error as `cause`.

## Settled; do not re-rate

Reviewers: these are choices already made. A finding that reopens one is a
`decision`, not a defect. A defect in how one is carried out is still a defect.

| #   | Settled                                                                                                                                                                                                                | Was decision       | Spec        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ----------- |
| 1   | JPEG is written again at quality 90, WebP at 90, AVIF at 80. PNG is lossless. CalTex's 21 files go from 9,324,636 to 4,177,002 bytes [M]                                                                               | 7                  | 9           |
| 2   | "20 MB" is 20,000,000 bytes, since that is the most a function can send back. The 50 megapixels count every frame of an animation                                                                                      | 8                  | 2.4, 9, D18 |
| 3   | SVG and PDF are stored unchanged, scripts and all. This code does not clean an SVG. The admin-only rule for SVG uploads belongs to the upload task, and the sandbox header of spec section 9 is what protects a reader | 9                  | 9, 12       |
| 4   | Seven types are accepted and no others. `.mp4`, `.webm`, `.riv`, `.vtt` and `.pptx` are `asset_type`                                                                                                                   | 10                 | 2.4, 9      |
| 5   | The type is told from the bytes alone. This code never sees a file name or a content type                                                                                                                              | none (was rule 11) | 9           |
| 6   | `sha256` is of the cleaned bytes, not of the bytes that came in                                                                                                                                                        | none (was rule 15) | 9           |
| 7   | A store key allows no dot and no upper-case letter                                                                                                                                                                     | none (was rule 16) | 9           |

## Decisions the split forced

1. **The hash gets its own assertions here.** The mutation "hash the bytes that
   came in" was caught only by the CalTex import, which is now task 04b. Tests 3
   and 5 assert `sha256` instead. Reason: this task must catch its own mutations.
2. **The harness has no database.** The original's harness gives every test a
   migrated database. These tests use a temporary directory only. Reason: nothing
   here reads a table, and it lets this task land before or after task 03.
3. **The line guard is 300 for the two files here and 800 for the four in 04b**
   [I]. The original gave 1,100 for all six, and the trial's six came to about 850.
   The trial's count for each file was not recorded, so the division is a guess.
   Passing it is a reason to look again, not a failure.

## Decisions taken in fix 1

The round 1 fixes are in `docs/tasks/04a-media-fix-1.md`: the source patch, the
four decisions (an animated WebP with a stored rotation is refused; a 16-bit PNG
comes out at 8 bits; an animated PNG comes out as a still; a 50-megapixel AVIF
takes about 84 s and 2 GB to encode), and the test and mutation results.

## Existing tests that must change

None. If one fails, stop and say so.

## Tests that are the gate

Was: tests 1 to 6 here are tests 1 to 6 of `04-importer.md`, made wider.

Each test that needs the disk gets its own `mkdtemp` directory and removes it.
ESLint refuses `any`, in tests too. Pictures are made in the test with sharp:
`sharp({ create: { width, height, channels: 3, background } })`. No test
downloads anything or reads a fixture.

Assert the exact `code` of each refusal, and the exact message of a refused key.
Never a bare `toThrow()`. `CleanResult` has no `path`: the importer adds it.

1. **Store keys.** `put` and `get` each return a promise that rejects with
   `Not a store key.` for every refused key. They do not throw before returning it.
   Put a real file called `outside` beside the root first, and show that the
   directory above the root is unchanged.

   | Keys                                                                                                                                            | Result                                           |
   | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
   | `../outside`, `/outside`, `a/../../outside`, `a//b`, the empty string, `a/`, `A`, `a.b`, `a\b`, `a` with a NUL, `a` with a newline, 201 letters | refused by both                                  |
   | `a`, `a-b/c/0`, `originals/` and 64 hex digits, 100 letters then `/` then 99 letters                                                            | accepted: `put`, then `get` gives the same bytes |

2. **Store content.** `put`, `put` again with the same bytes, `put` with other
   bytes (rejected with a message containing `already holds other bytes`, and the
   first bytes are still there), `get` of a missing key gives `undefined`, and no
   temporary file is left in the directory.
3. **Each type accepted.** For every row, assert the mime from `sniffMime` and from
   `cleanOriginal`, the width and the height (of one frame), and that `sha256` is
   the lower-case hex SHA-256 of the `bytes` returned.

   | Input                                                                                                          | Width and height | Also                                          |
   | -------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------------------------------- |
   | JPEG, PNG, WebP, AVIF, made with sharp                                                                         | as made          | sharp reads the output as the same format     |
   | a two-frame GIF, a two-frame WebP                                                                              | of one frame     | same format, and the output still has 2 pages |
   | `%PDF-1.7`; `%PDF-` alone                                                                                      | null, null       | byte for byte                                 |
   | `<svg width="12px" height="7"/>`                                                                               | 12 by 7          | byte for byte, as for every SVG               |
   | `<svg viewBox="0 0 384.83 63.71"/>`                                                                            | 385 by 64        |                                               |
   | `<svg width="10" height="100%" viewBox="0 0 30 20"/>`                                                          | 30 by 20         |                                               |
   | `<svg width="2em" height="1em" viewBox="0 0 24 24"/>`                                                          | 24 by 24         |                                               |
   | `<svg stroke-width="3" width="100%" height="100%"/>`                                                           | null, null       |                                               |
   | `<svg/>`; `<svg width="10"/>`                                                                                  | null, null       |                                               |
   | `<svg`, a newline, `width="3"`, a newline, `height="4"/>`                                                      | 3 by 4           |                                               |
   | a byte-order mark, `<?xml version="1.0"?>`, `<!-- a -->`, `<!DOCTYPE svg>`, then `<svg width="4" height="5"/>` | 4 by 5           |                                               |

4. **Refused.** `cleanOriginal` resolves to `ok: false` with this code for every
   row. It never rejects. For each `asset_type` row `sniffMime` gives `undefined`.

   | Input                                                                                                                           | Code               |
   | ------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
   | no bytes; one space; a byte-order mark alone; `MZ`; bytes that are not UTF-8                                                    | `asset_type`       |
   | `<html><svg/></html>`; `<svgx/>`; `<sv`; `<!--` 1,000 times; `<?xml <svg/>`; `<!DOCTYPE svg` with no `>`                        | `asset_type`       |
   | `<!DOCTYPE svg [<!ENTITY a "b">]><svg/>`                                                                                        | `asset_type`       |
   | four bytes then `ftypheic`, `ftypisom` or `ftypmp42` (the last two are MP4)                                                     | `asset_type`       |
   | `1A 45 DF A3` (WebM); `RIVE`; `WEBVTT` and a newline; `PK 03 04` (PPTX)                                                         | `asset_type`       |
   | each signature in rule 2's table for JPEG, PNG, GIF, WebP, AVIF and PDF, without its last byte (zeros where the table says any) | `asset_type`       |
   | the same signatures whole and alone, but PDF's                                                                                  | `asset_unreadable` |
   | a JPEG's first four bytes alone; half of a noisy JPEG                                                                           | `asset_unreadable` |
   | a flat PNG of 10001 by 5000                                                                                                     | `asset_pixels`     |
   | `%PDF-` padded to 20,000,001 bytes; 20,000,001 bytes of zeros                                                                   | `asset_size`       |

   At the limits: `%PDF-` padded to 20,000,000 bytes is accepted, and so is a flat
   PNG of 10000 by 5000 [M].

5. **Upright and stripped.** A 40 by 20 JPEG, red on the left and blue on the
   right, made with `.withExif({ IFD0: { Copyright: "SECRET-PLACE" } })` and then
   `.withMetadata({ orientation: 6 })`. First show that the input contains
   `SECRET-PLACE` and has orientation 6. The output is 20 by 40, red at the top and
   blue at the bottom, has no orientation, and does not contain the text. Its
   `sha256` is the output's and is not the input's.
6. **PNG is lossless.** Four pixels of four colours, compared raw.

## Mutations to run before reporting

Apply each by hand, run `media.test.ts`, record red or green, restore. "Then,
apart" means one at a time. One that stays green needs a new test, or a one-line
reason why it changes nothing. The original says all of its rows went red on its
trial; the plan's `continuation-4.md` says 68 of 70 did and does not name the other
two. M9 was run there on an import test, not against tests 3 and 5.

| #   | Was | Mutation                                                                | Test that must go red | Result                                                                                                                                                                                                         |
| --- | --- | ----------------------------------------------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | I18 | Let dots into the store's key pattern                                   | 1                     | red: store keys (1 failed)                                                                                                                                                                                     |
| M2  | I19 | Do not check the key in `get`                                           | 1                     | red: store keys (1 failed)                                                                                                                                                                                     |
| M3  | I20 | Let `put` replace other bytes                                           | 2                     | red: store content (1 failed)                                                                                                                                                                                  |
| M4  | I46 | Remove `autoOrient()`; then, apart, add `keepMetadata()`                | 5                     | red both: upright and stripped (1 failed each)                                                                                                                                                                 |
| M5  | I47 | Remove the pixel limit; then, apart, the input size limit               | 4                     | red both: asset_pixels row; asset_size test (1 failed each)                                                                                                                                                    |
| M6  | I48 | Set `animated` to false; then, apart, use `info.height` alone           | 3                     | red both: two-frame GIF and two-frame WebP rows (2 failed each)                                                                                                                                                |
| M7  | I49 | Write PNG with a palette of 2 colours                                   | 6                     | red: PNG is lossless (1 failed)                                                                                                                                                                                |
| M8  | I50 | Set `failOn` to `none`; then, apart, accept `<svg` anywhere in the text | 4                     | red both: half of a noisy JPEG (1 failed); html-wrapped svg, svgx and the marker test (3 failed)                                                                                                               |
| M9  | I51 | Hash the bytes that came in                                             | 3 and 5               | red: JPEG, PNG, WebP, AVIF and two-frame WebP rows, and upright test (6 failed). The two-frame GIF row stays green: sharp re-encodes its own GIF byte for byte, so the input hash equals the output hash there |

## Not in this task

- Anything under `src/import/`, `src/db/` or `src/schema/`.
- Writing an `assets` row, and choosing the store key. Task 04b does both.
- The media endpoint, signatures, resized pictures, Netlify Blobs, the upload calls.
- Anything outside the files listed.

## Done when

- `pnpm format && pnpm verify` passes in `reddoor-cms/`.
- `media.test.ts` passes five runs of five, with the network off or on.
- The mutation table in `docs/tasks/04a-media.md` is filled in.
- The work is one commit on the task branch, not pushed, with the trailer lines
  given in your instructions.

If sharp cannot do something this file asks for, stop and say so with the evidence
instead of bending a test.

## Report (under 300 words)

A short table: test counts; mutations red out of run, naming each that stayed
green and why; lines of source; and every place you departed from this file with
the reason. No narrative.
