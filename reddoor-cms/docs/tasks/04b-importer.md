# Task 04b: the importer

Phase 0, item 4 of the plan (reddoorla/reddoor-workspace
`plans/2026-12-23-reddoor-cms/`; spec section 12, with 3, 4, 8 and 9; decisions
D2, D13, D14, D16, D18, D19, D31 and D32), second of two parts. Package:
`packages/core`, under `src/import/`. Test-first.

A library that takes a site's published Prismic documents (JSON already read)
and a way to fetch files, and writes `documents`, `revisions` and `assets` rows
plus one stored original per file. Ids are kept. Each crop (`rect`) is kept.
It only ever reads from Prismic.

Before you start, check both of these. If either fails, stop and say so.

- **Task 03 is in your branch:** `packages/core/src/db/migrations.ts` lists
  `0002_tables` and `schema.ts` exports `AssetsTable`. `docs/tasks/03-tables.md` is
  the authority for every table and column.
- **Task 04a is in your branch:** `packages/core/src/media/` holds `store.ts` and
  `clean.ts`, and the package exports `directoryStore` and `cleanOriginal`.
  `docs/tasks/04a-media.md` is the authority for both. Use them as they are. If
  you need a change there, stop and say so.

Marks: **[M]** measured, on a trial implementation of the undivided task 04 over
the task 03 tables. **[I]** inferred.

## What the fixtures hold

`fixtures/caltex/content/documents.json` is what Prismic's public API serves
[M]. `assets.json` beside it lists the files. The tests assert these counts.

| What                                                                                            | Count                                                                                  |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Documents                                                                                       | 5: `contact`, home (uid null), `aed-programs`, `community`, `our-story`, in that order |
| Filled images (`url`, `dimensions`, `alt`, `copyright`, `id`, `edit`)                           | 35: 1, 24, 7, 2, 1 by document                                                         |
| Distinct assets, by `id` and by address                                                         | 21: 8 on `images.prismic.io` (JPEG, PNG), 13 on `caltex-landing.cdn.prismic.io` (SVG)  |
| Images with `auto=format,compress`                                                              | 14 (all the JPEG and PNG uses)                                                         |
| Images with `rect`                                                                              | 1: home's `meta_image`, `rect=0,49,1200,630&w=2400&h=1260`                             |
| Empty images `{}`                                                                               | 4, the pages' `meta_image`                                                             |
| Document links                                                                                  | 4, home's `navigation[0..3].link`, all to documents in the set                         |
| Web links, Media links, `Any` links, rich-text spans, images inside rich text, responsive views | 0 of each                                                                              |
| Assets with an alt text on some use                                                             | 13. The other 8 have none                                                              |
| Filled `copyright`                                                                              | 0                                                                                      |
| Locales, alternate languages, tags                                                              | 1, 0, 0                                                                                |

So 5 documents and 21 assets, as the plan says. The shapes with a count of 0
are in Prismic's format and on other sites, so tests build them by hand.

**`assets.json` is not the original's size for one file.** It says 2400 by 1260
for `Z4W9e5bqstJ99Z7B`. That is the use's size. The original is 1200 by 728 [M].
Never take an asset's width and height from a document.

**The fixtures hold no file bytes.** Tests make tiny files themselves (see
"Tests that are the gate"). No test downloads anything.

## What to build

### Files

| File                                      | Change                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `packages/core/src/import/urls.ts`        | New. Which addresses may be fetched; safe file names                                             |
| `packages/core/src/import/fetch.ts`       | New. `AssetFetcher` and `createAssetFetcher`                                                     |
| `packages/core/src/import/prepare.ts`     | New. Documents to rows, with no I/O                                                              |
| `packages/core/src/import/run.ts`         | New. `importDocuments`                                                                           |
| `packages/core/src/index.ts`              | Add `export *` from `fetch.ts`, `prepare.ts` and `run.ts`, not `urls.ts`. Leave every other line |
| `packages/core/src/import/import.test.ts` | New. The gate tests                                                                              |
| `docs/tasks/04b-importer.md`              | This file, with the mutation table filled in                                                     |

Do them in the order listed, each with its tests first. If the four source files
pass 800 lines together, you are adding something this file does not ask for.

### The public API

```ts
// import/urls.ts (not exported from the package)
export interface AssetAddress {
  url: string; // host and path only: the one address ever fetched
  path: string;
  segment: string; // the path's last part, still percent-encoded
  params: URLSearchParams;
}
export function parseAssetUrl(repository: string, raw: string): AssetAddress | undefined;
export function safeFileName(segment: string, id: string): string;

// import/fetch.ts
export interface FetchedAsset {
  bytes: Uint8Array;
  contentType: string;
}
export interface AssetFetcher {
  fetch(url: string): Promise<FetchedAsset>;
}
export type FetchErrorCode = "asset_host" | "asset_status" | "asset_size" | "asset_fetch";
export class AssetFetchError extends Error {
  readonly code: FetchErrorCode;
}
export interface AssetFetcherOptions {
  repository: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number; // 30_000
}
export function createAssetFetcher(options: AssetFetcherOptions): AssetFetcher;

// import/prepare.ts
export type Rect = readonly [x: number, y: number, width: number, height: number];
export interface PreparedDocument {
  id: string;
  type: string;
  uid: string | null;
  lang: string;
  localeGroup: string;
  firstPublishedAt: string;
  lastPublishedAt: string;
  tags: string; // JSON
  data: string; // JSON, as stored
  assets: string[]; // ids used, in the order met, each once
}
export interface PreparedAsset {
  id: string;
  url: string;
  filename: string;
  alt: string | null;
  credit: string | null;
  uses: { path: string; rect: Rect | null }[];
}
export interface Prepared {
  issues: Issue[]; // the validator's type: { path, code, message }
  documents: PreparedDocument[];
  assets: PreparedAsset[];
  unknown: string[];
  leftovers: string[];
}
export const MAX_DOCUMENTS = 2_000;
export const MAX_ASSETS = 5_000;
export function prepareDocuments(schema: Schema, repository: string, input: unknown): Prepared;

// import/run.ts
export class ImportError extends Error {
  readonly issues: readonly Issue[];
}
export interface ImportOptions {
  db: Db;
  schema: Schema;
  repository: string;
  documents: unknown;
  fetcher: AssetFetcher;
  store: OriginalsStore;
  now?: () => Date;
}
export interface ImportResult {
  documents: { imported: string[]; unchanged: string[]; changed: string[] };
  assets: { imported: string[]; present: string[] };
  unknown: string[];
  leftovers: string[];
}
export function importDocuments(options: ImportOptions): Promise<ImportResult>;
```

`documents` is the array `results` of Prismic's `documents/search`, untrusted.
From task 04a it uses `MAX_ORIGINAL_BYTES`, `cleanOriginal` and `OriginalsStore`;
from task 01, `validateDocument`, `Schema` and `Issue`.

## The rules

Was: rules 1 to 9 here are rules 1 to 9 of `04-importer.md`. Rules 10 to 32 are its
rules 19 to 41, in the same order. Rules 33 to 35 are new, from
the lead's rulings on the draft: ruling 1 is the split, 2 to 4 are these three.

### Which addresses may be fetched (`parseAssetUrl`)

1. The repository name matches `^[a-z0-9]+(-[a-z0-9]+)*$` and is at most 63
   long. `prepareDocuments` reports anything else as `bad_repository` at
   `repository`. `parseAssetUrl` returns `undefined` for a name that does not
   match.
2. An address is accepted only when all of these hold after `new URL(raw)`. Any
   other gives `undefined`.
   - The protocol is `https:`.
   - `url.host`, compared exactly, is `images.prismic.io` or
     `<repository>.cdn.prismic.io`. Use `host`, not `hostname`, so that a port
     is refused.
   - There is no username and no password.
   - The path is exactly `/<repository>/<one non-empty part>`.
3. The `url` returned is rebuilt as `https://` + host + path. It never carries
   the query or the fragment.

### Fetching (`createAssetFetcher`)

4. It runs rule 2 itself on every address, before any request, whoever calls
   it. A refusal is an `AssetFetchError` with `asset_host`.
5. It calls `fetch` once, with the rebuilt address, `redirect: "manual"`,
   `credentials: "omit"` and `signal: AbortSignal.timeout(timeoutMs)`. It sends
   no header of its own.
6. Any status but 200 is `asset_status`. So a redirect is refused and never
   followed. Cancel the body.
7. It reads the body piece by piece and counts. Past `MAX_ORIGINAL_BYTES`
   (from `media/clean.ts`) it cancels the stream and throws `asset_size`. Do not
   rely on `content-length` and do not call `arrayBuffer()`.
8. Anything else that goes wrong, a time-out included, is `asset_fetch`. The
   message does not include the cause.
9. `contentType` is the header up to the first `;`, trimmed, lower case. An
   absent header gives `""`.

### Documents to rows (`prepareDocuments`)

10. It does no I/O and never throws, for any JSON value. When `issues` is not
    empty the other four arrays are empty.
11. Issue paths are `documents/<index>/<path>`, with `/` between parts, and the
    validator's own path after the index. `index` is the place in the input. No
    message or path repeats an id, an address or a file name from the document.
12. More than `MAX_DOCUMENTS` is `too_many_documents` at `documents`, and
    nothing else is read. More than `MAX_ASSETS` distinct assets is
    `too_many_assets` at `documents`. An input that is not an array is
    `bad_document` at `documents`.
13. The outer keys are checked first. Each failure is `bad_document` at that key
    and the rest of that document is skipped. The other documents are still
    checked, so one run lists the problems of all of them.
    - `id` matches `^[A-Za-z0-9_-]{1,64}$`. `type` is a string.
    - `uid` is null or absent, or matches `^[\p{L}\p{N}._~-]{1,256}$` (flag `u`).
    - `lang` matches `^[A-Za-z0-9-]{1,64}$`. `tags` is an array of strings.
    - `first_publication_date` and `last_publication_date` are times with a zone.
      Prismic writes `2025-01-09T01:58:59+0000`. Store
      `2025-01-09T01:58:59.000Z`.
    - `alternate_languages` is an array of objects, each with an `id` like the one
      above.
14. Within one input: the same id twice is `duplicate_document` at `…/id`; two
    ids with one type, uid and lang (uid not null) is `address_taken` at
    `…/uid`; two documents of one locale group in one language is
    `locale_conflict` at `…/lang`.
15. `localeGroup` is the smallest, by plain string sort, of the document's own id
    and its alternates' ids. Every document of a group works out the same value.
16. Each document then goes through these steps, and stops at the first that
    fails:
    1. `validateDocument` on the data as Prismic served it, less its hidden
       characters (task 04c). This also bounds its
       depth and size, so it must come before any walk of your own.
    2. The rewrite (rules 17 to 22).
    3. `validateDocument` on a copy of the result in which each `url` string that
       starts with `/cms/media/` has `https://cms.invalid` put in front, with an
       `isOwnAsset` that accepts only an address of that origin whose path is
       `/cms/media/<id>/<file name>` for an asset recorded in this run.

    Step 3 needs the origin because spec section 3 stores an address without its
    domain, while the validator refuses a relative image address
    (`bad_image_url`). The copy is thrown away. What is stored has no origin.

17. **The rewrite goes by shape, not by the schema,** so a field the schema does
    not know is covered too. It returns new values and never changes its input.
    Build objects with `Object.fromEntries`, never `out[key] = …`: JSON can hold a
    key named `__proto__`, and assigning it would lose it.
18. **A document link** is an object whose `link_type` is `Document`. Of its keys
    only `link_type`, `id`, `key`, `text`, `variant` and `target` are stored. The
    rest (`type`, `uid`, `url`, `slug`, `lang`, `tags`, the two dates, `isBroken`,
    `data`) is filled in by the client on read. A link to a document outside the
    import keeps its id.
19. **A file** is an object with a non-empty string `url` and either
    `link_type` `Media` or an object `dimensions`. That covers an Image field, a
    responsive view inside one, an image block in rich text and a Media link. Its
    `url` is replaced (rule 20) and every other key is kept as it is, `id`,
    `edit`, `alt`, `copyright`, `dimensions`, `name` and `size` included. Its
    other values are walked as usual, which is how a view and an image's `linkTo`
    are reached. No key is ever added.
20. The new `url` is `/cms/media/<id>/<file name>`, followed by
    `?rect=x,y,width,height` when the old address had one. No domain, no
    signature, nothing else. For home's `meta_image`:
    `/cms/media/Z4W9e5bqstJ99Z7B/caltexmed.jpeg?rect=0,49,1200,630`.
21. Refusals, each at the file's `…/url`, tested in this order:
    - `asset_host`: rule 2 does not accept the address.
    - `bad_asset_id`: `id` is not a string matching the pattern in rule 13.
    - `bad_param`: a parameter other than `rect`, `auto`, `w` and `h`. Any other
      could change the picture, and dropping it would go unseen.
    - `bad_rect`: `rect` more than once, or not four whole numbers of one to five
      digits, or a width or height of 0.
    - `asset_conflict`: this id was met before with a different path. Compare
      paths, not whole addresses, since one file can be served from both hosts.
22. **An asset** is known by Prismic's `id`. Its file name is
    `safeFileName(segment, id)` of the first use. `alt` is the first use's, in
    document order and then key order, that is a string and not blank. `credit`
    is the first `copyright` in the same way. Media links give neither. Each use
    is recorded with its path and `rect`.
23. `safeFileName`: percent-decode (on failure use the raw text); drop a leading
    `<id>_`; turn each run of characters outside `A-Za-z0-9._-` into one `-`; turn
    each run of dots into one; trim dots and hyphens from both ends; cut to 100
    characters keeping the extension; `file` if nothing is left.
24. `unknown` holds the validator's unknown paths from step 1. `leftovers` holds
    the path of each string in the stored data that matches
    `/prismic(\.|-)io/i`, such as a Web link to a file on Prismic. Neither stops
    the import. Both are empty for CalTex [M].

### The import (`importDocuments`)

25. In this order:
    1. `db.readOnly`: throw the existing `ReadOnlyError`.
    2. `prepareDocuments`. Any issue: throw `ImportError` with all of them.
    3. Read what is there. A document whose id exists is never written. It is
       `unchanged` when its newest revision with reason `import` has the same
       `data`, `uid` and `tags` text, and `changed` otherwise. Only the others are
       imported.
    4. A document to import whose type, uid and lang belong to another row is
       `address_taken` at `documents/<index>/uid`.
    5. The assets wanted are those used by the documents to import. One that has a
       row already is `present` and is not fetched. If that row's `filename` is
       not the one worked out here, that is `asset_conflict`.
    6. Each other asset, one at a time: fetch, clean, check, `put`. Do not hold
       more than one file's bytes at once.
    7. One write transaction for every row.
26. After cleaning: the fetched `contentType` must equal the `mime` found
    (`asset_type` otherwise), and every `rect` must lie inside the cleaned
    picture's width and height (`bad_rect` at that use's path otherwise; a file
    with null sizes refuses any `rect`). Both come before `put`.
27. The first failing asset stops the import with an `ImportError` of one issue.
    Its path is the asset's first use. An `AssetFetchError` keeps its code. Any
    other error from the fetcher is `asset_fetch`. An error from the store or the
    database is not wrapped.
28. `store_key` is `originals/<sha256>`. Nothing taken from a document is ever
    part of a path on disk.
29. `now` is read once. Every `created_at` and the audit row's `at` have that
    value.
30. The rows:

    | Table       | Written                                                                                                                                                                                                       |
    | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
    | `documents` | `id`, `type`, `uid`, `lang`, `locale_group`, `first_published_at`, `last_published_at`, `published_revision` set to its revision, `created_by` `system:import`. `last_draft_version` 0 and `archived_at` null |
    | `revisions` | One a document, in input order: `data`, `uid`, `tags`, `reason` `import`, `release_id` null, `meta` `{}`, `author` `system:import`                                                                            |
    | `assets`    | `id`, `filename`, `mime`, `size`, `width`, `height`, `sha256`, `alt`, `credit`, `store_key`, `created_by` `system:import`. `decorative` 0, `tags` `[]`, `replaced_by` and `hidden_at` null                    |
    | `audit`     | One row an import: a random id, `actor` `system:import`, `action` `import`, `object` null, `detail` `{"repository":…,"documents":n,"assets":n}`, `result` `ok`                                                |

    No other table is touched: no draft, no release, no deploy.

31. Use `db.kysely.transaction()`. Insert at most 50 rows a statement: the assets
    first, then for each 50 documents the documents, their revisions, and one
    update that points each document at its revision:

    ```ts
    await tx
      .updateTable("documents")
      .set({
        published_revision: sql<number>`(SELECT max(id) FROM revisions WHERE document_id = documents.id)`,
      })
      .where("id", "in", ids)
      .execute();
    ```

    A document inserted here has exactly one revision, so `max(id)` is that one.
    This keeps CalTex to five statements, because hosted Turso ends a
    transaction after 5 seconds.

32. When nothing is to be imported, nothing is written, the audit row included.

**What a failure leaves.** Before step 7, no row. In step 7, the transaction is
rolled back. Originals already stored may stay. They are named by their content,
so they are correct, and the next run uses them again.

### Ruled by the lead

33. **A stored address has no domain** (ruling 2). Step 3 of rule 16 checks a copy
    that has the stand-in domain `https://cms.invalid`, and only that copy. The
    text `cms.invalid` is never in a row, a file or a result.
34. **`dimensions` is stored exactly as the export has it** (ruling 3, decision
    D13). The importer computes nothing and corrects nothing there. Home's
    `meta_image` stays 2400 by 1260, although its crop is 1200 by 630 of an original
    of 1200 by 728. The `assets` row has the original's own size, from
    `cleanOriginal`.
35. **A link to a file of a type `cleanOriginal` does not take stops the import**
    (ruling 4). The code is `asset_type`, at the `…/url` of the asset's first use.
    That covers `.mp4`, `.webm`, `.riv`, `.vtt` and `.pptx`. The file is fetched
    first, because its bytes tell the type and its name does not. So one over
    `MAX_ORIGINAL_BYTES` is `asset_size` from the fetcher instead. CalTex has none.
36. **Every JSON column is bound as a string** (task 03's round 2 ruling,
    `pr-reviews/270-rounds.md`). `data`, `tags`, `meta`, `detail` and an asset's
    `tags` are each `JSON.stringify(…)` and bound as text, never as a
    `Uint8Array` or a `Buffer`. The database accepts bytes that are valid JSON
    and reads them back as an `ArrayBuffer`, so no CHECK catches it.
37. **`tags` is an array in every row** (task 03 has a CHECK: an object or a
    string is refused by the database with a constraint error, which would
    surface unwrapped). A document's tags are checked by rule 16 before any
    row is written; an asset's are `[]`.
38. **An asset's row is written with `INSERT`, never `REPLACE`, `INSERT OR
REPLACE` or an upsert.** Task 03's `assets` table has no rowid and its
    triggers refuse a delete and a change of `id`. An asset that has a row
    already is `present` (rule 25, step 5) and is not written again.

### Three gaps in the original, read one way

The original's tests need these, and its rules do not say them.

- **Rule 1:** `bad_repository` is the only issue reported. The documents are not
  read, or each picture would add an `asset_host`.
- **Rule 14:** for one document, test the three in the order given and report only
  the first that applies. The same document twice would otherwise be a
  `locale_conflict` as well.
- **Rules 22 and 25 to 27:** the path of a use is the path of its `url`, written as
  in rule 11: `documents/0/meta_image/url`. An `asset_conflict` against a held row
  is at the asset's first use, like the other asset failures.

## What the later tasks get

- **The client** puts the public domain in front of each `/cms/media/` address
  and signs those with `rect`; fills document links from `documents`; and builds
  the envelope (`id`, `uid`, `type`, `lang`, `tags` from the published revision,
  the two dates, `alternate_languages` from `locale_group`). Prismic's `href`,
  `slugs`, `linked_documents` and a link's `slug` are not stored.
- **The media endpoint** looks an asset up by the id in the address, reads
  `store_key`, and sends `mime` as the content type. `filename` is always safe in
  an address without encoding. Its extension may not match `mime`, so `mime`
  decides. `rect` is in pixels of the stored, upright original and always lies
  inside it. `dimensions` in a document may be larger than the crop (2400 by 1260
  for a crop of 1200 by 630), because Prismic scaled it. An SVG is as Prismic
  served it, scripts and all, so the sandbox header of spec section 9 is what
  protects it.

## Settled; do not re-rate

Reviewers: these are choices already made. A finding that reopens one is a
`decision`, not a defect. A defect in how one is carried out is still a defect.

| #   | Settled                                                                                                                                                                                                   | Was decision | Spec     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | -------- |
| 1   | Ruling 2: a stored address has no domain. Validation runs on a copy with a stand-in domain, because task 01's validator refuses a relative image address. The validator does not change (rules 16 and 33) | 14           | 3, 12    |
| 2   | Ruling 3: `dimensions` is stored as Prismic gives it, larger than the crop or not (rule 34)                                                                                                               | new          | 3, D13   |
| 3   | Ruling 4: files outside the seven types stop the import with `asset_type`, for now (rule 35)                                                                                                              | 10           | 2.4, 9   |
| 4   | An import is all or nothing for the whole site, not a document at a time. A site with half its pages is no use, and a second run is cheap                                                                 | 1            | 12       |
| 5   | A document that is already there is never written again, even if Prismic's has changed since. It is reported as `changed`. Writing it could undo an editor's work                                         | 2            | 3, 8, 12 |
| 6   | An asset is one row for each Prismic id. Two ids with the same bytes are two rows and one stored file                                                                                                     | 3            | 3, 9, 12 |
| 7   | The store key is the hash of the stored bytes, so untrusted text never reaches a path, and a store that ignores upper and lower case cannot mix two ids up                                                | 4            | 9        |
| 8   | `sha256` and `size` are of the cleaned file                                                                                                                                                               | 5            | 9        |
| 9   | One safe file name serves both the address and the `filename` column. `CTLockUpHorizontalOrange+Black.svg` becomes `CTLockUpHorizontalOrange-Black.svg`                                                   | 6            | 3, 9     |
| 10  | The size parameters `auto`, `w` and `h` are dropped. A parameter not seen in our content stops the import                                                                                                 | 11           | 12       |
| 11  | A `rect` that does not fit its picture stops the import instead of being trimmed                                                                                                                          | 12           | 9, 12    |
| 12  | A document link keeps `key`, `text`, `variant` and `target` beside its `id`. They belong to the link, not to the page it points at, and cannot be filled in later                                         | 13           | 3        |
| 13  | `created_at` is the time of the import on every row. Prismic's dates are in `first_published_at` and `last_published_at`                                                                                  | 15           | 3        |
| 14  | `locale_group` is the smallest id of the group                                                                                                                                                            | 16           | 11       |
| 15  | `assets.credit` comes from Prismic's `copyright`, by the rule for alt text                                                                                                                                | 17           | 3, 12    |
| 16  | An imported picture with no alt text has null `alt` and `decorative` 0: nobody has answered. `revisions.meta` is `{}`                                                                                     | 18           | 3        |
| 17  | One audit row an import, none when nothing changed                                                                                                                                                        | 19           | 3        |
| 18  | Limits of 2,000 documents and 5,000 assets, each file fetched alone with 30 seconds                                                                                                                       | 20           | none     |

What a file goes through before it is stored (qualities, limits, SVG and PDF
unchanged) is settled in `docs/tasks/04a-media.md`.

## Spec corrections owed

For the lead. Do not edit the spec in this task. In spec section 3, in the bullet
"An image's address is ours, and absolute", this sentence is wrong:

> `dimensions` is the cropped size, as Prismic gives it.

Replace it with:

> `dimensions` is kept exactly as Prismic gives it: the size that use asks for, which can be larger than the crop (2400 by 1260 for a crop of 1200 by 630) and is not the original's size.

## Decisions the split forced

1. **`import.test.ts` still checks each stored file's size and hash** (test 1),
   although 04a now tests the hash itself. Reason: here it proves that the row and
   the file agree, which 04a cannot.
2. **The import tests use the real `cleanOriginal` and `directoryStore`,** not fakes,
   but for the failing store of test 5. Reason: the original's tests ran them
   together, and the counts and sizes here depend on both.
3. **The line guard is 800 for the four files here and 300 for the two in 04a** [I].
   The original gave 1,100 for all six, and the trial's six came to about 850. The
   trial's count for each file was not recorded, so the division is a guess. Passing
   it is a reason to look again, not a failure.

## Existing tests that must change

None. If one fails, stop and say so.

## Tests that are the gate

Was: tests 1 to 13 here are tests 7 to 19 of `04-importer.md`, in the same order,
some made wider. Test 14 is new. All are in `import.test.ts`.

Harness as in `migrate.test.ts`: a `mkdtemp` directory a test, with its own
`file:` database, migrated with the real list; every handle closed; the
directory removed. ESLint refuses `any`, in tests too.

**Test bytes.** Made in the test with sharp:
`sharp({ create: { width, height, channels: 3, background } })`. The fake fetcher
for CalTex records each address it is asked for. For `.svg` it answers a short
`<svg width="10" height="5">` with the address in a comment. For the rest it
answers a flat 1200 by 728 picture (so that the one `rect` fits) in a colour
taken from a hash of the address, as PNG or JPEG by the extension, with the right
content type. So all 21 differ.

**`dump()`** reads every row of `documents`, `revisions`, `drafts`, `releases`,
`deploys`, `assets`, `asset_variants` and `audit`. "Nothing changed" means `dump()`
before equals `dump()` after.

Assert the exact `code` and `path` of each refusal, never a bare `toThrow()`.

1. **CalTex.** Every count in "What the fixtures hold" that a row can show: 5
   documents in order, 21 assets, revisions 1 to 5, each document pointing at its
   own revision, 13 assets with an alt text, `unknown` and `leftovers` empty. The
   fetcher was asked for 21 different addresses with no `?`, 8 on one host and 13
   on the other. The whole home `documents` row. The `Z4W9e5bqstJ99Z7B` row, 1200
   by 728. Each asset's stored file has its `size` and its `sha256`, and its key is
   `originals/<sha256>`. One `audit` row with its exact `detail`. No draft, no
   deploy, one release. The text `cms.invalid` is nowhere in `dump()`.
2. **The data is the fixture's but for two edits.** Walk each fixture document
   beside its stored `data`. Every key and value is equal, except that a document
   link is exactly `{ id, link_type, key }` and an image's `url` is ours with every
   other key equal. The walk must count 35 images, 4 links and 1 `rect`. Assert
   home's `meta_image` whole: its `dimensions` are 2400 by 1260, as in the fixture,
   and its `url` is the one in rule 20.
3. **Twice.** The second run, with a later `now`: all five `unchanged`, no asset
   fetched, `dump()` equal, the same files. Then a run with one document's title
   edited and another's tags: both `changed`, `dump()` still equal.
4. **More documents later.** Import `contact` alone, then all five: 4 imported, 1
   unchanged, its one asset `present`, 20 fetched.
5. **Failures half-way.** `dump()` is unchanged after each: the fetcher failing at
   the 1st, 11th and 21st file; the store failing at the 21st; and a trigger that
   raises on the last document's `documents` row, then its `revisions` row, then
   on the `audit` row. For example
   `CREATE TRIGGER stopper BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'stopper'); END`.
   Drop it, and the import then works.
6. **Refused before any request.** For every row: exactly this code and path, the
   fetcher never called, `dump()` unchanged, and `prepareDocuments` on the same
   input does not throw. Unless said, start from `contact` alone.

   | Input                                                                                                                       | Code and path                                                     |
   | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
   | `{}`; `null`; `true`; `7`; `"x"`                                                                                            | `bad_document` `documents`                                        |
   | `[null]`; `[[]]`; `[7]`; `["x"]`                                                                                            | `bad_document` `documents/0`                                      |
   | `id` `../../x`; no `id`                                                                                                     | `bad_document` `documents/0/id`                                   |
   | `type` `7` as a number; no `type`                                                                                           | `bad_document` `documents/0/type`                                 |
   | `uid` `a/b`, `a b`, `a%20b`, empty, 257 letters, `7` as a number                                                            | `bad_document` `documents/0/uid`                                  |
   | `lang` null                                                                                                                 | `bad_document` `documents/0/lang`                                 |
   | `tags` `[1]`; no `tags`                                                                                                     | `bad_document` `documents/0/tags`                                 |
   | first date null; the first date without its zone                                                                            | `bad_document` `documents/0/first_publication_date`               |
   | last date `yesterday`                                                                                                       | `bad_document` `documents/0/last_publication_date`                |
   | `alternate_languages` `[{}]`; null                                                                                          | `bad_document` `documents/0/alternate_languages`                  |
   | `type` `nope`                                                                                                               | `unknown_type` `documents/0/type`                                 |
   | `data` null                                                                                                                 | `bad_shape` `documents/0/data`                                    |
   | a title block of type `embed`                                                                                               | `unknown_block` `documents/0/title/0/type`                        |
   | an unknown field with arrays 20,000 deep                                                                                    | `too_deep`, path under `documents/0/extra`                        |
   | the same document twice                                                                                                     | `duplicate_document` `documents/1/id`                             |
   | a copy with another id                                                                                                      | `address_taken` `documents/1/uid`                                 |
   | home, and a copy with id `zz` whose alternate is home                                                                       | `locale_conflict` `documents/1/lang`                              |
   | the image's `edit` holds `url: "https://evil.example/x"`                                                                    | `foreign_asset` `documents/0/slices/0/primary/image/edit/url`     |
   | each address in the list below                                                                                              | `asset_host` `documents/0/slices/0/primary/image/url`             |
   | image `id` `../../etc/passwd`, `a/b`, empty, `a.b`, `7` as a number, 65 letters                                             | `bad_asset_id`, same path                                         |
   | `rect` `1,2,3`; `0,0,0,5`; `0,0,5,0`; `-1,0,5,5`; `0,0,5,5,5`; `1e3,0,5,5`; `1.5,0,5,5`; `100000,0,5,5`; empty; two of them | `bad_rect`, same path                                             |
   | `?flip=h`; `?width=5`; `?fm=webp`                                                                                           | `bad_param`, same path                                            |
   | a foreign address and `id` `a/b`                                                                                            | `asset_host`, same path                                           |
   | `id` `a/b` and `?flip=h`                                                                                                    | `bad_asset_id`, same path                                         |
   | `?flip=h&rect=1,2,3`                                                                                                        | `bad_param`, same path                                            |
   | `meta_image` with the image's id and another path                                                                           | `asset_conflict` `documents/0/meta_image/url`                     |
   | repository empty, `a/b`, `evil.example/x`, `A`, `-a`, `a-`, `a--b`, `a_b`, 64 letters                                       | `bad_repository` `repository`                                     |
   | 2,001 nulls                                                                                                                 | `too_many_documents` `documents`                                  |
   | 2,000 nulls                                                                                                                 | 2,000 issues, `bad_document` at `documents/0` to `documents/1999` |
   | `[null, contact, 3]`                                                                                                        | two issues, at `documents/0` and `documents/2`                    |

   The addresses: `https://evil.example/caltex-landing/Z_x.jpg`;
   `http://images.prismic.io/caltex-landing/Z_x.jpg`;
   `https://images.prismic.io/other/Z_x.jpg`;
   `https://images.prismic.io:8443/caltex-landing/Z_x.jpg`;
   `https://images.prismic.io@evil.example/caltex-landing/x`;
   `https://u:p@images.prismic.io/caltex-landing/x`;
   `https://other.cdn.prismic.io/caltex-landing/x.jpg`;
   `https://images.prismic.io.evil.example/caltex-landing/x`;
   `https://images.prismic.io/caltex-landing/../other/x`;
   `https://images.prismic.io/caltex-landing/a/b`;
   `https://images.prismic.io/caltex-landing/`;
   `https://images.prismic.io/caltex-landing`;
   `https://images.prismic.io/caltex-landing/a/`;
   `https://images.prismic.io/CALTEX-LANDING/a`;
   `https://images.prismic.io./caltex-landing/a`;
   `https://caltex-landing.cdn.prismic.io/api/v2`;
   `https://169.254.169.254/caltex-landing/x`;
   `https://cms.invalid/cms/media/a/b`.

   **Accepted**, with `prepareDocuments` and no issue. Start from `contact` alone:

   | Input                                                                 | Shown by                                           |
   | --------------------------------------------------------------------- | -------------------------------------------------- |
   | `[]`                                                                  | all arrays empty. `importDocuments` writes nothing |
   | `uid` null, absent, `é-1`, `a.b_c~d`, 256 letters                     | `uid`: null, null, then as given                   |
   | first date `2025-01-09T01:58:59` followed by `+0000`, `+00:00` or `Z` | `firstPublishedAt` `2025-01-09T01:58:59.000Z`      |
   | the image's query `?auto=format,compress&w=1&h=1`; no query           | a `url` with no `?`, one use with `rect` null      |
   | the image's query `?rect=0,0,1,1`; `?rect=99999,0,1,1`                | that `rect` in the `url` and in the use            |
   | repository of 63 letters, with `[]`                                   | no issue                                           |

7. **Refused after a fetch.** `asset_type` for a JPEG sent as `image/png` and for
   `<html>` sent as `image/jpeg`; `bad_rect` for `0,0,5,4` and for `0,1,4,4` on a 4
   by 4 picture; each at `documents/0/slices/0/primary/image/url`, from `contact`
   alone; the store's directory was never made. `0,0,4,4` is accepted. A
   fetcher that throws a `TypeError` gives `asset_fetch`.
8. **Against a filled database.** `address_taken` at `documents/1/uid` for a new id
   with a used address, sent second after a good document. `asset_conflict` for a
   held asset id with another file name, at that image's `url`. A `readOnly` handle gives `ReadOnlyError`
   and no fetch.
9. **Shapes CalTex has not.** One `prepareDocuments` call with, in rich text: a
   document link of type `broken_type` with `target` and `data` (stored as
   `link_type`, `id`, `target`); a Media link to `…/M1_a%20b.pdf` (only `url`
   changes, to `/cms/media/M1/a-b.pdf`); a Web link (unchanged); one image used
   three times, over both hosts, with a blank alt text and `copyright` `By A`, then
   `Second` and `By B`, then `Third` and `By C` (alt `Second`, credit `By A`, 3
   uses), the first with a `rect` and a `linkTo` to a document. An Image with a
   view `mobile` that has its own `rect`, a view `{}` and a view null. An unknown
   field holding empty `Any` and `Media` links, a text that names
   `images.prismic.io` and a Web link to a Prismic file (kept as they are; the last
   two are the `leftovers`). A key `__proto__` made with `JSON.parse` (kept).
10. **Locales and dates.** Three documents of one group, whose own ids are not in
    order, get the same `localeGroup`. `2026-01-01T01:00:00+0200` is stored as
    `2025-12-31T23:00:00.000Z`.
11. **Many.** 120 documents with an asset each, all of the same bytes: 120 rows, 120
    assets, one file. Every document points at a revision of its own:
    `SELECT count(*) AS n FROM documents d LEFT JOIN revisions r ON r.id = d.published_revision AND r.document_id = d.id WHERE r.id IS NULL`
    gives 0. A document with 5,001 image blocks gives `too_many_assets`.
12. **File names**, with the id `ID`: `ID_a.jpg` to `a.jpg`; `ID_CT%2BB.svg` to
    `CT-B.svg`; `other_a.jpg` unchanged; `ID_..%2F..%2Fetc%2Fpasswd` to `etc-passwd`;
    `ID_%zz.png` to `zz.png`; `ID_%E2%80%8B` and `ID_` to `file`; `ID_a(1).svg` to
    `a-1-.svg`; `ID_a..b` to `a.b`; `ID_`, 300 `x` and `.jpeg` to 95 `x` and `.jpeg`.
13. **The fetcher**, with a fake `fetch`. The address sent has no query and no
    fragment. The options hold `redirect: "manual"` and `credentials: "omit"`.
    `Image/JPEG; charset=x` becomes `image/jpeg`. A foreign address gives
    `asset_host` and no call. Statuses 301, 302, 307, 404, 500 and 206 give
    `asset_status` after one call each. An endless stream gives `asset_size`, is
    cancelled, and was pulled fewer than 24 times at 1,000,000 bytes a time. A body
    of exactly 20,000,000 bytes is accepted. A `fetch` that throws gives
    `asset_fetch`. With `timeoutMs` 50, a `fetch` that rejects when its signal aborts,
    and otherwise answers 200 after a second, gives `asset_fetch`.
    `https://IMAGES.prismic.io:443/caltex-landing/a?b#c` is accepted as
    `https://images.prismic.io/caltex-landing/a`.
14. **Files the import does not take** (new, ruling 4). `contact` with `slices`
    `[]` and one more key in `data`,
    `extra: { link_type: "Media", id: "V1", kind: "file", name: <the file>, size: "9", url: "https://caltex-landing.cdn.prismic.io/caltex-landing/V1_<the file>" }`.
    For each refused row: an `ImportError` with exactly one issue, `asset_type` at
    `documents/0/extra/url`; the fetcher was called once, with that address;
    `dump()` is unchanged; the store's directory was never made. `prepareDocuments`
    on the same input gives no issue and does not throw.

    | File        | Bytes                       | Content type                                                                | Result                                                                            |
    | ----------- | --------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
    | `film.mp4`  | four bytes, then `ftypisom` | `video/mp4`                                                                 | `asset_type`                                                                      |
    | `film.webm` | `1A 45 DF A3`               | `video/webm`                                                                | `asset_type`                                                                      |
    | `art.riv`   | `RIVE`                      | `application/octet-stream`                                                  | `asset_type`                                                                      |
    | `words.vtt` | `WEBVTT` and a newline      | `text/vtt`                                                                  | `asset_type`                                                                      |
    | `deck.pptx` | `PK 03 04`                  | `application/vnd.openxmlformats-officedocument.presentationml.presentation` | `asset_type`                                                                      |
    | `film.mp4`  | the `mp4` bytes again       | `image/jpeg`                                                                | `asset_type`                                                                      |
    | `sheet.pdf` | `%PDF-1.7`                  | `application/pdf`                                                           | imported; the stored `extra` is the same but for `url`, `/cms/media/V1/sheet.pdf` |

    One more row, with `film.mp4`: a fetcher that throws an `AssetFetchError` with
    the code `asset_size` gives `asset_size` at the same path.

15. **What is bound** (rules 36 to 38; added by the lead on 12-24, not run on the
    original's trial). After the CalTex import, `SELECT typeof(data),
typeof(tags), typeof(meta) FROM revisions`, `typeof(tags) FROM assets` and
    `typeof(detail) FROM audit` are all `text` in every row, and
    `json_type(tags)` is `array` in every `revisions` and `assets` row. Run the
    import a second time over the same database: no statement is refused, every
    `assets` row is byte for byte what it was (`dump()` equal), and the
    statements the importer prepared (spy on `db.client.execute` and
    `db.client.batch`, or on Kysely's compiled SQL) contain no `REPLACE` and no
    `ON CONFLICT` for `assets`. If rule numbers 36 to 38 clash with this
    file's own numbering by the time you read it, the rules are the three
    under "Ruled by the lead" that name JSON columns, `tags` and `INSERT`.

## Mutations to run before reporting

Apply each by hand, run `import.test.ts`, record red or green, restore. "Each"
means one at a time. One that stays green needs a new test, or a one-line reason
why it changes nothing. The original says all of its rows went red on its trial;
the plan's `continuation-4.md` says 68 of 70 did and does not name the other two.
I43 to I48 are new and have not been run.

| #   | Was | Mutation                                                                                | Test that must go red | Result                                                                   |
| --- | --- | --------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------ |
| I1  | I1  | Accept any host that ends in `prismic.io`                                               | 6                     | Red: 6.                                                                  |
| I2  | I2  | Compare `hostname`, not `host`                                                          | 6                     | Red: 6.                                                                  |
| I3  | I3  | Drop the `https:` check                                                                 | 6                     | Red: 6.                                                                  |
| I4  | I4  | Drop the username and password check                                                    | 6                     | Red: 6.                                                                  |
| I5  | I5  | Drop the repository check on the path; then, apart, the check of the number of parts    | 6                     | Red: 6, both halves (the path check; the number of parts).               |
| I6  | I6  | Return the address with its query                                                       | 1 and 13              | Red: 1, 6, 13.                                                           |
| I7  | I7  | Drop the fetcher's own address check                                                    | 13                    | Red: 13.                                                                 |
| I8  | I8  | `redirect: "follow"`                                                                    | 13                    | Red: 13.                                                                 |
| I9  | I9  | Accept any status from 200 to 299                                                       | 13                    | Red: 13.                                                                 |
| I10 | I10 | Remove the running byte count (the run may crash or hang: that is red)                  | 13                    | Red: 13 (the run ended in 20 s with the failure, not a hang).            |
| I11 | I11 | Make the byte limit `>=`                                                                | 13                    | Red: 13.                                                                 |
| I12 | I12 | Remove the `signal`                                                                     | 13                    | Red: 13.                                                                 |
| I13 | I13 | Do not compare the content type                                                         | 7                     | Red: 7.                                                                  |
| I14 | I14 | Drop the `rect` check across; then, apart, down                                         | 7                     | Red: 7, both halves (across; down).                                      |
| I15 | I15 | Let dots and slashes into the id pattern                                                | 6                     | Red: 6.                                                                  |
| I16 | I16 | Do not replace unsafe characters in a file name                                         | 1, 2, 9 and 12        | Red: 1, 2, 9, 12.                                                        |
| I17 | I17 | Do not collapse dots; then, apart, keep the id prefix                                   | 12                    | Red: 12 (dots); 1, 2, 9, 12, 14 (id prefix kept).                        |
| I18 | I21 | Leave `rect` out of the new address                                                     | 2 and 9               | Red: 2, 6, 9.                                                            |
| I19 | I22 | Ignore unknown parameters                                                               | 6                     | Red: 6.                                                                  |
| I20 | I23 | Use the first of two `rect` values                                                      | 6                     | Red: 6.                                                                  |
| I21 | I24 | Store a document link whole                                                             | 2 and 9               | Red: 2, 9.                                                               |
| I22 | I25 | Drop `key` from a document link; then, apart, `target`                                  | 2; 9                  | Red: 2 (key dropped); 9 (target dropped).                                |
| I23 | I26 | Do not rewrite Media links                                                              | 9                     | Red: 9, 14.                                                              |
| I24 | I27 | Do not walk the other keys of an image                                                  | 9                     | Red: 9.                                                                  |
| I25 | I28 | Ignore an id used with two files                                                        | 6                     | Red: 6.                                                                  |
| I26 | I29 | Let the last alt text win; then, apart, let a blank one count                           | 9                     | Red: 9, both halves (last alt wins; blank alt counts).                   |
| I27 | I30 | Skip the first `validateDocument`; then, apart, the second                              | 6                     | Red: 6, both halves (first validator; second validator).                 |
| I28 | I31 | Remove each of the three checks in rule 14                                              | 6                     | Red: 6, each of the three checks alone.                                  |
| I29 | I32 | Use the document's own id as `localeGroup`                                              | 6 and 10              | Red: 6, 10.                                                              |
| I30 | I33 | Store Prismic's date text as it is                                                      | 1 and 10              | Red: 1, 6, 10.                                                           |
| I31 | I34 | Accept any string as a uid                                                              | 6                     | Red: 6.                                                                  |
| I32 | I35 | Remove each of the two count limits                                                     | 6; 11                 | Red: 6 (document count); 11 (asset count).                               |
| I33 | I36 | Remove the `readOnly` check                                                             | 8                     | Red: 8.                                                                  |
| I34 | I37 | Remove the `address_taken` check against the database; then, apart, the file name check | 8                     | Red: 8 (database check); 8 (file name check).                            |
| I35 | I38 | Fetch assets that are already there                                                     | 4                     | Red: 4 (among 1, 2, 3, 4, 5, 7, 8, 11, 14, 15).                          |
| I36 | I39 | Take the assets of every document, not only the new ones                                | 3                     | Red: 3.                                                                  |
| I37 | I40 | Write the rows without a transaction                                                    | 5                     | Red: 5 (combined: no transaction in the write).                          |
| I38 | I41 | Remove `WHERE document_id = documents.id`                                               | 1 and 11              | Red: 1, 11.                                                              |
| I39 | I42 | Write an audit row when nothing was imported                                            | 3                     | Red: 3.                                                                  |
| I40 | I43 | Do not compare `data`; then, apart, `tags`                                              | 3                     | Red: 3, both halves (data; tags).                                        |
| I41 | I44 | Write the reason `edit`                                                                 | 1                     | Red: 1 (also 3, 4).                                                      |
| I42 | I45 | Name the stored file by the asset's id                                                  | 1 and 11              | Red: 1, 11 (also 2, 3, 4, 5, 15).                                        |
| I43 | new | Store the copy that step 3 of rule 16 checked, with `https://cms.invalid` in it         | 1 and 2               | Red: 1, 2.                                                               |
| I44 | new | Where an address has a `rect`, set `dimensions` to the `rect`'s width and height        | 2                     | Red: 2.                                                                  |
| I45 | new | Leave out an asset that `cleanOriginal` refuses with `asset_type`, and go on            | 7 and 14              | Red: 7, 14.                                                              |
| I46 | new | Bind `tags` (then, apart, `data`) as `new TextEncoder().encode(JSON.stringify(…))`      | 15                    | Red: 15, both halves (tags; data).                                       |
| I47 | new | Write the `assets` row with `INSERT OR REPLACE`                                         | 15                    | Red: 15 only (the database accepts the statement; the spy catches it).   |
| I48 | new | Write an asset's `tags` as `{}`                                                         | 15                    | Red: 15 (also 1, 2, 3, 4, 5, 7, 8, 11, 14: the CHECK refuses the write). |

## Not built here

- **Video, Rive, caption and PowerPoint files.** The fleet has Media links to
  `.mp4`, `.webm`, `.riv`, `.vtt` and `.pptx` files, and a later task must take them
  before a second site is imported.
- **Reading the documents from Prismic, and a command that runs the import.** They
  belong to the `apps/demo` task, which makes the seeded file. That reader may ask
  only `https://<repository>.cdn.prismic.io/api/v2` and its `/documents/search`,
  with `lang=*`. It builds each page's address itself, never follows the
  `next_page` or `form` address in an answer, and follows no redirect.
- The unused library files (11 for CalTex, listed in the plan's
  `evidence/caltex/`). Listing them needs an API with a token.
- The client, the media endpoint, signatures, resized pictures, Netlify Blobs, the
  upload calls.
- Refreshing a document that was imported before.
- Importing straight into hosted Turso, which is not tested. Never read the
  environment's `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` or `TURSO_FLEET_USAGE`.
- A crop on a photo that Prismic turned from its EXIF. That Prismic counts such a
  `rect` on the upright picture is [I]. CalTex has no such photo [M].
- Any change to `packages/core/src/schema/`, `src/db/` or `src/media/`, or anything
  outside the files listed.

## Done when

- `pnpm format && pnpm verify` passes in `reddoor-cms/`.
- `import.test.ts` passes five runs of five, with the network off or on.
- The mutation table in `docs/tasks/04b-importer.md` is filled in.
- The work is one commit on the task branch, not pushed, with the trailer lines
  given in your instructions.

If sharp, SQLite or the libSQL client cannot do something this file asks for,
stop and say so with the evidence instead of bending a test.

## Report (under 300 words)

A short table: test counts; mutations red out of run, naming each that stayed
green and why; lines of source; and every place you departed from this file with
the reason. No narrative.
