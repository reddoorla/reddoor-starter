# Task 06: the media endpoint

Phase 0, item 6 of the plan (reddoorla/reddoor-workspace `plans/2026-12-23-reddoor-cms/`; spec
section 9, with 1, 3 and 4; decisions D18, D19, D31 and D32). Package: `packages/core`, under
`src/media/`, with one export line in `packages/sveltekit`. Test-first.

`createMediaHandler` answers `/cms/media/<id>/<name>`. It takes a web `Request` and gives back a
web `Response`: the original file, or a picture cut and resized from the parameters a site's
components already send. It knows nothing of SvelteKit or Netlify.

Before you start, check three things. If one is missing, stop and say so.

- `src/media/sign.ts` exports `imageSignature` and `verifyImageSignature` (task 05).
- `src/db/schema.ts` exports `AssetsTable` and `AssetVariantsTable` (task 03).
- `src/media/store.ts` exports `OriginalsStore` and `directoryStore`, and `src/media/clean.ts`
  exports `OriginalMime` and `MAX_ORIGINAL_PIXELS` (task 04a).

You do not need the importer (task 04b): the tests write their own rows and files.

Marks: **[M]** measured on 2026-12-24, on a trial of this task (Node 24.24.0, sharp 0.35.6) or in
the file named. **[I]** inferred.

## What asks for pictures

| Who                                                                  | What it sends                                                                                                           |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Prismic's `asImageWidthSrcSet`                                       | The stored address with `rect`'s commas as `%2C`, then `width=640` and so on: 640, 828, 1200, 2048, 3840 by default [M] |
| The starter's slices                                                 | `widths` of 64, 128, 160, 320 and 480 too, and the picture's own width as the last one [M]                              |
| Sites with their own helper (the starter's `src/lib/utils/image.ts`) | `w` of 480, 768, 1024, 1440, 1920, 2560, with `auto=format,compress`, sometimes `q=60`, `h` or `fit=crop` [M]           |
| `asImageSrc`, and a page's `og:image`                                | The stored address: nothing, or `rect` and `sig` and no width [M]                                                       |
| `asImagePixelDensitySrcSet`                                          | `dpr` [M]                                                                                                               |

## What to build

### Files

| File                                                                           | Change                                                                                                                           |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core/src/media/params.ts`                                            | New. Reads the parameters and works out the snapped address                                                                      |
| `packages/core/src/media/picture.ts`                                           | New. What to cut, how large, in which format; makes it with sharp                                                                |
| `packages/core/src/media/handler.ts`                                           | New. `createMediaHandler`                                                                                                        |
| `packages/core/src/index.ts`                                                   | Export `createMediaHandler`, `MediaHandler` and `MediaHandlerOptions` from `./media/handler.ts`, by name. Leave every other line |
| `packages/sveltekit/src/index.ts`                                              | Export the same three names from `@reddoorla/cms-core`                                                                           |
| `packages/core/src/media/params.test.ts`, `picture.test.ts`, `handler.test.ts` | New. The gate tests                                                                                                              |
| `packages/sveltekit/src/index.test.ts`                                         | One change, below                                                                                                                |
| `docs/tasks/06-media-endpoint.md`                                              | This file, with the mutation table filled in                                                                                     |

There is no new dependency. The trial's three source files came to 422 lines [M]. Past 600 you are
adding something this file does not ask for.

**It is one small PR.** If it has to be split, `params.ts` and `picture.ts` with tests P and G go
first (they touch no database and no store), then `handler.ts` with tests H.

### The public API

```ts
// media/handler.ts: the only exports of the package
export interface MediaHandlerOptions {
  db: Db;
  imageKey: string;
  originals: OriginalsStore;
  variants?: OriginalsStore; // absent: pictures are made and not kept
  onError?: (error: unknown) => void;
}
export type MediaHandler = (request: Request) => Promise<Response>;
export function createMediaHandler(options: MediaHandlerOptions): MediaHandler;

// media/params.ts: for handler.ts and the tests
export const WIDTHS: readonly number[];
export type Quality = 60 | 75;
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface PictureRequest {
  width: number;
  height: number | undefined; // undefined: no shape was asked for
  quality: Quality;
  rect: Rect | undefined;
  focal: { x: number; y: number } | undefined;
}
export interface SnappedParams {
  query: string; // the snapped query, without "?"
  snapped: boolean; // true when the request already says exactly that
  picture: PictureRequest | undefined; // undefined: the original is wanted
}
export function snapParams(id: string, params: URLSearchParams, key: string): SnappedParams;

// media/picture.ts: for handler.ts and the tests
export type PictureFormat = "avif" | "webp" | "jpeg" | "png";
export interface Cut {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface PicturePlan {
  format: PictureFormat;
  quality: Quality;
  width: number;
  height: number;
  cut: Cut;
  signed: boolean;
  variant: string;
}
export function planPicture(
  source: { width: number; height: number },
  request: PictureRequest,
  asked: PictureFormat,
): PicturePlan;
export function makePicture(
  original: Uint8Array,
  plan: PicturePlan,
): Promise<Uint8Array | undefined>;
```

One thing the compiler will tell you [M]: `new Response(bytes)` wants a
`Uint8Array<ArrayBuffer>`, so cast once, where the response is built.

## The rules

### The order of an answer

1. In this order, stopping at the first that applies:
   1. The method is not `GET` or `HEAD`: 405.
   2. The path does not match `^\/cms\/media\/([A-Za-z0-9_-]{1,64})\/([A-Za-z0-9._-]+)$`: 404.
      Match the raw `pathname` of `new URL(request.url)`. Never decode it.
   3. The parameters are not snapped (rule 5): the redirect. **Nothing before this point touches
      the database or a store.**
   4. The `assets` row with that `id` is read. No row, or a `filename` that is not exactly the
      name in the address: 404. `hidden_at` changes nothing: a deleted picture still shows on old
      pages.
   5. No picture is wanted, or the type is not resized (rule 18): the original.
   6. The picture is in `asset_variants` and in the store: that.
   7. The original is read, the picture made, kept (rule 24) and sent.
2. `HEAD` does all that `GET` does and has the same status and headers, with no body.
3. **The returned promise never rejects.** What each failure answers is in rule 27.
4. The host, cookies, `Range`, `If-None-Match` and every header but `Accept` are ignored. Which
   hosts answer is the `handle` hook's to decide.

### Snapping (`snapParams`)

5. The parameters it knows are `width`, `height`, `w`, `h`, `rect`, `fit`, `q`, `dpr`, `auto`,
   `fm`, `fp-x`, `fp-y` and `sig`. **Any other name is ignored**: it neither causes a redirect nor
   changes the answer. An address is snapped when, of the names it knows, it holds exactly those
   in the snapped query, each once, with exactly that decoded value. Their order and
   percent-encoding do not count, because Prismic's helpers write `rect` with `%2C` and put
   `width` after `sig`.
6. The snapped query holds only these, in this order, commas not encoded:
   `rect`, `fp-x`, `fp-y`, `sig`, `width`, `height`, `q`. Snapping it again changes nothing.
7. **A number** matches `^\d{1,9}(?:\.\d{1,9})?$` and is above 0. Anything else counts as absent.
   A name given twice counts with its first value (and is not snapped).
8. **Width** is `width`, else `w`, times `dpr` (1 when absent, never more than 5), rounded to a
   whole number. It goes **up** to the first step that holds it, or to 3840:
   `64, 128, 160, 320, 480, 640, 768, 828, 1024, 1200, 1440, 1920, 2048, 2560, 3840`.
9. **Height** is `height`, else `h`. It is dropped without a width, and when `fit` is `max` or
   `clip`. Otherwise it becomes the height, at the snapped width, of one of these shapes: 16:9,
   3:2, 4:3, 1:1, 3:4, 9:16, and the shape of `rect` when there is a signed one. Each shape's
   height is `round(width × h / w)`, at least 1. The wanted height is
   `snapped width × height asked / width asked`, so `dpr` does not change the shape. Take the
   nearest by ratio: the smallest `|log(shape height / wanted height)|`.
10. **Quality** is 60 when `q` is a number below 67.5, else 75. Only `q=60` is ever written, and
    only when there is a `width` or a signed `rect`.
11. `auto`, `fm`, `fit`, `dpr`, `w` and `h` are never in the snapped query. The format comes from
    `Accept` alone (rule 19).
12. **`rect`, `fp-x`, `fp-y` and `sig` are honoured together or not at all.** They are when all of
    these hold; else all four are dropped, which is a redirect to the uncropped picture:
    - none of the four is there more than once;
    - `verifyImageSignature` accepts the decoded texts, an absent one being `""`, **before**
      anything is parsed. Do not write another comparison: that one takes constant time;
    - `rect` is absent or matches `^\d{1,5},\d{1,5},(?!0+,)\d{1,5},(?!0+$)\d{1,5}$`;
    - `fp-x` and `fp-y` are both absent, or both match `^(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)$`;
    - there is a `rect` or a focal point.
13. A picture is wanted when there is a width or a signed `rect`. With a `rect` and no width the
    width is 3840, and none is written in the address. A focal point alone gives the original: it
    is in the address for the page to read, not for this code.

### The redirect

14. 302, `Location` the path and the snapped query (`/cms/media/<id>/<name>`, then `?…` if there
    is any), `Cache-Control: public, max-age=3600`, `X-Content-Type-Options: nosniff`, no body.
    The path has matched rule 1, so it can name no other host and hold no line break.

### What to cut, and how large (`planPicture`)

15. All pure arithmetic, from the `width` and `height` of the `assets` row:
    1. The **area** is the `rect`, cut back to the picture's edges, or the whole picture when
       there is none. A `rect` that starts at or past the right or bottom edge counts as none.
    2. The **shape** is the snapped width over the snapped height, or the area's own.
    3. The **size** is the largest of that shape that is no wider than the width asked and fits in
       the area. A picture is never made larger.
    4. Then the limits of rule 16. Then round both sides, each at least 1.
    5. When a height was asked, the **cut** is the largest part of the area with the final size's
       shape, rounded, at least 1. Its middle goes to the focal point, or to the area's middle,
       and it is then moved to lie inside the area. The focal point is a share of the **area**, not
       of the whole picture. With no height, the cut is the area.
16. **Limits**, on the size and not on the source: AVIF 8,294,400 pixels, WebP and JPEG
    24,000,000, PNG 4,900,000, and no side over 16,383. An AVIF over its limit becomes a WebP;
    anything else over is made smaller in the same shape.
17. **`variant`** is `width=…&height=…&fm=…&q=…` of the picture as made, then `&fit=crop`
    when the cut is not the whole area, then `&rect=…` as signed when it was used, then `&fp-x=…&fp-y=…` when a focal point moved a cut. So 1200 and 3840 of a
    picture 1000 wide are one variant. `signed` is true when either of the last two is there.
    (`&fit=crop` is round 2's: a thin area whole and cropped can round to one size, and without it
    the first one asked for was kept for both.)

### Making it

18. JPEG, PNG, WebP and AVIF are resized. GIF, SVG, PDF, every other type, and a row with no width
    or height are sent as they are, whatever the parameters. So is an animation: `makePicture`
    gives `undefined` when sharp's `metadata()` counts more than one page.
19. **The format.** AVIF when `Accept` names `image/avif`, else WebP when it names `image/webp`,
    else the original's own type. Only a type named outright counts, in any case, and not with
    `q=0`. `*/*` and `image/*` name nothing, so a crawler gets a JPEG for a JPEG.
20. Load sharp inside the function, as `clean.ts` does. Give it
    `limitInputPixels: MAX_ORIGINAL_PIXELS`, then `extract(cut)`, then
    `resize(width, height, { fit: "fill" })`, then:

    | Format     | Quality 75                   | Quality 60                   |
    | ---------- | ---------------------------- | ---------------------------- |
    | AVIF       | `{ quality: 50, effort: 2 }` | `{ quality: 40, effort: 2 }` |
    | WebP, JPEG | `{ quality: 75 }`            | `{ quality: 60 }`            |
    | PNG        | `png()`                      | `png()`                      |

    `effort: 2` is not a detail. On noise, on 4 cores, 2048 by 3072 takes 37.7 s at sharp's
    default of 4 and 3.2 s at 2, for the same size of file [M].

### What is sent

21. Every 200 has `Content-Type`, `Content-Length`, `X-Content-Type-Options: nosniff` and
    `Cache-Control: public, max-age=31536000, immutable`. And:

    | Sent                                                          | Also                                                                                |
    | ------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
    | A picture made here                                           | `Vary: Accept`; the type is `image/avif`, `image/webp`, `image/jpeg` or `image/png` |
    | An original JPEG, PNG, WebP, AVIF or GIF                      | nothing                                                                             |
    | An original SVG                                               | `Content-Security-Policy: sandbox`                                                  |
    | An original PDF                                               | `Content-Disposition: inline`                                                       |
    | An original whose `mime` is not one of `OriginalMime`'s seven | type `application/octet-stream`, `Content-Disposition: attachment`                  |

    Look the type up with `Object.hasOwn`. A row's `mime` is never sent unless it is one of the
    seven.

### Keeping it

22. With no `variants` store, `asset_variants` is neither read nor written. With one, it is always
    read, and written only when `db.readOnly` is false.
23. A failed read (the table, the store, or a row whose file is gone) means the picture is made
    again. It never fails the request.
24. The store key is `variants/` and the lower-case SHA-256 of the made bytes. **Put the file
    first, then the row**, so that no row names a file that was never there. The row is written with
    `INSERT … ON CONFLICT (asset_id, variant) DO UPDATE SET store_key = excluded.store_key`: two
    requests at once both succeed, and a row whose file was lost is put right. Nothing else is
    written, ever: no other table, no `REPLACE`, no delete.
25. A failure to keep the picture never costs the visitor the picture: it is reported and the
    picture is sent.

### Refusals

26. Every refusal is JSON, `{ "error": { "code", "message" } }`, with `Cache-Control: no-store` and
    `X-Content-Type-Options: nosniff`:

    | Status                       | `code`               | `message`                              |
    | ---------------------------- | -------------------- | -------------------------------------- |
    | 404                          | `not_found`          | `There is no file at this address.`    |
    | 405, with `Allow: GET, HEAD` | `method_not_allowed` | `Only GET and HEAD are answered here.` |
    | 500                          | `picture_failed`     | `The picture could not be made.`       |
    | 503                          | `unavailable`        | `The file could not be read.`          |

27. `picture_failed` is anything `makePicture` rejects with. `unavailable` is every other failure:
    the `assets` read, the originals store, and an original that is not in the store (the error
    reported is then `<store key> is not in the store.`). No text of an error, its message or its
    `cause`, is ever in a response.
28. `onError` is given each caught error once, as it was thrown. If it throws, that is ignored. A
    404, a 405 and a redirect are not errors.
29. `createMediaHandler` throws `imageKey must be a string of at least 32 characters.` for any
    other key, the same rule and text as `createClient`. It does no I/O and reads no environment
    variable.

## Settled; do not re-rate

Reviewers: these are choices already made. A finding that reopens one is a `decision`, not a
defect. A defect in how one is carried out is still a defect.

**From the plan, the spec and tasks 04a and 05:** a signature covers the id, `rect`, `fp-x` and
`fp-y` (spec 9 and task 05; the importer's brief says `rect` alone, and is not followed); it is
22 characters and guards cost, not data (D31); without a good one the crop is ignored, not refused;
widths go up, never down; a missing size is never made by enlarging; originals are cleaned before
they are stored, so they are upright and carry no metadata; SVG is stored as it came and the
sandbox header protects the reader; a hidden asset is still served.

**Settled by the brief writer, and taken by the lead.** The tenth session's lead read all nineteen on 12-24 and takes each as its pick. For pick 7 it checked the one site-facing risk: the starter's `src/lib/utils/image.ts` removes a stale `h` and sends a width alone, so no fleet helper sends width and height together without a `fit`.

| #   | Decided                                                                                                                                                 | Why                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The database is always needed, but may be read-only. "Without a database" in the plan means the seeded file, opened `readOnly`, and no `variants` store | An asset's type, size and store key are only in `assets`. One way to read them, not two                                                                                                                                 |
| 2   | The fifteen widths of rule 8                                                                                                                            | Every width the fleet's code sends [M, above], so an ordinary `srcset` costs no redirect. Spec 9 names no list                                                                                                          |
| 3   | The canonical names are `width` and `height`, not `w` and `h`                                                                                           | Prismic's helper writes `width`. The other way round, every picture on every page would be redirected                                                                                                                   |
| 4   | "Snapped" compares values, not text                                                                                                                     | The helper encodes the commas and puts `sig` before `width`                                                                                                                                                             |
| 5   | Unknown parameters are ignored, with no redirect                                                                                                        | Spec 9 has the edge cache ignore them. A redirect would cost the same call and help nobody                                                                                                                              |
| 6   | Qualities 60 and 75                                                                                                                                     | The starter sends 60; 75 is imgix's default                                                                                                                                                                             |
| 7   | `fit=max` and `fit=clip` drop the height; every other `fit` crops                                                                                       | Neither ever crops in imgix, and fitting inside a box would need the picture's size, so the database. The picture comes a little larger than asked, and whole                                                           |
| 8   | `fm` and `auto` do nothing                                                                                                                              | Spec 9 lets the browser's `Accept` decide. Honouring `fm` would be another multiplier                                                                                                                                   |
| 9   | The redirect is a 302 kept for an hour, not a permanent one                                                                                             | If a key is changed or wrong for a time, a permanent redirect from a crop to the whole picture would stay in browsers                                                                                                   |
| 10  | The name in the address must be the asset's `filename`                                                                                                  | Otherwise `/x1.jpg`, `/x2.jpg` and so on are each a new entry in the edge cache for one picture                                                                                                                         |
| 11  | A focal point is a share of the crop, not of the whole picture                                                                                          | `object-position` on the page works on the cropped picture, and imgix applies `rect` first [I]                                                                                                                          |
| 12  | A `rect` with no width is served at up to 3840 wide                                                                                                     | It is what `src` and `og:image` ask for. Without a bound it could be 50 megapixels                                                                                                                                      |
| 13  | GIFs and animations are never resized                                                                                                                   | sharp would cut and size every frame. CalTex has none. An animated WebP is found only by reading it, so its original is read each time                                                                                  |
| 14  | The limits of rule 16, and no timer                                                                                                                     | sharp's `timeout` does not stop an AVIF: with 1 second set, one ran 19.8 s and was returned [M]. The pixel count is the only real bound. PNG's keeps the result under the 20 MB a function can stream (4 bytes a pixel) |
| 15  | `effort: 2` for AVIF                                                                                                                                    | Above                                                                                                                                                                                                                   |
| 16  | A made file is named by its own hash                                                                                                                    | Two makers can differ by a byte, and the store refuses other bytes under a held key                                                                                                                                     |
| 17  | `DO UPDATE`, not `DO NOTHING`                                                                                                                           | With `DO NOTHING`, a row whose file was lost would be made again on every request, for ever                                                                                                                             |
| 18  | No `ETag`, no `304`, no `Range`                                                                                                                         | An address's content never changes and is kept for a year. PDFs and pictures do not need ranges                                                                                                                         |
| 19  | Errors go to `onError` and nowhere else                                                                                                                 | A store that fails on every write is otherwise invisible: pages look right and each view costs a resize                                                                                                                 |

## Tests that are the gate

Each test that needs the disk has its own `mkdtemp` directory, a `file:` database migrated with the
real list, and two `directoryStore`s in it, removed after. Pictures are made with sharp in the
test. Nothing is downloaded and no fixture is read. ESLint refuses `any`, in tests too. Compare
headers whole, with `toStrictEqual(Object.fromEntries(response.headers))`, so that an extra or a
missing one fails. Assert the exact status, `code` and `message` of every refusal.

`KEY` is `test-image-key-0123456789abcdefghij`. `CHROME` is
`image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8`.

### `params.test.ts`

The asset is `a_-1`. `R` is `rect=0,49,1200,630`, `F` is `fp-x=0.4&fp-y=0.25`, `RF` is both, each
followed by `&sig=` and its signature from `imageSignature`.

P0. The signature of `Z4W9e5bqstJ99Z7B` with `0,49,1200,630` is `cwkoqmBnOfkGyTlK5E6trc`; of `a_-1`
with `0.4` and `0.25` it is `xN-ugerrV0Kv05r9P1Jb0w`.

P1. Already snapped (`snapped` true): the empty query; `width=` each of the fifteen;
`width=640&q=60`; `width=640&height=360`; `height=360&width=640`; `q=60&width=64&height=114`; `R`;
`R&width=640`; `R&width=640&height=336&q=60`; `R&width=640&height=640`; `R&q=60`; `R` with `%2C`,
then `&width=640`; `F`; `F&width=640`; `RF`; `width=640&RF`; `utm_source=x`;
`width=640&ixlib=js&__proto__=1&WIDTH=7&widths=3&rect%20=1`.

P2. Not snapped (`snapped` false), and the exact `query`:

| Asked                                                                                               | `query`                            |
| --------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `w=640`; `width=0640`; `width=640.4`; `width=640&width=640`; `w=100&width=640`; `fm=webp&width=640` | `width=640`                        |
| `width=1`; `width=0.2`                                                                              | `width=64`                         |
| `width=641`; `width=640.5`; `w=641&utm_source=x`                                                    | `width=768`                        |
| `width=829`                                                                                         | `width=1024`                       |
| `width=3841`; `width=999999999`                                                                     | `width=3840`                       |
| `width=800&width=100`                                                                               | `width=828`                        |
| `width=x&w=100`                                                                                     | `width=128`                        |
| `width=1000000000`; `dpr=2`; `auto=format,compress`; `q=60`; `height=600`; `h=600&q=75`             | empty                              |
| `width=320&dpr=` with `2`, `1`, `1.5`, `0.5`, `x`                                                   | `width=` 640, 320, 480, 160, 320   |
| `width=128&dpr=5`; `width=128&dpr=9`                                                                | `width=640`                        |
| `fit=crop&width=640&height=360`; `fit=facearea&width=640&height=361`                                | `width=640&height=360`             |
| `fit=max&width=640&height=360`; `fit=clip&width=640&height=360`                                     | `width=640`                        |
| `width=640&q=` with `75`, `100`, `68`, `67.5`, `0`, `high`                                          | `width=640`                        |
| `width=640&q=67`; `width=640&q=1`; `width=640&q=60&q=75`                                            | `width=640&q=60`                   |
| `w=800&h=450`                                                                                       | `width=828&height=466`             |
| `w=800&h=600`; `w=400&h=300&dpr=2`                                                                  | `width=828&height=621`             |
| `w=1920&h=1080&fit=crop&auto=format`                                                                | `width=1920&height=1080`           |
| `width=640&height=` with `1`, `392`                                                                 | `width=640&height=360`             |
| the same with `393`, `452`                                                                          | `width=640&height=427`             |
| the same with `453`; `640.4`; `9999`                                                                | `width=640&height=` 480; 640; 1138 |
| the same with `0`, `-5`                                                                             | `width=640`                        |
| `R&width=600&height=315`; `R&width=640&height=337`                                                  | `R&width=640&height=336`           |
| `R&w=100`                                                                                           | `R&width=128`                      |
| `R&dpr=2`; `R&height=5`                                                                             | `R`                                |
| `F&w=640&h=360`                                                                                     | `F&width=640&height=360`           |
| `F&q=60`                                                                                            | `F`                                |
| `RF&w=1`                                                                                            | `RF&width=64`                      |

- `width` as each of these is no width, so the result is an empty query and no picture: `-640`,
  `+640`, `640` after a space, `640px`, `1e3`, `0x280`, `٦٤٠`, `NaN`, `Infinity`, empty, `0`,
  `0.0`, `6,40`, `640` and a newline, `640.`, `.5`.
- Every whole width from 1 to 4000 goes to the first step that holds it.

P3. **What is honoured.** `picture` is undefined for the empty query and for `F`. For `width=640`,
`R` and `RF&width=640&height=336&q=60`, compare it whole. Then each row below is dropped: alone it
gives an empty query and no picture, and with `&width=640` it gives `width=640`, both not snapped.

- With `R`'s own signature: no `sig`; an empty one; `rect` `0,50,1200,630`; `0,49,1200,630.0`; a
  space after `rect`; `sig` in lower case, cut by one, with an `A` added; `é` 22 times; `é` 11
  times; `fp-x` and `fp-y` added; `rect` twice, the same; twice, the good one first; twice, the
  good one last; `sig` twice.
- `F` with a `rect` added; with `fp-x` twice; with `fp-y` twice.
- Signed for asset `b`; signed with another key.
- **Rightly signed, and still not honoured:** nothing at all; `fp-x` alone; `fp-y` alone; `fp-x`
  1.1; `fp-y` 1.1; `rect` of `1,2,0,4`, `1,2,3,00`, `1,2,3`, `1,2,3,4,5`, `100000,2,3,4`,
  `-1,2,3,4`, `NaN`; `1,2,3,4` with a focal point of 2 and 2.

P4. **Snapping is final.** 20,000 random queries (a fixed seed; up to six known or unknown names
with good and bad values, on top of `R`, `F`, `RF` or nothing): snapping the `query` again gives
the same result with `snapped` true. Apart: unsigned addresses with widths 1 to 4200, 25 heights a
width, two qualities and forged crops give exactly 210 different queries (15 by 7 by 2).

P5. A crop's own shape snaps to itself at all fifteen widths, for `rect` of `0,0,1,99999`,
`0,0,99999,1`, `3,4,5,7`, `0,0,1601,901` and `0,0,16,9`.

P6. **Prismic's helpers** (`@prismicio/client`, as in task 05), on an image whose `url` carries
`RF`. Each candidate of `asImageWidthSrcSet` with widths 64, 480, 640, 828, 1200, 2048 and 3840
holds `rect=0%2C49%2C1200%2C630`, is snapped and has the `rect`. `asImageSrc` alone is snapped, and
with `{ w: 100 }` it becomes `RF&width=128`. `asImagePixelDensitySrcSet` with density 2 and `w` 320
becomes `RF&width=640`.

### `picture.test.ts`

G1. `planPicture`, whole, for width 640, quality 75, `webp`. `variant` is
`width=<w>&height=<h>&fm=webp&q=75` and the tail; `signed` is whether the tail
holds a `rect` or a focal point. "Focal" is
`fp-x`, `fp-y`. The cut is left, top, width, height.

| Source    | Height, rect, focal                      | Size    | Cut                 | Tail                                              |
| --------- | ---------------------------------------- | ------- | ------------------- | ------------------------------------------------- |
| 1600×1200 |                                          | 640×480 | 0, 0, 1600, 1200    |                                                   |
| 300×200   |                                          | 300×200 | 0, 0, 300, 200      |                                                   |
| 1×1       | 360                                      | 1×1     | 0, 0, 1, 1          |                                                   |
| 2000×1000 | 640                                      | 640×640 | 500, 0, 1000, 1000  | `&fit=crop`                                       |
| 1000×2000 | 640                                      | 640×640 | 0, 500, 1000, 1000  | `&fit=crop`                                       |
| 300×200   | 640                                      | 200×200 | 50, 0, 200, 200     | `&fit=crop`                                       |
| 2000×600  | 1138                                     | 337×600 | 832, 0, 337, 600    | `&fit=crop`                                       |
| 1600×900  | 360, focal 0, 0                          | 640×360 | 0, 0, 1600, 900     |                                                   |
| 1200×728  | rect 0,49,1200,630                       | 640×336 | 0, 49, 1200, 630    | `&rect=0,49,1200,630`                             |
| 1200×728  | rect 10,20,100,50                        | 100×50  | 10, 20, 100, 50     | `&rect=10,20,100,50`                              |
| 1000×800  | rect 900,700,500,400                     | 100×100 | 900, 700, 100, 100  | `&rect=900,700,500,400`                           |
| 1000×800  | rect 999,799,5,5                         | 1×1     | 999, 799, 1, 1      | `&rect=999,799,5,5`                               |
| 1000×800  | rect 1000,0,5,5; rect 0,800,5,5          | 640×512 | 0, 0, 1000, 800     |                                                   |
| 2000×1000 | 640, rect 100,200,800,400                | 400×400 | 300, 200, 400, 400  | `&fit=crop&rect=100,200,800,400`                  |
| 2000×1000 | 640, focal 0.4, 0.9                      | 640×640 | 300, 0, 1000, 1000  | `&fit=crop&fp-x=0.4&fp-y=0.9`                     |
| 1000×2000 | 640, focal 0.9, 0.6                      | 640×640 | 0, 700, 1000, 1000  | `&fit=crop&fp-x=0.9&fp-y=0.6`                     |
| 2000×1000 | 640, focal 0, 0                          | 640×640 | 0, 0, 1000, 1000    | `&fit=crop&fp-x=0&fp-y=0`                         |
| 2000×1000 | 640, focal 1, 1                          | 640×640 | 1000, 0, 1000, 1000 | `&fit=crop&fp-x=1&fp-y=1`                         |
| 2000×1000 | 640, rect 100,200,800,400, focal 0.75, 0 | 400×400 | 500, 200, 400, 400  | `&fit=crop&rect=100,200,800,400&fp-x=0.75&fp-y=0` |
| 2000×1000 | focal 0, 0                               | 640×320 | 0, 0, 2000, 1000    |                                                   |

G2. **The limits**, for width 3840 and no height. The cut is the whole source, and `variant` names
the format that was used.

| Asked          | Source               | Size and format  |
| -------------- | -------------------- | ---------------- |
| `avif`         | 3840×2160            | the same, `avif` |
| `avif`         | 3840×2161            | the same, `webp` |
| `avif`         | 100×16383            | the same, `avif` |
| `avif`         | 100×32766            | 50×16383, `avif` |
| `webp`         | 5000×7000            | 3840×5376        |
| `webp`; `jpeg` | 4000×10000           | 3098×7746        |
| `webp`         | 1×50,000,000         | 1×16383          |
| `png`          | 3840×2160            | 2951×1660        |
| `png`          | 2000×2450; 2000×2451 | 2000×2450        |

And 20,000 random sources (1 to 9,000 a side, many under 20), requests and formats, with a fixed
seed. Every number is a whole one, no size or cut is under 1, the cut lies inside the source, the
size is no larger than the source or the width asked, no side is over 16,383, the pixels are
within 1% of the limit, and a cut that is not the whole area has the shape of the
size as made, to the nearest pixel.

**One variant is one picture.** A 2000×30 source with that whole `rect`, at 640 wide and at 640×10,
in each format at qualities 75 and 60: two variants, the second with `&fit=crop`, and two cuts. And
3,000 random thin areas (fixed seed) at four widths, ten shapes and two focal points: equal variants
have equal cuts. Without `&fit=crop` in the names, over 1,000 of those plans share one with another
cut.

G3. **The picture made.** The source is a 1000×800 PNG whose red is `x` and green is `y`, each
scaled to 0 to 255.

- In each of the four formats, `rect` 200,100,600,400 at 128×128 with the focal point 1, 0.5: the
  format and size are right, and the pixels at (2, 2), (125, 2), (2, 125) and (125, 125) are within
  8 of those at (408, 108), (792, 108), (408, 492) and (792, 492).
- On 200×200 noise, quality 60 is under 0.9 of the size of 75 in AVIF, WebP and JPEG.
- A clear 20×20 PNG stays clear in AVIF, WebP and PNG.
- A WebP of two frames (check that `pages` is 2) gives `undefined`.
- These reject: no bytes; `hello`; a cut outside the picture (`/extract/`); a flat 10001×5000 PNG
  (`/pixel limit/`).
- An AVIF of 3840×2160 from noise is made in under 30 s (give the test 60).

### `handler.test.ts`

`P1`, `a.jpg`, is a JPEG of 1000×500, red on the left half and blue on the right.

H1. **Originals**, status 200, headers whole, bytes equal, asked with `CHROME` and no parameters:
one for each of the seven types, and for a `mime` of `text/html`, `video/mp4`, `constructor`,
`IMAGE/PNG`, and `image/jpeg` followed by a line break and `x-a: b` (these five are attachments).
Also: `P1` with a signed focal point and no width is its original; a hidden asset is sent; and with
`?width=64&height=64` a GIF, an SVG, a PDF, a two-frame WebP and a JPEG whose row has no size are
each their original with the original's type, with no row in `asset_variants` and nothing reported.

H2. **The redirect**, with `db`, `originals` and `variants` all `undefined`: status, headers whole,
empty body, nothing reported. `a.jpg?` and:

| Asked                                           | `Location` ends                                              |
| ----------------------------------------------- | ------------------------------------------------------------ |
| `w=600`                                         | `a.jpg?width=640`                                            |
| `auto=format,compress`                          | `a.jpg`                                                      |
| `rect=0,0,9,9&width=640`                        | `a.jpg?width=640`                                            |
| `width=600&x=%0d%0aset-cookie:a&//evil.example` | `a.jpg?width=640`                                            |
| signed `rect=1,2,3,4` and `&w=600&h=800&q=1`    | the same `rect` and `sig`, then `&width=640&height=853&q=60` |

Then the plan's own line: a changed `rect` with the old signature at width 320, followed through
its redirect, is the whole picture at 320×160.

H3. **Nothing there.** Each is the 404 of rule 26, asked with `?width=600`, and
`db.client.execute` is not called: `/`; `/cms/media`; `/cms/media/`; `/cms/media/P1`;
`/cms/media/P1/`; `…/P1/a.jpg/`; `…/P1/b/a.jpg`; `/x/cms/media/P1/a.jpg`; `//cms/media/P1/a.jpg`;
`/CMS/media/P1/a.jpg`; `…/P1/a%2Ejpg`; `a.jpg` with `%0a`, and with `%00`; `…/P%31/a.jpg`;
`…/P.1/a.jpg`; `…/P1/..%2fa.jpg`; `…/P1/a b.jpg`; `…/'%20OR%201=1--/a.jpg`; an id of 65 letters;
`/cms/media/../../etc/passwd`; `…/P1/é.jpg`.
With a look at the database, and nothing reported: `P2/a.jpg`, `p1/a.jpg`, `P1/b.jpg`, `P1/A.jpg`,
`P1/a.jpg.`, an id of 64 letters, `__proto__/a.jpg`, each with no parameters and with `width=640`.
`POST`, `PUT`, `PATCH`, `DELETE` and `OPTIONS` are the 405.

H4. **The format**, at `width=64`: headers whole (with `Vary`), and sharp reads that format at
64×32.

| `Accept`                                                                                    | Sent |
| ------------------------------------------------------------------------------------------- | ---- |
| none; empty; `*/*`; `image/*`; `image/avifx,ximage/webp`; `,;,;q=0,`; `image/avif; q=0.000` | JPEG |
| `CHROME`; `image/webp , image/avif ; q=0.1`; `image/avif;q=0.001`                           | AVIF |
| `image/webp,*/*`; `IMAGE/WEBP`; `text/html, image/webp;q=0.8`; `image/avif;q=0,image/webp`  | WebP |

A PNG, a WebP and an AVIF original asked with `*/*` keep their own type.

H5. **The right part.** By the middle pixel, with no `Accept`: `rect` 0,0,400,500 at 128 is 128×160
and red; 600,0,400,500 is blue, and with no width it is 400×500 and blue; the focal point 0.1, 0.5
at 128×128 is red, and 0.9, 0.5 is blue.

H6. **Keeping it**, at `width=64` with `image/webp`.

- One row, whole: `P1`, `width=64&height=32&fm=webp&q=75`, `signed` 0, `variants/` and the hash of
  the bytes sent, an ISO time not before the test. The file holds those bytes. Then remove the
  original from the disk: the second answer has the same headers and bytes and the row is the same.
- `width=64`; with `q=60`; with `height=64`; the same `width=64` on another asset `P2`; with a
  signed `rect` 0,0,500,250; with a signed focal point 0.1, 0.5; with that and `height=64`. That is
  six rows, and only the `rect` one and the last say `signed` 1. The focal point with no height
  shares the first row.
- That 2000×30 strip, asked both ways and in both orders of two visitors: the same two answers.
- Widths 1024, 1200 and 3840 of `P1` share one row, `width=1000&height=500&fm=webp&q=75`.
- A `readOnly` database, and apart a handler with no `variants`: 64 wide, no row, no file, nothing
  reported. A `readOnly` database still sends what is stored, with the original gone.
- **Every way to meet a row that is there.** A row for this variant naming a file that is not in
  the store, and a row `other`: after one request the first names the new file and keeps its
  `created_at`, and `other` and every `assets` row are as they were.
- Eight requests at once: eight 200s, one row, its file there, nothing reported.

H7. **When something fails.** The error thrown is
`new Error("EMFILE /secret/path", { cause: new Error("/deeper") })`.

| What fails                                                                     | Answer                                   | Reported                                              |
| ------------------------------------------------------------------------------ | ---------------------------------------- | ----------------------------------------------------- |
| `variants.get`                                                                 | 200, 64 wide; the row names the new file | 1                                                     |
| `variants.put`, by rejecting; apart, by throwing at once                       | 200; the row is as it was                | 1                                                     |
| the table `asset_variants` is dropped                                          | 200                                      | 2, `no such table`                                    |
| `originals.get`; apart, it gives `undefined`. Each with and without `width=64` | the 503                                  | 1 each, the second `<store key> is not in the store.` |
| the table `assets` is renamed                                                  | the 503                                  | 1                                                     |
| the original is text; apart, a 10×10 PNG whose row says 100×100                | the 500, and no row                      | 1 each                                                |
| `onError` throws; apart, there is none                                         | the 503                                  |                                                       |

Refusals are compared whole, so no path can be in one.

H8. `HEAD` has the status and headers of `GET`, and an empty body, for the original, `width=64`,
`w=64`, `P2/a.jpg` and `/nope`.

H9. A key that is empty, 31 characters, `undefined`, `null` or `7` throws the message of rule 29; 32
characters is accepted. `@reddoorla/cms-core` exports `createMediaHandler`, and none of
`snapParams`, `planPicture`, `makePicture`, `WIDTHS`.

H10. Another host, `X-Forwarded-Host` and a cookie do not change the redirect's headers. `Range`
and `If-None-Match` on an original still give 200.

### Existing tests that must change

`packages/sveltekit/src/index.test.ts`, K1: the list of runtime exports gains
`createMediaHandler`. Nothing else. If another test fails, stop and say so.

## Mutations to run before reporting

Apply each by hand, run the three test files, record red or green, restore. One that stays green
needs a new test, or a one-line reason why it changes nothing. "Then, apart" means one at a time.
The "Trial" column is what went red on the trial [M].

| #   | Mutation                                                                                                                   | Trial                                      | Result                       |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------- |
| E1  | Do not check the signature                                                                                                 | P3, H2                                     | red: 13 of 313               |
| E2  | Leave the focal point out of what is checked; then, apart, use a fixed id                                                  | P1 to P3, P6, H1, H5, H6; P1 to P3, P5, P6 | red: 13, 6 of 313            |
| E3  | Do not count the four signed names                                                                                         | P3                                         | red: 5 of 313                |
| E4  | Drop the pattern on `rect`; then, apart, accept one good focal value; then honour a signature of nothing                   | P3                                         | red: 7, 2, 1 of 313          |
| E5  | In `rect`, allow a width of 0; then, apart, a height of 0                                                                  | P3                                         | red: 1, 1 of 313             |
| E6  | Take the next step up when the width is a step already (`>` for `>=`)                                                      | nearly all                                 | red: 148 of 313              |
| E7  | Let a width over 3840 through                                                                                              | P2, P4                                     | red: 4 of 313                |
| E8  | Read `w` before `width`; then, apart, not at all; then `h` not at all                                                      | P2; P2, P4, P6, H2; P2, P4, H2             | red: 1, 13, 6 of 313         |
| E9  | Ignore `dpr`; then, apart, let it be 6                                                                                     | P2, P6; P2                                 | red: 7, 1 of 313             |
| E10 | Take any text as a number; then, apart, allow 0                                                                            | P2; P2, P4                                 | red: 9, 4 of 313             |
| E11 | Choose the nearest height by pixels, not by ratio                                                                          | P2                                         | red: 2 of 313                |
| E12 | Leave out the crop's own shape; then, apart, let a height be 0                                                             | P1 to P3, P5; P5                           | red: 8, 1 of 313             |
| E13 | Do not snap the height; then, apart, forget that the width moved                                                           | P2, P4; P2                                 | red: 15, 7 of 313            |
| E14 | Remove the shape 3:2; then, apart, 9:16; then the width 768                                                                | P2, P4; P1, P2, P4; P2, P4                 | red: 3, 3, 4 of 313          |
| E15 | Let `fit=max` crop; then, apart, `fit=clip`                                                                                | P2                                         | red: 1, 1 of 313             |
| E16 | Call 67.5 quality 60; then, apart, always use 75; then write `q=75`                                                        | P2; P1 to P4, H2, H6; nearly all           | red: 1, 11, 162 of 313       |
| E17 | Accept a name given twice as snapped; then, apart, a dropped name; then `w`, `dpr` and `auto`                              | P2; P2, P3, H2; P2, H2                     | red: 1, 1, 7 of 313          |
| E18 | Redirect for an unknown name                                                                                               | P1                                         | red: 2 of 313                |
| E19 | Leave `sig` out of the snapped query                                                                                       | P1, P2, P4 to P6, H1, H2, H5, H6           | red: 31 of 313               |
| E20 | Swap `fp-x` and `fp-y`                                                                                                     | P3, H5, H6                                 | red: 3 of 313                |
| E21 | Do not test for a `rect` past the right edge; then, apart, the foot; then do not cut it back                               | G1, G2                                     | red: 1, 1, 2 of 313          |
| E22 | Make small pictures larger; then, apart, only when a height is asked                                                       | G1, G2, H5, H6; G1, G2                     | red: 2, 7 of 313             |
| E23 | Keep AVIF over its limit; then, apart, move the limit to 8,290,000; to 8,300,000                                           | G2; G2, G3; G2                             | red: 1, 1, 1 of 313          |
| E24 | Remove the pixel limits; then, apart, the side's; make that 16,384; PNG's 24,000,000; WebP's 25,000,000; JPEG's 99,000,000 | G2                                         | red: 5, 2, 2, 3, 3, 2 of 313 |
| E25 | Ignore the focal point; then, apart, place it as `object-position` does; do not move the cut inside the area               | G1, G3, H5; G1; G1 to G3, H5               | red: 11, 3, 12 of 313        |
| E26 | Forget the area's `left` in the cut; then, apart, use `x` for both directions                                              | G1, G3; G1                                 | red: 2, 1 of 313             |
| E27 | Let a size of 0 through                                                                                                    | G2                                         | red: 2 of 313                |
| E28 | Cut to a shape when no height was asked                                                                                    | G2                                         | red: 4 of 313                |
| E29 | Leave `rect` out of `variant`; then, apart, `q`; then always write the focal point                                         | G1, H5, H6; G1, G2, H6, H7; G1, G2         | red: 7, 1, 3 of 313          |
| E30 | Call only a `rect` signed; then, apart, store `signed` 0 always                                                            | G1, H6; H6                                 | red: 5, 1 of 313             |
| E31 | Resize an animation; then, apart, answer `picture_failed` for one                                                          | G3, H1; H1                                 | red: 2, 2 of 313             |
| E32 | Remove `limitInputPixels`' value (`false`)                                                                                 | G3                                         | red: 2 of 313                |
| E33 | Do not `extract`                                                                                                           | G3, H5, H7                                 | red: 9 of 313                |
| E34 | AVIF at `effort: 4`                                                                                                        | G3                                         | red: 1 of 313                |
| E35 | Drop the quality from WebP; then, apart, JPEG; then AVIF's 40                                                              | G3                                         | red: 1, 1, 1 of 313          |
| E36 | Refuse `HEAD`; then, apart, send it a body                                                                                 | H8                                         | red: 5, 3 of 313             |
| E37 | Never redirect; then, apart, read `assets` first                                                                           | H2                                         | red: 7, 29 of 313            |
| E38 | Write the origin in `Location`; then, apart, 301; keep it for a year; drop its `nosniff`                                   | H2, H10; H2; H2; H2                        | red: 6, 7, 5, 5 of 313       |
| E39 | Do not compare the file name                                                                                               | H3                                         | red: 6 of 313                |
| E40 | Allow an id of 65 letters; then, apart, any name without a slash                                                           | H3                                         | red: 1, 6 of 313             |
| E41 | Look a variant up without the asset; then, apart, without the variant                                                      | H6; H5, H6                                 | red: 1, 2 of 313             |
| E42 | Write on a `readOnly` database                                                                                             | H6                                         | red: 1 of 313                |
| E43 | `DO NOTHING`; then, apart, no `ON CONFLICT`                                                                                | H6, H7                                     | red: 2, 3 of 313             |
| E44 | Do not put the file                                                                                                        | H6, H7                                     | red: 6 of 313                |
| E45 | Drop `Vary`; then, apart, `nosniff`; `sandbox`; `inline`                                                                   | H4; H1, H4; H1; H1                         | red: 14, 12, 1, 1 of 313     |
| E46 | Look the type up with `in`; then, apart, send any `mime` as it is                                                          | H1                                         | red: 1, 5 of 313             |
| E47 | Ignore `q=0` in `Accept`; then, apart, prefer WebP                                                                         | H4                                         | red: 2, 2 of 313             |
| E48 | Let a failure to keep reach the visitor; then, apart, a throwing `onError`                                                 | H7                                         | red: 3, 1 of 313             |
| E49 | Do not report a failed look-up; then, apart, a failed picture; then the rest                                               | H7                                         | red: 2, 2, 5 of 313          |
| E50 | Answer 404 for an original that is not in the store                                                                        | H7                                         | red: 2 of 313                |
| E51 | Keep refusals for a year                                                                                                   | H3, H7                                     | red: 40 of 313               |
| E52 | Resize a picture whose row has no size                                                                                     | H1                                         | red: 1 of 313                |
| E53 | Accept a key of any length above 0                                                                                         | H9                                         | red: 1 of 313                |

**What the trial showed [M].** 282 tests (151, 43 and 88), five runs of five, about 10 s a run. 112
single mutations were run, every one in these 53 rows among them, and all 112 end red. On the first
pass one stayed green, the second half of E9: 320 times 5 and 320 times 6 reach the same step. The
row in P2 now uses 128. Three things came out of the trial and are in the rules: sharp's
default AVIF effort is some ten times slower than 2 and may not fit a function's 60 s [I], sharp's timer does not stop an AVIF, and a PNG of noise at
14.7 megapixels is 34 MB, which is why PNG has a limit of its own. Two boundary heights in P2, and
the tail of a cut-back `rect` in G1, were first written wrong and are corrected here.

| One picture, one core, its own process      | Time  | Peak memory |
| ------------------------------------------- | ----- | ----------- |
| JPEG of 48 megapixels to AVIF 2560×1920     | 1.1 s | 278 MB      |
| The same to WebP 3840×2880                  | 1.4 s | 196 MB      |
| WebP of 48 megapixels to WebP 3840×5120     | 3.7 s | 483 MB      |
| PNG 3840×2160 to AVIF, the same size        | 2.9 s | 389 MB      |
| **AVIF of 48 megapixels to WebP 3840×2880** | 3.9 s | **955 MB**  |

**Not run.** Netlify, its edge cache and its function's own memory and speed; hosted Turso; the
real `0002_tables` and `sign.ts` (the trial had copies written from the briefs, with only the two
asset tables); the line in `packages/sveltekit` and test K1; a real photograph, or CalTex's
originals; a browser.

## What the later tasks get

- **`apps/demo` and the deploy.** Until the database exists, pass the seeded file opened
  `readOnly`, and no `variants`. Send the response as a stream: a buffered function answer stops at
  6 MB, and an original can be 20 MB [M, `verification.md` claim 7]. **Set the edge cache's key
  before the address is public**: Netlify puts the whole query in it by default [M, claim 18], so
  it must be told to use only rule 5's names and to keep `Accept` apart, or a browser without AVIF
  could be sent one [I]. Give the function more than 1 GB, or take the memory of a large AVIF
  original as known. Record the time cold and warm.
- **The demo's image check** ("every candidate returns the ladder width, or the original's where
  smaller"): "the original's" is the crop's when there is one, and CalTex's 13 SVGs come back as
  they are.
- **The store in Blobs** needs only `get` and `put` as `OriginalsStore` has them, read with strong
  consistency.
- **Phase 3** adds the caps (200 a side, by `signed`), the nearest stored width past a cap (snap and plan
  the same request at each other width of rule 8, and look those `variant`s up. Do not compare the
  rest of the text: one shape's `&fit=crop` comes and goes with a pixel of rounding), and the rate limit on
  making. Until then one asset can be made to hold at most a few hundred uncropped pictures: 210
  addresses, each in up to three formats [M, test P4].
- **`onError`** may log what it is given, and must not put an error's `cause` or message in any
  answer.
- **The focal-point picker** writes a share of the crop, 0 to 1, with at most four decimals.

## Spec corrections owed

For the lead. Do not edit the spec in this task.

- **Section 9 and the plan's item 6, "without a database".** An address cannot be answered without
  the `assets` row. It means "with a read-only one" (decision 1).
- **Section 9, the shapes.** The crop's own shape is in the list, but not the whole picture's own,
  which only the database knows. A 5:4 picture asked for at its own width and height is cut to 4:3.
  A site that sends only a width, as Prismic's helpers do, is not touched.
- **Section 9, width and height together.** They always crop here. imgix's default (`fit=clip`)
  does not: it fits the picture inside the box [M, the note in the starter's `image.ts`]. A site
  that sends both and no `fit` will see a difference.
- **Section 9 does not say** what the widths and the two qualities are, what `fm`, `auto` and `fit`
  do, that a focal point is a share of the crop, that the file name must match, that GIFs and
  animations are not resized, or how `variant` is written. Rules 8 to 13, 17 and 18 do.
- **Section 9 and the plan's "every candidate is the ladder width".** Not for a very large one: over
  24 megapixels (a 3840-wide picture taller than 6,250) it is made smaller, and a PNG sent as PNG,
  which no current browser asks for, over 4.9.
- **Section 14 and phase 3** put the edge cache's key in phase 3. The address is public from the
  first deploy, so it belongs in phase 0.
- **The importer's brief** says the client signs addresses "with `rect`". Spec 9 and task 05 sign
  the focal point too, and this task checks all three.

## Not built here

- Upload, the editor, the focal point on the page (`object-position`), Replace and Delete.
- The caps, the substitute width, the rate limit (phase 3, above).
- Netlify Blobs, `Netlify-Vary`, `durable`, host rules, `createCms`, the `handle` hook.
- Joining two requests for one picture into one: both make it, and one row results.
- Any change to `src/db/`, `src/client/`, `store.ts`, `clean.ts` or `sign.ts`, or to a file not
  listed.

## Done when

- `pnpm format && pnpm verify` passes in `reddoor-cms/`, on Node 24.
- No existing test had to change but K1.
- The three new test files pass five runs of five, with the network off.
- The mutation table in `docs/tasks/06-media-endpoint.md` is filled in.
- The work is one commit on the task branch, not pushed, with the trailer lines given in your
  instructions.

Tests run from the workspace root: `pnpm exec vitest run packages/core/src/media`. If sharp, SQLite
or Kysely cannot do something this file asks for, stop and say so with the evidence instead of
bending a test.

## Report (under 300 words)

A short table: test counts; mutations red out of run, naming each that stayed green and why; lines
of source; and every place you departed from this file with the reason. No narrative.
