import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createReader,
  createWriter,
  loadSchema,
  migrate,
  migrations,
  openDb,
  type ClientOptions,
  type Who,
} from "@reddoorla/cms-core";
import { expect, it } from "vitest";
import { holds, type Content } from "./copy.ts";
const WHO: Who = { kind: "person", id: "u", role: "editor" };
const f = (type: string, config = {}) => ({ type, config });
const all = {
  text: f("Text"),
  sel: f("Select", { options: ["a", "b"] }),
  col: f("Color"),
  num: f("Number"),
  date: f("Date"),
  ts: f("Timestamp"),
  bool: f("Boolean", { default_value: true }),
  rich: f("StructuredText"),
  link: f("Link"),
  web: f("Link"),
  media: f("Link"),
  img: f("Image", { constraint: {}, thumbnails: [{ name: "small", width: 10, height: 10 }] }),
};
const schema = loadSchema({
  customTypes: [
    {
      id: "page",
      label: "Page",
      repeatable: true,
      json: {
        Main: {
          uid: { type: "UID" },
          ...all,
          rows: f("Group", { fields: all }),
          body: { type: "Slices", config: { choices: { q: {} } } },
        },
      },
    },
  ],
  slices: [{ id: "q", variations: [{ id: "default", primary: all, items: all }] }],
} as never);
it("H1 every kind, whole, left out one by one, and each leaf changed, over the real writer", async () => {
  const db = openDb({ url: `file:${join(await mkdtemp(join(tmpdir(), "r2h-")), "cms.db")}` });
  await migrate(db, migrations);
  const options = {
    db,
    schema,
    publicOrigin: "https://www.example.com",
    imageKey: "test-image-key-0123456789abcdefghij",
    routes: [{ type: "page", path: "/:uid" }],
  } as unknown as ClientOptions;
  const [writer, reader] = [createWriter(options), createReader(options)];
  const cols = (await db.client.execute("pragma table_info(assets)")).rows as unknown as {
    name: string;
    notnull: number;
    dflt_value: unknown;
    type: string;
  }[];
  const row: Record<string, unknown> = { id: "as1", filename: "a.png", width: 100, height: 100 };
  for (const c of cols)
    if (c.notnull && c.dflt_value === null && !(c.name in row))
      row[c.name] = c.type === "INTEGER" ? 1 : c.name === "kind" ? "image" : "x";
  await db.client.execute({
    sql: `insert into assets (${Object.keys(row).join()}) values (${Object.keys(row)
      .map(() => "?")
      .join()})`,
    args: Object.values(row) as never,
  });
  const made = (await writer.create({ type: "page", uid: "a", release: "next-publish" }, WHO)) as {
    document: { id: string };
  };
  const { id } = made.document;
  const url = "/cms/media/as1/a.png";
  const pic = {
    id: "as1",
    url,
    alt: "x",
    copyright: null,
    dimensions: { width: 100, height: 100 },
    edit: { x: 0, y: 0, zoom: 1, background: "#fff" },
  };
  const doc = {
    link_type: "Document",
    id,
    text: "Go",
    variant: "v",
    target: "_blank",
    key: "k",
    uid: "a",
    url: "/a",
    lang: "en",
    tags: ["t"],
    type: "page",
  };
  const fields = {
    text: "t",
    sel: "a",
    col: "#ffffff",
    num: 0,
    date: "2026-01-01",
    ts: "2026-01-01T00:00:00+0000",
    bool: false,
    rich: [
      {
        type: "paragraph",
        text: "Go on",
        spans: [
          { type: "hyperlink", start: 0, end: 2, data: doc },
          { type: "strong", start: 0, end: 1 },
          { type: "label", start: 0, end: 1, data: { label: "l" } },
        ],
      },
      { type: "image", ...pic, linkTo: doc },
    ],
    link: doc,
    web: { link_type: "Web", url: "https://x.example/?a=1&b=2", text: "w", target: "_blank" },
    media: { link_type: "Media", id: "as1", url, name: "a.png", kind: "image", size: 10 },
    img: { ...pic, small: pic },
  };
  let version = 1;
  const save = async (data: object) => {
    const a = await writer.save(id, { version, data }, WHO);
    if ("refused" in a) return a.refused;
    version = a.document.draft?.version ?? 0;
    return (await reader.get(id))?.draft as unknown as Content;
  };
  const c = (data: unknown): Content => ({ uid: "a", data, meta: {} });
  const slice = {
    id: "s$1",
    slice_type: "q",
    variation: "default",
    version: "v",
    slice_label: null,
    primary: fields,
    items: [fields],
  };
  const whole = { ...fields, rows: [fields], body: [slice] };
  const sents: [string, object][] = [
    ["whole", whole],
    ["empty", {}],
  ];
  for (const k of Object.keys(fields)) {
    const rest: Record<string, unknown> = { ...fields };
    delete rest[k];
    sents.push([
      `-${k}`,
      {
        ...whole,
        ...{ [k]: undefined },
        rows: [rest],
        body: [{ ...slice, primary: rest, items: [rest] }],
      },
    ]);
  }
  let n = 0;
  for (const [name, sent] of sents) {
    const there = await save(sent);
    expect("code" in there ? there : undefined, name).toBeUndefined();
    expect(holds(there as Content, c(sent)), name).toBe(true);
    n += 1;
  }
  // Each leaf of what was sent changed or taken away: a difference, but for what a link to a page drops.
  const there = await save(whole);
  const missed: string[] = [];
  let leaves = 0;
  const walk = (value: unknown, path: (string | number)[]) => {
    if (typeof value === "object" && value !== null)
      return Object.entries(value).forEach(([k, v]) => walk(v, [...path, k]));
    for (const to of ["changed!", undefined]) {
      const copy = structuredClone(whole) as never;
      let at = copy as Record<string | number, unknown>;
      for (const k of path.slice(0, -1)) at = at[k] as typeof at;
      if (to === undefined) delete at[path.at(-1)!];
      else at[path.at(-1)!] = to;
      leaves += 1;
      if (holds(there as Content, c(copy)))
        missed.push(`${path.join("/")} ${to ?? "gone"} (was ${JSON.stringify(value)})`);
    }
  };
  walk(whole, []);
  const real = missed.filter((m) => !/(link|data|linkTo)\/(uid|url|lang|type|tags\/0) /.test(m));
  console.log(
    "H1",
    n,
    "saves;",
    leaves,
    "changes;",
    missed.length,
    "unseen; not a dropped key:",
    real,
  );
  await db.close();
}, 30_000);
