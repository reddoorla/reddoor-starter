# Reddoor CMS

Reddoor's own CMS: a package a SvelteKit site installs, with an on-page editor
served by the site's `handle` hook at `/cms`.

The plan, spec, decisions and research are in reddoorla/reddoor-workspace,
`plans/2026-12-23-reddoor-cms/`. This folder is a self-contained pnpm workspace;
it becomes the root of reddoorla/reddoor-cms when that repo exists.

| Package              | Holds                                                                |
| -------------------- | -------------------------------------------------------------------- |
| `packages/core`      | Schema, documents, database, releases, media, sign-in, REST          |
| `packages/editor`    | The editor app, built to static files                                |
| `packages/sveltekit` | `createCms()`: the hook, the client, `SliceZone`, the in-page bridge |
| `packages/mcp`       | The MCP endpoint                                                     |
| `apps/demo`          | A copy of CalTex's site reading from this CMS                        |

`pnpm install && pnpm verify` runs lint, type-check and tests. Written tasks
for each PR are in `docs/tasks/`.
