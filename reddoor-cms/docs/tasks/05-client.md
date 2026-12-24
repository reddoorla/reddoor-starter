# Task 05: the client with Prismic's method names

Phase 0, item 5 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec
section 4, with 3, 9 and 11; decisions D13, D14, D15, D19, D20 and D31). Packages:
`packages/core`, under `src/client/` and `src/media/`, and one export file in
`packages/sveltekit`. Test-first.

`createClient` reads a site's published documents from its libSQL database and returns them as
Prismic's API would: the same method names, the same envelope, links filled in, image addresses
complete. Site code changes where it gets the client, not how it uses the documents. **Published
content only.**

Before you start, check that `packages/core/src/db/migrations.ts` lists `0002_tables` and that
`src/schema/index.ts` exports `loadSchema`. If either is missing, stop and say so. You do not need
tasks 04a and 04b: the tests insert their own rows, as the importer's rule 30 writes them. If
`packages/core/src/media/` exists already, add your file beside what is there.

Marks: **[M]** measured on 2026-12-24, on a trial of this task over the task 03 tables, on
Prismic's live public API for `caltex-landing`, or in the source of `@prismicio/client` 7.24.0
(the version CalTex's lockfile has). **[I]** inferred.

## What a site asks of it

From `caltex-landing` and `reddoor-starter`, read today [M]:

| Call                                                                               | Where                                          |
| ---------------------------------------------------------------------------------- | ---------------------------------------------- |
| `getSingle("home")`                                                                | CalTex's layout and home page                  |
| `getByUID("page", uid)`, with `instanceof NotFoundError` turned into a 404         | both sites' `[uid]` page                       |
| `getAllByType("page")`                                                             | both sites' `entries()`, the starter's sitemap |
| `dangerouslyGetAll()`, reading `type`, `uid`, `last_publication_date.slice(0, 10)` | CalTex's sitemap                               |
| `getRepository()`, only for whether it resolves                                    | both sites' `/health`                          |

Neither passes `lang`, `orderings` or `fetchLinks`; other sites do (note 04 of the plan's
evidence). What Prismic's helpers need of a document [M]:

- `asImageSrc`, `asImageWidthSrcSet`: a `url` that `new URL()` accepts with no base. They
  re-encode the commas of `rect` as `%2C` and add `width` after it. With no parameters,
  `asImageSrc` returns the address untouched.
- `asLink`: `link_type`; for a document link, `url`. Given a whole document, it uses the
  document's `url`.
- `isFilled.link`: true when the key `id` or `url` is **present**, even if null. So never add
  either key to an empty link.
- `asImageWidthSrcSet` with `widths: "thumbnails"` reads every key it does not know as another
  picture. So never add a key to an image.

## What to build

### Files

| File                                                                                                                      | Change                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `packages/core/src/media/sign.ts`                                                                                         | New. The signature of a crop or focal point                                                                   |
| `packages/core/src/client/errors.ts`                                                                                      | New. `NotFoundError`, `QueryError`                                                                            |
| `packages/core/src/client/images.ts`                                                                                      | New. Completes one stored address                                                                             |
| `packages/core/src/client/routes.ts`                                                                                      | New. Checks `routes`; works out one `url`                                                                     |
| `packages/core/src/client/params.ts`                                                                                      | New. Checks and reads the options of a call                                                                   |
| `packages/core/src/client/client.ts`                                                                                      | New. `createClient`                                                                                           |
| `packages/core/src/client/index.ts`                                                                                       | New. Exports exactly the names below                                                                          |
| `packages/core/src/index.ts`                                                                                              | Add `export *` from `./client/index.ts` and `./media/sign.ts`. Leave every other line                         |
| `packages/core/package.json`                                                                                              | Add the dev dependency `"@prismicio/client": "7.24.0"`, exact                                                 |
| `packages/sveltekit/package.json`                                                                                         | Add the dependency `"@reddoorla/cms-core": "workspace:*"`                                                     |
| `packages/sveltekit/src/index.ts`                                                                                         | Export the client's names from `@reddoorla/cms-core`                                                          |
| `pnpm-lock.yaml`                                                                                                          | As `pnpm add` leaves it: `@prismicio/client` 7.24.0, `imgix-url-builder` 0.0.6 and the link, nothing else [M] |
| `packages/core/src/media/sign.test.ts`, `packages/core/src/client/client.test.ts`, `packages/sveltekit/src/index.test.ts` | New. The gate tests                                                                                           |
| `docs/tasks/05-client.md`                                                                                                 | This file, with the mutation table filled in                                                                  |

`@prismicio/client` is imported by tests only, never by a source file. It is here because the
claim under test is that its helpers accept our documents. There is no other new dependency:
`node:crypto` and `Intl` do the rest.

The trial's seven source files under `core` came to 657 lines [M]. Past 900 you are adding
something this file does not ask for.

### The public API

```ts
// media/sign.ts
// rect, fpX and fpY are "" when there is none
export interface SignedImage {
  id: string;
  rect: string;
  fpX: string;
  fpY: string;
}
export function imageSignature(key: string, image: SignedImage): string;
export function verifyImageSignature(key: string, image: SignedImage, signature: string): boolean;

// client/errors.ts
export class NotFoundError extends Error {} // name "NotFoundError", message "No documents were returned"
export class QueryError extends Error {} // name "QueryError"

// client/routes.ts
export interface Route {
  type: string;
  path: string;
  uid?: string;
  lang?: string;
}

// client/params.ts
export interface Ordering {
  field: string;
  direction?: "asc" | "desc";
}
export interface QueryParams {
  lang?: string;
  fetchLinks?: string | readonly string[];
}
export interface ListParams extends QueryParams {
  orderings?: string | Ordering | readonly (string | Ordering)[];
}

// client/client.ts
export interface AlternateLanguage {
  id: string;
  type: string;
  lang: string;
  uid?: string;
}
export interface CmsDocument {
  id: string;
  uid: string | null;
  url: string | null;
  type: string;
  href: string; // always ""
  tags: string[];
  first_publication_date: string | null;
  last_publication_date: string | null;
  slugs: string[];
  linked_documents: unknown[]; // both always []
  lang: string;
  alternate_languages: AlternateLanguage[];
  data: Record<string, unknown>;
}
export interface DocumentLink {
  // what a link resolver is given
  link_type: "Document";
  id: string;
  uid?: string;
  type: string;
  tags: string[];
  lang: string;
  first_publication_date: string | null;
  last_publication_date: string | null;
  isBroken: false;
}
export type LinkResolver = (link: DocumentLink) => string | null | undefined;
export interface Locale {
  id: string;
  name: string;
}
export interface ClientOptions {
  db: Db;
  schema: Schema;
  publicOrigin: string;
  imageKey: string;
  routes?: readonly Route[];
  linkResolver?: LinkResolver;
  locales?: readonly Locale[]; // the first is the main one
}
export interface RepositoryInfo {
  languages: { id: string; name: string; is_master: boolean }[];
  types: Record<string, string>; // id to label
}
export interface ContentClient<TDocuments extends CmsDocument = CmsDocument> {
  getSingle<T extends TDocuments["type"]>(
    type: T,
    params?: QueryParams,
  ): Promise<OfType<TDocuments, T>>;
  getByUID<T extends TDocuments["type"]>(
    type: T,
    uid: string,
    params?: QueryParams,
  ): Promise<OfType<TDocuments, T>>;
  getByID(id: string, params?: QueryParams): Promise<TDocuments>;
  getAllByType<T extends TDocuments["type"]>(
    type: T,
    params?: ListParams,
  ): Promise<OfType<TDocuments, T>[]>;
  dangerouslyGetAll(params?: ListParams): Promise<TDocuments[]>;
  getRepository(): Promise<RepositoryInfo>;
}
export function createClient<TDocuments extends CmsDocument = CmsDocument>(
  options: ClientOptions,
): ContentClient<TDocuments>;
```

`OfType<D, T>` is not exported. It is `Extract<D, { type: T }>`, or `D` when that is `never`. With
it, `createClient<AllDocumentTypes>(…)` accepts the types Prismic generated for CalTex, and
`getSingle("nope")` is a type error [M].

`client/index.ts` and `packages/sveltekit/src/index.ts` export the same names: `createClient`,
`NotFoundError`, `QueryError`, and the types `AlternateLanguage`, `ClientOptions`, `CmsDocument`,
`ContentClient`, `DocumentLink`, `LinkResolver`, `ListParams`, `Locale`, `Ordering`,
`QueryParams`, `RepositoryInfo`, `Route`.

Two things the compiler will tell you [M]: `Map.groupBy` is not in this workspace's `lib`; and the
methods are easiest written against a plain interface that takes `string` and returns
`CmsDocument`, cast once at the end.

## The rules

### The database

1. **Reads only.** Every statement is a `SELECT` through `db.kysely`. No write, no transaction, no
   `REPLACE`, no pragma. `db.readOnly` changes nothing.
2. **No SQL from a caller.** Every value a caller gives is a bound parameter. No table, column,
   direction or fragment comes from an option: `orderings` is applied in JavaScript after the rows
   are read (rule 21).
3. **A document is published when `documents.published_revision` points at a revision of that same
   document.** Join on both `revisions.id = documents.published_revision` and
   `revisions.document_id = documents.id`. Nothing else decides it. `drafts` is never read, nor
   any other revision.
4. `uid` is `documents.uid`, for the search and in the envelope: spec section 3 calls it the live
   address. `data` and `tags` are the published revision's.
5. **JSON columns are read as text and parsed:** `CAST(r.data AS TEXT)` and
   `CAST(r.tags AS TEXT)`, then `JSON.parse`. Without the cast, a value that was bound as bytes
   comes back as an `ArrayBuffer`, and the database accepts most such values.
6. A list of ids is bound as one parameter: `id IN (SELECT value FROM json_each(?))` with
   `JSON.stringify(ids)`. With one parameter for each id, 33,001 of them fail [M].
7. **At most four statements a call**, however many documents or links: the documents, their other
   languages, the link targets, and the targets of links inside fetched data. When no document is
   found, one. When there is no link, no link statement. The four are not one snapshot: a publish
   between two of them can show, and the rebuild it starts puts that right.
8. Every call parses its own rows and hands out objects of its own, so you may change the parsed
   data in place. Nothing is cached.

### Making a client

9. Checked in this order. Each failure throws an `Error` with exactly this message. No message
   holds the key or the origin.
   - `publicOrigin` is a string equal to its own `new URL(…).origin`, and `https:`, or `http:` on
     `localhost`, `127.0.0.1` or `[::1]`. Else:
     `publicOrigin must be an https origin with nothing after the host, such as https://www.example.com.`
   - `imageKey`: `imageKey must be a string of at least 32 characters.`
   - Each route, with its index, in this order: `type` is one of the schema's own types
     (`Object.hasOwn`), else `routes[1].type must be the id of a custom type.`; `path` matches
     rule 15, else
     `routes[1].path must start with / and hold only plain parts, :uid, :uid?, :lang and :lang?.`;
     `uid`, then `lang`, absent or a string, else `routes[1].uid must be a string.`; a key
     `resolvers` gives `routes[1].resolvers is not supported.`
   - `locales`: at least one, each `id` matching `^[A-Za-z0-9-]{1,64}$` and used once, each `name`
     a string. Else:
     `locales must list one language or more, each with an id of its own and a name.` Absent means
     `[{ id: "en-us", name: "English - United States" }]`.
10. It reads no environment variable and does no I/O. `createCms`, a later task, passes
    `CMS_IMAGE_KEY` and the public origin.

### The methods

11. `lang` is a string. Without one, `getByID` looks in every language and the others in the main
    one (the first of `locales`). `"*"` means every language. A language nobody uses finds
    nothing, as Prismic answers [M].
12. `getSingle`, `getByUID` and `getByID` return the first match in the order of rule 20, or
    reject with `NotFoundError`. `getAllByType` and `dangerouslyGetAll` return an array, `[]` when
    nothing matches. A type the schema does not have is not an error: it matches nothing.
13. `type`, `uid` and `id` must be strings: `QueryError`, `type must be a string.` and so on. Any
    string is then safe to look for.
14. **Options.** `undefined` options, and an option whose value is `undefined`, count as absent.
    Options that are no object: `The options must be an object.` `fetchOptions`, `signal` and
    `pageSize` are accepted and do nothing. All methods take `lang` and `fetchLinks`; the two that
    return lists take `orderings` too. Any other key is refused, because ignoring a filter would
    show the wrong pages: `The option "filters" is not supported.` A wrong `lang`:
    `lang must be a string.` Every refusal is a rejected promise, never a synchronous throw, and
    is made before any statement is sent.

`getRepository()` reads one row of `documents`, so that a dead database rejects (that is what
`/health` asks), then returns `languages` from `locales` and `types` from the schema, each id with
its label. It has no other key.

### `url`

15. A path matches `^\/(?:(?:[A-Za-z0-9._~-]+|:uid\??|:lang\??)(?:\/|$))*$`. Prismic takes
    `/p-:uid` and serves the text `/p-:uid` as the address [M]; ours refuses it.
16. **Which route**, as Prismic picks [M]: of the routes for the document's type whose `uid` and
    `lang`, where given, equal the document's, take the one that ranks highest: `lang` and `uid`,
    then `lang` alone, then `uid` alone, then neither. Among equals **the last one listed wins**.
    Only that route is tried.
17. **Filling it** [M, but for the encoding and the language that is not the main one, which are
    I]: `:uid` is `encodeURIComponent(uid)`; with no uid the whole `url` is null. `:uid?` is left
    out when there is no uid. `:lang` is the language. `:lang?` is left out for the main language.
    A trailing `/` is kept. If nothing is left the address is `/`.
18. A `linkResolver` is asked first. A string it returns is used, the empty string included; for
    anything else the routes decide. It is given a `DocumentLink` of the target, never the link's
    own `text` or `key`, and never a broken link. What it throws is not caught. With no answer
    from either, a document's `url` is null and a link has no `url` key.

### The envelope and the order

19. Every key of `CmsDocument` is there, and no other. Dates are written as Prismic writes them:
    stored `2025-01-09T01:58:59.000Z` is returned as `2025-01-09T01:58:59+0000`, in UTC, without
    fractions. Null stays null, and a text that is no date is returned as it is.
    `alternate_languages` lists the other **published** documents of the same `locale_group`,
    ordered by `lang` then `id`, each with `uid` only when it has one.
20. With no `orderings`: by `first_published_at`, then `id`, both ascending.
21. **`orderings`** is one entry or an array, applied in turn; equal entries keep the order of
    rule 20. An entry is `{ field, direction }`, `direction` `asc` by default, or Prismic's older
    text form, `"my.page.title desc"`.
    - `field` is `document.first_publication_date`, `document.last_publication_date`, or
      `my.<type>.<field>` for a field of that type in the schema. `my.<type>.<its UID field>` when
      that field is named `uid` means the document's address.
    - Sortable: UID, Text, StructuredText (the blocks' texts joined with a newline), Select,
      Boolean (false first), Number, Color, Date, Timestamp.
    - Two numbers compare as numbers. Everything else compares as text with one
      `Intl.Collator("en")`.
    - Null, absent, an empty rich text, and a document of another type count as lowest: first
      going up, last going down [M for Prismic, an absent field].
    - Refusals, `QueryError`, in this order, `X` being the text given or empty:
      `orderings: the direction of "X" must be asc or desc.` (also for a third word);
      `orderings: "X" is not a publication date or a my.type.field of this site's models.`;
      `orderings: "X" is a Slices field, which has no order.`

### Links to documents

22. A document link is any object in `data`, at any depth, with `link_type` `"Document"` and a
    string `id`: a Link field, a rich-text span's `data`, an image's `linkTo`, one in a field the
    schema does not know. Go by shape, not by the schema, as the importer does. An empty link has
    no `id` and is untouched.
23. First remove `uid`, `url`, `slug` and `data` if they are stored, so that an old value never
    shows. `key`, `text`, `variant` and `target` stay. Then:
    - **The target is published** (in any language): set `type`, `tags`, `lang`,
      `first_publication_date`, `last_publication_date`, `isBroken: false`; `uid` if it has one;
      `url` if rule 18 gives one.
    - **It is not**, whether deleted, never published or unpublished: set `type: "broken_type"`,
      `tags: []`, `lang: null`, `isBroken: true`, and remove the two dates. `asLink` then gives
      null. It says nothing about a page that exists as a draft.
24. **`fetchLinks`** is a string or an array of strings, each `type.field`, and one string may
    hold several with commas. Spaces around a name are ignored [M, as Prismic]. Each must name a
    field of the schema, else `QueryError`,
    `fetchLinks: "X" is not a type.field of this site's models.` A value that is no string:
    `fetchLinks must be a string.`
    - A link whose target has that type gains `data`, holding those of the named fields that the
      target has. `uid` gives `data.uid` [M, as Prismic]. A field that is null, absent or `{}` is
      left out, and with none left there is no `data` key at all [M]. `[]`, `0`, `false` and `""`
      are kept [I].
    - Images inside it are completed and links inside it filled, but those links get no `data` of
      their own. Two links to one page get separate copies.

### Pictures and files

25. A file is any object in `data`, at any depth, whose `url` is a string starting with
    `/cms/media/` and which has `link_type` `"Media"` or an object `dimensions`. That is the
    importer's rule 19 on our own addresses. Only its `url` changes; `dimensions` stays as stored,
    larger than the crop or not. Any other `url`, a Web link's and one on another host included,
    and any text that looks like an address, is untouched. No row of `assets` is read.
26. The new `url` is `publicOrigin` followed by the address. An address that does not match
    `^\/cms\/media\/([A-Za-z0-9_-]{1,64})\/[A-Za-z0-9._-]+(?:\?(.*))?$` gets the origin in front
    and is otherwise as stored, never signed.
27. For one that does, the query is written afresh from `rect`, `fp-x` and `fp-y`, read with
    `URLSearchParams` (the first of each), and everything else in it is dropped, a stored `sig` or
    `w` included.
    - `rect` counts when it matches `^\d{1,5},\d{1,5},(?!0+,)\d{1,5},(?!0+$)\d{1,5}$`.
    - A focal value counts when it matches `^(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)$`, and only when
      both are there and good. Otherwise neither is written.
    - Order and form: `rect=0,49,1200,630`, `fp-x=0.4`, `fp-y=0.25`, `sig=…`, joined with `&`,
      commas not encoded. With no `rect` and no focal point there is no `?` and no `sig`.

### The signature

28. The message is these five, joined with a newline (`\n`), an absent value being empty:
    `cms-image-v1`, the asset id, `rect`, `fp-x`, `fp-y`. The signature is HMAC-SHA256 of its
    UTF-8 bytes with the key's UTF-8 bytes, in **base64url, cut to its first 22 characters**.
    base64url, because `+` and `/` would not survive Prismic's helpers.
29. `verifyImageSignature` compares with `timingSafeEqual` on buffers after comparing their
    **byte** lengths, so no input makes it throw.

## Settled; do not re-rate

Reviewers: these are choices already made. A finding that reopens one is a `decision`, not a
defect. A defect in how one is carried out is still a defect. They are also the lead's list of
**decisions the brief made**. He may overrule any of them before the task starts.

| #   | Decided                                                                                                                      | Why                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The reading code lives in `packages/core`; `packages/sveltekit` only exports it. The plan's table names `packages/sveltekit` | The API, MCP, export and drafts need the same envelope, and none of them may depend on SvelteKit. A site still imports from the package the plan names      |
| 2   | `publicOrigin` and `imageKey` are options, and both are required                                                             | The client stays testable and reads no environment. A missing key fails the build instead of quietly serving uncropped pictures                             |
| 3   | The signature is as in rule 28, with a version word and 132 bits                                                             | Spec section 9 fixes what is signed, not how. It guards cost, not data (D31), and it is repeated in every `srcset` entry                                    |
| 4   | `NotFoundError` is our own class, not a subclass of Prismic's                                                                | `core` would otherwise need `@prismicio/client` to run. **A site must change its import**, or a missing page becomes a 500 (see "What the later tasks get") |
| 5   | An option we do not support is refused. Prismic ignores an unknown `fetchLinks` or `orderings` field [M]                     | A misspelt field shows at the first build, not as a missing name on a page                                                                                  |
| 6   | Languages come from an option, `locales`, `en-us` alone by default                                                           | No table and no model holds them. Spec section 1's `createCms` has no such option yet                                                                       |
| 7   | `getByID` with no `lang` finds a document in any language                                                                    | Spec section 4 gives it no `lang`, and an id names one document                                                                                             |
| 8   | The order without `orderings` is by first publication, then id                                                               | Prismic's own order for CalTex follows neither date [M]. This one does not shuffle a menu when a page is edited                                             |
| 9   | `href` is `""`; `slugs` and `linked_documents` are `[]`; a link has no `slug`                                                | They are not stored (importer's brief), and no helper needs them                                                                                            |
| 10  | Text sorts by `Intl.Collator("en")`, so `apple`, `Banana`, `cherry`                                                          | What an editor expects. How Prismic orders capitals was not measured                                                                                        |
| 11  | A query is written afresh from the three known parameters                                                                    | Spec section 3 stores only those. A stray `w` or a forged `sig` cannot ride along                                                                           |
| 12  | A focal point needs both numbers, 0 to 1, with at most four decimals                                                         | One spelling a value. The focal-point task must write it that way                                                                                           |
| 13  | A Media link gets the public domain as an image does. A Web link never does                                                  | The importer writes both kinds as `/cms/media/…`. A Web link is the editor's own text                                                                       |
| 14  | A route's `resolvers` and parts such as `/p-:uid` are refused                                                                | No site read uses them [M for CalTex and the starter]                                                                                                       |
| 15  | `alternate_languages` is filled in now                                                                                       | One indexed query, and the envelope is then whole                                                                                                           |

## Tests that are the gate

Harness as in `migrate.test.ts`: a `mkdtemp` directory and a `file:` database a test, migrated
with the real list, closed and removed after. ESLint refuses `any`, in tests too. Assert an
error's class, `name` and whole message, never a bare `toThrow()`. Compare documents with
`toStrictEqual`, so that a key holding `undefined` fails.

- **Fixed values.** `KEY` is `test-image-key-0123456789abcdefghij`, `ORIGIN` is
  `https://www.example.com`, `ROUTES` is `home` to `/` and `page` to `/:uid`.
- **The schema** is CalTex's (`caltexInput()`) plus one repeatable type `thing`, label `Thing`,
  with `uid` UID, `name` Text, `body` StructuredText, `size` Number, `on` Boolean, `day` Date,
  `image` Image, `link` Link, `rows` Group.
- **`put(row)`** inserts a `documents` row, then its `revisions` row (`reason` `import`, `author`
  `system:import`), then points `published_revision` at it. JSON is bound with `JSON.stringify`,
  as strings. Defaults: type `thing`, `lang` `en-us`, a group of its own, first and last published
  `2026-01-01` and `2026-01-02` at midnight UTC, no tags. It can leave the document unpublished.
- **`putCaltex()`** puts the five fixture documents in file order, with the dates as
  `toISOString()` writes them and `data` rewritten as the importer does: a document link becomes
  `{ id, link_type, key }`; an image's `url` becomes `/cms/media/<id>/<name>`, plus `?rect=…`
  where the old one had it. `<name>` is the last part of the old path, decoded, without `<id>_`,
  each run of characters outside `A-Za-z0-9._-` turned into one `-`.
- **`expected(id)`** is worked out in the test from the fixture, not from the client: the fixture
  document with its `url` (`/`, `/contact`, `/aed-programs`, `/community`, `/our-story`), `href`
  `""`, `slugs` `[]`; each link without `slug` and with its `url`; each image at `ORIGIN` plus its
  stored address, the one crop with `&sig=cwkoqmBnOfkGyTlK5E6trc`. Every other key equal.

### `sign.test.ts`

S1. Exact values with `KEY`:

| id                 | rect            | fp-x  | fp-y   | Signature                |
| ------------------ | --------------- | ----- | ------ | ------------------------ |
| `Z4W9e5bqstJ99Z7B` | `0,49,1200,630` |       |        | `cwkoqmBnOfkGyTlK5E6trc` |
| `a_-1`             |                 | `0.4` | `0.25` | `xN-ugerrV0Kv05r9P1Jb0w` |
| `a_-1`             | `1,2,3,4`       | `0`   | `1`    | `gQy6lnaMd9Xjo6e3XGdM9C` |

S2. The first row verifies. Each of these is `false` and does not throw: another key; another id;
another `rect`; an empty `rect`; `fpX` `0.5`; `fpY` `0.5`; the signature empty, cut by one, with
an `A` added, in lower case; `é` 22 times; `é` 11 times (22 bytes).

S3. A value does not move between places. In the order id, rect, fp-x, fp-y, with "none" for the
empty text and `\n` for a real newline: the signature of `a`, none, `0.4`, `0.2` is `false` for
`a`, `0.4`, `0.2`, none; for `a\n`, `0.4`, `0.2`, none; and for `a`, none, `0.4\n0.2`, none.

### `client.test.ts`: CalTex

1. **Every method returns the five whole.** `getSingle("home")`; `getByUID` for each page;
   `getByID` for each of the five; `getAllByType("page")` in the order `aed-programs`,
   `our-story`, `community`, `contact`; `getAllByType("home")`; `dangerouslyGetAll()` with home
   first and then those four. Each strictly equals `expected`.
2. **The counts.** In `dangerouslyGetAll()`: 35 images, all under `ORIGIN/cms/media/`, one with
   `sig=`; 4 document links. Home's `meta_image` whole: `dimensions` 2400 by 1260, `alt` and
   `copyright` null, `id`, `edit` `{ x: 0, y: 49, zoom: 1, background: "transparent" }`, and `url`
   `https://www.example.com/cms/media/Z4W9e5bqstJ99Z7B/caltexmed.jpeg?rect=0,49,1200,630&sig=cwkoqmBnOfkGyTlK5E6trc`.
   The first link whole: `id` `asQvOxIAAC0AgEpz`, `type` `page`, `tags` `[]`, `lang` `en-us`,
   dates `2026-10-05T23:16:01+0000` and `2026-10-06T19:49:42+0000`, `uid` `aed-programs`, `url`
   `/aed-programs`, `key` `5791ed72-f2fd-4c57-a1c1-3e5572fc1044`, `isBroken` false.
3. **Prismic's helpers take them unchanged.** Let `U` be that `url` and `E` be `U` with the commas
   as `%2C`. On `meta_image`: `isFilled.image` true; `asImageSrc` is `U`, and with `{ w: 100 }`
   `E&w=100`; `asImageWidthSrcSet` with widths 640 and 828 is
   `{ src: U, srcset: "E&width=640 640w, E&width=828 828w" }`; `asImagePixelDensitySrcSet` with 1
   and 2 is `E&dpr=1 1x, E&dpr=2 2x`. Home's `logo` with `{ w: 100 }` is its address plus
   `?w=100`. The four navigation links are `isFilled.link`, and `asLink` gives `/aed-programs`,
   `/our-story`, `/community`, `/contact`. `asLink(home)` is `/`, and each page `/` plus its uid.
   On each page: `isFilled.image(meta_image)` false and `asImageSrc` of it null,
   `isFilled.richText(title)` true, `isFilled.sliceZone(slices)` true,
   `isFilled.keyText(meta_title)` false. `asText` of contact's title is `Contact Us`, and `asDate`
   of its last date is `2026-10-05T23:16:01.000Z`.
4. **`fetchLinks`, on home's first link** (`data` is what Prismic sends [M], but for the image
   addresses in the last row):

   | `fetchLinks`                                                    | `data`                            |
   | --------------------------------------------------------------- | --------------------------------- |
   | `"page.title"`                                                  | `title` alone                     |
   | `"page.meta_title, page.title"`                                 | `title` alone                     |
   | `["page.title","page.meta_title","page.meta_image","page.uid"]` | `title`, and `uid` `aed-programs` |
   | `"page.meta_title"`; `"home.logo"`                              | no `data` key                     |
   | `"page.slices"`                                                 | `slices`, equal to `expected`'s   |

5. **`getRepository`.** `languages`
   `[{ id: "en-us", name: "English - United States", is_master: true }]`, `types`
   `{ home: "Home", page: "Page", thing: "Thing" }`, and no other key. With two `locales`, the
   first alone is master. On a database with no tables it rejects with `/no such table/`.
6. **Only reads.** Spy on `db.client.execute`. Every statement starts with `select`. Counts:
   `getSingle("home")` 3; `getByUID("page","contact")` 2; `dangerouslyGetAll()` 3, and with
   `fetchLinks: "page.title"` 3; `getAllByType("thing")` 1; `getRepository()` 1. Every row of
   `documents`, `revisions`, `drafts`, `releases`, `assets` and `audit` is the same after.

### `client.test.ts`: which documents, and in what order

7. **Published only.** A live document with a newer `edit` revision (another name, uid and tag)
   and a draft (another name and uid) gives the live one, and neither other uid is found. A
   never-published document and one whose `published_revision` is another document's are not
   found. A document with uid `f` whose published revision says `old` is found as `f`, with `uid`
   `f`, and not as `old`. After `published_revision` is set to null: `getByID` and `getSingle`
   reject, `dangerouslyGetAll()` is `[]`.
8. **Not there.** With one `thing`, id `A`, uid `a`. `NotFoundError` for `getByUID("thing", …)`
   with the empty text, `A`, `b`, `a'`, `a\`, `a` and a NUL, `' OR 1=1 --`, `%`, 5,000 letters;
   for `getSingle` of the empty text, `nope`, `Thing`, `__proto__`, `' OR 1=1 --` (and
   `getAllByType` of each is `[]`); for `getByUID("page","a")`, `getByID("a")`,
   `getByID("A", { lang: "es-mx" })`. `dangerouslyGetAll({ lang: "xx-yy" })` is `[]`.
9. **Languages.** One group: `E` (`en-us`, uid `same`), `S` (`es-mx`, `same`), `F` (`fr-fr`,
   null), `D` (`de-de`, unpublished); and `L`, `en-us`, alone. Route `/:lang?/:uid`.
   `getByUID("thing","same")` is `E` at `/same`, with alternates `S` (with its uid) then `F` (no
   `uid` key). With `lang` `es-mx` it is `S` at `/es-mx/same`, alternates `E`, `F`. `getByID("S")`
   is found. `L` has none. `dangerouslyGetAll()` is `E`, `L`; `lang: "*"` gives `E`, `F`, `L`,
   `S`; `getSingle` with `fr-fr` is `F`. With `locales` of `es-mx` alone,
   `getByUID("thing","same")` is `S`.
10. **`orderings`.** Four documents, dates in January and February 2026:

    | id  | first | last  | name             | size | on    | day        | body  |
    | --- | ----- | ----- | ---------------- | ---- | ----- | ---------- | ----- |
    | `d` | 3 Jan | 1 Feb | apple            | 10   | true  | 2026-05-01 | beta  |
    | `c` | 1 Jan | 2 Feb | Banana           | 9    | false | 2025-05-01 | alpha |
    | `b` | 1 Jan | 3 Feb | cherry           | 9    | true  | null       | `[]`  |
    | `a` | 2 Jan | 4 Feb | (`data` is `{}`) |      |       |            |       |

    Their uids are `u-a` to `u-d`. `document.` and `my.thing.` are left out below.

    | Ordering                                     | Result  |
    | -------------------------------------------- | ------- |
    | none; `[]`; `my.page.title`; first date      | b c a d |
    | first date desc                              | d a b c |
    | last date; `body` desc; `uid` desc           | d c b a |
    | last date desc; `size`                       | a b c d |
    | `name`; `name` asc; the text `my.thing.name` | a d c b |
    | `name` desc; the text `my.thing.name desc`   | b c d a |
    | `size` desc                                  | d b c a |
    | `on`; `size` then `name`                     | a c b d |
    | `day`; `body`                                | b a c d |
    | `size` then `name` desc                      | a b c d |

    `dangerouslyGetAll` with `name` gives a d c b too.

### `client.test.ts`: refusals

11. **Options.** Each a `QueryError` with the message of rules 13, 14, 21 and 24, from
    `getAllByType("thing", …)`:

    | Options                                                                                                                                                 | Message is about                    |
    | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
    | `null`; `7`                                                                                                                                             | the options must be an object       |
    | `{ filters: [] }`; `{ graphQuery: "x" }`; `{ limit: 1 }`; `{ ref: "x" }`                                                                                | the option by name                  |
    | `lang` `7`; `null`                                                                                                                                      | `lang`                              |
    | `fetchLinks` `7`; `[null]`                                                                                                                              | `fetchLinks must be a string.`      |
    | `fetchLinks` `title`, `page.nope`, `nope.title`, `page.title.text`, empty, `__proto__.x`, `page.__proto__`                                              | the name, not a type.field          |
    | `orderings` with `field` empty, `hello`, `document.id`, `my.thing`, `my.nope.name`, `my.thing.nope`, `my.thing.name.x`, `thing.name`, `[my.thing.name]` | the name, not a field               |
    | `orderings` `null`                                                                                                                                      | the empty name, not a field         |
    | `"[my.thing.name desc]"` (the direction read is `desc]`)                                                                                                | the direction of `[my.thing.name`   |
    | `direction` `"up"`; `"my.thing.name desc x"`                                                                                                            | the direction of `my.thing.name`    |
    | `my.thing.image`, `.rows`, `.link`; `my.page.slices`                                                                                                    | an Image, Group, Link, Slices field |

    The article is always "a": `is a Image field`. `orderings` on `getSingle`, `getByUID` and
    `getByID` is the option by name. `undefined`, `null`, `7` and `{}` as `type` (`getSingle`,
    `getAllByType`), `uid` and `id` are "must be a string".
    `{ fetchOptions: {}, signal: null, pageSize: 5, lang: undefined, filters: undefined }` is
    accepted.

12. **Making a client.** Each message of rule 9, whole.

    | Option                         | Refused                                                                                                                                                                                                                          | Accepted                                                                                                                     |
    | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
    | `publicOrigin`                 | empty, `www.example.com`, `http://www.example.com`, `https://www.example.com/`, `…/x`, `…?x`, `https://u:p@www.example.com`, `https://WWW.example.com`, `ftp://www.example.com`, `javascript:alert(1)`, `undefined`, `null`, `7` | `https://www.example.com`, `https://example.com:8443`, `http://localhost:5173`, `http://127.0.0.1:4173`, `http://[::1]:5173` |
    | `imageKey`                     | empty, 31 characters, `undefined`, `null`, `7`                                                                                                                                                                                   | 32 characters                                                                                                                |
    | `locales`                      | `[]`; an id empty or `*`; no name; one id twice                                                                                                                                                                                  |                                                                                                                              |
    | a second route's `type`        | absent, `nope`, `toString`                                                                                                                                                                                                       |                                                                                                                              |
    | its `path`                     | absent, empty, `x/:uid`, `/:nope`, `/p-:uid`, `/:uid.html`, `/a b`, `/:uid*`, `//x`, `https://x.com/:uid`, `/x?y`, `/x` and a newline                                                                                            | those of test 13                                                                                                             |
    | its `uid`; `lang`; `resolvers` | `7`; `7`; `{}`                                                                                                                                                                                                                   |                                                                                                                              |

### `client.test.ts`: addresses and links

13. **Routes.** `A` uid `contact`, `B` uid `é-1`, `C` no uid, all `en-us`; `S` uid `contact`,
    `es-mx`. All with `lang: "*"`. `%` stands for `%C3%A9-1`; `T` is the type `thing`; "uid" and
    "lang" are a route limited to `contact`, to `en-us`.

    | Routes, in order                                   | A                | B          | C    | S                |
    | -------------------------------------------------- | ---------------- | ---------- | ---- | ---------------- |
    | none; one for `page` only                          | null             | null       | null | null             |
    | `/:uid`                                            | `/contact`       | `/%`       | null | `/contact`       |
    | `/`                                                | `/`              | `/`        | `/`  | `/`              |
    | `/x/:uid/`                                         | `/x/contact/`    | `/x/%/`    | null | `/x/contact/`    |
    | `/h/:uid?`                                         | `/h/contact`     | `/h/%`     | `/h` | `/h/contact`     |
    | `/:uid?`                                           | `/contact`       | `/%`       | `/`  | `/contact`       |
    | `/:lang/:uid`                                      | `/en-us/contact` | `/en-us/%` | null | `/es-mx/contact` |
    | `/:lang?/:uid`                                     | `/contact`       | `/%`       | null | `/es-mx/contact` |
    | `/:lang?`                                          | `/`              | `/`        | `/`  | `/es-mx`         |
    | `/a/:uid`, `/b/:uid`                               | `/b/contact`     | `/b/%`     | null | `/b/contact`     |
    | `/s` uid, `/:uid`; and the two the other way round | `/s`             | `/%`       | null | `/s`             |
    | `/en/:uid` lang, `/g/:uid`                         | `/en/contact`    | `/en/%`    | null | `/g/contact`     |
    | `/u` uid, `/l/:uid` lang                           | `/l/contact`     | `/l/%`     | null | `/u`             |
    | `/ul` uid and lang, `/u` uid, `/l/:uid` lang       | `/ul`            | `/l/%`     | null | `/u`             |
    | `/`, `/:uid`                                       | `/contact`       | `/%`       | null | `/contact`       |

14. **The link resolver.** `A` (uid `a`, tag `t`) links to `B` (no uid), with a `text`, and to an
    absent `Z`. Route `/x/:uid?`. The resolver answers `/from-resolver` for `A` and null for `B`:
    `A`'s `url` is the first, the link's is `/x`. It was called with exactly two objects, for `A`
    and `B`, each strictly a `DocumentLink`; `B`'s has no `uid` key. With `undefined` for `B`:
    `/x`. With `""`: `""`. A resolver that throws a `RangeError`: the call rejects with that
    error.
15. **Links wherever they sit.** Targets `T` (uid `t`, tag `one`), `N` unpublished, `M` in
    `es-mx`; route `/:uid`. Strictly equal, in one document:

    | Stored                                                                                                      | Returned                          |
    | ----------------------------------------------------------------------------------------------------------- | --------------------------------- |
    | to `T`, with `key`, `text`, `variant`, `target`                                                             | filled, those four kept           |
    | to `T`, with stale `url`, `uid`, `slug`, `type`, `lang`, `tags`, `data`, `isBroken: true`                   | exactly the filled link           |
    | to `Z`, with stale `url`, `uid`, `slug`, `data`, both dates, `isBroken: false`, `key`                       | exactly the broken link and `key` |
    | to `N`                                                                                                      | exactly the broken link           |
    | to itself; to `M`                                                                                           | filled                            |
    | in a span's `data`; in an image block's `linkTo`; in an array in a group row; in an unknown field, two deep | filled                            |
    | `{ link_type: "Document" }`; the same with `id` `7`; an `Any` link with a text; a Web link with `id` `T`    | unchanged                         |

    `asLink` of the broken one is null, and of the first `/t`. With `routes: []` the document's
    `url` is null and the link has no `url` key.

16. **Fetched data.** `B` has `name` `B`, `size` 0, `on` false, an `image`
    `/cms/media/A1/a.jpg?rect=1,2,3,4`, a `link` to `C`, `body` `[]`, `day` null. `A` links to `B`
    in `link` and in a group row. Fetching all of those and `uid`, both links have the same
    `data`: everything but `day`, `uid` `b`, the image complete with
    `&sig=rtyL0No1KvoadDBPwI6c29`, the link to `C` filled and with no `data`. Adding a key to the
    first one's `image` does not change the second's.
17. **Addresses.** `A` is `/cms/media/A1/a.jpg`. Each is an image's `url`; the result has `ORIGIN`
    in front.

    | Stored                                                                                          | Returned after `ORIGIN`                                        |
    | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
    | `A`; `A?`                                                                                       | `A`                                                            |
    | `A?rect=1,2,3,4`; with `%2C`; with `&sig=forged`; with `&fp-y=0.4`                              | `A?rect=1,2,3,4&sig=rtyL0No1KvoadDBPwI6c29`                    |
    | `A?fp-x=0.4&fp-y=0.25`                                                                          | the same, `&sig=dEItfr_KkNrklTXzSfbivm`                        |
    | `A?fp-y=0.25&fp-x=0.4&rect=1,2,3,4`                                                             | `A?rect=1,2,3,4&fp-x=0.4&fp-y=0.25&sig=x8RTjcA3k624BbYvZ2pYkL` |
    | `A?fp-x=0&fp-y=1`                                                                               | the same, `&sig=UEj-BunCBOhIBxLhQcQIru`                        |
    | `A?sig=forged`; `A?w=100&auto=format`; `A?fp-x=0.4`                                             | `A`                                                            |
    | `A?fp-x=V&fp-y=0.4` with `V` `1.1`, `-0.1`, `.4`, `0.40001`                                     | `A`                                                            |
    | `A?rect=` with nothing, `1,2,3`, `1,2,0,4`, `1,2,3,0`, `1,2,3,4,5`, `1.5,2,3,4`, `100000,2,3,4` | `A`                                                            |
    | `/cms/media/a b/x.jpg?rect=1,2,3,4`; `/cms/media/`                                              | as stored                                                      |

    A Media link to `/cms/media/A1/a.pdf` gets `ORIGIN`. An image with a view `mobile` that has a
    `rect`, a view null and a view `{}`: both addresses complete, the other two as they were.
    Unchanged: a Text holding `A`; a Web link to `A`; an image at
    `https://images.prismic.io/x/a.jpg?rect=1,2,3,4`, at `//cms/media/A1/a.jpg`, and with `url`
    null. Another key gives another `sig`, and `http://localhost:5173` goes in front when it is
    the origin.

### `client.test.ts`: odd rows

18. **Never throws.** `data` of `{ wrap: V }` comes back strictly equal for `V`: an object parsed
    from JSON with a key `__proto__`, a key `constructor` and an array of null, `[]`, `[[1]]`,
    `""`, 0, false; `[]`; null; `"text"`; `7`; arrays 900 deep (the database refuses JSON past
    1,000 [M]). `data` of `[]` comes back as `[]`. A revision whose `data` (`{"name":"é"}`) and
    `tags` (`["t"]`) were bound as bytes reads like any other. Dates: null gives null; `yesterday`
    gives `yesterday`; `2025-01-09T01:58:59.999Z` and `2025-01-09T03:58:59+02:00` both give
    `2025-01-09T01:58:59+0000`.
19. **Its own answer.** Two `getByID` calls at once: changing the first's `data` and `tags`
    changes neither the second nor a third call.
20. **Many links.** One document with 33,000 links to absent pages and one to itself: 33,000
    broken, the last filled.

### `packages/sveltekit/src/index.test.ts`

K1. The runtime exports are exactly `NotFoundError`, `QueryError` and `createClient`, and
`createClient` and `NotFoundError` are the same objects as in `@reddoorla/cms-core`.

## Mutations to run before reporting

Apply each by hand, run the three test files, record red or green, restore. One that stays green
needs a new test, or a one-line reason why it changes nothing. The "Trial" column is what went red
on the trial [M].

| #   | Mutation                                                                           | Trial                  | Result                           |
| --- | ---------------------------------------------------------------------------------- | ---------------------- | -------------------------------- |
| C1  | Read each document's newest revision, not the published one                        | 7, 9, 15               | red, 4 failing                   |
| C2  | Drop `revisions.document_id = documents.id`                                        | 7                      | red, 1 failing                   |
| C3  | Look the uid up in the revision                                                    | 7                      | red, 1 failing                   |
| C4  | Drop the type from `getByUID`                                                      | 8                      | red, 1 failing                   |
| C5  | Put the uid into the SQL text with quotes round it                                 | 8                      | red, 1 failing                   |
| C6  | Ignore `lang`                                                                      | 8, 9                   | red, 2 failing                   |
| C7  | `getByID` in the main language only                                                | 9                      | red, 1 failing                   |
| C8  | Fix the main language as `en-us`                                                   | 9                      | red, 1 failing                   |
| C9  | Order by id alone                                                                  | 10                     | red, 6 failing                   |
| C10 | List unpublished documents as alternates                                           | 9                      | red, 1 failing                   |
| C11 | List the document among its own alternates                                         | 1, 9                   | red, 2 failing                   |
| C12 | List other groups' documents as alternates                                         | 1                      | red, 1 failing                   |
| C13 | Drop the `CAST` on `data`; then, apart, on `tags`                                  | 18; 18                 | red, 1 failing; red, 1 failing   |
| C14 | Return the stored dates as they are                                                | 1, 2, 14 to 16, 18     | red, 9 failing                   |
| C15 | Do not test whether a date can be read                                             | 18                     | red, 1 failing                   |
| C16 | Do not remove a link's stored `uid`, `url`, `slug`, `data`                         | 15                     | red, 1 failing                   |
| C17 | Leave a dead link as stored; then, apart, keep its dates                           | 15, 20; 15             | red, 2 failing; red, 1 failing   |
| C18 | Give a dead link `isBroken: false`                                                 | 15, 20                 | red, 2 failing                   |
| C19 | Write `url: null` on a link with no address                                        | 15, 16                 | red, 1 failing                   |
| C20 | Write `uid: null` for a target without one                                         | 14                     | red, 1 failing                   |
| C21 | Ask the routes before the resolver                                                 | 14                     | red, 2 failing                   |
| C22 | Ignore an empty text from the resolver                                             | 14                     | red, 1 failing                   |
| C23 | Do not walk below an image                                                         | 15, 17                 | red, 2 failing                   |
| C24 | Complete any `url` that starts with `/cms/media/`                                  | 17                     | red, 1 failing                   |
| C25 | Skip Media links                                                                   | 17                     | red, 1 failing                   |
| C26 | Do not complete fetched data                                                       | 4, 16                  | red, 2 failing                   |
| C27 | Pass `fetchLinks` on to links inside fetched data                                  | 16                     | red, 1 failing                   |
| C28 | Keep null and `{}` in fetched data; then, apart, an empty `data`                   | 4, 16; 4               | red, 4 failing; red, 1 failing   |
| C29 | Leave `uid` out of fetched data                                                    | 4, 16                  | red, 2 failing                   |
| C30 | Parse a target once and share it between links                                     | 16                     | red, 1 failing                   |
| C31 | Bind each id as its own parameter                                                  | 20                     | red, 1 failing                   |
| C32 | Look each link's target up on its own                                              | 6                      | red, 1 failing                   |
| C33 | Ignore `desc`; then, apart, use only the first ordering                            | 10; 10                 | red, 8 failing; red, 2 failing   |
| C34 | Put empty values last going up                                                     | 10                     | red, 14 failing                  |
| C35 | Compare numbers as text; then, apart, text with `<`                                | 10; 10                 | red, 5 failing; red, 6 failing   |
| C36 | Do not read the database in `getRepository`                                        | 5, 6                   | red, 2 failing                   |
| C37 | Do not compare the origin with what was given; then, apart, allow `http:` anywhere | 12; 12                 | red, 5 failing; red, 1 failing   |
| C38 | Accept a key of any length above 0                                                 | 12                     | red, 1 failing                   |
| C39 | Leave `rect` out of the message; then, apart, the id                               | 1 to 3, 16, 17, S1, S2 | red, 15 failing; red, 15 failing |
| C40 | Join the message with nothing                                                      | 1 to 3, 16, 17, S1, S3 | red, 14 failing                  |
| C41 | Use `base64`                                                                       | 17, S1                 | red, 3 failing                   |
| C42 | Drop the length check in `verifyImageSignature`                                    | S2                     | red, 1 failing                   |
| C43 | Keep the stored query when there is nothing to sign                                | 17                     | red, 15 failing                  |
| C44 | Do not add `sig`                                                                   | 1 to 3, 16, 17         | red, 14 failing                  |
| C45 | Keep one focal value without the other; then, apart, a `rect` of no width          | 17; 17                 | red, 1 failing; red, 1 failing   |
| C46 | Set `dimensions` to the size of the `rect`                                         | 1, 2, 16, 17           | red, 9 failing                   |
| C47 | Let the first of two equal routes win; then, apart, rank `uid` over `lang`         | 13; 13                 | red, 2 failing; red, 1 failing   |
| C48 | Do not encode the uid; then, apart, write `:lang?` for the main language           | 13; 9, 13              | red, 13 failing; red, 3 failing  |
| C49 | Ignore an option that is not supported                                             | 11                     | red, 5 failing                   |
| C50 | Look a field up without `Object.hasOwn`                                            | 11                     | red, 1 failing                   |

**What the trial showed [M].** 81 single mutations were run, these 50 rows among them, and all 81
end red. On the first pass two stayed green, C3 and C30; tests 7 and 16 were then widened to the
form above, and both went red. The trial passes 24 tests, five runs of five, and `pnpm verify`
passes on the whole workspace (812 passed, 6 skipped).

**Not run.** Hosted Turso; a real site built on the client; the importer's own output (tasks 04a
and 04b are not in the copy); a language other than the main one on Prismic's API; an accented uid
there; how Prismic orders capitals, or treats a link inside fetched data.

## What the later tasks get

- **`apps/demo` must change two things in a site's code.** `NotFoundError` is imported from
  `@reddoorla/cms-sveltekit`: both sites take it from `@prismicio/client` today, and with that
  import `instanceof` is false and a missing page answers 500 [I, from reading both]. And
  `enableAutoPreviews`, which expects Prismic's own client, goes. The rest of the helpers stay as
  they are. Test a missing page there.
- **The media endpoint** takes `id` from the path and reads `rect`, `fp-x`, `fp-y` and `sig` with
  `URLSearchParams`. It passes the decoded texts, `""` when absent, to `verifyImageSignature`
  **before** it snaps or parses anything, and needs no database. It must refuse to honour them
  when any of the four is there more than once, or it could check one value and use another. The
  file name, `width`, `dpr` and the rest are not signed. The redirect to the snapped address must
  keep all four.
- **`createCms`** reads `CMS_IMAGE_KEY` and passes it, with `publicOrigin`, `routes` or
  `linkResolver`, and `locales`.
- **The preview task** adds drafts and tagging. It needs the same envelope over another source of
  `data`, `uid` and `tags`, so keep the step that reads rows apart from the step that builds
  documents.
- **The publish task** must keep `documents.uid` equal to the published revision's, set the two
  dates as `toISOString()` writes them, and set `published_revision` to null to unpublish.

## Spec corrections owed

For the lead. Do not edit the spec in this task.

- **The fields a content relationship selects.** Spec section 3 and D14 say the client fills them
  in as it does links. It cannot yet: `loadSchema` drops a Link's `customtypes` setting, which
  names them. Three fields on two sites use this (note 04), CalTex none. It needs a change to the
  schema loader first. Until then `fetchLinks` does the same job.
- **Section 4, `NotFoundError`,** should say that a site changes its import.
- **Section 1, `createCms`,** needs `locales`, and `linkResolver` beside `routes`.
- **Section 3, "it also accepts bytes that are valid JSON"** holds only for some bytes: `["t"]` is
  accepted, and `["ü"]` is refused by `json_valid` (SQLite 3.45.1) [M]. The rule to bind strings
  stands.
- **The importer's brief** says the client signs addresses "with `rect`". It signs those with a
  focal point too, as section 9 says.

## Not built here

- Drafts, the preview route, releases, and hidden characters in prose.
- The media endpoint: snapping, resizing, caps, the redirect. Only the signature's two functions
  are here.
- `createCms`, the `handle` hook, `SliceZone`, the client entry, `/cms-live.json`.
- Fields selected by a content relationship (above).
- `getFirst`, `get`, `getByIDs`, `getByUIDs`, tags, `filters`, `graphQuery`, `limit`, pages of
  results. No site read here uses them. One that does fails loudly.
- Any cache. A build reads each page's documents again, which is cheap for a file and not measured
  for Turso.
- Any change to `packages/core/src/schema/` or `src/db/`, or to a file not listed.

## Done when

- `pnpm format && pnpm verify` passes in `reddoor-cms/`, on Node 24.
- No existing test had to change. If one fails, stop and say so.
- The three new test files pass five runs of five, with the network off.
- The mutation table in `docs/tasks/05-client.md` is filled in.
- The work is one commit on the task branch, not pushed, with the trailer lines given in your
  instructions.

If SQLite, Kysely or `@prismicio/client` cannot do something this file asks for, stop and say so
with the evidence instead of bending a test.

## Report (under 300 words)

A short table: test counts; mutations red out of run, naming each that stayed green and why; lines
of source; and every place you departed from this file with the reason. No narrative.

## Amended by fix 1

Round 1 of review changed what rules 5, 13, 17, 19, 21, 23 and 24 say. Where this file and
`05-client-fix-1.md` differ, the fix brief is right: a stored row whose `data` or `tags` is not
valid UTF-8 JSON rejects with `INVALID_STORED_JSON`; a link target's `data` is loaded only for a
type `fetchLinks` names; only an ISO date with a zone is rewritten; orderings compare the stored
dates; ill-formed text matches nothing; an unknown key in an ordering is refused; `lang` is
encoded in an address and an empty, `.` or `..` part gives no address; a repeated `fetchLinks`
name is read once; a signature that is not a string is false.
