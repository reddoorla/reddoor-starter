// Writes the drafts of the tests V (docs/tasks/16-preview.md) into a seeded folder:
//
//   node tests/signed-in/drafts.ts <folder>
import { join } from "node:path";
import { openDb } from "@reddoorla/cms-core";
import { ENDINGS } from "../fixture-slices/endings.ts";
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

// Pages that try to leave the frame, each in one way, and one whose names are the app's own: what
// page.spec.ts holds in P12 and P18. A link is a box of 180 pixels at the frame's top left, moved
// along for each one.
const LEAVE = "https://evil.example/login";
const box = (left: number, attrs: string) =>
  `<a style="position:absolute;z-index:99;top:0;left:${left}px;width:180px;height:180px;background:#fff;display:block" ${attrs}>Press</a>`;
const LEAVES: Record<string, string> = {
  // A link in a frame that carries its own page.
  "reach-frame-link": `<iframe style="position:absolute;z-index:99;top:0;left:0;width:220px;height:220px;border:0" srcdoc='${box(0, `href="${LEAVE}" target="_blank"`)}'></iframe>`,
  // Closed shadow roots: a link to the top, a new window, and a download.
  "reach-shadow": `<div id="host"><template shadowrootmode="closed">${box(0, `href="${LEAVE}" target="_top"`)}${box(200, `href="${LEAVE}" target="_blank" rel="opener"`)}${box(400, `href="/favicon.png" download="x.exe"`)}</template></div>`,
  // A picture that never ends, on a page that a refresh reaches at once.
  "reach-second": `${box(0, `href="${LEAVE}" target="_top"`)}<img src="/cms/media/slow" alt="">`,
  "reach-refresh-second": `<meta http-equiv="refresh" content="0;url=/preview/reach-second">`,
  "reach-plain": `<p>Plain</p>${box(0, `href="${LEAVE}" target="_top"`)}`,
  "reach-refresh-late": `<meta http-equiv="refresh" content="3;url=/preview/reach-plain">`,
  // The policy stops a frame with an address, and not one that carries its own page.
  // One such frame is in another; and one with an address, which the policy stops, breaks nothing.
  "reach-frames":
    `<iframe srcdoc="<meta http-equiv='refresh' content='2;url=about:blank'>"></iframe>`.repeat(3) +
    `<iframe srcdoc="<iframe srcdoc=&quot;<meta http-equiv='refresh' content='2;url=about:blank'>&quot;></iframe>"></iframe>` +
    `<iframe src="https://evil.example/"></iframe>`,
  "reach-refresh-hash": `<meta http-equiv="refresh" content="3;url=#x">`,
  // Two pictures with the name of a property that the app reads from the document.
  "reach-names": `<img name="documentElement"><img name="documentElement"><p>Still shown</p>`,
};
await release("reach");
for (const [name, html] of Object.entries(LEAVES)) {
  await document(name, name);
  await draft(name, "reach", name, page(`Reach ${name}`, [raw(html)]));
}

// Two pages for the tags (docs/tasks/22-tags.md), live and with no draft, so the public page is the
// same one without them. `fixtures` holds a field of each kind, `endings` texts that end in all ways.
const { logo, logo_mark } = home as unknown as { logo: Data; logo_mark: Data };
const rich = (text: string, type = "paragraph", spans: unknown[] = []) => ({
  ...{ type, text, spans, direction: "ltr" },
});
const block = (type: string, primary: Data, items: Data[] = []) => ({
  ...{ id: `${type}$1`, slice_type: type, slice_label: null, variation: "default" },
  ...{ version: "initial", items, primary },
});
const web = { link_type: "Web", url: "https://example.com/" };
const everyKind: Data = {
  text: "A text of its own",
  rich: [
    rich("A heading", "heading3"),
    // Bold, and a link, to the end of a text that ends in a space.
    rich("Some words, and the last are bold ", "paragraph", [
      { type: "em", start: 0, end: 4 },
      { type: "strong", start: 20, end: 34 },
    ]),
    rich("And here a link", "paragraph", [{ type: "hyperlink", start: 9, end: 15, data: web }]),
    rich("An item", "list-item"),
    rich("Another", "list-item"),
  ],
  picture: {
    ...{ ...logo, alt: "A picture of ours" },
    Phone: { ...logo_mark, alt: "The same, for a phone" },
  },
  link: web,
  side: "right",
  loud: true,
  size: 3,
  tint: "#ea7724",
  day: "2026-01-02",
  moment: "2026-01-02T03:04:05+0000",
  rows: [{ label: "First row" }, { label: "Second row" }, { label: null }],
  anchor: "every-kind",
  hint: "Shown on hover",
};
await document(
  "fixtures",
  "fixtures",
  page("The fixtures", [
    block("accordion", {
      items: [
        { title: "How long does it take?", body: "About a week." },
        { title: "What does it cost?", body: "Ask us. " },
      ],
      allowMultiple: false,
    }),
    block("cta_banner", {
      heading: [rich("Ready to start?", "heading2")],
      buttonLabel: "Talk with us",
      buttonLink: web,
      background: "dark",
    }),
    block("every_kind", everyKind, [{ note: "A note in items" }]),
  ]),
);
await document(
  "endings",
  "endings",
  page("The endings", [
    block("every_kind", {
      ...everyKind,
      ...{ rich: ENDINGS.map((text) => rich(text)), rows: ENDINGS.map((label) => ({ label })) },
    }),
  ]),
);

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
