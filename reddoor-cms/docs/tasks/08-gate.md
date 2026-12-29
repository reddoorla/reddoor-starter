# Task 08: the gate every `/cms` request goes through

Phase 1, item 2 of the plan and the matrix of item 4 (reddoorla/reddoor-workspace
`plans/2026-12-23-reddoor-cms/`; spec sections 1, 5.1, 6 and 7; decisions D1a, D22 and D23; threat rows
4, 7, 16 and 17). Packages: `packages/core` and `packages/sveltekit`. Test-first. No screens.

`createGate` answers everything under `/cms` and `/preview` but `/cms/media`. It holds one table of
routes. A request that no row of the table names gets 404. For the others it checks, in one fixed
order, the host, the method, the content type, the origin, who is asking and what they may do, and
only then runs the route's handler. It puts the same headers on every answer.

**Nobody can sign in yet, and how they will is not decided.** The gate is given a function,
`identify`, that says who a request is from. In this task `createCms` passes one that always says
"nobody". Make no user or session table, no cookie, and no public option for `identify`.

**It is two PRs.** 08a is the gate (rules 1 to 22, tests R, P, G and S). 08b is `src/limits/`, counts
in the `limits` table and the client's address (rules 23 to 28, tests L and A). Neither uses the
other, so they can be built side by side. Your instructions say which one you are building; do only
that one. The trial's source came to about 440 lines for 08a and 70 for 08b [M]. Past 550 and 100 you
are adding something this file does not ask for.

Before you start, check these. If one is missing, stop and say so.

- `packages/sveltekit/src/create-cms.ts` exports `createCms`, and answers `/cms/api/v1/health`.
- `packages/core/src/db/schema.ts` exports `Role` and `LimitsTable`.
- 08b: `packages/core/src/client/client-fix1.test.ts` has `startServer`, which starts a local `sqld`.

Marks: **[M]** measured on 2026-12-26, on a trial of this task in a scratch copy of `283732d` (Node
24.24.0, SvelteKit 3.7.0, adapter-netlify 7.1.2, sqld 0.24.32, Chromium). Every row of every table of
tests below was run there, over `file:` and `sqld` where a database is used. **[I]** inferred.

Use Node 24. Make no network call but `pnpm install`. Read no `TURSO_…` variable. There is no new
dependency.

## What to build

### Files

| File                                                            | PR   | Change                                                                                     |
| --------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------ |
| `packages/core/src/gate/roles.ts`                               | a    | New. The roles, the matrix, `refusal`                                                      |
| `packages/core/src/gate/routes.ts`                              | a    | New. What a row is, `matchPath`, `checkRoutes`                                             |
| `packages/core/src/gate/headers.ts`                             | a    | New. `gateHeaders`                                                                         |
| `packages/core/src/gate/gate.ts`                                | a    | New. `createGate`, `errorResponse`                                                         |
| `packages/core/src/gate/index.ts`                               | a    | New. The exports listed below                                                              |
| `packages/core/src/gate/{roles,routes,gate,gate-extra}.test.ts` | a    | New. Tests R, P and G                                                                      |
| `packages/sveltekit/src/routes.ts`                              | a    | New. `cmsRoutes`, the list of what is served                                               |
| `packages/sveltekit/src/{routes,routes-extra}.test.ts`          | a    | New. Tests S                                                                               |
| `packages/sveltekit/src/create-cms.ts`                          | a    | Rule 21                                                                                    |
| `packages/sveltekit/src/create-cms-extra.test.ts`               | a    | One change, "Existing tests that must change"                                              |
| `packages/core/src/limits/limits.ts`, `address.ts`, `index.ts`  | b    | New                                                                                        |
| `packages/core/src/limits/{limits,address}.test.ts`             | b    | New. Tests L and A                                                                         |
| `packages/core/src/index.ts`                                    | both | One line each: `export * from "./gate/index.ts";` and `export * from "./limits/index.ts";` |
| `docs/tasks/08-gate.md`                                         | both | This file, with your rows of the mutation table filled in                                  |

`packages/sveltekit/src/index.ts` does not change: a site has no use for the gate.

### The public API of 08a

```ts
// gate/roles.ts. `Role` is imported from ../db/schema.ts, which has it already.
export const ROLES: readonly Role[]; // "viewer", "editor", "publisher", "admin", in this order
export type Who =
  | { kind: "person"; id: string; role: Role }
  | { kind: "token"; id: string; role: Role; scope: "full" | "export" }; // role: its ceiling
export const ACTIONS: { … }; // rule 1, `as const satisfies Record<string, ActionRow>`
export type Action = keyof typeof ACTIONS;
export type Access = "open" | "signedIn" | Action;
export function refusal(who: Who, access: Exclude<Access, "open">): string | undefined;

// gate/routes.ts
export const METHODS: readonly ["GET", "POST", "PUT", "PATCH", "DELETE"];
export type Method = (typeof METHODS)[number];
export interface GateContext {
  request: Request;
  url: URL;
  params: Readonly<Record<string, string>>;
  who: Who | null; // null on an open route, which never asks
  nonce: string; // the one in this answer's Content-Security-Policy
}
export interface GateRoute {
  method: Method;
  path: string;
  access: Access;
  body?: "json" | "bytes"; // what a write sends; left out, it is "json"
  handler: (context: GateContext) => Response | Promise<Response>;
}
export function matchPath(pattern: string, path: string): Record<string, string> | undefined;
export function checkRoutes(routes: readonly GateRoute[]): void;

// gate/headers.ts
export type Area = "cms" | "preview";
export function gateHeaders(
  area: Area, nonce: string, publicOrigin: string, from: Headers, cookies: readonly string[],
): Headers;

// gate/gate.ts
export type Credential = { kind: "cookie"; cookie: string } | { kind: "token"; token: string };
export interface Identity {
  who: Who;
  setCookie?: readonly string[]; // whole Set-Cookie values to send with the answer
}
export type Identify = (credential: Credential) => Promise<Identity | null>; // null is nobody
export interface GateOptions {
  routes: readonly GateRoute[];
  editorOrigin: string;
  publicOrigin: string;
  identify: Identify;
  report: (error: unknown) => void; // must not throw; createCms's own does not
}
export type Gate = (request: Request, url: URL) => Promise<Response>;
export function createGate(options: GateOptions): Gate;
export function errorResponse(
  status: number, code: string, message: string, field?: string,
): Response;
```

`gate/index.ts` exports all of these but `matchPath`, `checkRoutes`, `gateHeaders` and `Area`. It does
not export `Role`: `db/schema.ts` does, and a second one stops the build [M].

```ts
// packages/sveltekit/src/routes.ts
export interface RouteParts {
  db: Db;
  report: (error: unknown) => void;
}
export function cmsRoutes(parts: RouteParts): readonly GateRoute[];
```

## The rules of 08a

### Who may do what

1. **`ACTIONS` is spec section 7's table**, one entry for each of its 23 rows, in its order. `least` is
   the lowest role that may; every role above it may too. `by` is who may at all.

   | Action              | The spec's row                                                 | `least`   | `by`   |
   | ------------------- | -------------------------------------------------------------- | --------- | ------ |
   | `see`               | See drafts, previews, releases, history, media, checks         | viewer    | both   |
   | `comment`           | Comment                                                        | viewer    | both   |
   | `resolveComment`    | Resolve a comment                                              | editor    | both   |
   | `editPage`          | Create a page, duplicate one, edit a draft, change an address  | editor    | both   |
   | `discardDraft`      | Discard a draft                                                | editor    | both   |
   | `restoreVersion`    | Restore a version (as a draft)                                 | editor    | both   |
   | `takeLock`          | Take a page's lock when it is free, or from your own other tab | editor    | both   |
   | `takeOverLock`      | Take over a lock from someone else                             | publisher | both   |
   | `arrangeRelease`    | Create a release, move a page between releases, ask for review | editor    | both   |
   | `editMedia`         | Upload media, edit an asset, replace it, delete (hide) it      | editor    | both   |
   | `approve`           | Approve, ask for changes                                       | publisher | both   |
   | `publish`           | Publish, schedule, cancel a schedule, roll back                | publisher | both   |
   | `rebuild`           | Rebuild ("Try again")                                          | publisher | both   |
   | `unpublish`         | Unpublish, archive, bring back                                 | publisher | both   |
   | `people`            | See people; invite and remove viewers and editors              | publisher | person |
   | `invites`           | See pending invites; cancel one a publisher sent               | publisher | person |
   | `cancelAdminInvite` | Cancel an invite an admin sent                                 | admin     | person |
   | `managePublishers`  | Invite publishers and admins, remove them, change roles        | admin     | person |
   | `makeSignInLink`    | Make a new sign-in link for an existing person                 | admin     | person |
   | `confirmHeld`       | Confirm a held person or token after a restore                 | admin     | person |
   | `uploadSvg`         | Upload SVG and `.riv`                                          | admin     | both   |
   | `administer`        | Tokens, settings, the audit log                                | admin     | person |
   | `export`            | Export                                                         | admin     | export |

   `both` is a person or a token. `person` is never a token, whatever its role. `export` is a token
   with the scope `export` and nobody else, an admin included; its `least` is there for the table and
   is not looked at.

2. **`refusal(who, access)`** gives `undefined` when they may, else the sentence for the person. The
   first line that fits:

   | When                                                            | Sentence                                                                                            |
   | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
   | `by` is `export`, and it is not a token with the scope `export` | `Only an export token can do this.`                                                                 |
   | `by` is `export`, and it is one                                 | may, whatever its role                                                                              |
   | a token, and `by` is `person`                                   | `A token can't do this.`                                                                            |
   | a token whose scope is not exactly `full`                       | `This token can only export.`                                                                       |
   | the role is below `least`                                       | `You need to be a publisher to do this.`, with `a viewer`, `an editor`, `a publisher` or `an admin` |

3. `signedIn` counts as `least: "viewer"`, `by: "person"`: what everyone may do with their own sign-in.
4. **A role that is not one of the four may do nothing**, not even `see`. Compare places in `ROLES`,
   `indexOf(role) >= indexOf(least)`, so that an unknown one is at -1. Never index an object with it.

### The table of routes

5. **A path in the table** starts with `/cms` or `/preview`, is not `/cms/media` or under it, and each
   later segment is one of three: lower-case letters, digits, `.`, `_` and `-`, starting with a letter
   or digit; a `:name`; or, as the last one only, `*`.
6. **`matchPath` compares the raw path and decodes nothing.** A plain segment must be equal. A `:name`
   takes 1 to 64 of `A-Z a-z 0-9 _ -`, which covers our ids and Prismic's. A `*` takes all the rest as
   it is written, at least one character, and gives it as `rest`. Nothing else matches: not another
   case, not a `/` more at the end, not `//`, not an encoded letter.
7. **`checkRoutes` refuses a table in which one path finds two different rows' paths**, whatever their
   methods, and two rows with the same path and method. So the order of the table never matters. The
   same path with another method is fine, and so is a `:name` beside a plain segment it cannot take,
   such as `index.html`. A name used twice in one path, `:rest` beside a `*` included, is not a path
   the gate can serve: the first value would be lost. `createGate` calls it, so a bad table fails when the site
   starts. The messages:
   - `Not a path the gate can serve: /cms/X`
   - `Two routes answer one request: GET /cms/x/:id and GET /cms/x/new`, the earlier row first

   All the routes of spec section 5.1 pass together, with nine pages beside them such as `/cms`,
   `/cms/pages/:id`, `/cms/app/*` and `/preview/*` [M].

### The order of an answer

8. **The checks run in this order, and the first that fails answers.** `url` is SvelteKit's
   `event.url`.

   | #   | Check                                                                              | Else                                  |
   | --- | ---------------------------------------------------------------------------------- | ------------------------------------- |
   | 1   | `url.host` is exactly the host of `editorOrigin`                                   | 404 `not_found`                       |
   | 2   | The path of `request.url` is `url.pathname` (rule 10)                              | 404 `not_found`                       |
   | 3   | A row has this path                                                                | 404 `not_found`                       |
   | 4   | A row with this path has this method; `HEAD` counts as `GET`                       | 405 `method_not_allowed`              |
   | 5   | A write (any method but `GET` and `HEAD`) has the right content type (rule 11)     | 415 `content_type`                    |
   | 6   | A write has the right origin (rule 12)                                             | 403 `bad_origin`                      |
   | 7   | The row is `open`: run the handler now, with `who: null`; `identify` is not called |                                       |
   | 8   | The request shows a credential, and `identify` knows it (rule 13)                  | 401 `not_signed_in`                   |
   | 9   | `refusal(who, access)` is `undefined`                                              | 403 `not_allowed`, with that sentence |
   | 10  | Run the handler                                                                    |                                       |

   Never call `identify` before check 8: a request from another site must not reach the session's row.

9. **The bodies**, each through `errorResponse`: JSON, `{ "error": { "code", "message" } }`, and `field`
   as a third key only when it is given.

   | Code                 | Message                                                                                                                    |
   | -------------------- | -------------------------------------------------------------------------------------------------------------------------- |
   | `not_found`          | `There is nothing at this address.`                                                                                        |
   | `method_not_allowed` | `Only GET and HEAD are answered here.`; `Only POST is answered here.`; `Only GET, HEAD, PUT and DELETE are answered here.` |
   | `content_type`       | `Send this as application/json.`, or `… application/octet-stream.`                                                         |
   | `bad_origin`         | `This was not sent from the editor.`                                                                                       |
   | `not_signed_in`      | `Sign in to do this.`                                                                                                      |
   | `server_error`       | `Something went wrong. Try again.`                                                                                         |

   A 405 also has `Allow`, with the methods of that path's rows in the order `GET, HEAD, POST, PUT,
PATCH, DELETE`. `HEAD` is there when `GET` is. `OPTIONS` is a 405 like any other: no CORS header is
   ever sent.

10. **Why check 2.** SvelteKit rewrites `event.url`: it strips `/__data.json`, and for its remote
    requests it takes the path from the header `x-sveltekit-pathname`. So a request
    for one path could be answered as another. With the check, the built function answered both kinds
    with 404 [M].
11. **The content type** of a write with a `json` body, the default, and of every bodiless one, is
    `application/json`, alone or with `; charset=utf-8` (one space or none after the semicolon), in any
    case. For a `bytes` body it is exactly `application/octet-stream`, in any case. Any other, and a
    missing one, is refused. Test the whole header, never how it begins.
12. **The origin** of a write is the `Origin` header, equal to `new URL(editorOrigin).origin`. Missing,
    `null` and empty are refused. `Referer` is never looked at. **One kind of write is let off: one with
    an `Authorization` header on a row that is not `open`**, because check 8 then takes no cookie. A
    write to an `open` row always needs the origin.
13. **A request shows one credential, never two.**
    - With an `Authorization` header, whatever it holds, the cookie is not looked at. The header must be
      `Bearer`, in any case, one space, and one run of printable ASCII with no space in it. Then
      `identify` gets `{ kind: "token", token }`. Otherwise it is a 401 and `identify` is not called.
    - Without it, and with a `Cookie` header, `identify` gets `{ kind: "cookie", cookie }`, the header
      whole.
    - With neither it is a 401, and `identify` is not called.
    - An answer of the other kind than was asked (a person for a token, a token for a cookie) is a 401,
      and its cookies are not sent.

### Every answer

14. **The gate builds each answer's headers itself.** Of a handler's own it keeps `Content-Type`,
    `Location`, `Allow`, `Retry-After` and every `Set-Cookie`. All others are dropped, so no handler can
    loosen a rule or add a CORS header. Then it sets these on every answer, errors included:

    | Header                       | Value         |
    | ---------------------------- | ------------- |
    | `Cache-Control`              | `no-store`    |
    | `X-Robots-Tag`               | `noindex`     |
    | `X-Content-Type-Options`     | `nosniff`     |
    | `Referrer-Policy`            | `same-origin` |
    | `Cross-Origin-Opener-Policy` | `same-origin` |
    | `Content-Security-Policy`    | rule 15       |

15. **The two policies.** A path that is `/preview` or under it gets the second; any other gets the
    first. The area comes from the path, so the 404 of a wrong host has them too. `<nonce>` is 16 new
    random bytes for each answer, as base64, and is `context.nonce`. `<public>` is
    `new URL(publicOrigin).origin`. Join with `"; "`, in this order:

    ```text
    /cms                                    /preview
    default-src 'none'                      default-src 'none'
    script-src 'nonce-<nonce>'              script-src 'nonce-<nonce>'
    style-src 'self' 'nonce-<nonce>'        style-src 'self' 'unsafe-inline'
    img-src 'self' <public>                 img-src 'self' data: <public>
    font-src 'self'                         media-src 'self' <public>
    connect-src 'self'                      font-src 'self' data:
    frame-src 'self'                        connect-src 'self'
    base-uri 'none'                         base-uri 'none'
    form-action 'none'                      form-action 'none'
    frame-ancestors 'none'                  frame-ancestors 'self'
    ```

    `'unsafe-inline'` is for the preview's styles alone: a site's components write `style` attributes. A
    nonce beside it would switch it off, so there is none.

16. **`identify`'s cookies** go on every answer made after check 8, a 403 and a 500 included. They come
    before the handler's own, so that signing out beats a session's new expiry.
17. `HEAD` runs the `GET` row's handler and sends its status and headers with no body. The body the
    handler made is cancelled, so that what it streams from is let go.
18. **What throws.** A handler or an `identify` that throws or rejects, and a handler's answer that
    cannot be sent (`undefined`, `Response.error()`), give a 500 with the area's headers. `report` gets
    the error, once. Nothing of it is in the answer. A cookie of `identify` that no header can hold is
    such an error too, and what is reported does not repeat it. So the gate never rejects.

### In `packages/sveltekit`

19. **`cmsRoutes` is the one list of what the hook serves** under `/cms` and `/preview`, `/cms/media`
    aside. It has one row: `GET /cms/api/v1/health`, `open`.
20. **Health does what it did** (rule 5 of `07-demo.md`): it reads one row of `documents`; 200
    `{"database":true}`; when that throws, 503 `{"database":false}` and `report` gets the error. The 405
    now comes from the gate.
21. **`createCms`** makes the gate after its own checks of the origins, with `cmsRoutes({ db, report })`,
    `identify: async () => null` and its wrapped `report`. Its `handle` becomes:

    | Path                                                                | Host             | Answer                   |
    | ------------------------------------------------------------------- | ---------------- | ------------------------ |
    | under `/cms/media`                                                  | public or editor | as now                   |
    | anything else under `/cms` or `/preview`, and media on another host | any              | `gate(request, url)`     |
    | everything else                                                     | any              | `resolve(event)`, as now |

    Delete what this leaves unused: `HEALTH`, the two bodies, `plainHeaders`, `health` and `notFound`.

22. `CmsOptions` does not change. Say in a comment beside `identify` that nobody is signed in until the
    sign-in task.

## The rules of 08b

```ts
// limits/limits.ts
export interface Limit {
  name: string; // what is counted, such as "mail-address"
  max: number;
  windowMs: number;
}
export interface Taken {
  key: string;
  windowEndsAt: string;
}
export function takeLimit(
  db: Db,
  limit: Limit,
  value: string,
  now?: Date,
): Promise<Taken | undefined>;
export function giveBack(db: Db, taken: Taken): Promise<void>;

// limits/address.ts
export function clientAddress(request: Request): string;
```

`limits/index.ts` exports all five names.

23. **`takeLimit` counts one try.** It gives a `Taken` when the try is allowed and `undefined` when the
    window is full. A refused try changes nothing. The first try of a key opens a window that ends
    `windowMs` later; the first try at or after that moment opens a new one, from 1.
24. **It is one statement**, so that two connections cannot both take the last try. This one was tried
    over a file and `sqld` [M]:

    ```sql
    INSERT INTO limits (key, count, window_ends_at) VALUES (:key, 1, :end)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN window_ends_at <= :now THEN 1 ELSE count + 1 END,
      window_ends_at = CASE WHEN window_ends_at <= :now
        THEN excluded.window_ends_at ELSE window_ends_at END
    WHERE window_ends_at <= :now OR count < :max
    RETURNING window_ends_at
    ```

    No row back means refused. Run it with Kysely's `sql` on `db.kysely`. Times are `toISOString()`. Do
    not read first and write after: that let more than 20 of 60 through [M, mutation B1].

25. **The key** is the limit's name, `:`, and the SHA-256 of the value in hex. So a value of any length
    makes a short key, and no address of a person is in the table. The caller makes the value uniform
    first (an email in lower case).
26. **A database error is thrown on**, never taken as allowed. A `max` or `windowMs` that is not a whole
    number from 1 is a `RangeError` before the database is asked:
    `A limit needs a max and a windowMs that are whole numbers from 1.` Say in a comment that it must
    not be called inside a transaction: on `db.kysely` it would wait for that transaction forever, and a
    rollback would undo the count.
27. **`giveBack`** takes one off, for a limit that counts wrong tries: the caller counts the try before
    it compares, and gives it back when it was right. One `UPDATE`, only where the key and
    `window_ends_at` are those of the `Taken` and `count` is above 0.
28. **`clientAddress`** is the header `x-nf-client-connection-ip` when `node:net`'s `isIP` accepts all of
    it, in lower case. Anything else is `unknown`, and all such requests share one count. No other
    header is read: not `X-Forwarded-For`, `X-Real-IP`, `Client-IP` or `Forwarded`.

## Settled; do not re-rate

Reviewers: these are choices already made. A finding that reopens one is a `decision`, not a defect. A
defect in how one is carried out is still a defect.

**From the spec and the decisions:**

| #   | Decided                                                                                                     | Where                                      |
| --- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 1   | Four roles, each with all the rights of those below; the table itself                                       | Spec 7; D22                                |
| 2   | A token gets 403 on people, tokens and settings, whatever its role                                          | Spec 7; D23                                |
| 3   | An export token reaches the export and nothing else, and no other token reaches it                          | Spec 7; D34                                |
| 4   | Host compared exactly with a value from the code; forwarded-host headers ignored; 404 elsewhere             | Spec 1; D1a                                |
| 5   | `application/json` on every write, a bodiless `DELETE` too; bytes for upload parts                          | Spec 5.1                                   |
| 6   | An exact `Origin` on cookie writes; cookie or token, never both; no CORS header                             | Spec 5.1                                   |
| 7   | The error's shape; 403 for a role, 404 for an id                                                            | Spec 5.1                                   |
| 8   | `no-store`, `noindex`, `nosniff`, `Referrer-Policy: same-origin`, a CSP with nonces, and who may frame what | Spec 6 and 7                               |
| 9   | "You need to be a publisher to do this."                                                                    | Spec 2.10                                  |
| 10  | Limits in the `limits` table, with its three columns; Netlify's header and never `X-Forwarded-For`          | Spec 3 and 7                               |
| 11  | `/cms/media` keeps its own headers and answers on both hosts                                                | Spec 1 and 9; rule 4 of `07-demo.md`       |
| 12  | A site's routes under `/%63ms` are the site's own affair                                                    | "What the later tasks get" in `07-demo.md` |

**Settled by the brief writer** (the rows marked * are also in "For the lead"):

| #   | Decided                                                                                                                                                        | Why                                                                                                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 13  | Two PRs                                                                                                                                                        | The gate needs no database and the counts need no gate. Together they pass 1,500 lines with their tests                              |
| 14  | A table in which two paths can meet is refused, instead of "the first row wins"                                                                                | A row added above another could otherwise open it without a word                                                                     |
| 15  | Every other header of a handler is dropped                                                                                                                     | A list of what is allowed. A later task that needs one more adds it to the list, in a reviewed line                                  |
| 16  | A row names the least it needs. What depends on the object (whose invite, which role is invited, whose lock) the handler checks itself, with `refusal(who, …)` | The gate does not read the database                                                                                                  |
| 17  | 401 for a path that exists, 404 for one that does not, also to nobody                                                                                          | The list of paths is in a public repository                                                                                          |
| 18  | * The origin is checked on `open` writes too                                                                                                                   | Sign-in, setup and opening an invite are writes with no session yet. Without it another site could sign a visitor in as someone else |
| 19  | * The two policies, directive by directive                                                                                                                     | The spec names only some of them                                                                                                     |
| 20  | * `nosniff` and `Referrer-Policy` on `/preview` too                                                                                                            | Section 6 does not list them; threat row 11 is about referrers                                                                       |
| 21  | * A fixed window, not a sliding one                                                                                                                            | The table has one count and one end                                                                                                  |
| 22  | * `unknown` as one shared address                                                                                                                              | It fails closed. On Netlify the header is always there [I]                                                                           |
| 23  | Refused tries are not counted                                                                                                                                  | The count is then exact for `giveBack`, and an attack makes no writes but the first ones                                             |
| 24  | `createCms` has no option for `identify`                                                                                                                       | A site could otherwise switch sign-in off                                                                                            |

## Tests that are the gate

ESLint refuses `any`, in tests too. Assert whole values, never a bare `toThrow()`. **Type the expected
tables by hand.** A test that builds what it expects from `ACTIONS` or `cmsRoutes` proves nothing.

### Tests R: `roles.test.ts`

R1. `Object.keys(ACTIONS)` is the 23 names, in order; `ROLES` is the four.

R2. **Every cell.** For each action a typed row such as `["publish", "--PA", "both"]`, where the
letters are the spec's ticks for Viewer, Editor, Publisher and Admin. For each of the four roles, as a
person, as a token with the scope `full` and as one with `export`: 23 × 12 answers, each `undefined`
or the whole sentence.

| `by`     | Person                              | Token, `full`            | Token, `export`               |
| -------- | ----------------------------------- | ------------------------ | ----------------------------- |
| `both`   | the cell                            | the same                 | `This token can only export.` |
| `person` | the cell                            | `A token can't do this.` | `A token can't do this.`      |
| `export` | `Only an export token can do this.` | the same                 | may, in all four roles        |

R3. `signedIn`: the four roles as a person may; an admin's token of either scope gets
`A token can't do this.`

R4. A role of `"owner"`, `""`, `"Admin"`, `"constructor"`, `"__proto__"`, `undefined`, `null` and `3`:
`see` and `signedIn` as a person, and `see` as a token, each give
`You need to be a viewer to do this.`

R5. An admin's token with a scope of `""`, `"Full"`, `"all"` and `undefined`: refused on `see` with
`This token can only export.`, and on `export` with `Only an export token can do this.`

### Tests P: `routes.test.ts` in `packages/core`

P1. **`matchPath`**, the whole answer:

| Pattern           | Path                                                                       | Gives                    |
| ----------------- | -------------------------------------------------------------------------- | ------------------------ |
| `/cms`            | `/cms`                                                                     | `{}`                     |
| `/cms`            | `/cms/`, `/CMS`, `//cms`                                                   | nothing                  |
| `/cms/x`          | `/cms/x`                                                                   | `{}`                     |
| `/cms/x`          | `/cms/x/`, `/cms//x`, `/cms/%78`, `/cms/x/y`                               | nothing                  |
| `/cms/x/:id`      | `/cms/x/aB_-9`                                                             | `{ id: "aB_-9" }`        |
| `/cms/x/:id`      | 64 letters; 65 letters                                                     | the id; nothing          |
| `/cms/x/:id`      | `/cms/x`, `/cms/x/`, `/cms/x/a/`, `/cms/x/a.b`, `/cms/x/a%2Fb`, `/cms/x/é` | nothing                  |
| `/cms/x/:id/y/:n` | `/cms/x/a/y/2`                                                             | `{ id: "a", n: "2" }`    |
| `/preview/*`      | `/preview/a/b.c%20d/`                                                      | `{ rest: "a/b.c%20d/" }` |
| `/preview/*`      | `/preview`, `/preview/`                                                    | nothing                  |

P2. **`checkRoutes` takes** each of these tables:

- `GET /cms`, `GET /cms/*`, `GET /preview`, `GET /preview/*`
- `GET /cms/x/:id`, `PUT /cms/x/:id`, `GET /cms/x`, `GET /cms/x/:id/y`
- `GET /cms/x/:id/y`, `GET /cms/x/:id/z`, `GET /cms/xy/a`
- `GET /cms/x.json`, `GET /cms/api/v1/sign-in`

P3. **It refuses** each of these pairs, after a row `GET /preview`, with rule 7's second message:

| Earlier            | Later              |
| ------------------ | ------------------ |
| `GET /cms/x`       | `GET /cms/x`       |
| `GET /cms/x/:id`   | `GET /cms/x/new`   |
| `GET /cms/x/new`   | `PUT /cms/x/:id`   |
| `GET /cms/x/:id`   | `GET /cms/x/:name` |
| `GET /cms/*`       | `GET /cms/x`       |
| `GET /cms/x/:id/y` | `GET /cms/x/*`     |
| `GET /cms/x/:id/y` | `GET /cms/:a/b/y`  |

P4. **It refuses** each of these paths, with rule 7's first message: `/`, `cms`, `/x`, `/cmsx`, `/cms/`,
`/cms//x`, `/cms/X`, `/cms/*/x`, `/cms/x*`, `/cms/:`, `/cms/:Id`, `/cms/a:id`, `/cms/%78`, `/cms/..`,
`/cms/media`, `/cms/media/*`.

### Tests G: `gate.test.ts`

`EDITOR` is `https://demo.example.app`, `PUBLIC` is `https://www.example.com`. Every handler notes its
context and answers 200 `done` as `text/plain`. `identify` notes what it is given. The cookie `s=admin`
is an admin (id `p1`) and `Bearer admin` an admin's token (id `t1`), and so for each role;
`Bearer admin.export` has the scope `export`. Anything else is nobody. The table:

| Method and path                           | Access      |
| ----------------------------------------- | ----------- |
| `GET /cms/open`, `POST /cms/open`         | `open`      |
| `GET /cms/mine`                           | `signedIn`  |
| `GET /cms/pages/:id`                      | `see`       |
| `PUT /cms/pages/:id`                      | `editPage`  |
| `DELETE /cms/pages/:id`                   | `publish`   |
| `POST /cms/only`                          | `comment`   |
| `PUT /cms/parts/:n`, with `body: "bytes"` | `editMedia` |
| `GET /preview/*`                          | `see`       |

Below, **J** is `Content-Type: application/json`, **W** is J with `Origin: EDITOR`, **c:x** the cookie of
role x, **b:x** its token.

G1. **The order.** Each row: status, code and message; how often `identify` was asked; the handler ran
once for 200 and never otherwise; nothing reported.

| Request                     | Headers                                | Answer                                                   | Asked |
| --------------------------- | -------------------------------------- | -------------------------------------------------------- | ----- |
| `GET /cms/open`             | none; b:admin                          | 200                                                      | 0     |
| `GET /cms/nothing`          | c:admin                                | 404                                                      | 0     |
| `GET /cms/open/__data.json` | none                                   | 404                                                      | 0     |
| `POST /cms/nothing`         | none                                   | 404                                                      | 0     |
| `POST /cms/mine`            | none                                   | 405, `Only GET and HEAD are answered here.`              | 0     |
| `GET /cms/only`             | none                                   | 405, `Only POST is answered here.`                       | 0     |
| `OPTIONS /cms/pages/a`      | `Origin: https://evil.example`         | 405, `Only GET, HEAD, PUT and DELETE are answered here.` | 0     |
| `POST /cms/open`            | none                                   | 415, JSON                                                | 0     |
| `POST /cms/open`            | J                                      | 403 `bad_origin`                                         | 0     |
| `POST /cms/open`            | J, b:admin                             | 403 `bad_origin`                                         | 0     |
| `POST /cms/open`            | W                                      | 200                                                      | 0     |
| `GET /cms/mine`             | none                                   | 401                                                      | 0     |
| `GET /cms/mine`             | c:nobody                               | 401                                                      | 1     |
| `GET /cms/mine`             | c:viewer                               | 200                                                      | 1     |
| `GET /cms/mine`             | b:admin                                | 403, `A token can't do this.`                            | 1     |
| `PUT /cms/pages/a`          | W                                      | 401                                                      | 0     |
| `PUT /cms/pages/a`          | W, c:viewer                            | 403, `You need to be an editor to do this.`              | 1     |
| `PUT /cms/pages/a`          | W, c:editor                            | 200                                                      | 1     |
| `DELETE /cms/pages/a`       | W, c:editor                            | 403, `You need to be a publisher to do this.`            | 1     |
| `DELETE /cms/pages/a`       | c:publisher, `Origin: EDITOR`, no type | 415, JSON                                                | 0     |
| `DELETE /cms/pages/a`       | W, c:publisher                         | 200                                                      | 1     |
| `PUT /cms/pages/a`          | J, b:editor, no origin                 | 200                                                      | 1     |
| `PUT /cms/pages/a`          | J, b:viewer                            | 403, `You need to be an editor to do this.`              | 1     |
| `GET /cms/pages/a`          | b:admin.export                         | 403, `This token can only export.`                       | 1     |

G2. A path with rows for `DELETE`, `PATCH`, `PUT`, `POST` and `GET`, in that order: `OPTIONS` gives 405,
`Allow: GET, HEAD, POST, PUT, PATCH, DELETE`, and
`Only GET, HEAD, POST, PUT, PATCH and DELETE are answered here.`

G3. **The host.** `PUBLIC`, `https://deploy-preview-1--demo.example.app`,
`https://demo.example.app:8443`, `https://demo.example.app.evil.example` and
`https://x.demo.example.app`, each with c:admin and `X-Forwarded-Host: demo.example.app`: 404 for
`GET /cms/open`, `GET /cms/pages/a`, `POST /cms/mine` and `GET /preview/a`. No handler ran and nobody
was asked.

G4. **The two addresses**, with `GET`:

| `request.url`                 | `url`             | Status |
| ----------------------------- | ----------------- | ------ |
| `PUBLIC/cms/open`             | `EDITOR/cms/open` | 200    |
| `EDITOR/cms/open`             | `PUBLIC/cms/open` | 404    |
| `EDITOR/cms/open/__data.json` | `EDITOR/cms/open` | 404    |
| `EDITOR/_app/remote/x/y`      | `EDITOR/cms/open` | 404    |
| `EDITOR/cms/open?a=1`         | the same          | 200    |

G5. **The origin**, each with J, c:admin and `Referer: EDITOR/cms`, for `POST /cms/open`,
`PUT /cms/pages/a` and `DELETE /cms/pages/a`. All 403 `bad_origin`: none; `null`; empty;
`https://evil.example`; `PUBLIC`; `http://demo.example.app`; `https://demo.example.app:8443`;
`https://demo.example.app/`; `https://DEMO.example.app`; `https://demo.example.app.evil.example`;
`https://demo.example.app, https://evil.example`. `EDITOR`: 200. With `editorOrigin` written as
`https://DEMO.example.app:443`, `EDITOR` is still 200. `GET /cms/pages/a` with c:viewer and
`Origin: https://evil.example`: 200, with rule 14's headers and no other but `content-type`.

G6. **The content type**, with c:editor and `Origin: EDITOR`:

| `Content-Type`                                                                                                                                                                                                       | `PUT /cms/pages/a` | `PUT /cms/parts/1` |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ------------------ |
| `application/json`; `Application/JSON`; `application/json; charset=utf-8`; `application/json;charset=UTF-8`                                                                                                          | 200                | 415                |
| `application/json; charset=utf-16`; `application/jsonp`; `application/json, text/plain`; `text/plain; application/json`; `application/x-www-form-urlencoded`; `multipart/form-data; boundary=x`; `text/plain`; empty | 415                | 415                |
| `application/octet-stream`                                                                                                                                                                                           | 415                | 200                |
| `application/octet-stream; x=y`                                                                                                                                                                                      | 415                | 415                |

G7. **What `identify` is given**, for `GET /cms/pages/a`, the whole list of calls:

| Headers                                                                          | Asked with                | Status                           |
| -------------------------------------------------------------------------------- | ------------------------- | -------------------------------- |
| `Cookie: a=1; s=admin`                                                           | the cookie `a=1; s=admin` | 401 (this fake does not know it) |
| `Authorization: Bearer admin`; `bEARER admin`                                    | the token `admin`         | 200                              |
| b:nobody and c:admin                                                             | the token `nobody` only   | 401                              |
| c:admin and an `Authorization` of `Basic YTpi`, `Bearer`, `Bearer a b`, or empty | not asked                 | 401                              |
| `Authorization: Bearer admin, Bearer editor`                                     | not asked                 | 401                              |

An `identify` that answers a cookie with an admin's token, and a token with an admin person, and gives
a cookie: 401 both times, and no `Set-Cookie`.

G8. **The context.** `PUT /cms/pages/a-1?x=y`, W, c:editor: `who` is
`{ kind: "person", id: "p1", role: "editor" }`, `params` `{ id: "a-1" }`, `url.href` whole, the
request's method, and `nonce` equal to the one in the answer's policy. On `GET /cms/open` with c:editor
`who` is `null`.

G9. **One request per cell.** A table with one `GET` row for each action. For each role a person, a
token and an export token: 276 requests, 200 or 403, against a table typed by hand.

G10. **The headers**, all of them, with the nonce replaced: rule 14's five with the area's policy, and
`content-type`. The nonce is 16 bytes of base64.

| Request                                  | Headers                   | Status   | Also                                 |
| ---------------------------------------- | ------------------------- | -------- | ------------------------------------ |
| `GET /cms/open`, `HEAD /cms/open`        | none                      | 200      | `HEAD`: no body                      |
| `GET /cms/nothing`                       | none                      | 404      |                                      |
| `OPTIONS /cms/open`                      | none                      | 405      | `allow: GET, HEAD, POST`             |
| `POST /cms/open`                         | none; J                   | 415; 403 |                                      |
| `GET /cms/mine`                          | none                      | 401      |                                      |
| `DELETE /cms/pages/a`                    | W, c:viewer               | 403      |                                      |
| `GET /preview`; `GET /preview/a`         | none                      | 404; 401 | the preview's policy, here and below |
| `GET /preview/a`                         | c:viewer; b:viewer.export | 200; 403 |                                      |
| `POST /preview/a`                        | none                      | 405      | `allow: GET, HEAD`                   |
| `GET PUBLIC/cms`; `GET PUBLIC/preview/a` | none                      | 404      | each its own area's policy           |

Twenty answers have twenty nonces.

G11. **A handler that loosens.** Under `/cms` and under `/preview`, a 303 with `Content-Type:
text/html`, `Location: /cms`, `Allow: GET`, `Retry-After: 600`, `Cache-Control: public`,
`Content-Security-Policy: default-src *`, `Referrer-Policy: unsafe-url`, `X-Robots-Tag: all`,
`X-Content-Type-Options: x`, `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Credentials: true`,
`Netlify-CDN-Cache-Control: public, max-age=60`, `X-Anything: 1` and two `Set-Cookie`. The first four
and both cookies come out, with rule 14's five, and nothing else.

G12. **The cookies.** `identify` gives a viewer and `s=new`, `t=new`; the handler sets `s=; Max-Age=0`.

| The row                       | Status | `Set-Cookie`, in order            |
| ----------------------------- | ------ | --------------------------------- |
| `see`                         | 200    | `s=new`, `t=new`, `s=; Max-Age=0` |
| `administer`                  | 403    | `s=new`, `t=new`                  |
| `see`, and the handler throws | 500    | `s=new`, `t=new`                  |

G13. **What throws.** An `open` handler that throws, one that rejects, one that gives `undefined` and one
that gives `Response.error()`, each under `/cms` and `/preview`: 500 `server_error`, the area's headers
whole, `report` called once, and `secret detail`, the error's message, not in the body. An `identify`
that rejects: 500, reported, the handler not run, and `GET /cms/open` still 200. A table with a clash
throws from `createGate` with rule 7's message.

G14. **`errorResponse`.** `(409, "stale", "A newer draft exists.")` is
`{"error":{"code":"stale","message":"A newer draft exists."}}` as `application/json`; with the field
`data.date` it ends `,"field":"data.date"}}`.

### Tests S: `routes.test.ts` in `packages/sveltekit`

S1. **The served routes are the named ones.** `NAMED` is typed by hand:
`{ "GET /cms/api/v1/health": "open" }`. A function `wrong(routes)` lists each row that `NAMED` does not
have or has with another access, and each name with no row. For `cmsRoutes(…)` it is empty. The test
then tries the function itself: with a row `GET /cms/api/v1/users` (`people`) added it gives that name;
with no rows, and with health's access changed to `see`, it gives health's. **Every later task adds its
lines to `NAMED`.**

S2. **Nothing else answers.** Through `createCms`'s `handle`, on `EDITOR`, with J, `Origin: EDITOR` and
a cookie, and a `resolve` that rejects: each path below with `GET`, `POST`, `PUT`, `PATCH`, `DELETE`,
`HEAD` and `OPTIONS` is 404, but for the paths in `NAMED`, which never are. Under `/cms/api/v1/`, with
ids filled in:

```text
health schema setup auth auth/sign-in documents documents/a documents/a/duplicate documents/a/draft
documents/a/move documents/a/unpublish documents/a/archive documents/a/unarchive documents/a/checks
documents/a/revisions documents/a/restore documents/a/lock revisions/1 diff releases releases/a
releases/a/request-review releases/a/approve releases/a/request-changes releases/a/publish
releases/a/schedule releases/a/unschedule releases/a/rollback releases/a/rebuild releases/a/live
assets assets/a assets/a/uses assets/a/replace uploads uploads/a/parts/1 uploads/a/finish comments
comments/a/resolve users users/a users/a/sign-in-link users/a/confirm invites invites/a tokens
tokens/a tokens/a/confirm settings audit export me
```

And `/cms`, `/cms/`, `/cms/setup`, `/cms/sign-in`, `/cms/pages`, `/cms/people`, `/cms/mcp`, `/cms/api`,
`/cms/api/v1`, `/cms/health`, `/preview`, `/preview/`, `/preview/contact`. This is what finds a path
answered beside the table.

### Tests L: `limits.test.ts`

Each of L1 to L5 over a `file:` database and over `sqld`, with **two** `openDb` handles on one migrated
database. Start `sqld` as `client/client-fix1.test.ts` does, with a copy of its helper: skipped when
there is no binary, only `PATH` passed on. `T` is 2026-12-26T10:00:00.000Z, and every call is given its
time.

L1. **The window**, `max` 3 and `windowMs` 600,000, the value `123456`:

| At `T` +         | Allowed   | Row after: count, end (`T` +) |
| ---------------- | --------- | ----------------------------- |
| 0, 1, 2 ms       | yes, each | 1, then 2, then 3; 600,000    |
| 3 ms; 599,999 ms | no; no    | 3; 600,000                    |
| 600,000 ms       | yes       | 1; 1,200,000                  |
| 600,001 ms       | yes       | 2; 1,200,000                  |

The `windowEndsAt` of each `Taken` is the row's. The key is `mail-address:` and
`8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92`.

L2. **Apart.** With `max` 1: `a@example.com` is allowed once and then not; `b@example.com`, the same
address under another name, a value of 100,000 letters and an empty one are each allowed. Five rows,
and every key is the name, `:` and 64 hex letters.

L3. **At once.** `max` 20; 60 calls together, every other one on the second handle, all at one time:
exactly 20 allowed, and the row says 20. Then 60 more at the moment the window ends: exactly 20.

L4. **Giving back**, `max` 3. After three tries a fourth is refused; one `giveBack` on the other handle,
and the row says 2; one more try is allowed, the next is refused. Five more `giveBack`s: the row says
0, not less. A try in the next window, then `giveBack` of the first `Taken`: the row still says 1.

L5. With the table dropped, `takeLimit` rejects with an error whose message has
`no such table: limits`.

L6. A `max` of 0, -1, 1.5, `NaN` and `Infinity`, and a `windowMs` of 0, 0.5 and `NaN`: rule 26's message,
with `db` given as `undefined`.

L7. With no time given, the end is `windowMs` from now.

### Tests A: `address.test.ts`

| Headers                                                                    | Gives         |
| -------------------------------------------------------------------------- | ------------- |
| `x-nf-client-connection-ip: 203.0.113.9`                                   | `203.0.113.9` |
| the same, and `x-forwarded-for: 198.51.100.1`                              | `203.0.113.9` |
| `2001:DB8::1`                                                              | `2001:db8::1` |
| none; empty; `203.0.113.9, 198.51.100.1`; `203.0.113.9:443`; `example.com` | `unknown`     |
| only `x-forwarded-for`, `x-real-ip`, `client-ip` and `forwarded`           | `unknown`     |

### Existing tests that must change

One, in `create-cms-extra.test.ts`: "sends the same four headers, and Allow only with a 405". Its
`RULE_8` gains `referrer-policy: same-origin` and the `/cms` policy with `nonce-N` for the nonce, and the
test puts `nonce-N` in place of each real one before it compares. Rename it to say "the same headers".
Its rows stay. No other test changes: all the others of `packages/sveltekit` and the demo's 102 browser
tests pass with the gate in place [M].

## Mutations to run before reporting

Apply each by hand, run the tests of your PR, record red or green, restore. One that stays green needs a
new test, or a one-line reason why it changes nothing. All were red on the trial [M]; "Tests" is where.

| #   | Mutation                                                 | Tests               | Result |
| --- | -------------------------------------------------------- | ------------------- | ------ |
| A1  | `publish` at `least: "editor"`                           | R2, G9              | red    |
| A2  | `people` with `by: "both"`                               | R2, G9              | red    |
| A3  | Refuse a role only when it is a known, lower one         | R4                  | red    |
| A4  | Refuse a token's scope only when it is `undefined`       | R2, R5, G1, G9, G10 | red    |
| A5  | Let an admin's token of any scope export                 | R2, G9              | red    |
| A6  | Drop the host check                                      | G3                  | red    |
| A7  | Compare `hostname`, not `host`                           | G3                  | red    |
| A8  | Take the host from `request.url`                         | G4                  | red    |
| A9  | Drop check 2                                             | G4                  | red    |
| A10 | Drop the origin check                                    | G1, G5              | red    |
| A11 | Let a missing `Origin` pass                              | G1, G5              | red    |
| A12 | Compare the origin with `startsWith`                     | G5                  | red    |
| A13 | Compare it with `editorOrigin` as it was written         | G5                  | red    |
| A14 | Accept the public origin too                             | G5                  | red    |
| A15 | Let `Authorization` skip the origin on an `open` row     | G1                  | red    |
| A16 | Ask no content type of a `DELETE`                        | G1                  | red    |
| A17 | Test only how the content type begins                    | G6                  | red    |
| A18 | Ignore `body` and always want JSON                       | G6                  | red    |
| A19 | Fall back to the cookie when the bearer header is bad    | G7                  | red    |
| A20 | Do not compare the kind of `who` with what was asked     | G7                  | red    |
| A21 | Do not act on `refusal`                                  | G1, G9              | red    |
| A22 | Call `identify` on an `open` row                         | G1                  | red    |
| A23 | Answer `OPTIONS` with 204                                | G1, G2              | red    |
| A24 | Do not count `HEAD` as `GET`                             | G10, K3             | red    |
| A25 | Send a body with `HEAD`                                  | G10, K3             | red    |
| A26 | Put the error's text in the 500                          | G13                 | red    |
| A27 | Do not call `report`                                     | G13                 | red    |
| A28 | Return the 500 without the headers                       | G13                 | red    |
| A29 | Make one nonce for the gate, not one an answer           | G10                 | red    |
| A30 | Give the handler another nonce                           | G8                  | red    |
| A31 | Put `identify`'s cookies last                            | G12                 | red    |
| A32 | Keep every header of a handler                           | G11                 | red    |
| A33 | `frame-ancestors 'none'` on the preview                  | G10                 | red    |
| A34 | `frame-ancestors 'self'` on `/cms`                       | G10                 | red    |
| A35 | `'unsafe-inline'` in the preview's `script-src`          | G10                 | red    |
| A36 | Drop `Referrer-Policy`                                   | G10                 | red    |
| A37 | Give the preview `/cms`'s headers                        | G10                 | red    |
| A38 | Let a `:name` take any text                              | P1                  | red    |
| A39 | Let a longer path match                                  | P1                  | red    |
| A40 | Refuse only two rows of one path and method              | P3                  | red    |
| A41 | Take a row under `/cms/media`                            | P4                  | red    |
| A42 | Add a row `GET /cms/api/v1/users` to `cmsRoutes`         | S1, S2              | red    |
| A43 | Make health need `see`                                   | S1, K3              | red    |
| A44 | Answer `/cms/api/v1/schema` in `handle`, before the gate | S2                  | red    |
| A45 | Let `/preview` through to `resolve`                      | S2, K1              | red    |
| B1  | Read the row, then write it                              | L3                  | red    |
| B2  | `count <= max`                                           | L1, L3              | red    |
| B3  | Never let the window end                                 | L1, L3              | red    |
| B4  | `window_ends_at < now`                                   | L1, L3              | red    |
| B5  | Move the end at each try                                 | L1, L4              | red    |
| B6  | Start a new window at the old count                      | L1                  | red    |
| B7  | Store the value as it is                                 | L1, L2              | red    |
| B8  | `giveBack` whatever the window                           | L4                  | red    |
| B9  | `giveBack` below 0                                       | L4                  | red    |
| B10 | Take a database error as allowed                         | L5                  | red    |
| B11 | Fall back to `X-Forwarded-For`                           | A                   | red    |
| B12 | Take any text as an address                              | A                   | red    |

K1 and K3 are in the existing `create-cms.test.ts`.

**One more, which the trial called uncatchable:** an `identify` in `createCms` that lets everyone in. The
only real row is `open`, so review round 1 put a stand-in list of routes in its place:
`routes-extra.test.ts` asks a row that is not open with no cookie, an unknown one and an unknown token,
and wants 401 each time. The task that adds the first such row must ask it the same way.

## For the lead: gaps in the spec, and what this file does about each

**Ruled by the lead, 12-26: all twelve suggestions are accepted** (D36 in the plan's `decisions.md`).

| #   | The gap                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Here, and the suggestion                                                                                                                                           |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Section 5.1 wants the origin on "cookie-authenticated" writes. Sign-in, setup and opening an invite have no cookie yet                                                                                                                                                                                                                                                                                                                                                  | Checked on every write but a token's (rule 12). Suggest the spec says so                                                                                           |
| 2   | Section 7 gives no directives for the CSP of `/cms`, and section 6 only some for `/preview`                                                                                                                                                                                                                                                                                                                                                                             | Rule 15's two lists. The preview has no `frame-src`, so an embedded video or map is blank there, as "no third-party host" implies                                  |
| 3   | Section 6's headers for `/preview` have no `nosniff` and no `Referrer-Policy`                                                                                                                                                                                                                                                                                                                                                                                           | Both sent (rule 14)                                                                                                                                                |
| 4   | "`/health`, sign-in, opening an invite and setup are the only routes that need no sign-in" leaves out `/cms/media`, and the app's own page, which must load before anyone signs in                                                                                                                                                                                                                                                                                      | Media stays outside the table. Suggest the spec names both                                                                                                         |
| 5   | "On every response including errors." **SvelteKit gives three answers before any hook runs** [M]: 403 for a write with a form's content type or none, from another origin or with none; 400 for a query name that starts `x-sveltekit-`; 400 for a path that ends `/__route.js`. They are plain text and carry none of our headers. A fourth [M, round 1]: a site with a `[uid]` route answers `/cms/` and `/preview/` with a bare 308 to the address without the slash | Nothing: the gate cannot reach them. They hold one fixed sentence and no script. Suggest accepting it in the spec, or setting the headers in the edge function too |
| 6   | "At most 5 in 10 minutes." With one count and one end, a window can be used up at its end and again at the next one's start: 9 passed inside one second [M]                                                                                                                                                                                                                                                                                                             | A fixed window. Suggest accepting it: at worst twice the number less one, once                                                                                     |
| 7   | One person with IPv6 has a whole block of addresses, so 20 for each address stops little                                                                                                                                                                                                                                                                                                                                                                                | The whole address, as the spec says. Suggest counting by the first 64 bits in task 11                                                                              |
| 8   | A request with no Netlify header, such as on a developer's machine                                                                                                                                                                                                                                                                                                                                                                                                      | `unknown`, one shared count                                                                                                                                        |
| 9   | Section 7 refuses tokens on "people, tokens and settings" and does not name the audit log, which shares their row                                                                                                                                                                                                                                                                                                                                                       | Refused too                                                                                                                                                        |
| 10  | No words for 401, 415, a wrong origin or a 500                                                                                                                                                                                                                                                                                                                                                                                                                          | Rule 9's                                                                                                                                                           |
| 11  | "Every request from a held person is refused", with no status                                                                                                                                                                                                                                                                                                                                                                                                           | `identify` gives `null` for them, so 401, as for a removed person                                                                                                  |
| 12  | Nothing deletes old rows of `limits`                                                                                                                                                                                                                                                                                                                                                                                                                                    | Not done here. Suggest phase 4's scheduled function does                                                                                                           |

## What the later tasks get

- **A task that adds a route** writes its rows in a file of its own, adds them to `cmsRoutes`, adds its
  lines to `NAMED`, and tests its handler through a `createGate` with an `identify` of its own.
- **The sign-in task** writes `identify`. It gives `null` for anyone unknown, expired, removed or held,
  reads the row on each request, and gives `setCookie` only if its session cookie must be sent again. A
  sign-in's own cookies go on the handler's answer.
- **The preview task** has to give SvelteKit's own inline script the nonce of the policy, and to pass
  `resolve` to its handler. `phase-1-split.md`, task 16, says what was measured. Check 2 also stops
  `/preview/…/__data.json`, which SvelteKit asks for when a page's `load` runs again.
- **Every limit** calls `takeLimit` before the work it guards, and refuses when that throws.

## Not built here

- Any sign-in, session, cookie, user table or token look-up; any screen; any route but health.
- Reading or limiting a request's body; a 429; the audit log.
- The edge function, `/cms/media`, any migration, any new dependency.
- Any change to a file not listed.

## Done when

- `pnpm format && pnpm verify` passes in `reddoor-cms/`, on Node 24, with `SQLD_BIN` set. For 08a,
  `pnpm test:e2e` too.
- No existing test had to change but the one named.
- Your new tests pass five runs of five.
- The mutation table in `docs/tasks/08-gate.md` is filled in for your PR's rows.
- One commit on the task branch, not pushed, with the trailer lines given in your instructions.

If SvelteKit, Kysely, libSQL or `Response` cannot do something this file asks for, stop and say so with
the evidence instead of bending a test.

## Report (under 300 words)

A short table: test counts; mutations red out of run, naming each that stayed green and why; lines of
source; and every place you departed from this file with the reason. No narrative.
