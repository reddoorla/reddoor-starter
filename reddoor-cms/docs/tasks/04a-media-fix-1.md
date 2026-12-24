# Task 04a, fix 1: what review round 1 found

Round 1 of reddoorla/reddoor-starter#269 (three lenses, head `cf5bdb3`, Node
24.24.0) was dirty on all three. The record is in reddoorla/reddoor-workspace
`plans/2026-12-23-reddoor-cms/pr-reviews/269-rounds.md`; the reviewers' scripts
are in `docs/tasks/04a-media-review-1/` as `.txt`.

The source change is already written and measured by the lead. Your work is to
apply it unchanged, write the tests, and run the mutations.

## The source change

Apply this patch from the repository root with `git apply`. Do not edit
`clean.ts` or `store.ts` beyond it. If a test below cannot pass with it, stop
and say so with the evidence.

```diff
diff --git a/reddoor-cms/packages/core/src/media/clean.ts b/reddoor-cms/packages/core/src/media/clean.ts
index 5973cbc..fd2efdf 100644
--- a/reddoor-cms/packages/core/src/media/clean.ts
+++ b/reddoor-cms/packages/core/src/media/clean.ts
@@ -34,7 +34,22 @@ const ascii = (bytes: Uint8Array, from: number, to: number): string =>
 const startsWithBytes = (bytes: Uint8Array, signature: number[]): boolean =>
   signature.every((value, index) => bytes[index] === value);

-const PLAIN_NUMBER = /^(\d+(\.\d+)?|\.\d+)(px)?$/;
+const PLAIN_NUMBER = /^(\d+(?:\.\d+)?)(?:px)?$/;
+
+// Where a plain doctype's closing `>` is, or -1 when it has none or has an
+// internal subset. A `>` or `[` inside a quoted string is not either.
+function doctypeEnd(text: string, from: number): number {
+  for (let pos = from; pos < text.length; pos++) {
+    const char = text.charAt(pos);
+    if (char === ">") return pos;
+    if (char === "[") return -1;
+    if (char === '"' || char === "'") {
+      pos = text.indexOf(char, pos + 1);
+      if (pos < 0) return -1;
+    }
+  }
+  return -1;
+}

 // The root <svg> tag, after any prolog that a plain SVG may carry. Undefined
 // when the bytes are not valid UTF-8 or do not begin with an SVG root.
@@ -57,8 +72,8 @@ function svgRoot(bytes: Uint8Array): { text: string; start: number } | undefined
       if (end < 0) return undefined;
       pos = end + 3;
     } else if (text.startsWith("<!DOCTYPE", pos)) {
-      const end = text.indexOf(">", pos);
-      if (end < 0 || text.slice(pos, end).includes("[")) return undefined;
+      const end = doctypeEnd(text, pos + 9);
+      if (end < 0) return undefined;
       pos = end + 1;
     } else {
       break;
@@ -82,39 +97,43 @@ export function sniffMime(bytes: Uint8Array): OriginalMime | undefined {
   return svgRoot(bytes) ? "image/svg+xml" : undefined;
 }

-function plainNumber(value: string | undefined): number | undefined {
-  const match = value === undefined ? null : PLAIN_NUMBER.exec(value.trim());
-  return match ? Number(match[1]) : undefined;
+const VIEW_NUMBER = /^(-?\d+(?:\.\d+)?)$/;
+const MAX_ATTRIBUTE = 200;
+
+// A size counts when it is at least 1 and rounds to a number a column can hold.
+function sizeOf(text: string | undefined, pattern: RegExp): number | undefined {
+  const match = text === undefined || text.length > MAX_ATTRIBUTE ? null : pattern.exec(text);
+  const value = match ? Math.round(Number(match[1])) : Number.NaN;
+  return Number(match?.[1]) >= 1 && Number.isSafeInteger(value) ? value : undefined;
+}
+
+// The root tag's attributes, read one at a time so that text inside a quoted
+// value is never taken for an attribute or for the end of the tag. The first
+// of a repeated name wins. Reading stops at anything that is not `name="value"`.
+function rootAttributes(text: string, start: number): Map<string, string> {
+  const found = new Map<string, string>();
+  const shape = /\s+([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
+  shape.lastIndex = start + 4;
+  for (let match = shape.exec(text); match; match = shape.exec(text)) {
+    const name = match[1] ?? "";
+    if (!found.has(name)) found.set(name, match[2] ?? match[3] ?? "");
+  }
+  return found;
 }

 function svgSize(bytes: Uint8Array): { width: number | null; height: number | null } {
   const root = svgRoot(bytes);
   if (!root) return { width: null, height: null };
-  const end = root.text.indexOf(">", root.start);
-  const tag = root.text.slice(root.start, end < 0 ? undefined : end);
-  const attribute = (name: string): string | undefined =>
-    new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)
-      .exec(tag)
-      ?.slice(1)
-      .find((v) => v !== undefined);
-  const width = plainNumber(attribute("width"));
-  const height = plainNumber(attribute("height"));
-  if (width !== undefined && height !== undefined && width >= 1 && height >= 1) {
-    return { width: Math.round(width), height: Math.round(height) };
-  }
-  const view = (attribute("viewBox") ?? "")
-    .split(/[\s,]+/)
-    .filter(Boolean)
-    .map(Number);
-  const [viewWidth, viewHeight] = view.slice(-2);
-  if (
-    view.length >= 2 &&
-    viewWidth !== undefined &&
-    viewHeight !== undefined &&
-    viewWidth >= 1 &&
-    viewHeight >= 1
-  ) {
-    return { width: Math.round(viewWidth), height: Math.round(viewHeight) };
+  const attributes = rootAttributes(root.text, root.start);
+  const width = sizeOf(attributes.get("width")?.trim(), PLAIN_NUMBER);
+  const height = sizeOf(attributes.get("height")?.trim(), PLAIN_NUMBER);
+  if (width !== undefined && height !== undefined) return { width, height };
+  const viewBox = attributes.get("viewBox") ?? "";
+  const view = viewBox.length > MAX_ATTRIBUTE ? [] : viewBox.split(/[\s,]+/).filter(Boolean);
+  const viewWidth = sizeOf(view.at(-2), VIEW_NUMBER);
+  const viewHeight = sizeOf(view.at(-1), VIEW_NUMBER);
+  if (viewWidth !== undefined && viewHeight !== undefined) {
+    return { width: viewWidth, height: viewHeight };
   }
   return { width: null, height: null };
 }
@@ -162,6 +181,10 @@ async function cleanRaster(bytes: Uint8Array, mime: RasterMime): Promise<CleanRe
   if (pixels > MAX_ORIGINAL_PIXELS) {
     return refuse("asset_pixels", "The image has more pixels than the limit.");
   }
+  // sharp cannot turn an animation: it reverses the frames or refuses.
+  if ((meta.pages ?? 1) > 1 && (meta.orientation ?? 1) !== 1) {
+    return refuse("asset_unreadable", "An animation with a stored rotation is not accepted.");
+  }
   const upright = sharp(bytes, { ...options, limitInputPixels: MAX_ORIGINAL_PIXELS }).autoOrient();
   const { data, info } = await encode(upright, mime).toBuffer({ resolveWithObject: true });
   const out = new Uint8Array(data);
diff --git a/reddoor-cms/packages/core/src/media/store.ts b/reddoor-cms/packages/core/src/media/store.ts
index 574695e..0778646 100644
--- a/reddoor-cms/packages/core/src/media/store.ts
+++ b/reddoor-cms/packages/core/src/media/store.ts
@@ -1,5 +1,5 @@
 import { randomUUID } from "node:crypto";
-import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
+import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
 import { dirname, join } from "node:path";

 export interface OriginalsStore {
@@ -8,6 +8,9 @@ export interface OriginalsStore {
 }

 const KEY = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/;
+// A key with no file of its own: nothing there, a directory there, or a file
+// where one of its directories would be.
+const ABSENT = new Set(["ENOENT", "ENOTDIR", "EISDIR"]);

 function pathFor(root: string, key: string): string {
   if (key.length > 200 || !KEY.test(key)) throw new Error("Not a store key.");
@@ -18,7 +21,7 @@ async function readOrUndefined(file: string): Promise<Uint8Array | undefined> {
   try {
     return new Uint8Array(await readFile(file));
   } catch (error) {
-    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
+    if (ABSENT.has((error as NodeJS.ErrnoException).code ?? "")) return undefined;
     throw error;
   }
 }
@@ -27,19 +30,28 @@ export function directoryStore(root: string): OriginalsStore {
   return {
     async put(key, bytes) {
       const file = pathFor(root, key);
-      const existing = await readOrUndefined(file);
-      if (existing) {
-        if (Buffer.from(existing).equals(Buffer.from(bytes))) return;
-        throw new Error(`${key} already holds other bytes.`);
-      }
-      await mkdir(dirname(file), { recursive: true });
-      const temporary = join(dirname(file), `${randomUUID()}.tmp`);
-      try {
-        await writeFile(temporary, bytes, { flag: "wx" });
-        await rename(temporary, file);
-      } finally {
-        await rm(temporary, { force: true });
+      let existing = await readOrUndefined(file);
+      let failure: unknown;
+      if (!existing) {
+        const temporary = join(dirname(file), `${randomUUID()}.tmp`);
+        try {
+          await mkdir(dirname(file), { recursive: true });
+          await writeFile(temporary, bytes, { flag: "wx" });
+          // link() never replaces: of two writers, one creates the key and the
+          // other finds it there.
+          await link(temporary, file);
+          return;
+        } catch (error) {
+          failure = error;
+        } finally {
+          await rm(temporary, { force: true }).catch(() => undefined);
+        }
+        existing = await readOrUndefined(file).catch(() => undefined);
       }
+      if (existing && Buffer.from(existing).equals(Buffer.from(bytes))) return;
+      if (existing) throw new Error(`${key} already holds other bytes.`);
+      // The file system's own message names the path on disk; keep it as the cause.
+      throw new Error(`${key} could not be stored.`, { cause: failure });
     },
     async get(key) {
       return readOrUndefined(pathFor(root, key));
```

What it does, and the rule each part carries out:

1. **`put` publishes with `link()`, which never replaces** (rule 8). Before,
   two `put`s of different bytes to one key could both succeed and the second
   replaced the first. Now exactly one creates the key; the other compares.
2. **A key with no file of its own is absent** (rule 9): `get("a/b")` when `a`
   is a file, and `get("d")` when only `d/e` exists, give `undefined`.
3. **`put` never passes on the file system's message**, which names the path
   on disk. A `put` that fails for another reason rejects with
   `<key> could not be stored.` and keeps the original as `cause`.
4. **A doctype's `>` and `[` inside a quoted string are not its end or its
   subset** (rule 2).
5. **The root tag's attributes are read one at a time** (rule 3), so text
   inside a quoted value is never an attribute or the tag's end. The first of
   a repeated name wins. Reading stops at anything that is not `name="value"`.
6. **An SVG size is a decimal number of at least 1 that rounds to a safe
   integer, from an attribute of at most 200 characters** (rule 3). `Infinity`,
   `1e400`, `0x10`, a 400-digit number: no size. `.5` is no longer read at all
   (it was always under 1).
7. **An animation with a stored rotation is `asset_unreadable`.** sharp
   reversed the frames (orientation 3 and 4) or threw (5 to 8). Lead's pick;
   see "Decisions" below.

## Decisions taken in this fix

1. **An animated WebP whose EXIF orientation is not 1 is refused**, not turned
   and not passed through unturned. Reason: sharp cannot turn an animation, and
   storing it unturned with the tag stripped would change how it looks.
2. **A 16-bit PNG comes out at 8 bits** (reviewer's label: `decision`). Rule 4's
   encoder call stands; "PNG is lossless" in the brief means at 8 bits a
   channel. Test 6 is unchanged.
3. **An animated PNG comes out as a still** (reviewer's label: `decision`).
   sharp reads its first frame only. Recorded; no change.
4. **A 50-megapixel AVIF takes about 84 s and 2 GB to encode** (reviewer's
   label: `decision`). The pixel limit and encoder call are the brief's.
   Recorded for the upload task, which runs inside a function's time limit.

## Tests to add to `media.test.ts`

Typed properly: ESLint refuses `any`. Exact codes and messages, never a bare
`toThrow()`. Start from `docs/tasks/04a-media-review-1/tests-extra.test.ts.txt`
(the round 1 reviewer's 54 rows, which killed all 84 surviving mutants) and
fold **every row of it** into `media.test.ts` in the file's own style, with
these four changes:

- "get of a directory rejects" becomes: `get("a")` when only `a/b` exists gives
  `undefined`.
- "failed rename leaves nothing" mocks `link` instead of `rename` (the source
  no longer calls `rename`). The `put` rejects with the exact message
  `k could not be stored.`, its `cause` is the mocked error, and the directory
  is empty afterwards.
- "animation under the limit" takes over 5 s. Give it a 30 s timeout, or use
  4 frames of 2000 by 1300 if that keeps the same assertion (`ok`).
- Do not copy its `any` types or its `createRequire`; import sharp as the file
  already does.

Then add these, each of which the patch was measured against (the lead's run is
`docs/tasks/04a-media-review-1/lead-probe.test.ts.txt`):

**A. SVG sizes** (`cleanOriginal`, width by height, or the code):

| Input                                                                     | Result     |
| ------------------------------------------------------------------------- | ---------- |
| `<svg aria-label="a > b" width="5" height="6"/>`                          | 5 by 6     |
| `<svg aria-label="set width='99' height='98' now" width="5" height="6"/>` | 5 by 6     |
| `<svg width="5" width="7" height="6"/>`                                   | 5 by 6     |
| `<svg data-x width="5" height="6"/>`                                      | null, null |
| `<svg viewBox="0 0 Infinity Infinity"/>`                                  | null, null |
| `<svg viewBox="0 0 1e400 6"/>`                                            | null, null |
| `<svg viewBox="0 0 0x10 0x10"/>`                                          | null, null |
| `<svg viewBox="-5 -5 10 20"/>`                                            | 10 by 20   |
| `<svg viewBox="0 0 -10 20"/>`                                             | null, null |
| `<svg width="` 400 nines `" height="5"/>`                                 | null, null |
| `<svg width="` 150 nines `" height="5"/>`                                 | null, null |
| `<svg viewBox="` `1 ` 200 times `"/>`                                     | null, null |
| `<svg viewBox="` `1 ` 99 times `"/>` (198 characters)                     | 1 by 1     |

For every accepted row, also assert `Number.isSafeInteger` of each size.

**B. Doctypes:**

| Input                                                                                                                           | Result                                          |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `<!DOCTYPE svg SYSTEM "><svg " [<!ENTITY a "<rect/>">]><svg width="1" height="1">&a;</svg>`                                     | `asset_type`, and `sniffMime` gives `undefined` |
| `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg width="4" height="5"/>` | 4 by 5                                          |
| `<!DOCTYPE svg PUBLIC "a[b" 'c>d'><svg width="4" height="5"/>`                                                                  | 4 by 5                                          |
| `<!DOCTYPE svg PUBLIC "unterminated><svg width="4" height="5"/>`                                                                | `asset_type`                                    |

**C. Animations with a rotation.** Make a three-frame WebP (red, green, blue,
8 by 4) with `sharp(frames, { join: { animated: true } }).withMetadata({ orientation }).webp({ lossless: true })`.
First show the input has 3 pages and that orientation. For orientation 1:
accepted, 3 pages, and the first frame is still red. For each of 2 to 8:
`asset_unreadable`. A still WebP with orientation 6 (8 by 4) is still accepted
and comes out 4 by 8.

**D. The store:**

- With `a` stored: `get("a/b")` gives `undefined`; `put("a/b", …)` rejects with
  exactly `a/b could not be stored.` and the message does not contain the
  root's path.
- With `d/e` stored: `get("d")` gives `undefined`; `put("d", …)` rejects with
  exactly `d could not be stored.`
- The race, 100 keys: `Promise.allSettled([put(k, A), put(k, B)])` with
  different bytes of the same length. Exactly one is fulfilled each time, the
  other's reason contains `already holds other bytes`, `get(k)` gives the
  fulfilled one's bytes, and no `.tmp` file is left.
- Three concurrent `put`s of the same bytes all fulfil (100 keys).

**E. Missing brief rows** the reviewer named: a whole `GIF87a` signature alone
is `asset_unreadable`; four bytes then `ftypavis` sniffs as `image/avif`.

## Mutations to run before reporting

Keep a clean copy of `clean.ts` and `store.ts` outside the repository first.
Apply each by hand, run `media.test.ts`, record red or green in the table,
copy the clean file back. Never `git stash` or `git checkout --`.

| #   | Mutation                                                                            | Must go red         | Result                                                                                            |
| --- | ----------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------- |
| F1  | In `put`, `rename(temporary, file)` in place of `link(temporary, file)` (import it) | D, the race         | red: 2 failed (the failed-link test; the two-writer race)                                         |
| F2  | Remove `"ENOTDIR"` from `ABSENT`; then, apart, `"EISDIR"`                           | D                   | red: 1 failed (key under a file); red: 1 failed (key that holds only a directory)                 |
| F3  | Throw `failure` itself in place of the `could not be stored` error                  | D                   | red: 3 failed (both could-not-be-stored tests; the failed-link test)                              |
| F4  | In `put`, drop the second `readOrUndefined` (set `existing = undefined`)            | D, the race         | red: 3 failed (20 parallel puts; the race; three concurrent puts)                                 |
| F5  | In `doctypeEnd`, remove the quote branch                                            | B                   | red: 3 failed (entity row; unterminated quote; quoted brackets and `>`)                           |
| F6  | In `doctypeEnd`, remove the `[` line                                                | test 4's entity row | red: 1 failed (`<!DOCTYPE svg []><svg/>` is an asset_type)                                        |
| F7  | In `rootAttributes`, always overwrite (`found.set` without the `has` check)         | A                   | red: 1 failed (a repeated width: the first wins)                                                  |
| F8  | In `sizeOf`, drop `Number.isSafeInteger(value)`; then, apart, drop the length check | A                   | red: 1 failed (width of 150 nines); apart, red: 1 failed (width of 1. and 200 zeros, a row added) |
| F9  | `VIEW_NUMBER` accepts `Infinity` and `0x10` (use `/^(.+)$/`)                        | A                   | red: 1 failed (viewBox hexadecimal)                                                               |
| F10 | Remove the animation-with-rotation refusal                                          | C                   | red: 3 failed (orientations 2 to 8 refused as asset_unreadable)                                   |
| F11 | Refuse on rotation for stills too (drop the `pages` half)                           | C, and test 5       | red: 2 failed (the upright test; the still WebP at orientation 6)                                 |
| F12 | In `rootAttributes`, start at `start` in place of `start + 4`                       | any SVG size row    | red: 29 failed (every SVG row of each-type and the size table)                                    |

Result: 14 runs (F2 and F8 each run twice), all red. The source was restored
from the clean copies after each run; `git diff` shows `clean.ts` and `store.ts`
equal to the patched versions.

### Reviewer's own mutants (round 1, run against the patched source)

Both scripts were run in full, against `media.test.ts`, with each target string
looked up in the patched source. `tests-mutate-extra.mjs.txt` was run on its full
list, not only on the first run's survivors. Both gave the same result per
mutant: 180 mutants.

| Result                | Count | Notes                                                                                                                                                  |
| --------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Killed (red)          | 124   |                                                                                                                                                        |
| Survived (green)      | 8     | listed below                                                                                                                                           |
| Target gone (NOAPPLY) | 48    | the patch rewrote these lines (PLAIN_NUMBER, `attribute()`, `plainNumber`, the viewBox loop, the store's `rm`/`rename` path); reported, no replacement |

Survivors:

- **result size >= (open).** Needs a cleaned output of exactly 20,000,000 bytes,
  which no input in the suite produces; reaching it means searching encoder
  output byte by byte. The input-side boundary is covered (the PDF of exactly
  the limit); the output side is covered for "over the limit" (the cleaned
  bigger than limit test kills the check's removal). Not killed; the operator
  should choose whether a search is worth it.
- **BOM kept by decoder (equivalent).** JavaScript `\s` matches U+FEFF, so the
  whitespace skip absorbs the BOM either way.
- **ws skip bound gone (equivalent).** `charAt` past the end is `""`, and `/\s/`
  does not match it.
- **animated all (equivalent for every input the suite can build).** This sharp
  writes no multi-page AVIF and reads an APNG as one page, so the `animated`
  flag changes nothing outside GIF and WebP.
- **decode limit false (equivalent).** The pixel pre-check reads the same header
  and refuses any image over the same product before the decode runs.
- **no size guard (unreachable).** sharp gives no zero or missing size for a raster
  it can decode.
- **wx -> w (equivalent).** The temporary name is a fresh UUID, so the flag never
  meets an existing file.
- **rm not forced (equivalent).** The `.catch` in the `finally` swallows the
  error a forced `rm` would have hidden.

Then run the round 1 reviewer's own mutants again: adapt
`docs/tasks/04a-media-review-1/tests-mutate.mjs.txt` and
`tests-mutate-extra.mjs.txt` to your paths (some of its target strings no
longer exist after the patch: report those as "target gone", do not invent a
replacement). Report killed, survived and gone. A survivor on a refusal, a
limit, the key check, the metadata strip or the no-throw rule needs a new row.

## Also in this commit

- In `docs/tasks/04a-media.md`: rule 3 gains "a decimal number that rounds to a
  safe integer; the attribute is at most 200 characters; the root tag's
  attributes are read in order and the first of a repeated name wins"; rule 8
  gains "of two concurrent writers of different bytes, one is refused"; rule 9
  says `link`, not `rename`, and "a key with a directory or nothing at its path
  is not there"; rule 4 gains "an animation with a stored rotation is
  `asset_unreadable`". Add "Decisions taken in fix 1" pointing at this file.
- `git rm -r docs/tasks/04a-media-review-1` (the scripts are in the branch's
  history at the commit before yours).
- The two source files stay under 300 lines together (277 after the patch).

## Done when

- `pnpm format && pnpm verify` passes in `reddoor-cms/` on Node 24.
- `media.test.ts` passes five runs of five.
- Both mutation tables are filled in, here.
- One commit, not pushed, with the trailer lines given in your instructions.

## Report (under 300 words)

A table: test counts; F1 to F12 red out of run; the reviewer's mutants killed,
survived and gone, naming each survivor; every departure from this file with
the reason. No narrative.
