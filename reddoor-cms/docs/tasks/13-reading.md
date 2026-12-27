# Task 13: reading the schema and the documents over REST

Phase 1, item 4 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec
sections 2.2, 3, 4, 5.1 and 7; decision D36; `task-drafts/phase-1-split.md`, "13. Reading" and "How 13
to 17 are tested"). Packages: `packages/core`, `packages/sveltekit` and the demo's browser tests.
Needs 08a. No screens and no writes.

Three `GET` routes for the editor and for agents: the schema, the list of documents with its filters,
and one document with what is live and its draft. A site's own pages do not come this way: they are read
by `packages/core/src/client/`. The task also makes the server on which 14 to 17 can test in a browser
as someone signed in, before anyone can sign in.

**This file was written on 2026-12-26 from the code at `f65a22c`, after it was built.** It says what the
code does. Where that differs from the spec, or the spec is silent, "Gaps in the spec" says so.

Marks: **[M]** measured on 2026-12-26 on a scratch copy of `f65a22c` (Node 24, sqld, Chromium).
**[I]** inferred from the code or the spec.

## Files

| File                                               | Change                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `packages/core/src/reading/documents.ts`           | New. `createReader`, rules 5 to 18                                                   |
| `packages/core/src/reading/index.ts`               | New. The exports listed below                                                        |
| `packages/core/src/reading/documents.test.ts`      | New. Tests D                                                                         |
| `packages/core/src/index.ts`                       | One line: `export * from "./reading/index.ts";`                                      |
| `packages/core/src/client/client.ts`               | `DEFAULT_LOCALES`, `idsIn`, `linkOf` and `urlOf` are exported; two parameters narrow |
| `packages/core/src/db/local-server.ts`             | New, for tests: `findSqld`, `startSqld`. In no `index.ts`                            |
| `packages/sveltekit/src/reading.ts`                | New. `readingRoutes`, rules 1 to 4                                                   |
| `packages/sveltekit/src/reading.test.ts`           | New. Tests H                                                                         |
| `packages/sveltekit/src/routes.ts`                 | `RouteParts.db` becomes `content`; the three rows are added                          |
| `packages/sveltekit/src/routes.test.ts`            | Three lines in `NAMED`; S1 and S2 fitted to them; new S3 and S4                      |
| `packages/sveltekit/src/create-cms.ts`             | `createCms` is now `buildCms` with an `identify` that says nobody                    |
| `packages/sveltekit/src/create-cms.test.ts`        | One path in K1's list of 404s: `/documents` is served now, so `/nothing`             |
| `apps/demo/tests/signed-in/cms-sveltekit.ts`       | New. Stands in for the package in the tests' own build, rule 19                      |
| `apps/demo/tests/signed-in/vite.config.ts`         | New. That build, rule 20                                                             |
| `apps/demo/playwright.config.ts`, `e2e/helpers.ts` | A second server on port 4174; `SIGNED_IN` and `signIn`                               |
| `apps/demo/tests/e2e/reading.spec.ts`              | New. Tests E14 to E16                                                                |
| `docs/tasks/13-reading.md`                         | This file                                                                            |

No migration and no new dependency. `packages/sveltekit/src/index.ts` does not change.

## The public API

From `@reddoorla/cms-core`:

```ts
export type DocumentStatus = "live" | "changed" | "draft" | "unpublished";
export interface DocumentSummary {
  id: string;
  type: string;
  lang: string;
  title: string;
  uid: string | null;
  url: string | null;
  status: DocumentStatus;
  on_site: boolean;
  archived: boolean;
  release: { id: string; name: string } | null; // the release its draft is in
  changed: { by: string; at: string }; // by: an id, not a name
}
export interface DocumentDetail extends DocumentSummary {
  live: { revision: number; uid; url; published_at: string | null; data; meta } | null;
  draft: {
    version: number;
    base_revision: number | null;
    uid;
    url;
    unpublish: boolean;
    data;
    meta;
  } | null;
  pictures: Record<string, string>;
}
export interface ListFilter {
  type?: string;
  q?: string;
  release?: string;
  archived?: boolean;
}
export interface Reader {
  list(filter: ListFilter): Promise<{ documents: DocumentSummary[]; more: boolean } | undefined>;
  get(id: string): Promise<DocumentDetail | undefined>;
}
export function createReader(options: ClientOptions): Reader;
```

In `DocumentDetail` each `uid` and `url` is `string | null`, and `data` and `meta` are `unknown`.

Inside `packages/sveltekit`, exported from no `index.ts`: `readingRoutes(options: ClientOptions)` and
`buildCms(options: CmsOptions, identify: Identify): Cms`.

## The rules

The code cites 4, 7 and 13 by number, and 1 to 4, 5 to 18, and 19 and 20 as groups. The place of every
other rule inside its group was chosen here.

### The routes (`packages/sveltekit/src/reading.ts`)

All three rows are `GET` with the access `see`: each of the four roles as a person, and a token with the
scope `full`. The gate (task 08) does the rest: 401 for nobody, 403 for an export token, `HEAD`, the
headers, and the 500 when a handler throws.

1. **`GET /cms/api/v1/schema`** answers the whole `Schema` object the site was started with, as JSON: the
   loaded form (`types` and `slices`), not the files under `customtypes/`.
2. **`GET /cms/api/v1/documents`** answers `{ documents, more }`. A `release` that does not exist is
   404 `not_found`, `There is no release with this id.`, with the field `release`.
3. **`GET /cms/api/v1/documents/:id`** answers one `DocumentDetail`, archived or not. An id nobody has is
   404 `not_found`, `There is no document with this id.` An id the gate's `:id` cannot take gets the
   gate's own 404.
4. **The query of the list** may hold `type`, `q`, `release` and `archived`, each once. Anything else is
   400 `bad_query`, with the name as `field`. Names are looked at first, in the order they came; then
   `type`, `q` and `archived`.

   | Query                                         | Answer                                        |
   | --------------------------------------------- | --------------------------------------------- |
   | another name, another case of a name included | `Use type, q, release or archived.`           |
   | a name twice                                  | `Give this once.`                             |
   | a `type` the schema does not have, or empty   | `There is no type with this id.`              |
   | `q`, trimmed, over 200 UTF-16 units           | `Search for 200 characters or fewer.`         |
   | `q` empty once trimmed                        | no search, as if it were not there            |
   | `archived` not exactly `true` or `false`      | `Give true or false.`                         |
   | `release`, empty included                     | goes to the reader as it is, so 404 by rule 2 |

### What is read (`packages/core/src/reading/documents.ts`)

5. **A document is read as two things.** Its _draft_, if it has one. And the document _as last saved_:
   its published revision, else its newest revision whose reason is not `conflict`, because that one
   holds a refused save. It may have neither. Values are bound, never written into the SQL. JSON columns
   and the title leave the database as bytes, because one byte that is not UTF-8, sent as text, ends the
   process on a `file:` database. This holds for what our own code writes. By direct SQL alone, two rows
   that the tables take still stop the whole list: `tags` with a NUL and more after its JSON, and a name,
   an id or a `uid` that is not UTF-8.
6. **A row tells of the draft when there is one**, else of the document as last saved: `title`, `uid`,
   `url`, `changed`, and what a search looks in. `on_site` and `archived` tell of the document. A draft with
   no `uid` has none, whatever is live under it.
7. **Where a type's title is:** its field `title` if that is a `Text` or `StructuredText`, else the
   first field of those two kinds in the model's order, else nowhere. A field whose id has a character
   outside `A-Z a-z 0-9 _ -` is passed over. For a `StructuredText` it is the `text` of the first block
   only.
8. **The title shown.** A type that is not repeatable shows its label, always. Otherwise the text of
   rule 7, cut at 200 characters (code points) and then trimmed; if that is empty, the `uid`; else
   `Untitled`. A byte that is not UTF-8 is shown as `U+FFFD`, so one bad document does not hide the list.
9. **The address** is the client's own (`linkOf` and `urlOf`, task 05): the site's `linkResolver` first, then
   its `routes`, with the first of `locales` as the main language, and null when neither gives one. It is
   the address the document has or would have, on the site or not. The `tags` a resolver sees are those
   of the document as last saved, since a draft has none.
10. **`on_site`** is true when the document has a published revision. **`status`** follows from it:

    |          | On the site | Not on the site |
    | -------- | ----------- | --------------- |
    | A draft  | `changed`   | `draft`         |
    | No draft | `live`      | `unpublished`   |

    `unpublished` therefore also covers a document that was never published and has no draft, one with
    no revision at all included. `on_site` and `release` keep their meaning when later tasks add words.

11. **`release`** is the id and name of the release the draft is in, and null with no draft. **`changed`** is
    the draft's `updated_by` and `updated_at`, else the author and time of the document as last saved,
    else who made the document and when. Archiving is not counted as a change.
12. **The filters** all have to fit. `type` is equal. `release` is the release the draft is in, equal. Without
    `archived: true` the archived are left out; with it they are listed _beside_ the others.
13. **The keys that are searched** are `text`, for rich text, and the id of every `Text` field of the
    schema: in a type, in a group at any depth, and in the `primary` and `items` of every variation of
    every slice. They are one set for the whole schema, looked for at any depth of `data`. So a choice, a
    link's address, a key and a slice's name are not found, but a link's own `text` is.
14. **`q` finds a document** when the letters are inside its `uid`, or a string under one of those keys, or
    the label of its type when that is not repeatable. It is a plain part of the text: `%`, `_`, quotes and
    backslashes mean themselves. Capitals are folded only from A to Z, except in a label, where
    JavaScript folds them all. One string is looked at at a time, so words in two blocks do not match.
15. **An unknown release** makes `list` give `undefined`. One that exists and has nothing that fits gives an
    empty list. The table is asked only when no row was found.
16. **Order and size.** The last changed first; then by `documents.uid`, the live address, where null comes
    first; then by id. At most 1,000 rows; `more` is true when there are others. There is no second page.
    No row carries `data`, so the answer stays small whatever the documents hold.
17. **One document** is its row, with `live` and `draft`, each null when there is none.
    - `live` has the revision's id, its `uid` and `url`, `published_at` (`last_published_at`), `data` and `meta`.
    - `draft` has `version`, `base_revision`, its `uid` and `url`, `unpublish`, `data` and `meta`.
    - `data` and `meta` are as stored, because the editor saves them back: links are not filled in, picture
      addresses have no domain or signature, unknown fields stay, keys keep their order.
    - Stored bytes that are not UTF-8 make `get` throw `The stored JSON of document "<id>" cannot be read.`
      The gate answers 500 and reports it. The list still shows that document (rule 8).
18. **`pictures`** maps each stored address that needs another one to the one to show. It covers every
    string under a key `url`, in `live` and `draft`, that starts `/cms/media/` and has a query. The value
    is the client's `completeAddress` with no domain: the crop and focal point it accepts, signed. A
    query that holds neither maps to the bare address [M]. An address with no query is not in the map:
    show it as it is.

### Reading as someone signed in, in a browser test (`apps/demo/tests/signed-in`)

19. **The stand-in.** `cms-sveltekit.ts` exports all that `@reddoorla/cms-sveltekit` does, with its own
    `createCms`, which calls `buildCms` with an `identify` for tests. The cookie `cms-test-role=<role>`
    is a person of that role. The bearer token `cms-test-<full|export>-<role>` is a token of that scope
    and role. Anything else is nobody. In a test, `signIn(context, role)` sets the cookie for `SIGNED_IN`.
20. **It is in the tests' server and nowhere else.**
    - Only `tests/signed-in/vite.config.ts` puts it in the package's place. That build has no adapter, goes
      to `.svelte-kit/signed-in`, and is served on port 4174 over `.content-signed-in`, a folder of its own.
      Only this machine can reach that port. The build leaves a `tsconfig.json` in `node_modules/$app` that names
      the stand-in; the demo's next build writes the file anew.
    - The real package has no option, variable or export for it. `createCms(options)` passes an `identify`
      that gives null and reads nothing else from `options`. `buildCms` is not exported from `index.ts`,
      and `package.json` exports only `.`.

## Settled; do not re-rate

| What                                                                          | Settled by                                                |
| ----------------------------------------------------------------------------- | --------------------------------------------------------- |
| Only the words live, changed and draft for spec statuses; no release work yet | The split, "13. Reading"                                  |
| No public option of `createCms` for `identify`                                | The split, "How 13 to 17 are tested"                      |
| The rows are in a file of their own, with one line in `cmsRoutes`             | The split, "One file all of them touch"                   |
| The browser fixture builds the hook from the workspace's own files            | The split, "How 13 to 17 are tested"                      |
| "Show archived" adds the archived ones to the list, not a list of them alone  | Spec 2.2, "brings archived pages into the list"           |
| `?release=` lists the pages whose draft is in it                              | Spec 5.1                                                  |
| Any role and a full token may read; an export token may not                   | Spec section 7, "See drafts …" and "A token"              |
| 404 for an id that does not exist; `{ error: { code, message, field? } }`     | Spec 5.1                                                  |
| Stored addresses carry no domain and no signature                             | Spec section 3, "A document's `data`"                     |
| Links are stored as an `id` alone, and filled in only by the client           | Spec section 3; here `documents.ts`, "As it is stored"    |
| The headers, 401, 403, 405 and 500 are the gate's                             | Task 08, rules 8 to 15; D36                               |
| A bad document is listed with marks in its title, and refused whole           | `documents.ts`, "One bad document must not hide the list" |
| JSON goes out of the database as bytes                                        | `documents.ts`, above `FROM`; task 05 does the same       |
| Capitals beyond A to Z are not folded in stored text                          | `documents.ts`, "SQLite's lower() folds A to Z alone"     |

## The tests, by row

Every expected row is typed by hand. D1 to D9 each run over `file:` and over `sqld`; the second is skipped
when there is no binary (`SQLD_BIN`, or `sqld` on `PATH`).

**D, `packages/core/src/reading/documents.test.ts`**

| Row | Shows                                                                                                                                                  | Rules            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| D1  | An empty list; then nine kinds of document, each row whole, in order; the archived one added on request                                                | 5 to 12, 16      |
| D2  | `type`, `release` and `archived`, alone and together; five ids that are no release give `undefined`                                                    | 12, 15           |
| D3  | 25 searches, what finds and what must not; with the other filters; `méndez` does not find `MÉNDEZ`                                                     | 6, 13, 14        |
| D4  | 1,001 documents of 12 KB: 1,000 rows by address, `more`, under 300,000 characters; exactly 1,000 is no `more`; sqld refuses the same as `getAllByType` | 16               |
| D5  | One document whole; `data` byte for byte; a signed crop; a draft with no address; each row of D1 again; unknown ids                                    | 6, 9, 10, 17, 18 |
| D6  | The five CalTex documents come back byte for byte, with their titles and addresses                                                                     | 7, 8, 9, 17      |
| D7  | Bytes that are not UTF-8 in `data` and `tags`: listed with `U+FFFD`, refused by `get`, the others unharmed                                             | 5, 8, 17         |
| D8  | 200 characters with emoji; blank, empty, null and misshapen titles; order by id                                                                        | 7, 8, 16         |
| D9  | The `linkResolver` before the routes, what it is given, and another main language                                                                      | 9                |

**H, `packages/sveltekit/src/reading.test.ts`**, through `buildCms` with an `identify` of its own

| Row | Shows                                                                                                             | Rules     |
| --- | ----------------------------------------------------------------------------------------------------------------- | --------- |
| H1  | The schema whole, its fields in the model's order                                                                 | 1         |
| H2  | Three paths by four roles: a person 200, a full token 200, an export token 403                                    | 1 to 3    |
| H3  | 25 queries, each with its whole answer; none is reported as an error                                              | 2, 4      |
| H4  | One draft whole; its picture's address answers 200 by 100, and the stored one is sent on to the whole 1000 by 500 | 3, 17, 18 |
| H5  | An unknown id is 404 and not reported; a missing table is 500 on both routes, reported twice                      | 3         |

**S, `packages/sveltekit/src/routes.test.ts`**. S1 and S2 are task 08's, with this task's three names.

| Row | Shows                                                                                                                                                           | Rules |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| S3  | Through `createCms`, every row of `NAMED` that is not open is 401 to five strangers, the tests' cookie included; again with `identify` slipped into the options | 20    |
| S4  | `buildCms` is in no export, the package exports only `.`, and `Cms` has only `createClient` and `handle`                                                        | 20    |

**E, `apps/demo/tests/e2e/reading.spec.ts`**, at 1280, 900 and 390 wide. E1 to E13 are task 07's.

| Row | Shows                                                                                                                                                                                       | Rules  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| E14 | 401 signed out; a viewer lists the demo's five documents; a full token 200, an export token 403                                                                                             | 2, 19  |
| E15 | Every picture of every document decodes in a page of the editor's host. It does **not** prove a signature: a wrong one is sent on to the whole picture, which decodes too [M]. D5 and H4 do | 18, 19 |
| E16 | `cms-test-` is in no file of `build`, `.netlify` or `.svelte-kit` but the tests' own; the tests' admin is 200 there and 401 on the real server                                              | 19, 20 |

Review round 1 added D10 to D13 and H6, and widened D5, D7, D8, H3 and H5. They kill 61 of the 92 mutants (of 259) that had passed. No behaviour was wrong.

## Mutations

Apply one by hand, run, restore. All were run on a scratch copy; the last column is what went red [M].
Run `vitest run packages/core/src/reading packages/sveltekit/src/reading.test.ts packages/sveltekit/src/routes.test.ts`;
for 35 to 39, `playwright test reading` in `apps/demo`.

| #   | Mutation                                                                  | Red                                 |
| --- | ------------------------------------------------------------------------- | ----------------------------------- |
| 1   | Make `/schema` `open`                                                     | H2, S1, S3                          |
| 2   | Make `/documents` need `editPage`                                         | H2, H3, H5, S1                      |
| 3   | Ignore an unknown query name                                              | H3                                  |
| 4   | Allow a query name twice                                                  | H3                                  |
| 5   | Test the type with `in`, not `Object.hasOwn`                              | H3                                  |
| 6   | Do not trim `q`                                                           | H3                                  |
| 7   | Take any value of `archived`                                              | H3                                  |
| 8   | Give an empty list for an unknown release                                 | D2, H3                              |
| 9   | Drop `reason <> 'conflict'`                                               | D1, D2, D3, D5                      |
| 10  | Read the newest revision, not the published one                           | D1, D2, D5                          |
| 11  | Show and search what is live, not the draft                               | D1, D3, D5                          |
| 12  | Fall back to the live `uid` when the draft has none (row; then search)    | D5; D5                              |
| 13  | Take the first text field even when there is a `title`                    | D1, D4, D5, D7, D8                  |
| 14  | Read a single type's title from its text                                  | D1, D5, D6                          |
| 15  | Cut the title at 199                                                      | D8                                  |
| 16  | Decode the title strictly                                                 | D7                                  |
| 17  | Decode `data` loosely                                                     | D7                                  |
| 18  | Search every string of `data`                                             | D3                                  |
| 19  | Leave out of rule 13 the group's fields; a slice's `items`; its `primary` | D3; D3; D3                          |
| 20  | Search with `like`                                                        | D3                                  |
| 21  | Search the label of repeatable types too                                  | D3                                  |
| 22  | `archived=true` lists the archived alone                                  | D1, D2, H3                          |
| 23  | Drop `d.uid` from the order; drop `d.id`                                  | D4, D6; D8                          |
| 24  | `more` when there are 1,000 rows (`>=`)                                   | D4                                  |
| 25  | Select `FULL` in the list                                                 | D4                                  |
| 26  | Give `live` for a document that is not on the site                        | D5, D7, D8                          |
| 27  | Always say `unpublish: false`                                             | D5                                  |
| 28  | Give the live version the draft's `url`                                   | D5, D9                              |
| 29  | Leave the addresses in `pictures` unsigned, or sign with another key      | D5, H4                              |
| 30  | Write the signed addresses into `data`                                    | D5, H4                              |
| 31  | Ignore the `linkResolver`; ignore `locales`                               | D9; D9                              |
| 32  | Export `buildCms` from `index.ts`                                         | S4                                  |
| 33  | Let `createCms` use an `identify` found in its options                    | S3                                  |
| 34  | Make everyone an admin in `createCms`                                     | S2, S3                              |
| 35  | The stand-in signs nobody in                                              | E14, E15, E16                       |
| 36  | The stand-in reads an export token as a full one                          | E14                                 |
| 37  | The site's own `vite.config.ts` takes the stand-in                        | E16                                 |
| 38  | Leave `pictures` empty                                                    | E15                                 |
| 39  | Sign `pictures` with another key                                          | none of E; D5, H4 in the unit tests |

## Gaps in the spec, and what the code does about each

**The lead's ruling, 2026-12-26: each stands as the code has it**, and none is re-rated in review. For these, why:

- **1.** `unpublished` is kept: a page off the site with no draft needs a word, and the screen may show another.
- **2.** The word "Will be unpublished" comes with the task that first lets a person unpublish. No route can today.
- **3.** So does the last saved content of a page with neither: the first route that can leave a page so (discarding
  the draft of a page never published, or unpublishing) adds it to the answer. No route can today.
- **4.** Finding a page by its address or by "Home" is what a person would expect of the box.
- **7.** A site of more than 1,000 documents is told so. CalTex has five.
- **14.** It is the site's own code that failed, and the report says so. Hiding it would show wrong addresses.

A row marked **differs** is where the code and the spec say different things.

| #   | The gap                                                                                                        | What the code does                                                                                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **Differs.** Spec 2.2 has six words and the split three. Neither has one for a page off the site with no draft | A fourth word, `unpublished`, also for a document never published (rule 10)                                                                                                                                              |
| 2   | **Differs for now.** Spec 2.2's "Will be unpublished", "Scheduled" and "In review"                             | A draft with `unpublish` is `changed` in the list, and only `GET /documents/:id` tells. The release's status and time are in neither answer. The split leaves release words to later tasks and does not name `unpublish` |
| 3   | Spec 5.1 gives one document as "what is live, its draft, and the release". An `unpublished` one has neither    | `live` and `draft` are both null [M]: its row has a title and address, but nothing gives the content or revision it was last saved with. Opening it, or starting a draft from it, needs an answer in 14 or 15            |
| 4   | **Differs.** Spec 2.2 searches "by title or text"                                                              | The `uid`, and the label of a single type, are searched too (rule 14)                                                                                                                                                    |
| 5   | The spec does not say what text is                                                                             | Rule 13. The keys are one set for the schema, so a `Select` named like some other type's `Text` field is searched as well [I]. A picture's `alt` is not searched                                                         |
| 6   | "Who last changed it"                                                                                          | An id such as `u-1` or `system:import`: there is no table of people before task 09                                                                                                                                       |
| 7   | How long a list may be                                                                                         | 1,000 rows and `more`, with no way to ask for the rest. The count of changed pages at the top of spec 2.2 is capped the same way if it is counted from `?release=`                                                       |
| 8   | "Grouped by type" (2.2)                                                                                        | One flat list, the last changed first; grouping is the screen's                                                                                                                                                          |
| 9   | No code for a bad query, and no answer for an unknown `release`                                                | 400 `bad_query`, and 404 with a `field`. `type` differs from `release`: an unknown type is 400                                                                                                                           |
| 10  | A document whose type has left the schema                                                                      | Listed, with its `uid` or `Untitled`; but `?type=` for that type is 400                                                                                                                                                  |
| 11  | Nothing in section 7's table names the schema                                                                  | `see`                                                                                                                                                                                                                    |
| 12  | How the editor shows a crop: section 4 signs addresses only in the client, with the public domain              | `pictures` (rule 18), with no domain, since the editor's own host serves `/cms/media`                                                                                                                                    |
| 13  | What else a document has                                                                                       | `tags`, `locale_group`, `created_at` and `first_published_at` are in neither answer                                                                                                                                      |
| 14  | A `linkResolver` that throws                                                                                   | Not caught: the whole list is a 500 [M]                                                                                                                                                                                  |
| 15  | A title field that holds something else, which section 3's validation will refuse on write                     | A `Text` title that is an object is shown as its JSON, a number as its digits [M]. A title that starts with 200 blanks counts as blank [M]                                                                               |

## Not built here

- Any write, version check or validation (14); any screen (15); the preview (16); sign-in (09 to 12).
- History, `/checks`, `/releases`, `/diff`, `/me`; comments and locks; MCP.
- A second page of the list; other orders; a search that ranks or folds accents.
- Names of people, and the words that need release work: Scheduled and In review.
- Filled-in links and absolute picture addresses: those are the client's.

## Done when

- `pnpm verify` passes in `reddoor-cms/` on Node 24 with `SQLD_BIN` set, and `pnpm test:e2e` passes.
- No existing test changed but S1 and S2 for the new names, one path in `create-cms.test.ts`, and
  `remote.test.ts`, which now takes `findSqld` and `freePort` from `local-server.ts`.
- Each mutation above goes red where the table says.
