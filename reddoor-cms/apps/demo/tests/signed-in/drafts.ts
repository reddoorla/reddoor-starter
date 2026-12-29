// Writes the drafts of the tests V (docs/tasks/16-preview.md) into a seeded folder:
//
//   node tests/signed-in/drafts.ts <folder>
import { join } from "node:path";
import { openDb } from "@reddoorla/cms-core";
import { BEACONS, PLANTS, SECRET, SWALLOWS } from "./plants.ts";

const AT = "2026-01-02T00:00:00.000Z";

type Data = Record<string, unknown>;
const page = (title: string, slices: unknown[] = []): Data => ({
  title: [{ type: "heading1", text: title, spans: [], direction: "ltr" }],
  slices,
  meta_title: null,
  meta_description: null,
  meta_image: {},
});
const raw = (html: string) => ({
  id: "raw_html$1",
  slice_type: "raw_html",
  slice_label: null,
  variation: "default",
  version: "initial",
  items: [],
  primary: { html },
});

const folder = process.argv[2];
if (folder === undefined) throw new Error("Give the seeded folder.");
const { client, close } = openDb({ url: `file:${join(folder, "site.db")}` });
const run = (sql: string, ...args: (string | number | null)[]) => client.execute({ sql, args });

const release = (id: string) =>
  run("insert into releases (id, name, status, created_at) values (?, ?, 'open', ?)", id, id, AT);

const draft = (id: string, into: string, uid: string | null, data: Data, unpublish: 0 | 1 = 0) =>
  run(
    `insert into drafts (document_id, release_id, base_revision, data, uid, version, unpublish,
       updated_by, updated_at)
     select id, ?, published_revision, ?, ?, 1, ?, 'test', ? from documents where id = ?`,
    ...[into, JSON.stringify(data), uid, unpublish, AT, id],
  );

// A page: live at `uid` with `data`, or one that was never published.
async function document(id: string, uid: string | null = null, data?: Data): Promise<void> {
  const date = data === undefined ? null : AT;
  await run(
    `insert into documents (id, type, uid, lang, locale_group, first_published_at,
       last_published_at, created_at, created_by) values (?, 'page', ?, 'en-us', ?, ?, ?, ?, 'test')`,
    ...[id, uid, id, date, date, AT],
  );
  if (data === undefined) return;
  await run(
    `insert into revisions (document_id, data, uid, reason, author, created_at)
     values (?, ?, ?, 'publish', 'test', ?)`,
    ...[id, JSON.stringify(data), uid, AT],
  );
  await run("update documents set published_revision = last_insert_rowid() where id = ?", id);
}

// A fair: a new page, one that moves, one that comes down, and Home with a menu to match.
await release("fair");
await document("fair-new");
await draft("fair-new", "fair", "fair", page(`${SECRET}: the fair`));
await document("fair-moves", "old-place", page("The old place"));
await draft("fair-moves", "fair", "new-place", page(`${SECRET}: the new place`));
await document("fair-ends", "ends", page("Coming down"));
await draft("fair-ends", "fair", "ends", page(`${SECRET}: coming down`), 1);
const { rows } = await run(
  `select d.id, r.data from documents as d join revisions as r on r.id = d.published_revision
   where d.type = 'home'`,
);
const toPage = (label: string, id: string) => ({
  label: `${SECRET}: ${label}`,
  link: { link_type: "Document", id },
});
const navigation = [
  toPage("new", "fair-new"),
  toPage("moved", "fair-moves"),
  toPage("gone", "fair-ends"),
];
const home = { ...(JSON.parse(String(rows[0]?.data)) as Data), navigation };
await draft(String(rows[0]?.id), "fair", null, home);

// A page that raw HTML attacks, for each plant.
await release("plants");
for (const [name, html] of Object.entries({ ...PLANTS, ...SWALLOWS, beacons: BEACONS })) {
  await document(`plant-${name}`);
  await draft(`plant-${name}`, "plants", `plant-${name}`, page(`Plant ${name}`, [raw(html)]));
}

// A draft whose JSON is not UTF-8. The table takes it.
await release("broken");
await document("broken");
await draft("broken", "broken", "broken", page(`${SECRET}: broken`));
await run("update drafts set data = cast(x'5b22ff225d' as text) where document_id = 'broken'");

// Two pages with nothing to show: one that was taken off the site, and one that was put away.
for (const id of ["taken-off", "put-away"]) {
  await document(id, id, page(`${SECRET}: ${id}`));
  await run("update documents set published_revision = null where id = ?", id);
}
await run("update documents set archived_at = ? where id = 'put-away'", AT);
await close();
