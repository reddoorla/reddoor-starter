// Tests D of docs/tasks/14-writing.md: whatever the writer takes, the demo draws. The site's own
// loaders and components run as they do when it is built, on pages written and then put live.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import {
  createWriter,
  loadSchema,
  openDb,
  type Db,
  type FieldDef,
  type Schema,
  type Who,
} from "@reddoorla/cms-core";
import type { Component } from "svelte";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ERIN: Who = { kind: "person", id: "u-erin", role: "editor" };
const KEY = "test-image-key-0123456789abcdefghij";

type Dict = Record<string, unknown>;
type Load = (event: { params: { uid: string } }) => Promise<Dict>;

let work: string;
let db: Db;
let vite: ViteDevServer;
let schema: Schema;
let homeId: string;
let picture: Dict;
let draw: (type: string, uid: string) => Promise<string>;

const models = (folder: string, file: string): unknown[] =>
  readdirSync(join(APP, folder), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => JSON.parse(readFileSync(join(APP, folder, name, file), "utf8")) as unknown);

// The two modules that SvelteKit makes, as the site finds them when it is built; and of the icons
// the two that it draws, since compiling all of them takes half a minute.
const kitModules = (folder: string) => {
  const modules: Record<string, string> = {
    "$app/env/private": `export const CMS_CONTENT_DIR = ${JSON.stringify(folder)};
      export const CMS_IMAGE_KEY = "${KEY}";
      export const CMS_PUBLIC_ORIGIN = "https://www.example.com";
      export const CMS_EDITOR_ORIGIN = "https://editor.example.com";`,
    "$app/state": "export const page = { data: {} };",
    "@lucide/svelte": `export { default as Menu } from "@lucide/svelte/icons/menu";
      export { default as X } from "@lucide/svelte/icons/x";`,
  };
  return {
    name: "kit-modules",
    enforce: "pre" as const,
    resolveId: (id: string) => (Object.hasOwn(modules, id) ? `\0${id}` : undefined),
    load: (id: string) => modules[id.slice(1)],
  };
};

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "demo-draw-"));
  const folder = join(work, ".content-draw");
  const seeded = spawnSync(process.execPath, [join(APP, "scripts/seed.ts"), folder, "made"]);
  expect(seeded.status).toBe(0);
  db = openDb({ url: `file:${join(folder, "site.db")}` });
  schema = loadSchema({
    customTypes: models("customtypes", "index.json"),
    slices: models("src/lib/slices", "model.json"),
  });
  const { rows } = await db.client.execute("select id from documents where type = 'home'");
  homeId = String(rows[0]?.id);
  const assets = await db.client.execute("select * from assets where width > 100 limit 1");
  const asset = assets.rows[0];
  picture = {
    url: `/cms/media/${String(asset?.id)}/${String(asset?.filename)}`,
    dimensions: { width: asset?.width, height: asset?.height },
  };

  vite = await createServer({
    root: APP,
    configFile: false,
    logLevel: "error",
    appType: "custom",
    cacheDir: join(work, "vite"),
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    resolve: { alias: { $lib: join(APP, "src/lib") } },
    ssr: { external: ["@libsql/client", "sharp"] },
    plugins: [kitModules(folder), svelte({ configFile: false })],
  });
  const module = (path: string) => vite.ssrLoadModule(path);
  const { render } = (await module("svelte/server")) as typeof import("svelte/server");
  const state = (await module("$app/state")) as { page: { data: Dict } };
  const layout = await module("/src/routes/+layout.svelte");
  const layoutLoad = (await module("/src/routes/+layout.server.ts")).load as Load;
  draw = async (type, uid) => {
    const pages = "/src/routes/[[preview=preview]]";
    const route = type === "home" ? pages : `${pages}/[uid]`;
    const { load } = (await module(`${route}/+page.server.ts`)) as { load: Load };
    const { default: Page } = (await module(`${route}/+page.svelte`)) as {
      default: Component<Dict>;
    };
    const event = { params: { uid } };
    const data = { ...(await layoutLoad(event)), ...(await load(event)) };
    state.page.data = data;
    const frame = render(layout.default as Component<Dict>, { props: { data } });
    const page = render(Page, { props: { data } });
    return frame.head + frame.body + page.body;
  };
}, 60_000);

afterAll(async () => {
  await vite?.close();
  await db?.close();
  rmSync(work, { recursive: true, force: true });
});

let made = 0;

/** Writes a page of this data and puts it live, as publishing will. Its address, and as stored. */
async function put(type: string, data: Dict): Promise<{ uid: string; stored: Dict }> {
  const writer = createWriter({
    db,
    schema,
    publicOrigin: "https://www.example.com",
    imageKey: KEY,
  });
  const uid = `drawn-${(made += 1)}`;
  const release = "next-publish";
  const { rows } = await db.client.execute({
    sql: "select published_revision as live from documents where id = ?",
    args: [homeId],
  });
  const answer =
    type === "home"
      ? await writer.save(homeId, { base_revision: rows[0]?.live, release, data }, ERIN)
      : await writer.create({ type, uid, release, data }, ERIN);
  if ("refused" in answer) throw new Error(JSON.stringify([answer.refused, data]));
  const { id, draft } = answer.document;
  const revision = await db.client.execute({
    sql: `insert into revisions (document_id, data, uid, reason, author, created_at)
      select document_id, data, uid, 'publish', 'u', '2026-01-01T00:00:00.000Z' from drafts
      where document_id = ? returning id`,
    args: [id],
  });
  await db.client.execute({
    sql: "update documents set published_revision = ?, uid = ? where id = ?",
    args: [revision.rows[0]?.id ?? null, type === "home" ? null : uid, id],
  });
  await db.client.execute({ sql: "delete from drafts where document_id = ?", args: [id] });
  return { uid, stored: draft?.data as Dict };
}

const slicesOf = (
  choices: readonly string[],
  fill: (fields: Record<string, FieldDef>) => unknown,
) =>
  choices.flatMap((slice_type) =>
    Object.values(schema.slices[slice_type]?.variations ?? {}).map((variation) => ({
      id: `${slice_type}-${variation.id}`,
      slice_type,
      variation: variation.id,
      primary: fill(variation.primary),
      items: [fill(variation.items)],
    })),
  );

const paragraph = (text: string, spans: unknown[] = []) => ({ type: "paragraph", text, spans });

/** A value of each field that has something in it. */
function full(fields: Readonly<Record<string, FieldDef>>): Dict {
  const link = { link_type: "Document", id: homeId, text: "Home" };
  const one = (field: FieldDef): unknown => {
    switch (field.type) {
      case "StructuredText":
        return [
          paragraph("A link", [{ start: 2, end: 6, type: "hyperlink", data: link }]),
          { type: "image", ...picture, linkTo: link },
        ];
      case "Image":
        return picture;
      case "Link":
        return link;
      case "Group":
        return [full(field.config.fields)];
      case "Slices":
        return slicesOf(field.config.choices, full);
      default:
        return "Words";
    }
  };
  const named = Object.entries(fields).filter(([, { type }]) => type !== "UID");
  return Object.fromEntries(named.map(([id, field]) => [id, one(field)]));
}

/** The value once for each key at any depth, with that key left out. */
function* without(value: unknown, at = ""): Generator<[string, unknown]> {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      for (const [path, less] of without(item, `${at}/${index}`)) {
        yield [path, value.map((other: unknown, n) => (n === index ? less : other))];
      }
    }
    return;
  }
  if (typeof value !== "object" || value === null) return;
  // Only the model's own fields: not the insides of a picture, a link or a text.
  if ("url" in value || "link_type" in value || "type" in value) return;
  for (const [key, child] of Object.entries(value)) {
    const path = `${at}/${key}`;
    if (!["id", "slice_type", "variation"].includes(key)) {
      yield [path, Object.fromEntries(Object.entries(value).filter(([other]) => other !== key))];
    }
    for (const [deeper, less] of without(child, path)) yield [deeper, { ...value, [key]: less }];
  }
}

describe.each(["page", "home"])("a %s that the writer takes", (type) => {
  const fieldsOf = () => schema.types[type]?.fields ?? {};

  test("D1 is drawn when it is made of nothing but empties", async () => {
    const zones = Object.entries(fieldsOf()).filter(([, { type: kind }]) => kind === "Slices");
    const bare = await put(type, {});
    expect(await draw(type, bare.uid)).toContain("<main>");
    const slices = Object.fromEntries(
      zones.map(([id, field]) => [
        id,
        field.type === "Slices" ? slicesOf(field.config.choices, () => ({})) : [],
      ]),
    );
    const groups = Object.entries(fieldsOf()).filter(([, { type: kind }]) => kind === "Group");
    const rows = Object.fromEntries(groups.map(([id]) => [id, [{}]]));
    const { uid, stored } = await put(type, { ...slices, ...rows });
    const html = await draw(type, uid);
    const drawn = html.match(/data-slice-type=|class="container/g) ?? [];
    expect(drawn).toHaveLength((stored.slices as unknown[]).length);
    // And without what a slice has besides its fields.
    const bones = slicesOf(["icon_grid", "rich_text", "home_hero"], () => undefined).filter((one) =>
      zones.some(
        ([, zone]) => zone.type === "Slices" && zone.config.choices.includes(one.slice_type),
      ),
    );
    const less = bones.map(({ id, slice_type, variation }) => ({ id, slice_type, variation }));
    expect(less.length).toBeGreaterThan(0);
    expect(await draw(type, (await put(type, { slices: less })).uid)).toContain("<main>");
  });

  test("D2 is drawn with each of its fields left out in turn", async () => {
    const whole = full(fieldsOf());
    expect(await draw(type, (await put(type, whole)).uid)).toContain("Words");
    let count = 0;
    for (const [path, data] of without(whole)) {
      const { uid } = await put(type, data as Dict);
      await expect(draw(type, uid), path).resolves.toContain("<main>");
      count += 1;
    }
    // Counted by hand in the models: a slice counts for its primary and its items too.
    expect(count).toBe(type === "page" ? 33 : 51);
  }, 60_000);
});
