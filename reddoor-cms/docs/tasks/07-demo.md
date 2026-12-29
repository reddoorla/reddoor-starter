# Task 07: `apps/demo`, and what the phase 0 deploy needs

Phase 0, items 7 and 8 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`;
spec sections 1, 4, 9 and 14; decisions D1a, D18, D25, D31 and D32). New app: `apps/demo`. New
code in `packages/sveltekit`: `createCms`, which phase 0 needs only a part of. Test-first.

The demo is a SvelteKit site that shows CalTex's five published pages. The pages are read through
the task 05 client from a seeded libSQL file, and the pictures come from the task 06 endpoint. They
are drawn by CalTex's own components, copied from its site's repository. No editor, no sign-in, no
drafts, no writes.

**It is two PRs.** 07a is `packages/sveltekit` (rules 1 to 10, tests K). 07b is `apps/demo` (the
rest). 07a goes first and stands alone. Your instructions say which one you are building; do only
that one. 07a is about 250 lines of source [I]. 07b is about 350 lines of your own [I], and about 1,130
copied from CalTex [M], beside its generated types file of 2,924. The tests are about 480 lines [I].

**You make no network call but `pnpm install`, and you deploy nothing.** Never read
`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` or `TURSO_FLEET_USAGE`: they are in this container's
environment and belong to something else. Use Node 24 for every command.

Before you start, check these. If one is missing, stop and say so.

- Task 05: `packages/sveltekit/src/index.ts` exports `createClient` and `NotFoundError`.
- Task 06: it also exports `createMediaHandler`.
- Task 04b (07b only): `packages/core/src/index.ts` exports `importDocuments` and
  `createAssetFetcher`.
- 07b only: `packages/sveltekit/src/index.ts` exports `createCms` (07a).
- 07b only: CalTex's code is at `/home/user/reddoorla/caltex-landing`, and `git -C` there
  `log --oneline -1` says `4184c72`. **Read and copy from it; never write in it.** It is a public
  repository of ours. If it is not there, stop: do not write the components from memory.

`docs/tasks/05-client.md`, `06-media-endpoint.md` and `04b-importer.md` are the authority for those
three. If you need a change in one, stop and say so.

Marks: **[M]** measured on 2026-12-24, on a trial of this app in a scratch copy of the workspace
(Node 24.24.0, SvelteKit 3.7.0, adapter-netlify 7.1.2, Vite 8.4.5, Svelte 5.63.0, `@prismicio/svelte`
3.3.0, Playwright 1.66.1), or read in the file named. Tasks 04b, 05 and 06 had not landed, so the
trial ran on short stand-ins with their public APIs. **[M2]** measured the same day on a second trial,
with CalTex's components copied as this file says, the landed client, and the unmerged code of tasks
04b and 06. It had no browser, no `createCms` and no Netlify. **[I]** inferred.

## What "a copy of CalTex" means here

The content and the models come from `fixtures/caltex/`. The components, the layout and the styles
come from the clone, `/home/user/reddoorla/caltex-landing`, called `$CALTEX` below.

| From                        | What [M]                                                                                                                                                                                                                    |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fixtures/caltex/`          | 5 documents: `home`, and `page` × 4 (`aed-programs`, `our-story`, `community`, `contact`); 2 custom types and 9 slice models; the addresses and sizes of 21 assets (9,324,636 bytes as Prismic holds them), not their bytes |
| `$CALTEX`, copied           | The six slices below, the layout, the logo, the menu, the footer, the "Request Info" panel, the styles, the generated types                                                                                                 |
| `$CALTEX`, **never copied** | Every picture (`static/*.png`, `*.ico`, `*.svg`, `src/lib/assets/`), the font (`static/fonts/PPMori-SemiBold.otf`), the values in `src/lib/constants/contact.ts`, and what "Left out" lists below                           |

| Page            | Slices, in order [M]              |
| --------------- | --------------------------------- |
| `/`             | `home_hero`                       |
| `/aed-programs` | `image_banner`, `icon_grid`       |
| `/our-story`    | `image_and_text` (default)        |
| `/community`    | `community_feature`               |
| `/contact`      | `image_and_text` (contactDetails) |

`rich_text` is the sixth. The `page` type offers it and no document uses it [M]. CalTex's other three,
`Hero`, `ContentWidth` and `ThreeStepPlan`, are placeholders with no design [M, their `index.svelte`],
and no document uses them. Do not copy them.

**Nothing of the client's that is not code goes into this repository, which is public:** no picture, no
seeded database, no font, no real contact detail. Rules 21 and 24 keep the first three out; "The
contact details" below, the last.

**Copy, then change only what the tables below name.** Do not tidy, restyle, rename, or fix what looks
wrong in a copied file: "CalTex's own faults" below lists the ones already seen. Do not make up a
design, a text or an alt text. Never write that the demo matches www.caltexmedical.com: say that it is
built from its components. Whether the two are alike is what the lead's browser check finds out.

`home` also holds `aed` and fields named `s1_…` to `s8_…`, 26 with the empty one [M]. Nothing of
CalTex's renders them [M, the note in its `+layout.server.js`]. Nothing of yours does either.

## 07a: what to build

### Files

| File                                                               | Change                                                                                   |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `packages/sveltekit/src/create-cms.ts`                             | New. `createCms`                                                                         |
| `packages/sveltekit/src/editor-host.ts`                            | New. `editorHostRedirect`, which imports nothing                                         |
| `packages/sveltekit/src/index.ts`                                  | Export `createCms`, `CmsOptions`, `Cms` and `editorHostRedirect`. Leave every other line |
| `packages/sveltekit/package.json`                                  | Dev dependency `"@sveltejs/kit": "^3.7.0"`, for types only, with the peers it needs      |
| `packages/sveltekit/src/create-cms.test.ts`, `editor-host.test.ts` | New. Tests K                                                                             |
| `packages/sveltekit/src/index.test.ts`                             | The list of exported names, if it checks one                                             |
| `pnpm-lock.yaml`                                                   | As `pnpm add` leaves it                                                                  |
| `docs/tasks/07-demo.md`                                            | This file, with the mutation table filled in                                             |

### The public API

```ts
// create-cms.ts
import type { Handle } from "@sveltejs/kit/hooks"; // not "@sveltejs/kit": kit 3 moved it [M]

export interface CmsOptions {
  db: Db;
  schema: Schema;
  originals: OriginalsStore;
  variants?: OriginalsStore;
  imageKey: string;
  publicOrigin: string;
  editorOrigin: string;
  routes?: readonly Route[];
  linkResolver?: LinkResolver;
  locales?: readonly Locale[];
  onError?: (error: unknown) => void;
}
export interface Cms {
  handle: Handle;
  createClient<TDocuments extends CmsDocument = CmsDocument>(): ContentClient<TDocuments>;
}
export function createCms(options: CmsOptions): Cms;

// editor-host.ts
export function editorHostRedirect(
  url: URL,
  editorOrigin: string,
  publicOrigin: string,
): string | undefined;
```

`exactOptionalPropertyTypes` is on: pass an optional option on only when it was given.

## The rules of 07a

1. `createCms` makes one media handler and one client when it is called, so a bad `imageKey` or
   `publicOrigin` throws there with tasks 05 and 06's own messages. Then it checks `editorOrigin`, by
   task 05's rule for an origin (its rule 9), else
   `editorOrigin must be an https origin with nothing after the host, such as https://example.netlify.app.`
   Then, if the two hosts are equal: `editorOrigin and publicOrigin must be on different hosts.`
   It reads no environment variable.
2. **The host is `event.url.host`, compared exactly** with the host of an origin. No header is read
   for it: not `Host`, not `X-Forwarded-Host`.
3. A path is **under** `/cms` when it is `/cms` or starts with `/cms/`. `/cmsx` is not. Compare the
   raw `event.url.pathname`; never decode it.
4. `handle` answers in this order:

   | Path                                     | Host             | Answer                                                  |
   | ---------------------------------------- | ---------------- | ------------------------------------------------------- |
   | under `/cms/media`                       | public or editor | the media handler's, given `event.request`, with rule 6 |
   | under `/cms/media`                       | any other        | rule 7                                                  |
   | exactly `/cms/api/v1/health`             | editor           | rule 5                                                  |
   | anything else under `/cms` or `/preview` | any              | rule 7                                                  |
   | everything else                          | any              | `resolve(event)`, returned as it is                     |

5. **Health.** `GET` or `HEAD` reads one row of `documents`. It worked, even with no row: 200,
   `{"database":true}`. It threw: 503, `{"database":false}`, and `onError` gets the error. Any other
   method: 405 with `Allow: GET, HEAD` and task 06's 405 body. No name, path, count or error text is
   in any answer. The scheduler and overdue releases (spec section 5) come with phase 4.
6. **The edge cache's key.** Each response of the media handler with status 200 or 302 gains
   `Netlify-Vary: query=rect|fp-x|fp-y|sig|width|height|w|h|q|dpr|fit|auto|fm,header=Accept`.
   Those are the names of task 06's rule 5. Any other status is returned as it came. Without this
   header Netlify puts the whole query in the key [M, `verification.md` claim 18] and could give a
   browser an AVIF it cannot read [I]. **That is for a plain
   query only**: none at all, or pairs of a lower-case name, one `=` and a value of letters, digits
   and `_`, `.`, `,`, `-` (a comma may be `%2C`, as Prismic's helpers write it), no name twice. A 200 or
   302 for any other query gets `Cache-Control: no-store` and no `Netlify-Vary`. The edge may read an
   encoded, repeated, empty or capital name, or an odd value, another way than our handler does. It
   would then keep `?%77idth=768`'s picture as the plain address's, or `?width=`'s redirect under the
   address it points to, which is a loop [I; rounds 1 to 3 of 07a's review]. No address our client or
   Prismic's helpers write for a picture of ours is refused [M]. Make a new `Response` around the same body stream: never read
   the body into memory.
7. **Nothing here:** 404, JSON `{ "error": { "code": "not_found", "message": "There is nothing at
this address." } }`.
8. Rules 5 and 7 send `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and
   `X-Robots-Tag: noindex`.
9. `handle` never rejects because of the CMS. What `resolve` throws is passed on. An `onError` that
   throws, or returns a promise that rejects, is ignored: task 06's handler does it with
   `Promise.resolve(returned).catch(…)` (round 1 of its review: a rejected one ended the process).
10. **`editorHostRedirect`** gives the address a request on the editor's host must be sent to, or
    `undefined` to let it through. Netlify serves a prerendered page before `handle` runs, so `handle`
    cannot do this; an edge function calls it (rule 23).
    - Another host than the editor's: `undefined`.
    - A path that is, or is under, `/cms`, `/preview`, `/_app` or `/.netlify`: `undefined`.
    - Any other: `publicOrigin` + the path + the query. So `/`, `/contact` and `/cms-live.json` all go
      to the public domain, and `//evil.example/x` stays on it.

## 07b: what to build

### Files

All under `apps/demo/` unless the path says otherwise.

| File                                                                                                                                                                        | Holds                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`                                                                                                                                                              | `@reddoorla/cms-demo`, private. Scripts `build`, `preview`, `check`, `seed`, `test:e2e`                                                                                                                                                                     |
| `vite.config.ts`                                                                                                                                                            | The `sveltekit()` plugin with its options, and rule 12                                                                                                                                                                                                      |
| `tsconfig.json`                                                                                                                                                             | Extends `$app/tsconfig`; `strict`, `noUncheckedIndexedAccess`, `allowImportingTsExtensions`, and, as CalTex's has for its two JavaScript components, `allowJs`, `checkJs`, `skipLibCheck`. Kit 3 gives no `include`: name `src`, `tests`, `scripts` and `*` |
| `netlify.toml`                                                                                                                                                              | Rule 22                                                                                                                                                                                                                                                     |
| `netlify/edge-functions/editor-host.ts`                                                                                                                                     | Rule 23                                                                                                                                                                                                                                                     |
| `playwright.config.ts`                                                                                                                                                      | Rule 25                                                                                                                                                                                                                                                     |
| `customtypes/{home,page}/index.json`                                                                                                                                        | Copied from `fixtures/caltex/`, byte for byte                                                                                                                                                                                                               |
| `src/lib/slices/<Name>/model.json`                                                                                                                                          | Copied the same way, for the six slices below                                                                                                                                                                                                               |
| `prismicio-types.d.ts`                                                                                                                                                      | Copied from `$CALTEX`, byte for byte. The types of the two documents and of `Content.*Slice`                                                                                                                                                                |
| `src/lib/slices/`, `src/lib/components/`, `src/lib/constants/`, `src/lib/stores/`, `src/routes/**/*.svelte`, `src/app.css`, `src/fonts.css`, `src/app.html`, `src/app.d.ts` | CalTex's, as "The copied files" says                                                                                                                                                                                                                        |
| `src/lib/images.ts`                                                                                                                                                         | `cappedWidths`, rule 26                                                                                                                                                                                                                                     |
| `src/lib/page.ts`                                                                                                                                                           | `loadPage` and `pageHead`, with no `$app` import, so that tests can call them                                                                                                                                                                               |
| `src/lib/server/cms.ts`                                                                                                                                                     | The one place that opens the database and calls `createCms`                                                                                                                                                                                                 |
| `src/env.ts`, `src/hooks.server.ts`                                                                                                                                         | Rules 13 and 15                                                                                                                                                                                                                                             |
| `src/routes/+layout.server.ts`, `src/routes/+page.server.ts`, `src/routes/[uid]/+page.server.ts`                                                                            | The loaders, rule 16                                                                                                                                                                                                                                        |
| `src/routes/sitemap.xml/+server.ts`                                                                                                                                         | Rule 19                                                                                                                                                                                                                                                     |
| `scripts/seed.ts`                                                                                                                                                           | Rule 20                                                                                                                                                                                                                                                     |
| `tests/unit/demo.test.ts`                                                                                                                                                   | Tests U                                                                                                                                                                                                                                                     |
| `tests/e2e/*.spec.ts`                                                                                                                                                       | Tests E                                                                                                                                                                                                                                                     |
| `.gitignore`                                                                                                                                                                | `content/` and `static/fonts/`, each with a comment that says why                                                                                                                                                                                           |
| `../../tsconfig.json`, `../../package.json`, `../../vitest.config.ts`, `../../.gitignore`, `../../.prettierrc`, `../../.prettierignore`                                     | Rule 24                                                                                                                                                                                                                                                     |
| `../../../.github/workflows/reddoor-cms.yml`                                                                                                                                | Rule 24                                                                                                                                                                                                                                                     |
| `../../docs/tasks/07-demo.md`                                                                                                                                               | This file, with the mutation table filled in                                                                                                                                                                                                                |

Dependencies: `@reddoorla/cms-core` and `@reddoorla/cms-sveltekit` (`workspace:*`),
`@prismicio/client` 7.24.0, `@prismicio/svelte` 3.3.0 and `@libsql/client` `^0.18.0`. Dev:
`@playwright/test`, `@sveltejs/adapter-netlify` ^7.1.2, `@sveltejs/kit` ^3.7.0,
`@sveltejs/vite-plugin-svelte`, `svelte`, `svelte-check`, `typescript`, `vite` ^8, `sharp` `^0.35.6`.

What CalTex's code adds, or already shares, with its own ranges and what its lockfile holds [M]:

| Package                  | CalTex's `package.json` | Its lockfile | Here                                                               |
| ------------------------ | ----------------------- | ------------ | ------------------------------------------------------------------ |
| `@lucide/svelte`         | `^1.17.0`               | 1.94.0       | `^1.17.0`, a dependency. The menu's and the panel's icons          |
| `tailwindcss`            | `^4.3.0`                | 4.3.5        | `^4.3.0`, dev                                                      |
| `@tailwindcss/vite`      | `^4.3.0`                | 4.3.5        | `^4.3.0`, dev                                                      |
| `@prismicio/client`      | `^7.23.0`               | 7.24.0       | 7.24.0, above                                                      |
| `@prismicio/svelte`      | `^3.2.0`                | 3.3.0        | 3.3.0, above                                                       |
| `@zerodevx/svelte-img`   | `^2.1.2`                | 2.1.2        | Not added. Only `vite.config.js` names it; no component imports it |
| `@reddoorla/maintenance` | `^0.109.0`              |              | Not added. The one thing the components take from it is rule 26    |

The workspace's `allowBuilds` needs no new line for them [M2]. No axe.

If your own source passes 450 lines, without the copied files, you are adding something this file does
not ask for.

## The rules of 07b

### The site

11. **SvelteKit 3's ways** [M]. It refuses to start beside a `svelte.config.js`; its options go to
    `sveltekit({ adapter: adapter() })` in `vite.config.ts`. It gives a site only the variables listed
    in `src/env.ts` (`defineEnvVars` from `@sveltejs/kit/env`), through `$app/env/private`. It has no
    `$lib` alias of its own, and CalTex's files import by it, so pass `alias: { $lib: "src/lib" }` in
    the same options, as CalTex's own config does [M]. The build then prints
    `config_option_deprecated_alias`; that is expected [M2]. In the files you write, use relative
    imports: the unit tests load some of them without Vite. `tailwindcss()` from `@tailwindcss/vite`
    goes after `sveltekit(…)` in `plugins`.
12. **`ssr: { external: ["@libsql/client", "sharp"] }`** in `vite.config.ts`, and `@libsql/client` as
    a dependency **of the demo itself**. Both hold native files. With `external` and without the
    dependency, the build stops with `ERR_MODULE_NOT_FOUND`, because pnpm does not lift a package's
    dependencies [M].
13. **`src/env.ts`** declares exactly four:

    | Name                |                                                                                                 |
    | ------------------- | ----------------------------------------------------------------------------------------------- |
    | `CMS_IMAGE_KEY`     | Required. Signs crops                                                                           |
    | `CMS_PUBLIC_ORIGIN` | Required. Goes in front of every picture's address, so it is baked into the pages at build time |
    | `CMS_EDITOR_ORIGIN` | Required                                                                                        |
    | `CMS_CONTENT_DIR`   | Optional. The seeded folder, for tests                                                          |
    | `CMS_SETUP_CODE`    | Optional. Opens setup once (task 10)                                                            |

    A required one is `{}` with a description. SvelteKit then stops the build with `env_invalid` and
    the name [M]. Commit no value, no default and no `.env` file.

14. **`src/lib/server/cms.ts`**:
    - The seeded folder is `CMS_CONTENT_DIR` (from the working directory) or else the first of
      `content` and `apps/demo/content` that holds `site.db`. The second is where Netlify's function
      finds it: its working directory is the bundle's root [M for the bundle; `/var/task` is I].
    - None: throw `No seeded site at <the places looked in>. Run pnpm seed.` **Check that the file is
      there before `openDb`**: libSQL makes an empty file when only the folder exists, and the build
      then says `no such table: documents` [M].
    - `openDb({ url: "file:…", readOnly: true })`, `directoryStore(<folder>/media)`, no `variants`.
    - The schema is `loadSchema` over `import.meta.glob` of the app's own `customtypes/*/index.json`
      and `src/lib/slices/*/model.json`, both `{ eager: true, import: "default" }`.
    - `routes` is `home` to `/` and `page` to `/:uid`. `onError` calls `console.error`.
15. **`hooks.server.ts`** calls `cms.handle` and puts `X-Robots-Tag: noindex` on what it answers: Netlify's
    `[[headers]]` reach static files only, and a picture has no meta tag (round 1 of #286).
16. **Loading.** `+layout.server.ts` has `prerender = "auto"`, as both of our sites do. The five pages
    are then prerendered (`entries()` is `getAllByType("page")`), and an address nobody made reaches
    the loader. The client is typed with CalTex's `AllDocumentTypes`; with it the copied files pass
    `svelte-check` with no error [M2]. The loaders return the shape CalTex's `.svelte` files read:
    - the layout: `page: { data: { logo, logo_mark, background_image, navigation } }` of `home`, and
      the head of rule 18;
    - `/`: `page: { data: { slices } }`; `/[uid]`: `page: { data: { title, slices } }` and its head.

    **Never return a whole `home` document from a loader**: SvelteKit writes loader data into every
    page, and that would publish the unused `s1_…` to `s8_…` fields in each. CalTex's `[uid]` loader
    returns the whole `page` document; yours does not.

17. **A missing page.** `loadPage(client, uid)` turns the `NotFoundError` of
    **`@reddoorla/cms-sveltekit`** into `error(404, "Page not found")` and rethrows everything else.
    With the class from `@prismicio/client`, which CalTex's loader imports, the answer is a 500 [M].
    CalTex's test for a backslash in the address is not copied: it is there for Prismic's query
    language, and `/foo%5C` is a 404 here without it [M2]. CalTex has no `+error.svelte`, so there is
    none here: SvelteKit's own page shows the status and the message inside the layout, whose logo
    links to `/` [M2].
18. **The head**, by `pageHead`, as CalTex's loaders work it out [M]:
    - `title` is the text of `title` followed by ` | Caltex Medical`; home's is `Caltex Medical`.
    - `meta_title`, `meta_description` and `meta_image` are the page's own, else home's. `meta_image`
      is the field's `url`, which the client has already completed and signed. It is the one cropped
      picture CalTex has, and `og:image` is the only place it is used.
    - `<meta name="robots" content="noindex">` on every page: this is a client's text on a second
      address. CalTex's `canonical` and `og:url`, which name www.caltexmedical.com, are left out.
    - `<html lang="en">`.
19. **`/sitemap.xml`**, prerendered: one `<loc>` for each document of `dangerouslyGetAll()`,
    `CMS_PUBLIC_ORIGIN` + `url`, with `<lastmod>` the first ten characters of
    `last_publication_date`. It is here because CalTex's own does this and nothing else calls that
    method. `export const prerender = true` in the route is enough: SvelteKit finds it though no page
    links to it [M].

### The copied files

Left is under `$CALTEX`, right under `apps/demo/`. The paths are the same but where one is given. "As
it is" means byte for byte: they already pass our Prettier settings [M2].

**If a file you copy, other than `contact.ts`, holds a person's name, or a street address, phone number
or email of the client's, stop and report the file and the line.** The company's name, `Caltex Medical`,
is not one of these.

| Source                                                                                                             | What changes                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/slices/{HomeHero,ImageBanner,IconGrid,ImageAndText,CommunityFeature}/index.svelte`                        | One line: `cappedWidths` comes from `$lib/images`, not `@reddoorla/maintenance/images`. Everything else stays: the classes, `sizes`, the ids, `data-slice-…`, `import type { Content } from "@prismicio/client"`                                                                         |
| `src/lib/slices/ImageAndText/StoryParagraph.svelte`, `src/lib/slices/RichText/{index,Label}.svelte`                | As it is                                                                                                                                                                                                                                                                                 |
| `src/lib/slices/index.ts`                                                                                          | Without `ContentWidth`, `Hero` and `ThreeStepPlan`, and without the "Code generated" line                                                                                                                                                                                                |
| `src/lib/components/SiteLogo.svelte`                                                                               | The same one line                                                                                                                                                                                                                                                                        |
| `src/lib/components/ScreenWidth/ScreenWidthImage.svelte`                                                           | The same one line. And `background_placeholder.svg`, a picture, goes: remove its import, the props `src`, `altText` and `placeholderSide`, and the `<img>` branch; `{#if !field} … {:else}` becomes `{#if field}`. No caller passes those props or a `null` field [M]                    |
| `src/lib/components/{RequestInfoModal,Animation/AnimateIn,Buttons/DefaultButton,ContentWidth/ContentWidth}.svelte` | As it is                                                                                                                                                                                                                                                                                 |
| `src/lib/constants/contact.ts`                                                                                     | **Every value is a placeholder**, as "The contact details" says. The exported names, the keys, the types and any code stay                                                                                                                                                               |
| `src/lib/stores/requestModal.svelte.ts`                                                                            | As it is                                                                                                                                                                                                                                                                                 |
| `src/routes/+layout.svelte`                                                                                        | Remove `PrismicPreview`, `repositoryName` and `SITE_URL` (the imports and the last block), `isContentRoute`, `canonical`, and the `canonical` and `og:url` tags. `noindex` loses its `{#if}`. The nav, the logo, the background, the menu, the footer, the panel and the other tags stay |
| `src/routes/[[preview=preview]]/+page.svelte` to `src/routes/+page.svelte`                                         | As it is                                                                                                                                                                                                                                                                                 |
| `src/routes/[[preview=preview]]/[uid]/+page.svelte` to `src/routes/[uid]/+page.svelte`                             | As it is, its `<style>` too                                                                                                                                                                                                                                                              |
| `src/app.css`, `src/fonts.css`, `src/app.d.ts`, `prismicio-types.d.ts`                                             | As it is                                                                                                                                                                                                                                                                                 |
| `src/app.html`                                                                                                     | Remove the two Google tag scripts, `google-site-verification`, the manifest, `apple-mobile-web-app-title` and the four icon links. Add `<link rel="icon" href="data:," />`, so that no browser asks for `/favicon.ico`                                                                   |
| `src/routes/+layout.server.js` and the two `+page.server.js`                                                       | Not copied: rules 16 to 18 are what they do, on our client                                                                                                                                                                                                                               |
| `src/routes/sitemap.xml/+server.js`                                                                                | Not copied: rule 19                                                                                                                                                                                                                                                                      |

**Left out, and why.** `src/lib/prismicio.js`, `PrismicPreview.svelte`, `src/params.ts`, the
`[[preview=preview]]` segment, `/api/preview` and `/slice-simulator`: they talk to Prismic.
`src/hooks.server.ts` and `src/lib/security/cms-framing.ts`: they serve the simulator. `/health`: ours
is under `/cms`. `/dev/*`, `prismic.config.json`, `scripts/prismic-barrel.ts`: tooling.
`static/robots.txt` names the live sitemap. `src/lib/site.js`: rule 18. `netlify.toml`'s redirects from
`/leasing` and `/purchases`: old addresses of the live site, which nothing here links to [M]. The
analytics: a visit to the demo is not a visit to CalTex.

26. **`src/lib/images.ts`**: `cappedWidths(field, widths = [640, 828, 1200, 2048, 3840])`, the same
    call as the maintenance package's, with every width on task 06's ladder (its rule 8; copy the
    fifteen numbers). First take each width up to the first step that holds it. If the picture's own
    width is unknown, or not under the largest of them, give them all. Otherwise give the ones under
    the picture's own width, then the first step that holds that width.

    Why not the package's own function: it ends the list with the picture's own width, and the icons
    ask for 256 and 384. None of those is a step, but where a picture is as wide as one, so 19 of the
    21 pictures would have a candidate that costs a redirect [M]. With this one none has [M2]. The
    last candidate can then say a little more than it holds: `2752` becomes `3840w`, and the endpoint
    sends the 2,752 pixels there are. `PrismicImage` also writes the picture's `width` and `height`,
    so the layout does not follow the number in the `srcset` [M, its source].

**What the image code does with our addresses** [M]. `PrismicImage` and `asImageWidthSrcSet` take
`field.url` and add only `width=`; no component passes `imgixParams`. `src` is the stored address, so
the original. SVGs go the same way and get a `srcset` too; the endpoint sends the file as it is at
every step. All 50 addresses in the five pages answered 200 with an `image/` type and no redirect [M2].

**"Request Info".** The button is in the header, and on `/our-story`. It opens a panel that holds a
name, a `mailto:` link and a `tel:` link. **There is no form in it, or anywhere on CalTex's site**
[M, `RequestInfoModal.svelte` and the note in `src/routes/health/+server.ts`], so nothing can be
submitted and there is nothing to switch off. Copy it as it is, and add no form. The links take their
address and number from `contact.ts`, as the footer and `/contact` do.

**The contact details.** The `contact.ts` you commit holds no real detail of the client's: no name, street
address, phone number or email. Keep every exported name and key, with its type and the shape of its
value (`CONTACT.phoneTel` stays the dialled form of the number that is shown), and put an obvious
placeholder in each: a made-up name and street, an address at `example.com`, a number from 555-0100 to
555-0199. A comment at its top says that they are placeholders, that the real file is never committed,
and that the lead puts it in place before a deploy. The tests import `contact.ts`, so they pass with
either file. No test, comment or report holds a real detail.

**The font.** `fonts.css` names `/fonts/PPMori-SemiBold.otf`, which is licensed and is not in this
repository. The build says it `didn't resolve at build time`; that is expected [M2]. Only `h2` uses it,
and the only `h2` is in the "Request Info" panel [M], so a page at rest neither shows it nor asks for
it. Without the file that heading is in the browser's default font, because the rule names no other.
Do not add one. The `h1`s name `Impact`, which CalTex does not ship either: they depend on the
machine, on the live site as here [M]. No test may depend on a font.

**CalTex's own faults, which the demo repeats.** Do not fix them, and do not write a test that needs
them fixed. Home has no `<h1>`: its title is a picture, and its one heading is an `<h3>`. The open menu
is four more `<h1>`s. `icon_grid` draws an empty `<h5>` when `closing_text` is empty, as it is.
`bg-opacity-80` makes no rule in Tailwind 4 [M2], so the panel's backdrop is solid black [I]. Two buttons in
the panel are both named `close`. `image_banner`'s and `community_feature`'s title pictures have no alt
text.

### The seeded site

20. **`scripts/seed.ts <folder> made|prismic`** runs with plain `node` (Node 24 reads the TypeScript,
    the workspace packages included [M]). It makes `<folder>/site.db`, runs `migrate` with
    `migrations`, and calls `importDocuments` with the repository `caltex-landing`, the documents of
    `fixtures/caltex/content/documents.json`, and `directoryStore(<folder>/media)`. Then it closes the
    database and prints the two counts.
    - **`made`** makes the pictures, as task 04b's tests do: a flat colour from a hash of the address,
      in the size `assets.json` gives, and 1200 by 728 for `Z4W9e5bqstJ99Z7B`; for an `.svg`, a
      `<rect>` of that colour with its id in a comment. It never touches the network. It empties the
      folder first, so it refuses, before doing anything, a folder whose own name does not begin with
      `.content-`.
    - **`prismic`** uses `createAssetFetcher`. It refuses a folder that already holds `site.db`. **You
      never run this one.** The lead does.
    - Any other word, or none: print the usage and exit 1.
21. **`apps/demo/content/` is made by the lead and never committed**: `site.db` (about 250 KB [M]) and 21
    files under `media/originals/`. `apps/demo/.gitignore` names `content/` and `static/fonts/`.
    `pnpm build` without `CMS_CONTENT_DIR` therefore fails with rule 14's message in your checkout and
    in CI. That is right. The file's journal mode is `delete` [M], so there is no `-wal` file beside
    it and it can be read where nothing can be written.

### Netlify

22. **`netlify.toml`** (its comments say why):

    ```toml
    [build]
      command = "pnpm --filter @reddoorla/cms-demo build"
      publish = "apps/demo/build"
    [build.environment]
      NODE_VERSION = "24"
    [functions]
      included_files = ["apps/demo/content/**"]
    [[headers]]
      for = "/*"
      [headers.values]
        X-Robots-Tag = "noindex"
        X-Content-Type-Options = "nosniff"
        Referrer-Policy = "strict-origin-when-cross-origin"
        X-Frame-Options = "SAMEORIGIN"
    ```

    There is no `base`: the build runs in a copy of `reddoor-cms/` that is its own git root, and paths
    count from it. With `base = "."` Netlify's build leaves the edge function out without an error
    [M]. `included_files` is not optional: without it the function has no content at all [M]. It takes
    the files from the disk of the checkout that builds, which is the lead's: **Netlify never builds
    this site from git**, where there is no content. Say so in a comment. No variable of rule 13 is in
    this file: Netlify does not give `[build.environment]` to a function at run time [I].

23. **`netlify/edge-functions/editor-host.ts`** imports `editorHostRedirect` from
    `../../../../packages/sveltekit/src/editor-host.ts`, by path and with its extension, because it
    runs on Deno. It reads the two origins with `Netlify.env.get` and gives a 302 with
    `Cache-Control: no-store`, or `undefined`. `config` is `{ path: "/*" }`, with no `onError`: if it
    fails, the request fails, and no public page appears on the editor's host.

### The workspace

24. - `tsconfig.json` does not list the app. `check` becomes `tsc -b && pnpm --filter
@reddoorla/cms-demo check`, and the app's own is `svelte-kit sync && svelte-check --tsconfig
./tsconfig.json`.
    - `vitest.config.ts` gains `apps/*/tests/unit/**/*.test.ts`. A new root script `test:e2e` runs the
      demo's. `verify` does not run it.
    - The root `.gitignore` gains `.content-*`. `content/` and `static/fonts/` are in
      `apps/demo/.gitignore`. `.prettierignore` gains `apps/demo/content`, `.content-*`,
      `apps/demo/customtypes`, `apps/demo/src/lib/slices/*/model.json` and
      `apps/demo/prismicio-types.d.ts`, which is copied with its tabs.
    - `prettier-plugin-svelte` is added at the root and in `.prettierrc`. Without it Prettier skips
      `.svelte` files in silence.
    - The workflow gains, after `pnpm verify`: `pnpm --filter @reddoorla/cms-demo exec playwright
install --with-deps chromium`, then `pnpm test:e2e`. Leave its other lines, its pinned versions
      included.
25. **`playwright.config.ts`.** Three projects, `1280`, `900` and `390` wide and 900 high, Chromium,
    no retries, `forbidOnly` in CI. `webServer` seeds, builds and serves:
    `node scripts/seed.ts .content-e2e made && vite build && vite preview --host 0.0.0.0 --port 4173
--strictPort`, with `reuseExistingServer: false`. The public origin is `http://localhost:4173` and
    the editor's `http://127.0.0.1:4173`: two hosts on one server, with no change to `/etc/hosts` [M].
    The key is `test-image-key-0123456789abcdefghij`. With `DEMO_CONTENT=content` set it leaves out the
    seeding and uses that folder, so the lead runs the same tests on the real pictures.

## Settled; do not re-rate

Reviewers: these are choices already made. A finding that reopens one is a `decision`, not a
defect. A defect in how one is carried out is still a defect.

**From the plan, the spec and the earlier tasks:** the demo is `apps/demo` in this workspace; it
reads a seeded file, opened read-only, with no `variants` store; pages are prerendered; `/cms`
answers on the editor's host alone and `/cms/media` on both; forwarded-host headers are ignored; the browser widths are 1280, 900 and 390.

**Ruled by the lead on 12-24.** CalTex's own components are copied (row 1; row 13 says what is not).
Nothing of the client's that is not code is committed: no picture, no seeded database, no licensed font
(rows 5 to 7), no real contact detail (row 16).

**Settled by the brief writer, and taken by the lead as written:** the other rows. The ruling on the
client's files rewrote rows 5, 6 and 7.

| #   | Decided                                                                                                               | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | The six slices, the layout and the styles are CalTex's own files, copied, with only the changes in "The copied files" | The demo is to be compared with the live site, and phase 2 is to edit CalTex's real slices. The code is in a public repository of ours                                                                                                                                                                                                                                                                                                                             |
| 2   | Two PRs: `createCms` and the host rule (07a), then the app (07b)                                                      | Together they pass 1,000 lines with their tests. 07a needs no browser and holds the security rules                                                                                                                                                                                                                                                                                                                                                                 |
| 3   | `createCms` starts here, in `packages/sveltekit`, taking an open `db` and a store                                     | Spec section 1 puts the hook in the package. Rules a site copies by hand would drift. Spec section 1's options are kept but for `customTypes` and `slices`, which arrive as one `schema`                                                                                                                                                                                                                                                                           |
| 4   | An edge function, not redirect rules, keeps public pages off the editor's host                                        | The plan tries redirect rules first. Netlify's cannot leave out a path but by another rule before them, and they can only be tried on a deploy. This is one pure function with unit tests, and Netlify's own build bundles it [M]. It costs one edge call a request                                                                                                                                                                                                |
| 5   | The seeded file is made once, by the lead, and kept out of git; it is not made at each build                          | A build that fetches from Prismic can fail for Prismic's reasons, and would keep the demo tied to it. The importer's ids of revisions and its times also change at each run. The starter is public, and git keeps a client's photographs for good                                                                                                                                                                                                                  |
| 6   | The lead makes the real one; tests make their own with flat pictures                                                  | The implementer has no network. CI then needs none either, and never depends on the client's photographs or on the font                                                                                                                                                                                                                                                                                                                                            |
| 7   | In phase 0 the originals are files inside the function's bundle, taken from the lead's checkout                       | Netlify Blobs cannot be written by a build (`verification.md` claim 8) and has no adapter yet. **The cost:** only a checkout that holds `content/` can deploy, so the lead keeps that folder until the Blobs store replaces it; a new picture needs a new seeding and a deploy; no resized picture is ever stored, so each one is made again after every deploy and in each part of the edge cache; the zip is 14.8 MB [M] plus the real pictures, about 24 MB [I] |
| 8   | Models are copied into the app, not read from `fixtures/`                                                             | They are the site's own code in the spec, and phases 1 and 2 will change them                                                                                                                                                                                                                                                                                                                                                                                      |
| 9   | Prismic's `SliceZone`, `PrismicImage` and `PrismicRichText` are used as they are                                      | Whether they accept our documents is one of phase 0's risks. Our own `SliceZone` comes with the editor                                                                                                                                                                                                                                                                                                                                                             |
| 10  | `prerender = "auto"`                                                                                                  | Both sites have it. With `true`, SvelteKit answers a missing page itself and `NotFoundError` is never tried                                                                                                                                                                                                                                                                                                                                                        |
| 11  | The whole demo is `noindex`, by header and by tag                                                                     | It is a client's text on a second public address                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 12  | `Netlify-Vary` is set in `createCms`, not in the media handler                                                        | Task 06 knows nothing of Netlify, and says the key must be set before the address is public                                                                                                                                                                                                                                                                                                                                                                        |
| 13  | Of CalTex's code, only what talks to Prismic, measures visits, serves tooling or is a picture or a font is left out   | Each would call another service, count a visit to the demo as one to CalTex, or put the client's files in a public repository                                                                                                                                                                                                                                                                                                                                      |
| 14  | Health says only whether the database answers                                                                         | The scheduler and releases do not exist                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 15  | No axe run                                                                                                            | The plan has no accessibility line for phase 0, and the components are copied, faults included. The headings and the link names are tested                                                                                                                                                                                                                                                                                                                         |
| 16  | The committed `contact.ts` holds placeholders; the real one is only in the lead's deploy checkout                     | The starter is public. The components and the tests read the file by its keys, so either one works                                                                                                                                                                                                                                                                                                                                                                 |

## Tests that are the gate

ESLint refuses `any`, in tests too. Assert whole values, never a bare `toThrow()`.

### Tests K: `packages/sveltekit` (07a)

A migrated `file:` database in a `mkdtemp` folder, one `documents` row, and one asset
`a_-1`, `x.png`, made with sharp at 1000 by 500 and put in a `directoryStore`. `PUBLIC` is
`https://www.example.com`, `EDITOR` is `https://demo.example.app`, `KEY` as in task 05. `ask(address,
init?)` calls `handle` with `{ event: { url, request }, resolve }`, where `resolve` counts its calls
and answers 200 `page`.

1. **The matrix.** Status, and how often `resolve` ran:

   | Path                                                                                            | `PUBLIC` | `EDITOR` | `https://deploy-preview-1--demo.example.app` |
   | ----------------------------------------------------------------------------------------------- | -------- | -------- | -------------------------------------------- |
   | `/cms/media/a_-1/x.png`                                                                         | 200, 0   | 200, 0   | 404, 0                                       |
   | `/cms/api/v1/health`                                                                            | 404, 0   | 200, 0   | 404, 0                                       |
   | `/cms`, `/cms/`, `/cms/api/v1/health/`, `/cms/api/v1/documents`, `/preview`, `/preview/contact` | 404, 0   | 404, 0   | 404, 0                                       |
   | `/`, `/contact`, `/cmsx`, `/previews`, `/%63ms`                                                 | 200, 1   | 200, 1   | 200, 1                                       |

   And `EDITOR` with port `:8443` is a third host: 404 for health.

2. **Forged headers.** Health on `PUBLIC` with `Host`, `X-Forwarded-Host` and `Forwarded` all naming
   the editor's host: 404.
3. **Health.** Body exactly `{"database":true}` and the headers of rule 8. `HEAD`: 200, no body.
   `POST`: 405, `Allow` `GET, HEAD`. With no document at all: still 200. After `db.close()`: 503, body
   exactly `{"database":false}`, `onError` once; and again with an `onError` that throws, and one that returns a rejecting promise,
   with no `unhandledRejection` left (`handler.test.ts` in `packages/core` has the same row).
4. **A 404's body** is exactly rule 7's, with rule 8's headers.
5. **The media answers.** `?width=640`, `Accept: image/webp`: 200, `image/webp`, `Vary: Accept`, and
   `Netlify-Vary` exactly rule 6's text. `?w=700`: 302 to `/cms/media/a_-1/x.png?width=768`, with it
   too. An unknown id: 404 without it, `no-store`. Each keeps every header task 06 set, and its bytes,
   which are not read into memory. `?%77idth=768`, `?width=768&width=768`,
   `?width=`, `?width=768;h=3`, `?Width=768` and their like: `no-store` and no `Netlify-Vary`; those rows are the media handler's
   own answers but for that, on both hosts, `GET` and `HEAD`. An encoded comma and
   a signed crop count as plain: `Netlify-Vary`, and task 06's `Cache-Control`.
6. **The client.** `createClient().getSingle(…)` gives the row, and a picture's address begins with
   `PUBLIC`.
7. **Refusals**, whole messages: an `editorOrigin` of `""`, `http://demo.example.app`,
   `https://demo.example.app/` and `https://demo.example.app/x`; one equal to `publicOrigin`; a short
   `imageKey` and a bad `publicOrigin`, with the earlier tasks' own messages.
8. A `resolve` that throws: the same error comes out.
9. **`editorHostRedirect`**, on the editor's host: `/` gives `PUBLIC/`; `/contact?a=1&b=2` keeps its
   query; `/cms-live.json`, `/cmsx`, `/_appx`, `/favicon.png`, `/%63ms` and `/health` go to `PUBLIC`;
   `//evil.example/x` gives an address whose host is `www.example.com`. `/cms`, `/cms/media/a/b.png`,
   `/preview/x`, `/_app/immutable/a.js` and `/.netlify/x` give `undefined`. On `PUBLIC` and on the
   deploy preview's host all of these give `undefined`.

`create-cms-extra.test.ts` holds the rows round 1's tests reviewer wrote: whole answers against the media
handler's own, rule 8 on every answer, each option reaching its part, `resolve`'s event and Response
unchanged, and the edges of rule 10.

### Tests U: `tests/unit/demo.test.ts` (07b)

Seeded once, into a `.content-…` folder inside a `mkdtemp` folder, by running the script as a process.

1. **The seeding.** Exit 0; 5 documents and 21 assets; no `site.db-wal`; and the 21 `store_key`s are 21
   files. A second `made` run also exits 0. `made` into a folder named `content` exits 1 and leaves a
   file that was in it. `prismic` where `site.db` is already there exits 1 and changes no byte. No
   second word: exit 1.
2. **The models.** The app's two types and six slices load; the five documents of the fixtures
   validate against them with no error.
3. **`loadPage`** against the seeded database: `our-story` gives the title and one slice. `nope`
   rejects with status 404 and `Page not found`. A client whose `getByUID` rejects with
   `new Error("down")` rejects with that same error.
4. **`pageHead`.** Titles: `Caltex Medical` for home, `Grants & Community | Caltex Medical` for
   community, and the same when `meta_title` is there. `meta_title`, `meta_description` and
   `meta_image` are each the page's own when filled, else home's.
5. **`src/env.ts`** declares exactly the four names of rule 13. No file under `apps/demo` but this
   test and this brief's own copy holds the text `TURSO`.
6. **`cappedWidths`**, whole lists. With the default widths: 5760 wide gives all five; 2752 gives
   `640, 828, 1200, 2048, 3840`; 2400 gives `640, 828, 1200, 2048, 2560`; 739 gives `640, 768`; 640 and
   494 give `640`. With `128, 256, 384`: 110 gives `128`; 640 gives `128, 320, 480`. With
   `160, 320, 480`: 385 gives all three; 132 gives `160`. An empty field gives the list.
7. **What must stay out of git.** `git check-ignore` names each of `apps/demo/content/site.db`,
   `apps/demo/content/media/originals/x` and `apps/demo/static/fonts/PPMori-SemiBold.otf`. `git
ls-files apps/demo` holds no name that ends in `.db`, `.jpg`, `.jpeg`, `.png`, `.svg`, `.ico`,
   `.webp`, `.avif`, `.otf`, `.ttf`, `.woff` or `.woff2`. None of the files need exist.
8. **No Prismic and no analytics left.** No file under `apps/demo/src` holds `@reddoorla/maintenance`,
   `@prismicio/svelte/kit`, `googletagmanager`, `PrismicPreview` or `<form`.

### Tests E: `tests/e2e/` (07b)

Against the production build. Each runs at 1280, 900 and 390. **Assert what a visitor meets, never a
class name, a pixel size or a colour.**

The table is the content of the fixtures in CalTex's components. "Pictures" counts every `<img>` in the
page, shown or not: the background, the logo in the header and the logo in the footer are three on each
page, and home has its AED twice, one for narrow screens and one for wide [M2 for the headings and the
counts, read from the built pages].

| Page            | Headings, with their level                                                                                             | Pictures | Text that must show                                                              |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------- |
| `/`             | 3, the `subtitle`. No `<h1>`                                                                                           | 6        | the `subtitle`                                                                   |
| `/aed-programs` | 1 `AED Programs`; 3, the five labels                                                                                   | 10       | the five labels                                                                  |
| `/our-story`    | 1 `Our Story`                                                                                                          | 4        | both paragraphs, and a second `Request Info` button                              |
| `/community`    | 1 `Grants & Community`; 3, `10% of our profits go towards the purchase of AEDs for our Boerne/Hill Country Community.` | 5        | both filled paragraphs                                                           |
| `/contact`      | 1 `Contact Us`; 3 `Currently Serving the Texas Hill Country and San Antonio Area.`                                     | 4        | the paragraph that begins `Need service outside`; `CONTACT`'s address and number |

Take the long texts from `documents.json` in the test, and the address and number from `contact.ts`,
not from the page and never written out in the test. White space in a label counts as one space.

1. **Each page holds its row.** Status 200, the headings that have text, in order with level and name,
   the text visible inside the page's content, the count of pictures, the title of rule 18.
2. **Every picture loads.** Scroll to each `<img>` with the element's own `scrollIntoView()`, because
   Playwright's waits for an element that a width hides, and wait until it is `complete` with a
   `naturalWidth` above 0. Then ask, with no redirect followed, for its `src` and for **every**
   candidate in the `srcset` of each `<img>` and `<source>`: each is 200 with an `image/` type. Ask for
   each address once a project, not once a page: the 19-megapixel background is on all five, and no
   resized picture is kept.
3. **Every asset answers, not only those on a page.** For each of the 21 rows of `assets` in the seeded
   file: the original is 200 with the row's `mime` and `size`; and, for those that are not SVG,
   `?width=640` with `Accept: image/webp` is a WebP that sharp reads as `min(640, width)` wide. (Six
   files are on no page's `<img>` [M2]. Without this test one of them missing stays green.)
4. **The links.** The button named `toggle nav` opens the menu, which then holds exactly `AED Programs`
   to `/aed-programs`, `Our Story` to `/our-story`, `Grants & Community` to `/community` and `Contact
Us` to `/contact`, in that order, all visible. Clicking each closes the menu and leads to a page
   with that `<h1>`. Both links named `Caltex Medical`, in the header and in the footer, lead to `/`.
5. **The crop.** `og:image` on all five pages is
   `http://localhost:4173/cms/media/Z4W9e5bqstJ99Z7B/caltexmed.jpeg?rect=0,49,1200,630&sig=cwkoqmBnOfkGyTlK5E6trc`
   [M]. Fetched, it is 1200 by 630. With `rect=0,0,1200,630` and the old `sig`, followed to its end,
   it is 1200 by 728: the whole picture.
6. **Quiet, and only ours.** While test 2 runs on each page: no console error or warning, no page
   error, no failed request, no answer of 300 or more, and no request to any host but
   `localhost:4173`. No file under `build/` holds `prismic.io`.
7. **Nothing scrolls inside the page.** On each page no element but `<html>` and `<body>` has an
   `overflow` of `auto` or `scroll` and content larger than itself. And `scrollTo({ left: 9999 })`
   leaves `scrollX` at 0. First prove the check: add a box that scrolls and a box 200 pixels wider
   than the window, see both found, and remove them. CalTex's own test holds the second half at 320,
   390, 768, 820 and 1024 [M, its `mobile-overflow.spec.ts`]; 900 and 1280 are not known. **If a
   copied component fails here, do not change it: stop and report the page, the width and the
   element.**
8. **A missing page.** `/nope` and `/foo%5C` are 404 and show `Page not found` and a link to `/`.
9. **The hosts.** `/cms/api/v1/health` is 200 on `127.0.0.1` and 404 on `localhost`, and still 404
   with `X-Forwarded-Host: 127.0.0.1:4173`. `/cms` and `/preview/contact` are 404 on both.
10. **The page's data is only what it shows.** No `.html` or `__data.json` under `build/` holds
    `Caltex Medical transformed our emergency preparedness` (home's unused `s4_quote`).
11. **The sitemap** holds exactly the five addresses, each with a `lastmod` equal to the fixture's.
    Every page has the `noindex` tag, and none has a `canonical`.
12. **"Request Info" submits nothing.** On `/` and on `/our-story`, each button of that name opens the
    panel: it shows a link to `mailto:` and `CONTACT.email` and one to `tel:` and `CONTACT.phoneTel`,
    and holds no `form`, `input` or `textarea`. While it opens and closes, the only request that may go
    out is for `/fonts/PPMori-SemiBold.otf`, and its answer is not looked at: the file is not in the
    repository. The last button named `close` closes it. Do not click the two links. Test 6 does not
    open the panel.

## Mutations to run before reporting

Apply each by hand, run the tests of your PR, record red or green, restore. One that stays green needs
a new test, or a one-line reason why it changes nothing. "Trial" is what the trial saw; a blank there
was not run.

| #   | Mutation                                                                                                                     | Must turn red                                                           | Trial           | Result                                                                                                                                   |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Answer health on any host                                                                                                    | K1, K2                                                                  |                 | red: K1 (2 tests), K2                                                                                                                    |
| A2  | Take the host from `X-Forwarded-Host` when it is there                                                                       | K2                                                                      |                 | red: K2                                                                                                                                  |
| A3  | Compare `hostname`, not `host`                                                                                               | K1 (the port)                                                           |                 | red: K1 (port row)                                                                                                                       |
| A4  | Test `startsWith("/cms")` with no slash; then, apart, the same for `/preview`                                                | K1; K1                                                                  |                 | red: K1 for `/cmsx`, then `/previews` (one test)                                                                                         |
| A5  | Serve media on any host; then, apart, on the public host only                                                                | K1; K1                                                                  |                 | red: K1, then K1                                                                                                                         |
| A6  | Let `/preview` through to `resolve`                                                                                          | K1                                                                      |                 | red: K1                                                                                                                                  |
| A7  | Drop `Netlify-Vary`; then, apart, its `header=Accept`; then set it on a 404                                                  | K5 each                                                                 |                 | red: K5 (WebP and 302 rows); K5 again; K5 (unknown id, the 404)                                                                          |
| A8  | Put the error's message in health's body                                                                                     | K3                                                                      |                 | red: K3                                                                                                                                  |
| A9  | Answer 200 when the database fails                                                                                           | K3                                                                      |                 | red: K3 (503 and onError rows)                                                                                                           |
| A10 | Drop `no-store` from the 404                                                                                                 | K4                                                                      |                 | red: K4                                                                                                                                  |
| A11 | Allow equal hosts                                                                                                            | K7                                                                      |                 | red: K7                                                                                                                                  |
| A12 | `editorHostRedirect`: drop `/_app` from the list; then, apart, drop the query; then test `/cms` with no boundary             | K9 each                                                                 |                 | red: K9 each; A12c also K1 (`isUnder` is shared)                                                                                         |
| A13 | `editorHostRedirect`: do not test the host                                                                                   | K9                                                                      |                 | red: K9 (port and host rows)                                                                                                             |
| B1  | Import `NotFoundError` from `@prismicio/client`                                                                              | U3, E8                                                                  | `/nope` 500     | red: U3 and E8                                                                                                                           |
| B2  | Turn every error into a 404                                                                                                  | U3                                                                      |                 | red: U3                                                                                                                                  |
| B3  | After seeding, delete the original of `aedImage.jpg`, which no page shows; then, apart, the background's                     | U1, E3; U1, E2, E3                                                      |                 | red: U1, E3 (aed); U1, E2, E3 (background)                                                                                               |
| B4  | End `cappedWidths` with the picture's own width, as the maintenance package does; then, apart, leave 256 and 384 as they are | U6, E2 or E6 each                                                       |                 | red: U6 and E2 (with 128, 256, 384: 3 U cases; E2 on 5 pages); apart, U6 and E2 on /aed-programs                                         |
| B5  | Leave out `label` in `IconGrid`; then, apart, `subtitle` in `HomeHero`; then the contact details in `ImageAndText`           | E1 each                                                                 |                 | red: E1 on /aed-programs (label), / (subtitle), /contact (details); the footer repeats the details, so E1 looks in the sections above it |
| B6  | Leave `background_image` out of the layout's loader; then, apart, `logo_mark`                                                | E1; E4 at 390, where the logo is then hidden                            |                 | red: E1 on all five pages (background); E4 at 390 (logo_mark)                                                                            |
| B7  | `overflow: auto` and a height on `main`                                                                                      | E7                                                                      | red             | red: E7 on all five pages                                                                                                                |
| B8  | A section 1,500 pixels wide                                                                                                  | E7                                                                      | red             | red: E7 on all five pages                                                                                                                |
| B9  | Return the whole `home` document from the layout's loader                                                                    | E10                                                                     |                 | red: E10                                                                                                                                 |
| B10 | Swap two links of the menu; then, apart, give one `href="/"`                                                                 | E4; E4                                                                  |                 | red: E4 (2 tests); apart, E4 (1 test)                                                                                                    |
| B11 | Use the page's own `meta_image` only                                                                                         | E5                                                                      |                 | red: E5 on four pages, and U (1 case)                                                                                                    |
| B12 | Sign with another key than the endpoint checks with                                                                          | E5                                                                      |                 | red: E5 on / only (the layout is the only signer of the home page head)                                                                  |
| B13 | Drop the check that `site.db` is there                                                                                       | none: see it by hand with an empty folder and say what the build prints | `no such table` | by hand: the build prints `SQLITE_ERROR: no such table: documents`                                                                       |
| B14 | Let `made` empty any folder                                                                                                  | U1                                                                      |                 | red: U1                                                                                                                                  |
| B15 | Drop `noindex` from the layout                                                                                               | E11                                                                     |                 | red: E11                                                                                                                                 |
| B16 | Declare `TURSO_DATABASE_URL` in `src/env.ts`                                                                                 | U5                                                                      |                 | red: U5 (2 cases)                                                                                                                        |
| B17 | Take `content/` out of `apps/demo/.gitignore`; then, apart, `static/fonts/`                                                  | U7 each                                                                 |                 | red: U7 each (content/ and static/fonts/)                                                                                                |
| B18 | Put the Google tag back in `app.html`                                                                                        | U8, E6                                                                  |                 | red: U8 and E2 on all five pages; E6 stays green: it looks only for prismic.io                                                           |
| B19 | Put a form in the panel                                                                                                      | U8, E12                                                                 |                 | red: U8 and E12                                                                                                                          |
| B20 | Put the `canonical` tag back                                                                                                 | E11                                                                     |                 | red: E11                                                                                                                                 |

**What the first trial showed [M].** It had six short components of its own, not CalTex's. The app
built, with five prerendered pages. 21 browser tests, a short form of E1, E2, E4, E6, E7 and E9 at the
three widths, passed in 15.5 seconds, seeding and building included. `svelte-check` and `tsc -b` were clean. Netlify's own build (`@netlify/build` 37.11.4,
offline, with the `netlify.toml` above) made one function, a 14.8 MB zip, 34 MB unpacked, bundled by
`nft`, run mode `stream`, Node 24, with both native libraries and the content folder inside, and one
edge function. That function was then started with plain Node from a folder mounted **read-only**: it
opened the database, answered health on the editor's host and 404 elsewhere, and resized a picture
(101 ms the first time, on flat colours).

**What the second trial showed [M2].** With CalTex's files copied and changed as above: the seeding gave
5 documents and 21 assets; `vite build` made the five pages; `svelte-check` had 0 errors and 0 warnings;
the copied `.svelte`, `.css` and `.ts` files passed Prettier unchanged, but `prismicio-types.d.ts`, and
the `.ts` ones ESLint, which does not read `.svelte` here. Nothing under `build/` held `prismic.io`, and no page held `s4_quote`. The
crop's address was E5's. All 50 picture addresses answered 200 with no redirect, in 7.7 seconds one after
another, the slowest 1.1 seconds, on flat colours.

**Not run.** CalTex's components in a browser, so tests E on them, their height and their overflow at
900 and 1280; `createCms` with them; the landed tasks 04b and 06; the real pictures; Netlify itself; the
edge function's answers; a deploy from a checkout; tests K and U as written; the sitemap; the mutations
with a blank.

## The deploy (the lead does this, not the implementer)

1. **After 07b's review, make a copy that is its own git root**: `git archive <head> reddoor-cms | tar -x
-C <folder>`, then `git init` and `pnpm install --frozen-lockfile` in `<folder>/reddoor-cms`. Inside the
   starter's checkout Netlify's build reads the starter's `netlify.toml`. **Make the content there**: in `apps/demo`, `node
scripts/seed.ts content prismic`. It only reads, from Prismic's public addresses. Copy
   `static/fonts/PPMori-SemiBold.otf` from CalTex's clone to `apps/demo/static/fonts/`, and its
   `src/lib/constants/contact.ts` over the placeholder in `apps/demo`. Look at the size
   of `content/`, run `DEMO_CONTENT=content pnpm test:e2e`, and look at the five pages: `/contact` must
   show the real address. **Commit none of the three.** The folders are ignored, but `contact.ts` is a
   tracked file in the starter, so never copy it back. Commit nothing from this
   copy. Keep the checkout, or a copy of `content/` and the real `contact.ts`: a
   later deploy needs them, and a new seeding has other revision ids and times.
2. **Create the site `reddoor-cms-demo` with no repository linked**, and deploy from that checkout.
   Build there and upload the result; do not use a route that sends the source for Netlify to build,
   because a git-ignored folder may be left out of it [I]. With Netlify's CLI that is two
   commands, from `reddoor-cms/` [M, 2026-12-29]: `netlify build --offline --filter
@reddoorla/cms-demo` with `NETLIFY_SITE_ID` unset, then `netlify deploy --prod --no-build --filter
@reddoorla/cms-demo` with it set. One command that does both fails: with the site known, the CLI puts
   Netlify's masked copy of the secret `CMS_IMAGE_KEY` over the exported one [M]. Before
   the upload, list the function's zip: `content/site.db` and 21 originals must be in it, and
   `editor-host` in `apps/demo/.netlify/edge-functions-dist/manifest.json`. With no
   repository linked a push deploys nothing; a production deploy, at 15 credits [M, `verification.md`
   claim 10], happens only when the lead makes one.
3. **Set three variables** on the site, in every context, for functions: `CMS_IMAGE_KEY` (32 random
   bytes or more, as text; marked secret; never in the repo), `CMS_EDITOR_ORIGIN`
   (`https://reddoor-cms-demo.netlify.app`) and `CMS_PUBLIC_ORIGIN`. The edge function reads the two
   origins too. **The build runs on the lead's machine and needs the same three values there.** Export
   them in the shell: Netlify does not show a secret's value again [M]. If the key is lost, make a new
   one, set it in every context, then build and upload both. With two different keys the
   build passes and every crop comes back as the whole picture, so check `og:image` is 1200 by 630.
   Do not mark the two origins secret: they are in the built pages, and Netlify's secret scan would
   stop the build [I]. Set no `TURSO_…` variable and no write token.
4. **The hostnames** [M, 2026-12-29]. The editor's is the site's own,
   `https://reddoor-cms-demo.netlify.app`. The public one is `https://main--reddoor-cms-demo.netlify.app`.
   Netlify does not serve a production deploy made by hand there (404), so **the same build is uploaded a
   second time**, with `--alias main` in place of `--prod`. It costs no credits. It is another deploy:
   upload it again after each production one, from the same build, or the two hosts differ.

5. **Check on the deploy**, and keep the raw answers under `evidence/phase-0/`:
   - Editor's host: `/`, `/contact` and `/cms-live.json` give 302 to the public host;
     `/cms/api/v1/health` is 200; one `/_app/` file is 200.
   - Public host: the five pages are 200; health is 404, also with a forged `X-Forwarded-Host`; every
     picture on the five pages is 200. A draft deploy's host (the same command without `--prod`) stands
     for a deploy preview's: health is 404. Its pictures come from the public host, so a picture that
     only the draft holds does not show there.
   - One resized picture, cold and warm, with the times. Take the background, `caltex_bg.png`: it is on
     every page and is the largest. Then the same address with `Accept:
image/avif`, then `image/webp`, then again: each gets its own type, and the last comes from the
     cache. Then with `&x=1` added: from the cache too.
   - `?WIDTH=640&width=828` on a picture, twice, then its plain address: the first two say `no-store`
     and are not from the cache, and the third is the original. (`?%77idth=768` shows nothing here:
     Netlify decodes `%77` before our code sees it, so it is a plain query [M].)
   - Ask for repeats on one connection. Each new connection may reach another of Netlify's nodes, and
     then says `fwd=miss` though the cache works [M].
   - The function's memory setting, against task 06's figure: 955 MB for a 48 megapixel AVIF. CalTex's
     largest picture is 19 megapixels and a PNG.
6. **The browser check** at 1280, 900 and 390, with screenshots, and **the plan's comparison with
   www.caltexmedical.com** (page height, image count, text), on the lead's content and the real
   `contact.ts`. Load both sites in the same browser with the same window, and compare the crop too. These differences are expected:

   | Difference                                                                                           | Why                                                                                                            |
   | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
   | The heading in the "Request Info" panel, if the font is not in the checkout                          | `h2` is the only thing in PP Mori. The five pages at rest hold none, so their height does not depend on it [M] |
   | The head: `robots`, `canonical`, `og:url`, `og:image`'s host, the icons, the manifest, the analytics | Rule 18 and "The copied files"                                                                                 |
   | The numbers in `srcset`, and the picture a screen picks                                              | Rule 26. The box it fills is the same                                                                          |
   | A picture's bytes: its format, its compression                                                       | The task 06 endpoint, not imgix                                                                                |
   | Any text or picture CalTex changed in Prismic after the fixtures were taken                          | The demo's content does not follow Prismic                                                                     |

   Page height, the count of `<img>` and the text of the five pages are expected to be the same [I]:
   the components, the classes and the fields are. The `h1`s are in the machine's own Impact, or
   what it has instead, on both. Any other difference is a finding: write it down, do not explain it
   away. Then the planned failures: one picture removed and one `rect` ignored must be caught.

## What the later tasks get

- **Phase 2** edits CalTex's own slices, which are these files. Our `SliceZone` takes Prismic's place
  in the two `+page.svelte`. What it must live with is in "CalTex's own faults", and in each slice:
  `ImageAndText` compares `slice.variation`, and `HomeHero` draws one picture twice.
- **Phase 1** adds `/cms`, `/preview` and the rest of `/cms/api/v1` inside `handle`, on the editor's
  host. K1's matrix is where each new path gets its row. `/preview/…` needs the `[[preview=preview]]`
  routes, which are not here. The CSP starts there too. **No SvelteKit route that needs protecting may
  live under `/cms` or `/preview`**: rule 3 compares the raw path, so `/%63ms/x` goes to `resolve`, and
  SvelteKit decodes it and would run such a route [M].
- **The Blobs store** replaces `directoryStore(…)` in `cms.ts` and lets `included_files` go.
- **The Turso database** replaces the `file:` address with `CMS_DB_URL` and its tokens (spec section
  1), in `cms.ts` and `src/env.ts`. Health then needs a time limit: a server that accepts and never
  answers holds it for as long as the function lives [M, 20 s measured]. A file cannot do that.
- **`/cms-live.json`** and the package's Vite plugin come with publishing.

## A note for the lead

**Two title pictures have no alt text**: `image_banner`'s and `community_feature`'s. Their words
("Life-saving AED programs…", "Commitment to our community") reach nobody who cannot see them. It is so
in CalTex's content, and the demo repeats it.

## Spec corrections owed

For the lead. Do not edit the spec or the plan in this task.

- **Section 1, `createCms`,** needs `db`, `originals`, `imageKey`, `linkResolver` and `locales`; it
  takes one `schema` here.
- **Section 1, the host rules:** an edge function (row 4). `/.netlify/*` must pass as well.
- **Section 1's table of variables** has no `CMS_PUBLIC_ORIGIN` and no `CMS_EDITOR_ORIGIN`, though the
  text says the origins come from "code and the environment".
- **Sections 9 and 14 and phase 3** put the edge cache's key in phase 3. It is here.

## Not built here

- An editor, sign-in, drafts, `/preview` routes, tagging, our own `SliceZone`, the client entry, the
  Vite plugin, `/cms-live.json`, the scheduled function, any write or migration on a request.
- Netlify Blobs, Turso, a CSP, analytics, forms, `/health` outside `/cms`.
- Prismic's previews and slice simulator, CalTex's icons, its old redirects, a `+error.svelte`, any
  change to a copied component that "The copied files" does not name.
- The real content folder, the font, the real contact details, the Netlify site, any deploy.
- Any change to `packages/core`, or to a file not listed.

## Done when

- `pnpm format && pnpm verify` passes in `reddoor-cms/`, on Node 24. For 07b, `pnpm test:e2e` too.
- No existing test had to change, but the list of names in `packages/sveltekit/src/index.test.ts`.
- The new tests pass five runs of five; tests E three of three.
- The mutation table in `docs/tasks/07-demo.md` is filled in for your PR's rows (A for 07a, B for 07b).
- `git status` shows no `.db`, no `.content-…`, no `.env`, no `build/`, no `.netlify/`. The commit holds
  no picture, no font and no real contact detail: search the commit for each value in the clone's
  `contact.ts` that names or reaches the client, and find none.
- For 07b: `diff` each copied file against the clone. Only the changes in "The copied files" show, and
  the clone's `git status` is clean.
- One commit on the task branch, not pushed, with the trailer lines given in your instructions.

If SvelteKit, Prismic's helpers, libSQL or Playwright cannot do something this file asks for, stop and
say so with the evidence instead of bending a test.

## Report (under 300 words)

A short table: test counts; mutations red out of run, naming each that stayed green and why; lines of
source; and every place you departed from this file with the reason. No narrative. For 07b, add the
seconds `pnpm test:e2e` took.
