# Task 04a, fix 2: what review round 2 found

Round 2 of reddoorla/reddoor-starter#269 (three lenses, a full round, head
`c8846c9`, Node 24.24.0) was dirty on all three. The record is in
reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/pr-reviews/269-rounds.md`;
the reviewers' scripts are in `docs/tasks/04a-media-review-2/` as `.txt`.

The source change is already written and measured by the lead, and is already
applied, uncommitted, to `packages/core/src/media/clean.ts` and `store.ts` in
your worktree. Leave it exactly as it is; your work is the tests and the
mutations.

## The source change

The whole diff (do not apply it again; `git diff packages` must show exactly
this before you start):

```diff
diff --git a/reddoor-cms/packages/core/src/media/clean.ts b/reddoor-cms/packages/core/src/media/clean.ts
index fd2efdf..7b8ee75 100644
--- a/reddoor-cms/packages/core/src/media/clean.ts
+++ b/reddoor-cms/packages/core/src/media/clean.ts
@@ -36,6 +36,10 @@ const startsWithBytes = (bytes: Uint8Array, signature: number[]): boolean =>

 const PLAIN_NUMBER = /^(\d+(?:\.\d+)?)(?:px)?$/;

+// The XML declaration as the XML grammar gives it, naming UTF-8 or no encoding.
+const XML_DECLARATION =
+  /^<\?xml\s+version\s*=\s*(?:"1\.\d{1,3}"|'1\.\d{1,3}')(?:\s+encoding\s*=\s*(?:"utf-8"|'utf-8'))?(?:\s+standalone\s*=\s*(?:"yes"|"no"|'yes'|'no'))?\s*$/i;
+
 // Where a plain doctype's closing `>` is, or -1 when it has none or has an
 // internal subset. A `>` or `[` inside a quoted string is not either.
 function doctypeEnd(text: string, from: number): number {
@@ -66,6 +70,10 @@ function svgRoot(bytes: Uint8Array): { text: string; start: number } | undefined
     if (text.startsWith("<?", pos)) {
       const end = text.indexOf("?>", pos + 2);
       if (end < 0) return undefined;
+      // An XML declaration may name another encoding, and a parser that obeys
+      // it reads different text from these bytes than this code does.
+      const instruction = text.slice(pos, end);
+      if (/^<\?xml\s/i.test(instruction) && !XML_DECLARATION.test(instruction)) return undefined;
       pos = end + 2;
     } else if (text.startsWith("<!--", pos)) {
       const end = text.indexOf("-->", pos + 4);
@@ -97,12 +105,13 @@ export function sniffMime(bytes: Uint8Array): OriginalMime | undefined {
   return svgRoot(bytes) ? "image/svg+xml" : undefined;
 }

-const VIEW_NUMBER = /^(-?\d+(?:\.\d+)?)$/;
+const VIEW_NUMBER = /^(\d+(?:\.\d+)?)$/;
 const MAX_ATTRIBUTE = 200;

 // A size counts when it is at least 1 and rounds to a number a column can hold.
 function sizeOf(text: string | undefined, pattern: RegExp): number | undefined {
-  const match = text === undefined || text.length > MAX_ATTRIBUTE ? null : pattern.exec(text);
+  const match =
+    text === undefined || text.length > MAX_ATTRIBUTE ? null : pattern.exec(text.trim());
   const value = match ? Math.round(Number(match[1])) : Number.NaN;
   return Number(match?.[1]) >= 1 && Number.isSafeInteger(value) ? value : undefined;
 }
@@ -125,8 +134,8 @@ function svgSize(bytes: Uint8Array): { width: number | null; height: number | nu
   const root = svgRoot(bytes);
   if (!root) return { width: null, height: null };
   const attributes = rootAttributes(root.text, root.start);
-  const width = sizeOf(attributes.get("width")?.trim(), PLAIN_NUMBER);
-  const height = sizeOf(attributes.get("height")?.trim(), PLAIN_NUMBER);
+  const width = sizeOf(attributes.get("width"), PLAIN_NUMBER);
+  const height = sizeOf(attributes.get("height"), PLAIN_NUMBER);
   if (width !== undefined && height !== undefined) return { width, height };
   const viewBox = attributes.get("viewBox") ?? "";
   const view = viewBox.length > MAX_ATTRIBUTE ? [] : viewBox.split(/[\s,]+/).filter(Boolean);
diff --git a/reddoor-cms/packages/core/src/media/store.ts b/reddoor-cms/packages/core/src/media/store.ts
index 0778646..d7ea51d 100644
--- a/reddoor-cms/packages/core/src/media/store.ts
+++ b/reddoor-cms/packages/core/src/media/store.ts
@@ -17,12 +17,18 @@ function pathFor(root: string, key: string): string {
   return join(root, ...key.split("/"));
 }

-async function readOrUndefined(file: string): Promise<Uint8Array | undefined> {
+// The file system's own message names the path on disk, so it never becomes
+// the message of an error this store throws; it is kept as the cause.
+async function readOrUndefined(
+  file: string,
+  key: string,
+  verb: "read" | "stored",
+): Promise<Uint8Array | undefined> {
   try {
     return new Uint8Array(await readFile(file));
   } catch (error) {
     if (ABSENT.has((error as NodeJS.ErrnoException).code ?? "")) return undefined;
-    throw error;
+    throw new Error(`${key} could not be ${verb}.`, { cause: error });
   }
 }

@@ -30,7 +36,7 @@ export function directoryStore(root: string): OriginalsStore {
   return {
     async put(key, bytes) {
       const file = pathFor(root, key);
-      let existing = await readOrUndefined(file);
+      let existing = await readOrUndefined(file, key, "stored");
       let failure: unknown;
       if (!existing) {
         const temporary = join(dirname(file), `${randomUUID()}.tmp`);
@@ -46,15 +52,14 @@ export function directoryStore(root: string): OriginalsStore {
         } finally {
           await rm(temporary, { force: true }).catch(() => undefined);
         }
-        existing = await readOrUndefined(file).catch(() => undefined);
+        existing = await readOrUndefined(file, key, "stored").catch(() => undefined);
       }
       if (existing && Buffer.from(existing).equals(Buffer.from(bytes))) return;
       if (existing) throw new Error(`${key} already holds other bytes.`);
-      // The file system's own message names the path on disk; keep it as the cause.
       throw new Error(`${key} could not be stored.`, { cause: failure });
     },
     async get(key) {
-      return readOrUndefined(pathFor(root, key));
+      return readOrUndefined(pathFor(root, key), key, "read");
     },
   };
 }
```

What it does, each measured **[M]** by the lead:

1. **An XML declaration that names another encoding is `asset_type`**
   (security, major). `<?xml version="1.0" encoding="ISO-2022-JP"?>` followed
   by a doctype whose escape sequences hide a `[` from a UTF-8 reader was
   accepted (`docs/tasks/04a-media-review-2/security-iso2022.svg.txt`). Now a
   processing instruction whose target is `xml` (any case) must be the
   declaration as the XML grammar gives it: `version` of `1.` and one to three
   digits, then optionally `encoding` of `utf-8` (any case), then optionally
   `standalone` of `yes` or `no`, each quoted with `"` or `'`. Anything else is
   `asset_type`: `ISO-8859-1`, `UTF-16`, `UTF-7`, `utf-8x`, mismatched quotes,
   no quotes, two encodings, `<?XML …?>`, a second declaration after a comment,
   a newline or tab before `encoding`, and `<?xml a?>`. Accepted: no
   declaration; `encoding="utf-8"`; `encoding='UTF-8'`;
   `encoding = "Utf-8" standalone="no"`; no encoding; and
   `<?xml-stylesheet href="a.css" encoding="latin1"?>` (not the declaration).
   Five hostile 19 MB declarations take 76 to 380 ms.
2. **No error from the store carries the path on disk** (all three lenses,
   major; round 1's defect 5 was only part fixed). `put`'s first read was
   outside the wrapper. Now every file system error but the three "absent"
   codes becomes `<key> could not be stored.` from `put` and
   `<key> could not be read.` from `get`, with the file system's error as
   `cause`. With `<root>/loop` a symbolic link to itself: `put("loop", x)`,
   `put("loop/a", x)`, `get("loop")` and `get("loop/a")` all reject that way,
   `cause.code` is `ELOOP`, and the message does not hold the root.
3. **The 200-character limit is applied before trimming** (correctness and
   tests, major). `<svg width="5` + 300 spaces + `" height="6"/>` gave 5 by 6;
   it now gives null, null. `width=" 5 "` still gives 5; `5` and 196 spaces
   (197 characters) still gives 5 by 6.
4. `VIEW_NUMBER` loses its `-?` (nit: a negative number was already no size).

## Decisions taken in this fix (reviewer's label `decision` on each)

1. **Small files that cost long CPU are accepted**: a 459 KB progressive JPEG
   of 7000 by 7000 with 2,457 scans took 44 s; a 19.5 MB GIF of 1.3 million
   frames 26 s; a 15.6 MB PNG of `zTXt` chunks 12 s. The limits are the brief's
   (settled 2). Recorded for the upload task, with the AVIF figure.
2. **Roots no XML parser accepts pass as SVG** (`\u00a0<svg/>`, `<!DOCTYPE><svg/>`).
   Rule 2's wording allows them; SVG is stored unchanged and served behind the
   sandbox header (settled 3).
3. **A symbolic link already inside the root is followed.** No key can create
   one; whoever can write into the store's directory can already write
   anywhere it can.
4. **`cause.message` holds the path on disk.** Settled in fix 1 (point 10): a
   caller that shows an error shows `message`; the upload task must not
   serialise causes.
5. **The result-size check is `>`** (the open survivor of fix 1): rule 5 says
   "over `MAX_ORIGINAL_BYTES`". All three reviewers built a PNG whose cleaned
   output is exactly 20,000,000 bytes; it is accepted, and the `>=` mutant
   refuses it. The tests reviewer's row for it goes in.

## Tests to add to `media.test.ts`

1. **Fold in every row of `docs/tasks/04a-media-review-2/tests-extra.test.ts.txt`**
   (70 tests, typed and lint-clean as written; it killed all 97 real survivors
   of the reviewer's 319 mutants). If a row of it now fails because of this
   fix's source change (for instance a row that feeds `<?xml a?>`, or a
   negative `viewBox`), do not weaken it silently: change it to what section
   "The source change" says and name it in your report.
2. **One row for every input named in points 1 to 3 above**: every refused and
   every accepted declaration, the 19 MB declarations under a time bound of 5 s
   (`<?xml version="1.0"` + 19,000,000 spaces + `x?><svg/>` refused, the same
   without the `x` accepted), the four store calls on a self-linked `loop`
   (assert the exact message, that `cause` has a `code`, and that the message
   does not contain the root directory), and the three width rows.
3. **Finding 4 of the tests lens (minor):** the "animated all" mutant is not
   equivalent: a 16 by 8 AVIF holding two pictures comes out 16 by 16 under it.
   If `tests-extra.test.ts.txt` has that row, it is in already; if it does not,
   leave it and say so.

## Mutations to run before reporting

Clean copies are at `/tmp/claude-0/s/612599367177/scratchpad/r269/lead/clean.clean.ts`
and `store.clean.ts`. Restore by copying back. Run only the media tests per
mutant (`pnpm exec vitest run packages/core/src/media` from the workspace root).

| #   | Mutation                                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------- |
| G1  | Remove the whole `if (/^<\?xml\s/i.test…) return undefined;` line                                           |
| G2  | In that line, drop the `i` flag of `/^<\?xml\s/i`                                                           |
| G3  | `XML_DECLARATION`: drop its `i` flag                                                                        |
| G4  | `XML_DECLARATION`: `utf-8` to `utf-\d+`; then, apart, to `[\w-]+`                                           |
| G5  | `XML_DECLARATION`: remove the final `$`; then, apart, remove the leading `^`                                |
| G6  | `XML_DECLARATION`: make the `standalone` group accept `[a-z]+`; then, apart, remove the group               |
| G7  | `XML_DECLARATION`: allow mixed quotes (`["']utf-8["']`)                                                     |
| G8  | `XML_DECLARATION`: `\d{1,3}` to `\d+`; then, apart, `1\.` to `\d\.`                                         |
| G9  | `sizeOf`: `pattern.exec(text.trim())` to `pattern.exec(text)`; then, apart, trim before the length check    |
| G10 | `store.ts`: in `readOrUndefined`, `throw new Error(…, { cause: error })` to `throw error`                   |
| G11 | `store.ts`: drop `{ cause: error }`; then, apart, swap the two verbs at the three call sites, one at a time |
| G12 | `store.ts`: add `"ELOOP"` to `ABSENT`                                                                       |
| G13 | `VIEW_NUMBER`: put the `-?` back (expected green: say "equivalent, a negative number is under 1")           |

Then run the round 2 tests reviewer's 319 mutants again with
`docs/tasks/04a-media-review-2/tests-mutants.mjs.txt` and `tests-run.mjs.txt`
(adapt the paths; a target the patch rewrote is "target gone"). Report killed,
equivalent (the reviewer's 18, by its reasons), survived, gone. Every survivor
that is not one of its 18 needs a row.

## Also in this commit

- `git rm -r docs/tasks/04a-media-review-2` (after you have folded in what you
  need from it; it is committed in the parent, so history keeps it).
- `pnpm exec prettier --write` on every file you touched, this one included.

## Done when

- `SQLD_BIN=<path> pnpm verify` passes on Node 24.24.0, no test skipped.
- Every G row is red but G13, and the 319 are re-run and accounted for.
- `git diff HEAD -- packages/core/src/media/clean.ts packages/core/src/media/store.ts`
  shows the diff above and nothing else.
- One commit, not pushed.

## Report (under 300 words)

Tests before and after; the G table, red or green; the 319 in numbers; "Test
changes" (any existing or folded-in row you changed, and why); anything in this
brief that turned out false, plainly.

## Corrected after the fix was built

Point 1 of "The source change" listed three forms as refused that are refused
only when they also name another encoding, which is how the lead's probe wrote
them: `<?XML version="1.0"?>` is accepted (the check ignores case; XML reserves
the name, so no parser takes it for a declaration, and it can name no
encoding), and a newline or tab before `encoding="utf-8"` is accepted (XML
allows that white space). The fixer found both and wrote the accepted rows for
the second. The source is as measured; the sentence was wrong.
