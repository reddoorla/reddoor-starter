import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  asDate,
  asImagePixelDensitySrcSet,
  asImageSrc,
  asImageWidthSrcSet,
  asLink,
  asText,
  isFilled,
  type ImageField,
  type LinkField,
} from "@prismicio/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import {
  createClient,
  NotFoundError,
  QueryError,
  type CmsDocument,
  type ContentClient,
  type Route,
} from "./index.ts";

type Rec = Record<string, unknown>;
const KEY = "test-image-key-0123456789abcdefghij";
const ORIGIN = "https://www.example.com";
const ROUTES: readonly Route[] = [
  { type: "home", path: "/" },
  { type: "page", path: "/:uid" },
];
const IMPORT_DATE = "2026-01-01T00:00:00.000Z";
const LATER_DATE = "2026-01-02T00:00:00.000Z";

const THING = {
  id: "thing",
  label: "Thing",
  repeatable: true,
  status: true,
  format: "custom",
  json: {
    Main: {
      uid: { type: "UID", config: { label: "UID" } },
      name: { type: "Text", config: { label: "Name" } },
      body: { type: "StructuredText", config: { label: "Body" } },
      size: { type: "Number", config: { label: "Size" } },
      on: { type: "Boolean", config: { label: "On" } },
      day: { type: "Date", config: { label: "Day" } },
      image: { type: "Image", config: { label: "Image" } },
      link: { type: "Link", config: { label: "Link" } },
      rows: {
        type: "Group",
        config: {
          label: "Rows",
          fields: {
            label: { type: "Text", config: { label: "Label" } },
            link: { type: "Link", config: { label: "Link" } },
          },
        },
      },
    },
  },
};

const SCHEMA = loadSchema({
  customTypes: [...caltexInput().customTypes, THING],
  slices: caltexInput().slices,
});

let dir: string;
const opened: Db[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "client-05-"));
});

afterEach(async () => {
  await Promise.allSettled(opened.splice(0).map((db) => db.close()));
  await rm(dir, { recursive: true, force: true });
});

// A migrated database, or one with no tables when `migrated` is false.
async function open(migrated = true): Promise<Db> {
  const db = openDb({ url: `file:${join(dir, `test-${opened.length}.db`)}` });
  opened.push(db);
  if (migrated) await migrate(db, migrations);
  return db;
}

interface Put {
  id: string;
  type?: string;
  uid?: string | null;
  lang?: string;
  group?: string;
  data?: unknown;
  tags?: unknown;
  first?: string | null;
  last?: string | null;
  unpublished?: boolean;
  revisionUid?: string | null;
  // Stores the revision's data and tags as bytes, not text.
  asBytes?: boolean;
}

// Inserts a document, its import revision, and points published_revision at it.
async function put(db: Db, row: Put): Promise<number> {
  const uid = row.uid === undefined ? row.id.toLowerCase() : row.uid;
  await db.client.execute({
    sql: "insert into documents (id, type, uid, lang, locale_group, published_revision, first_published_at, last_published_at, created_at, created_by) values (?, ?, ?, ?, ?, null, ?, ?, ?, ?)",
    args: [
      row.id,
      row.type ?? "thing",
      uid,
      row.lang ?? "en-us",
      row.group ?? row.id,
      row.first === undefined ? IMPORT_DATE : row.first,
      row.last === undefined ? LATER_DATE : row.last,
      IMPORT_DATE,
      "system:import",
    ],
  });
  const revision = await addRevision(db, row.id, {
    data: row.data ?? {},
    tags: row.tags ?? [],
    uid: row.revisionUid === undefined ? uid : row.revisionUid,
    asBytes: row.asBytes === true,
  });
  if (row.unpublished !== true) {
    await db.client.execute({
      sql: "update documents set published_revision = ? where id = ?",
      args: [revision, row.id],
    });
  }
  return revision;
}

async function addRevision(
  db: Db,
  id: string,
  change: { data: unknown; tags?: unknown; uid?: string | null; asBytes?: boolean },
): Promise<number> {
  const dataText = JSON.stringify(change.data);
  const tagsText = JSON.stringify(change.tags ?? []);
  const data = change.asBytes === true ? new TextEncoder().encode(dataText) : dataText;
  const tags = change.asBytes === true ? new TextEncoder().encode(tagsText) : tagsText;
  const result = await db.client.execute({
    sql: "insert into revisions (document_id, data, uid, tags, reason, author, created_at) values (?, ?, ?, ?, 'import', 'system:import', ?)",
    args: [id, data, change.uid ?? null, tags, IMPORT_DATE],
  });
  return Number(result.lastInsertRowid);
}

const client = (db: Db, extra: Partial<Parameters<typeof createClient>[0]> = {}) =>
  createClient({
    db,
    schema: SCHEMA,
    publicOrigin: ORIGIN,
    imageKey: KEY,
    routes: ROUTES,
    ...extra,
  }) as ContentClient;

// The five CalTex documents in the order the file has them, with their data as the importer
// writes it: a link is {id, link_type, key}; an image's url is /cms/media/<id>/<name>, with the
// crop as ?rect= where the old address had it.
interface FixtureDoc {
  id: string;
  uid: string | null;
  url: string | null;
  type: string;
  href: string;
  tags: string[];
  first_publication_date: string;
  last_publication_date: string;
  slugs: string[];
  linked_documents: unknown[];
  lang: string;
  alternate_languages: unknown[];
  data: Rec;
}
const fixtureDocs = (): FixtureDoc[] => readFixture("content/documents.json") as FixtureDoc[];

// Prismic's date text, as the importer stores it, to the instant it means.
const instant = (text: string): string =>
  new Date(text.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")).toISOString();

function importerForm(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(importerForm);
  if (typeof value !== "object" || value === null) return value;
  const object = value as Rec;
  if (object.link_type === "Document") {
    return { id: object.id, link_type: "Document", key: object.key };
  }
  if (
    typeof object.dimensions === "object" &&
    object.dimensions !== null &&
    typeof object.url === "string"
  ) {
    const old = new URL(object.url);
    const id = String(object.id);
    const last = decodeURIComponent(old.pathname.split("/").pop() ?? "");
    const name = (last.startsWith(`${id}_`) ? last.slice(id.length + 1) : last).replace(
      /[^A-Za-z0-9._-]+/g,
      "-",
    );
    const rect = old.searchParams.get("rect");
    return { ...object, url: `/cms/media/${id}/${name}${rect === null ? "" : `?rect=${rect}`}` };
  }
  return Object.fromEntries(Object.entries(object).map(([key, item]) => [key, importerForm(item)]));
}

async function putCaltex(db: Db): Promise<void> {
  for (const doc of fixtureDocs()) {
    await put(db, {
      id: doc.id,
      type: doc.type,
      uid: doc.uid,
      lang: doc.lang,
      data: importerForm(doc.data),
      first: instant(doc.first_publication_date),
      last: instant(doc.last_publication_date),
    });
  }
}

const CALTEX_URLS: Record<string, string> = {
  Z38tQRIAACcALhJe: "/",
  asQvPxIAACgAgEqM: "/contact",
  asQvOxIAAC0AgEpz: "/aed-programs",
  asQvPhIAAC4AgEqC: "/community",
  asQvPBIAACcAgEp6: "/our-story",
};

// What the client must return for a CalTex document, worked out from the fixture alone.
function expectedData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(expectedData);
  if (typeof value !== "object" || value === null) return value;
  const object = value as Rec;
  if (object.link_type === "Document") {
    const rest: Rec = { ...object };
    delete rest.slug;
    return { ...rest, url: `/${String(rest.uid)}` };
  }
  if (
    typeof object.dimensions === "object" &&
    object.dimensions !== null &&
    typeof object.url === "string"
  ) {
    const stored = importerForm(object) as Rec;
    const url = String(stored.url);
    // The one crop in CalTex, on home's meta_image, is signed.
    const signed = url.includes("?rect=") ? `${url}&sig=cwkoqmBnOfkGyTlK5E6trc` : url;
    return { ...object, url: `${ORIGIN}${signed}` };
  }
  return Object.fromEntries(Object.entries(object).map(([key, item]) => [key, expectedData(item)]));
}

function expected(id: string): CmsDocument {
  const doc = fixtureDocs().find((d) => d.id === id);
  if (!doc) throw new Error("no fixture " + id);
  return {
    id,
    uid: doc.uid,
    url: CALTEX_URLS[id] ?? null,
    type: doc.type,
    href: "",
    tags: doc.tags,
    first_publication_date: doc.first_publication_date,
    last_publication_date: doc.last_publication_date,
    slugs: [],
    linked_documents: [],
    lang: doc.lang,
    alternate_languages: [],
    data: expectedData(doc.data) as Rec,
  };
}

// A refusal is a rejection of this class, with this name and this whole message.
async function refusedWith(promise: Promise<unknown>, message: string): Promise<void> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(QueryError);
  expect((error as Error).name).toBe("QueryError");
  expect((error as Error).message).toBe(message);
}

const ids = (docs: CmsDocument[]): string[] => docs.map((d) => d.id);

// The five CalTex documents in the database, for the CalTex tests.
async function caltexDb(): Promise<{ db: Db; c: ContentClient }> {
  const db = await open();
  await putCaltex(db);
  return { db, c: client(db) };
}

// Counts the image objects anywhere in a value, and collects them.
function imagesIn(value: unknown, out: Rec[] = []): Rec[] {
  if (Array.isArray(value)) {
    for (const item of value) imagesIn(item, out);
  } else if (typeof value === "object" && value !== null) {
    const object = value as Rec;
    if (typeof object.dimensions === "object" && object.dimensions !== null && "url" in object) {
      out.push(object);
    }
    for (const item of Object.values(object)) imagesIn(item, out);
  }
  return out;
}

// Counts the document links anywhere in a value.
function linksIn(value: unknown, out: Rec[] = []): Rec[] {
  if (Array.isArray(value)) {
    for (const item of value) linksIn(item, out);
  } else if (typeof value === "object" && value !== null) {
    const object = value as Rec;
    if (object.link_type === "Document") out.push(object);
    else for (const item of Object.values(object)) linksIn(item, out);
  }
  return out;
}

describe("CalTex: every method returns the five whole", () => {
  it("returns each document strictly equal to what the fixture says", async () => {
    const { db, c } = await caltexDb();
    try {
      expect(await c.getSingle("home")).toStrictEqual(expected("Z38tQRIAACcALhJe"));
      for (const uid of ["aed-programs", "our-story", "community", "contact"]) {
        const doc = fixtureDocs().find((d) => d.uid === uid);
        expect(await c.getByUID("page", uid)).toStrictEqual(expected(doc?.id ?? ""));
      }
      for (const doc of fixtureDocs()) {
        expect(await c.getByID(doc.id)).toStrictEqual(expected(doc.id));
      }
      expect(ids(await c.getAllByType("page"))).toStrictEqual([
        "asQvOxIAAC0AgEpz",
        "asQvPBIAACcAgEp6",
        "asQvPhIAAC4AgEqC",
        "asQvPxIAACgAgEqM",
      ]);
      expect(await c.getAllByType("home")).toStrictEqual([expected("Z38tQRIAACcALhJe")]);
      expect(await c.dangerouslyGetAll()).toStrictEqual([
        expected("Z38tQRIAACcALhJe"),
        expected("asQvOxIAAC0AgEpz"),
        expected("asQvPBIAACcAgEp6"),
        expected("asQvPhIAAC4AgEqC"),
        expected("asQvPxIAACgAgEqM"),
      ]);
    } finally {
      await db.close();
    }
  });
});

describe("CalTex: the counts and the whole of one image", () => {
  it("has 35 images under the origin, one signed, and 4 document links", async () => {
    const { db, c } = await caltexDb();
    try {
      const all = await c.dangerouslyGetAll();
      const images = all.flatMap((doc) => imagesIn(doc.data));
      expect(images).toHaveLength(35);
      for (const image of images)
        expect(String(image.url).startsWith(`${ORIGIN}/cms/media/`)).toBe(true);
      expect(images.filter((image) => String(image.url).includes("sig="))).toHaveLength(1);
      expect(all.flatMap((doc) => linksIn(doc.data))).toHaveLength(4);
    } finally {
      await db.close();
    }
  });

  it("returns home's meta_image whole", async () => {
    const { db, c } = await caltexDb();
    try {
      const home = await c.getSingle("home");
      expect((home.data as Rec).meta_image).toStrictEqual({
        dimensions: { width: 2400, height: 1260 },
        alt: null,
        copyright: null,
        id: "Z4W9e5bqstJ99Z7B",
        edit: { x: 0, y: 49, zoom: 1, background: "transparent" },
        url: `${ORIGIN}/cms/media/Z4W9e5bqstJ99Z7B/caltexmed.jpeg?rect=0,49,1200,630&sig=cwkoqmBnOfkGyTlK5E6trc`,
      });
    } finally {
      await db.close();
    }
  });

  it("returns the first navigation link whole", async () => {
    const { db, c } = await caltexDb();
    try {
      const home = await c.getSingle("home");
      const nav = (home.data as Rec).navigation as { link: Rec }[];
      expect(nav[0]?.link).toStrictEqual({
        id: "asQvOxIAAC0AgEpz",
        type: "page",
        tags: [],
        lang: "en-us",
        first_publication_date: "2026-10-05T23:16:01+0000",
        last_publication_date: "2026-10-06T19:49:42+0000",
        uid: "aed-programs",
        link_type: "Document",
        key: "5791ed72-f2fd-4c57-a1c1-3e5572fc1044",
        isBroken: false,
        url: "/aed-programs",
      });
    } finally {
      await db.close();
    }
  });
});

describe("CalTex: Prismic's helpers take the documents unchanged", () => {
  it("reads the image, the links and the text as Prismic's helpers do", async () => {
    const { db, c } = await caltexDb();
    try {
      const home = await c.getSingle("home");
      const data = home.data as Rec;
      const meta = data.meta_image as ImageField;
      const U = `${ORIGIN}/cms/media/Z4W9e5bqstJ99Z7B/caltexmed.jpeg?rect=0,49,1200,630&sig=cwkoqmBnOfkGyTlK5E6trc`;
      const E = U.replaceAll(",", "%2C");
      expect(isFilled.image(meta)).toBe(true);
      expect(asImageSrc(meta)).toBe(U);
      expect(asImageSrc(meta, { w: 100 })).toBe(`${E}&w=100`);
      expect(asImageWidthSrcSet(meta, { widths: [640, 828] })).toStrictEqual({
        src: U,
        srcset: `${E}&width=640 640w, ${E}&width=828 828w`,
      });
      expect(asImagePixelDensitySrcSet(meta, { pixelDensities: [1, 2] })).toStrictEqual({
        src: U,
        srcset: `${E}&dpr=1 1x, ${E}&dpr=2 2x`,
      });
      expect(asImageSrc(data.logo as ImageField, { w: 100 })).toBe(
        `${ORIGIN}/cms/media/aG0rmUMqNJQqHrbD/CTLockUpHorizontalOrange-Black.svg?w=100`,
      );
      const nav = (data.navigation as { link: LinkField }[]).map((item) => item.link);
      expect(nav.every((link) => isFilled.link(link))).toBe(true);
      expect(nav.map((link) => asLink(link))).toStrictEqual([
        "/aed-programs",
        "/our-story",
        "/community",
        "/contact",
      ]);
      expect(asLink(home as unknown as LinkField)).toBe("/");
      const contact = await c.getByUID("page", "contact");
      const page = contact.data as Rec;
      expect(asLink(contact as unknown as LinkField)).toBe("/contact");
      expect(isFilled.image(page.meta_image as ImageField)).toBe(false);
      expect(asImageSrc(page.meta_image as ImageField)).toBeNull();
      expect(isFilled.richText(page.title as never)).toBe(true);
      expect(isFilled.sliceZone(page.slices as never)).toBe(true);
      expect(isFilled.keyText(page.meta_title as never)).toBe(false);
      expect(asText(page.title as never)).toBe("Contact Us");
      expect(asDate(contact.last_publication_date as string)?.toISOString()).toBe(
        "2026-10-05T23:16:01.000Z",
      );
    } finally {
      await db.close();
    }
  });
});

describe("CalTex: fetchLinks on home's first link", () => {
  const cases: [string | string[], Rec | undefined][] = [
    ["page.title", { title: expected("asQvOxIAAC0AgEpz").data.title }],
    ["page.meta_title, page.title", { title: expected("asQvOxIAAC0AgEpz").data.title }],
    [
      ["page.title", "page.meta_title", "page.meta_image", "page.uid"],
      { title: expected("asQvOxIAAC0AgEpz").data.title, uid: "aed-programs" },
    ],
    ["page.meta_title", undefined],
    ["home.logo", undefined],
    ["page.slices", { slices: expected("asQvOxIAAC0AgEpz").data.slices }],
  ];
  it.each(cases)("fetches %j", async (fetchLinks, data) => {
    const { db, c } = await caltexDb();
    try {
      const home = await c.getSingle("home", { fetchLinks });
      const link = ((home.data as Rec).navigation as { link: Rec }[])[0]?.link as Rec;
      if (data === undefined) expect("data" in link).toBe(false);
      else expect(link.data).toStrictEqual(data);
    } finally {
      await db.close();
    }
  });
});

describe("CalTex: getRepository", () => {
  it("lists the languages and the types, and nothing else", async () => {
    const { db, c } = await caltexDb();
    try {
      expect(await c.getRepository()).toStrictEqual({
        languages: [{ id: "en-us", name: "English - United States", is_master: true }],
        types: { home: "Home", page: "Page", thing: "Thing" },
      });
    } finally {
      await db.close();
    }
  });

  it("marks only the first of two locales as master", async () => {
    const db = await open();
    const c = client(db, {
      locales: [
        { id: "en-us", name: "English" },
        { id: "fr-fr", name: "French" },
      ],
    });
    expect((await c.getRepository()).languages).toStrictEqual([
      { id: "en-us", name: "English", is_master: true },
      { id: "fr-fr", name: "French", is_master: false },
    ]);
  });

  it("rejects on a database with no tables", async () => {
    const db = await open(false);
    await expect(client(db).getRepository()).rejects.toThrow(/no such table/);
  });
});

describe("CalTex: only reads", () => {
  it("runs the counted statements, all selects, and changes no row", async () => {
    const { db, c } = await caltexDb();
    try {
      const snapshot = async () => {
        const out: unknown[] = [];
        for (const table of ["documents", "revisions", "drafts", "releases", "assets", "audit"]) {
          out.push((await db.client.execute(`select * from ${table}`)).rows);
        }
        return JSON.stringify(out);
      };
      const before = await snapshot();
      const spy = vi.spyOn(db.client, "execute");
      const count = async (run: () => Promise<unknown>) => {
        spy.mockClear();
        await run();
        const statements = spy.mock.calls.map((call) => {
          const arg: unknown = call[0];
          return typeof arg === "string" ? arg : (arg as { sql: string }).sql;
        });
        for (const statement of statements)
          expect(statement.trimStart().toLowerCase().startsWith("select")).toBe(true);
        return statements.length;
      };
      expect(await count(() => c.getSingle("home"))).toBe(3);
      expect(await count(() => c.getByUID("page", "contact"))).toBe(2);
      expect(await count(() => c.dangerouslyGetAll())).toBe(3);
      expect(await count(() => c.dangerouslyGetAll({ fetchLinks: "page.title" }))).toBe(3);
      expect(await count(() => c.getAllByType("thing"))).toBe(1);
      expect(await count(() => c.getRepository())).toBe(1);
      spy.mockRestore();
      expect(await snapshot()).toBe(before);
    } finally {
      await db.close();
    }
  });
});

describe("which documents, and in what order", () => {
  it("finds only the live revision of a published document", async () => {
    const db = await open();
    try {
      await put(db, { id: "L", uid: "l", data: { name: "live" }, tags: ["one"] });
      await addRevision(db, "L", { data: { name: "edit" }, tags: ["two"], uid: "newer" });
      await db.client.execute({
        sql: "insert into releases (id, name, status, created_at) values ('r1', 'r1', 'open', ?)",
        args: [IMPORT_DATE],
      });
      await db.client.execute({
        sql: "insert into drafts (document_id, release_id, base_revision, data, uid, version, meta, unpublish, updated_by, updated_at) values ('L', 'r1', null, ?, 'draftuid', 1, '{}', 0, 'x', ?)",
        args: [JSON.stringify({ name: "draft" }), IMPORT_DATE],
      });
      await put(db, { id: "N", uid: "n", unpublished: true });
      await put(db, { id: "Y", uid: "y", data: { name: "y" } });
      await put(db, { id: "X", uid: "x", unpublished: true });
      const yRevision = (
        await db.client.execute("select published_revision as r from documents where id = 'Y'")
      ).rows[0]?.r as number;
      await db.client.execute({
        sql: "update documents set published_revision = ? where id = 'X'",
        args: [yRevision],
      });
      await put(db, { id: "F", uid: "f", revisionUid: "old" });
      const c = client(db);
      expect(await c.getByUID("thing", "l")).toMatchObject({ id: "L", uid: "l" });
      expect(((await c.getByUID("thing", "l")).data as Rec).name).toBe("live");
      expect((await c.getByUID("thing", "l")).tags).toStrictEqual(["one"]);
      await expect(c.getByUID("thing", "newer")).rejects.toBeInstanceOf(NotFoundError);
      await expect(c.getByUID("thing", "draftuid")).rejects.toBeInstanceOf(NotFoundError);
      await expect(c.getByID("N")).rejects.toBeInstanceOf(NotFoundError);
      await expect(c.getByID("X")).rejects.toBeInstanceOf(NotFoundError);
      const f = await c.getByID("F");
      expect(f.uid).toBe("f");
      await expect(c.getByUID("thing", "old")).rejects.toBeInstanceOf(NotFoundError);
    } finally {
      await db.close();
    }
  });

  it("finds nothing once published_revision is cleared", async () => {
    const db = await open();
    try {
      await put(db, { id: "L", uid: "l" });
      const c = client(db);
      expect(ids(await c.dangerouslyGetAll())).toStrictEqual(["L"]);
      await db.client.execute("update documents set published_revision = null");
      await expect(c.getByID("L")).rejects.toBeInstanceOf(NotFoundError);
      await expect(c.getSingle("thing")).rejects.toBeInstanceOf(NotFoundError);
      expect(await c.dangerouslyGetAll()).toStrictEqual([]);
    } finally {
      await db.close();
    }
  });

  it("finds none of the things the brief names as not there", async () => {
    const db = await open();
    try {
      await put(db, { id: "A", uid: "a" });
      const c = client(db);
      for (const uid of ["", "A", "b", "a'", "a\\", "a\u0000", "' OR 1=1 --", "%", "5000"]) {
        await expect(c.getByUID("thing", uid)).rejects.toBeInstanceOf(NotFoundError);
      }
      await expect(c.getByUID("thing", "a".repeat(5000))).rejects.toBeInstanceOf(NotFoundError);
      for (const type of ["", "nope", "Thing", "__proto__", "' OR 1=1 --"]) {
        await expect(c.getSingle(type)).rejects.toBeInstanceOf(NotFoundError);
        expect(await c.getAllByType(type)).toStrictEqual([]);
      }
      await expect(c.getByUID("page", "a")).rejects.toBeInstanceOf(NotFoundError);
      await expect(c.getByID("a")).rejects.toBeInstanceOf(NotFoundError);
      await expect(c.getByID("A", { lang: "es-mx" })).rejects.toBeInstanceOf(NotFoundError);
      expect(await c.dangerouslyGetAll({ lang: "xx-yy" })).toStrictEqual([]);
    } finally {
      await db.close();
    }
  });

  it("reads each language by the rules of lang", async () => {
    const db = await open();
    try {
      await put(db, { id: "E", uid: "same", lang: "en-us", group: "G" });
      await put(db, { id: "S", uid: "same", lang: "es-mx", group: "G" });
      await put(db, { id: "F", uid: null, lang: "fr-fr", group: "G" });
      await put(db, { id: "D", uid: "same", lang: "de-de", group: "G", unpublished: true });
      await put(db, { id: "L", uid: "alone", lang: "en-us", group: "L" });
      const c = client(db, { routes: [{ type: "thing", path: "/:lang?/:uid" }] });
      const same = await c.getByUID("thing", "same");
      expect(same.id).toBe("E");
      expect(same.url).toBe("/same");
      expect(same.alternate_languages).toStrictEqual([
        { id: "S", type: "thing", lang: "es-mx", uid: "same" },
        { id: "F", type: "thing", lang: "fr-fr" },
      ]);
      const spanish = await c.getByUID("thing", "same", { lang: "es-mx" });
      expect(spanish.id).toBe("S");
      expect(spanish.url).toBe("/es-mx/same");
      expect(spanish.alternate_languages.map((a) => a.id)).toStrictEqual(["E", "F"]);
      expect((await c.getByID("S")).id).toBe("S");
      expect((await c.getByID("L")).alternate_languages).toStrictEqual([]);
      expect(ids(await c.dangerouslyGetAll())).toStrictEqual(["E", "L"]);
      expect(ids(await c.dangerouslyGetAll({ lang: "*" }))).toStrictEqual(["E", "F", "L", "S"]);
      expect((await c.getSingle("thing", { lang: "fr-fr" })).id).toBe("F");
    } finally {
      await db.close();
    }
  });

  it("uses the first locale as the main language", async () => {
    const db = await open();
    try {
      await put(db, { id: "S", uid: "same", lang: "es-mx", group: "G" });
      const c = client(db, { locales: [{ id: "es-mx", name: "Spanish" }] });
      expect((await c.getByUID("thing", "same")).id).toBe("S");
    } finally {
      await db.close();
    }
  });

  describe("orderings", () => {
    async function orderingDb(): Promise<ContentClient> {
      const db = await open();
      const body = (text: string) => [{ type: "paragraph", text, spans: [] }];
      await put(db, {
        id: "d",
        uid: "u-d",
        first: "2026-01-03T00:00:00.000Z",
        last: "2026-02-01T00:00:00.000Z",
        data: { name: "apple", size: 10, on: true, day: "2026-05-01", body: body("beta") },
      });
      await put(db, {
        id: "c",
        uid: "u-c",
        first: "2026-01-01T00:00:00.000Z",
        last: "2026-02-02T00:00:00.000Z",
        data: { name: "Banana", size: 9, on: false, day: "2025-05-01", body: body("alpha") },
      });
      await put(db, {
        id: "b",
        uid: "u-b",
        first: "2026-01-01T00:00:00.000Z",
        last: "2026-02-03T00:00:00.000Z",
        data: { name: "cherry", size: 9, on: true, day: null, body: [] },
      });
      await put(db, {
        id: "a",
        uid: "u-a",
        first: "2026-01-02T00:00:00.000Z",
        last: "2026-02-04T00:00:00.000Z",
        data: {},
      });
      return client(db);
    }
    const P = "my.thing.";
    const table: [string, string[] | undefined, string][] = [
      ["none", undefined, "b c a d"],
      ["[]", [], "b c a d"],
      ["my.page.title", ["my.page.title"], "b c a d"],
      ["first date", ["document.first_publication_date"], "b c a d"],
      ["first date desc", ["document.first_publication_date desc"], "d a b c"],
      ["last date", ["document.last_publication_date"], "d c b a"],
      ["body desc", [`${P}body desc`], "d c b a"],
      ["uid desc", [`${P}uid desc`], "d c b a"],
      ["last date desc", ["document.last_publication_date desc"], "a b c d"],
      ["size", [`${P}size`], "a b c d"],
      ["name", [`${P}name`], "a d c b"],
      ["name asc", [`${P}name asc`], "a d c b"],
      ["name as text", [`${P}name`], "a d c b"],
      ["name desc", [`${P}name desc`], "b c d a"],
      ["size desc", [`${P}size desc`], "d b c a"],
      ["on", [`${P}on`], "a c b d"],
      ["size then name", [`${P}size`, `${P}name`], "a c b d"],
      ["day", [`${P}day`], "b a c d"],
      ["day then body", [`${P}day`, `${P}body`], "b a c d"],
      ["size then name desc", [`${P}size`, `${P}name desc`], "a b c d"],
    ];
    it.each(table)("orders by %s", async (_label, orderings, expectedIds) => {
      const c = await orderingDb();
      const options = orderings === undefined ? {} : { orderings };
      expect(ids(await c.getAllByType("thing", options))).toStrictEqual(expectedIds.split(" "));
    });
    it("orders the same way with dangerouslyGetAll", async () => {
      const c = await orderingDb();
      expect(ids(await c.dangerouslyGetAll({ orderings: [`${P}name`] }))).toStrictEqual([
        "a",
        "d",
        "c",
        "b",
      ]);
    });
    it("takes objects, applied in turn", async () => {
      const c = await orderingDb();
      expect(
        ids(
          await c.getAllByType("thing", {
            orderings: [{ field: `${P}size`, direction: "desc" }, { field: `${P}name` }],
          }),
        ),
      ).toStrictEqual(["d", "c", "b", "a"]);
      expect(
        ids(await c.getAllByType("thing", { orderings: { field: `${P}name`, direction: "desc" } })),
      ).toStrictEqual(["b", "c", "d", "a"]);
    });
  });
});

describe("refusals", () => {
  async function thingClient(): Promise<ContentClient> {
    return client(await open());
  }

  it.each<[unknown, string]>([
    [null, "The options must be an object."],
    [7, "The options must be an object."],
    [[], "The options must be an object."],
  ])("refuses options %j", async (options, message) => {
    await refusedWith((await thingClient()).getAllByType("thing", options as never), message);
  });

  it.each<[Rec, string]>([
    [{ filters: [] }, 'The option "filters" is not supported.'],
    [{ graphQuery: "x" }, 'The option "graphQuery" is not supported.'],
    [{ limit: 1 }, 'The option "limit" is not supported.'],
    [{ ref: "x" }, 'The option "ref" is not supported.'],
  ])("refuses %j by name", async (options, message) => {
    await refusedWith((await thingClient()).getAllByType("thing", options), message);
  });

  it("refuses a lang that is not a string", async () => {
    const c = await thingClient();
    await refusedWith(c.getAllByType("thing", { lang: 7 } as never), "lang must be a string.");
    await refusedWith(c.getAllByType("thing", { lang: null } as never), "lang must be a string.");
  });

  it("refuses fetchLinks that is not a string", async () => {
    const c = await thingClient();
    await refusedWith(
      c.getAllByType("thing", { fetchLinks: 7 } as never),
      "fetchLinks must be a string.",
    );
    await refusedWith(
      c.getAllByType("thing", { fetchLinks: [null] } as never),
      "fetchLinks must be a string.",
    );
  });

  it.each([
    "title",
    "page.nope",
    "nope.title",
    "page.title.text",
    "",
    "__proto__.x",
    "page.__proto__",
  ])("refuses fetchLinks %j as not a type.field", async (name) => {
    await refusedWith(
      (await thingClient()).getAllByType("thing", { fetchLinks: name }),
      `fetchLinks: "${name}" is not a type.field of this site's models.`,
    );
  });

  it.each([
    "",
    "hello",
    "document.id",
    "my.thing",
    "my.nope.name",
    "my.thing.nope",
    "my.thing.name.x",
    "thing.name",
    "[my.thing.name]",
  ])("refuses the ordering %j as not a field", async (field) => {
    await refusedWith(
      (await thingClient()).getAllByType("thing", { orderings: field }),
      `orderings: "${field}" is not a publication date or a my.type.field of this site's models.`,
    );
  });

  it("refuses a null ordering as the empty name", async () => {
    await refusedWith(
      (await thingClient()).getAllByType("thing", { orderings: null } as never),
      'orderings: "" is not a publication date or a my.type.field of this site\'s models.',
    );
  });

  it("refuses a direction that is not asc or desc", async () => {
    const c = await thingClient();
    await refusedWith(
      c.getAllByType("thing", { orderings: "[my.thing.name desc]" }),
      'orderings: the direction of "[my.thing.name" must be asc or desc.',
    );
    await refusedWith(
      c.getAllByType("thing", { orderings: { field: "my.thing.name", direction: "up" } as never }),
      'orderings: the direction of "my.thing.name" must be asc or desc.',
    );
    await refusedWith(
      c.getAllByType("thing", { orderings: "my.thing.name desc x" }),
      'orderings: the direction of "my.thing.name" must be asc or desc.',
    );
  });

  it.each([
    ["my.thing.image", "Image"],
    ["my.thing.rows", "Group"],
    ["my.thing.link", "Link"],
    ["my.page.slices", "Slices"],
  ])("refuses %s, a %s field, as having no order", async (field, type) => {
    await refusedWith(
      (await thingClient()).getAllByType("thing", { orderings: field }),
      `orderings: "${field}" is a ${type} field, which has no order.`,
    );
  });

  it("refuses orderings on the single-document calls by name", async () => {
    const c = await thingClient();
    await refusedWith(
      c.getSingle("thing", { orderings: "my.thing.name" } as never),
      'The option "orderings" is not supported.',
    );
    await refusedWith(
      c.getByUID("thing", "a", { orderings: "my.thing.name" } as never),
      'The option "orderings" is not supported.',
    );
    await refusedWith(
      c.getByID("a", { orderings: "my.thing.name" } as never),
      'The option "orderings" is not supported.',
    );
  });

  it("refuses a type, uid or id that is not a string", async () => {
    const c = await thingClient();
    for (const bad of [undefined, null, 7, {}]) {
      await refusedWith(c.getSingle(bad as never), "type must be a string.");
      await refusedWith(c.getAllByType(bad as never), "type must be a string.");
      await refusedWith(c.getByUID("thing", bad as never), "uid must be a string.");
      await refusedWith(c.getByID(bad as never), "id must be a string.");
    }
  });

  it("accepts the options the brief lists as doing nothing", async () => {
    const c = await thingClient();
    expect(
      await c.getAllByType("thing", {
        fetchOptions: {},
        signal: null,
        pageSize: 5,
        lang: undefined,
        filters: undefined,
      } as never),
    ).toStrictEqual([]);
  });

  it("refuses with a rejected promise, not a throw", async () => {
    const c = await thingClient();
    const pending = c.getAllByType("thing", null as never);
    expect(pending).toBeInstanceOf(Promise);
    await expect(pending).rejects.toBeInstanceOf(QueryError);
  });
});

describe("making a client", () => {
  const message =
    "publicOrigin must be an https origin with nothing after the host, such as https://www.example.com.";
  const db = {} as Db;
  const build = (over: Partial<Rec>) => () =>
    createClient({ db, schema: SCHEMA, publicOrigin: ORIGIN, imageKey: KEY, ...over } as never);

  it.each<unknown>([
    "",
    "www.example.com",
    "http://www.example.com",
    "https://www.example.com/",
    "https://www.example.com/x",
    "https://www.example.com?x",
    "https://u:p@www.example.com",
    "https://WWW.example.com",
    "ftp://www.example.com",
    "javascript:alert(1)",
    undefined,
    null,
    7,
  ])("refuses publicOrigin %j", (origin) => {
    expect(build({ publicOrigin: origin })).toThrow(new Error(message));
    let thrown: unknown;
    try {
      build({ publicOrigin: origin })();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).name).toBe("Error");
  });

  it.each([
    "https://www.example.com",
    "https://example.com:8443",
    "http://localhost:5173",
    "http://127.0.0.1:4173",
    "http://[::1]:5173",
  ])("accepts publicOrigin %s", (origin) => {
    expect(() =>
      createClient({ db, schema: SCHEMA, publicOrigin: origin, imageKey: KEY } as never),
    ).not.toThrow();
  });

  it.each<unknown>(["", "x".repeat(31), undefined, null, 7])("refuses imageKey %j", (key) => {
    expect(() =>
      createClient({ db, schema: SCHEMA, publicOrigin: ORIGIN, imageKey: key } as never),
    ).toThrow(new Error("imageKey must be a string of at least 32 characters."));
  });

  it("accepts a 32-character imageKey", () => {
    expect(() =>
      createClient({ db, schema: SCHEMA, publicOrigin: ORIGIN, imageKey: "x".repeat(32) } as never),
    ).not.toThrow();
  });

  const localesMessage =
    "locales must list one language or more, each with an id of its own and a name.";
  it.each<[unknown, string]>([
    [[], localesMessage],
    [[{ id: "", name: "x" }], localesMessage],
    [[{ id: "*", name: "x" }], localesMessage],
    [[{ id: "en-us" }], localesMessage],
    [
      [
        { id: "en-us", name: "a" },
        { id: "en-us", name: "b" },
      ],
      localesMessage,
    ],
  ])("refuses locales %j", (locales, text) => {
    expect(() =>
      createClient({ db, schema: SCHEMA, publicOrigin: ORIGIN, imageKey: KEY, locales } as never),
    ).toThrow(new Error(text));
  });

  it.each<[string, unknown]>([
    ["absent", undefined],
    ["nope", "nope"],
    ["toString", "toString"],
  ])("refuses a second route whose type is %s", (_label, type) => {
    const routes = [
      { type: "home", path: "/" },
      { path: "/:uid", type },
    ];
    expect(() =>
      createClient({ db, schema: SCHEMA, publicOrigin: ORIGIN, imageKey: KEY, routes } as never),
    ).toThrow(new Error("routes[1].type must be the id of a custom type."));
  });

  it.each<string | undefined>([
    undefined,
    "",
    "x/:uid",
    "/:nope",
    "/p-:uid",
    "/:uid.html",
    "/a b",
    "/:uid*",
    "//x",
    "https://x.com/:uid",
    "/x?y",
    "/x\n",
  ])("refuses a second route with path %j", (path) => {
    const routes = [
      { type: "home", path: "/" },
      { type: "page", path },
    ];
    expect(() =>
      createClient({ db, schema: SCHEMA, publicOrigin: ORIGIN, imageKey: KEY, routes } as never),
    ).toThrow(
      new Error(
        "routes[1].path must start with / and hold only plain parts, :uid, :uid?, :lang and :lang?.",
      ),
    );
  });

  it("refuses a route uid, lang or resolvers of the wrong kind", () => {
    const at = (route: Rec) => () =>
      createClient({
        db,
        schema: SCHEMA,
        publicOrigin: ORIGIN,
        imageKey: KEY,
        routes: [{ type: "page", path: "/", ...route }],
      } as never);
    expect(at({ uid: 7 })).toThrow(new Error("routes[0].uid must be a string."));
    expect(at({ lang: 7 })).toThrow(new Error("routes[0].lang must be a string."));
    expect(at({ resolvers: {} })).toThrow(new Error("routes[0].resolvers is not supported."));
  });
});

describe("addresses and routes", () => {
  // Four documents: A (contact, en-us), B (é-1, en-us), C (no uid, en-us), S (contact, es-mx).
  async function fourDocs(): Promise<Db> {
    const db = await open();
    await put(db, { id: "A", uid: "contact", lang: "en-us", group: "A" });
    await put(db, { id: "B", uid: "é-1", lang: "en-us", group: "B" });
    await put(db, { id: "C", uid: null, lang: "en-us", group: "C" });
    await put(db, { id: "S", uid: "contact", lang: "es-mx", group: "S" });
    return db;
  }

  const rows: [string, Route[], (string | null)[]][] = [
    ["none", [], [null, null, null, null]],
    ["one for page only", [{ type: "page", path: "/:uid" }], [null, null, null, null]],
    ["/:uid", [{ type: "thing", path: "/:uid" }], ["/contact", "/%C3%A9-1", null, "/contact"]],
    ["/", [{ type: "thing", path: "/" }], ["/", "/", "/", "/"]],
    [
      "/x/:uid/",
      [{ type: "thing", path: "/x/:uid/" }],
      ["/x/contact/", "/x/%C3%A9-1/", null, "/x/contact/"],
    ],
    [
      "/h/:uid?",
      [{ type: "thing", path: "/h/:uid?" }],
      ["/h/contact", "/h/%C3%A9-1", "/h", "/h/contact"],
    ],
    ["/:uid?", [{ type: "thing", path: "/:uid?" }], ["/contact", "/%C3%A9-1", "/", "/contact"]],
    [
      "/:lang/:uid",
      [{ type: "thing", path: "/:lang/:uid" }],
      ["/en-us/contact", "/en-us/%C3%A9-1", null, "/es-mx/contact"],
    ],
    [
      "/:lang?/:uid",
      [{ type: "thing", path: "/:lang?/:uid" }],
      ["/contact", "/%C3%A9-1", null, "/es-mx/contact"],
    ],
    ["/:lang?", [{ type: "thing", path: "/:lang?" }], ["/", "/", "/", "/es-mx"]],
    [
      "/a/:uid, /b/:uid",
      [
        { type: "thing", path: "/a/:uid" },
        { type: "thing", path: "/b/:uid" },
      ],
      ["/b/contact", "/b/%C3%A9-1", null, "/b/contact"],
    ],
    [
      "/s uid contact, /:uid",
      [
        { type: "thing", path: "/s", uid: "contact" },
        { type: "thing", path: "/:uid" },
      ],
      ["/s", "/%C3%A9-1", null, "/s"],
    ],
    [
      "/:uid, /s uid contact",
      [
        { type: "thing", path: "/:uid" },
        { type: "thing", path: "/s", uid: "contact" },
      ],
      ["/s", "/%C3%A9-1", null, "/s"],
    ],
    [
      "/en/:uid lang en-us, /g/:uid",
      [
        { type: "thing", path: "/en/:uid", lang: "en-us" },
        { type: "thing", path: "/g/:uid" },
      ],
      ["/en/contact", "/en/%C3%A9-1", null, "/g/contact"],
    ],
    [
      "/u uid contact, /l/:uid lang en-us",
      [
        { type: "thing", path: "/u", uid: "contact" },
        { type: "thing", path: "/l/:uid", lang: "en-us" },
      ],
      ["/l/contact", "/l/%C3%A9-1", null, "/u"],
    ],
    [
      "/ul uid and lang, /u uid, /l/:uid lang",
      [
        { type: "thing", path: "/ul", uid: "contact", lang: "en-us" },
        { type: "thing", path: "/u", uid: "contact" },
        { type: "thing", path: "/l/:uid", lang: "en-us" },
      ],
      ["/ul", "/l/%C3%A9-1", null, "/u"],
    ],
    [
      "/, /:uid",
      [
        { type: "thing", path: "/" },
        { type: "thing", path: "/:uid" },
      ],
      ["/contact", "/%C3%A9-1", null, "/contact"],
    ],
  ];

  it.each(rows)("works out the url for %s", async (_label, routes, urls) => {
    const db = await fourDocs();
    try {
      const all = await client(db, { routes }).dangerouslyGetAll({ lang: "*" });
      const byId = new Map(all.map((doc) => [doc.id, doc.url]));
      expect([byId.get("A"), byId.get("B"), byId.get("C"), byId.get("S")]).toStrictEqual(urls);
    } finally {
      await db.close();
    }
  });

  it("asks the link resolver first, and only for a document with an answer", async () => {
    const db = await open();
    try {
      await put(db, {
        id: "A",
        uid: "a",
        data: {
          link: { link_type: "Document", id: "B", text: "t", key: "k" },
          gone: { link_type: "Document", id: "Z" },
        },
        tags: ["t"],
      });
      await put(db, { id: "B", uid: null });
      const resolver = vi.fn((link: unknown) => {
        const l = link as Rec;
        return l.id === "A" ? "/from-resolver" : null;
      });
      const doc = await client(db, {
        routes: [{ type: "thing", path: "/x/:uid?" }],
        linkResolver: resolver as never,
      }).getByID("A");
      expect(doc.url).toBe("/from-resolver");
      expect((doc.data as Rec).link).toStrictEqual({
        link_type: "Document",
        id: "B",
        text: "t",
        key: "k",
        type: "thing",
        tags: [],
        lang: "en-us",
        first_publication_date: "2026-01-01T00:00:00+0000",
        last_publication_date: "2026-01-02T00:00:00+0000",
        isBroken: false,
        url: "/x",
      });
      expect(resolver).toHaveBeenCalledTimes(2);
      const [first, second] = resolver.mock.calls.map((call) => call[0] as Rec);
      expect(first).toStrictEqual({
        link_type: "Document",
        id: "A",
        uid: "a",
        type: "thing",
        tags: ["t"],
        lang: "en-us",
        first_publication_date: "2026-01-01T00:00:00+0000",
        last_publication_date: "2026-01-02T00:00:00+0000",
        isBroken: false,
      });
      expect(second).toStrictEqual({
        link_type: "Document",
        id: "B",
        type: "thing",
        tags: [],
        lang: "en-us",
        first_publication_date: "2026-01-01T00:00:00+0000",
        last_publication_date: "2026-01-02T00:00:00+0000",
        isBroken: false,
      });
      expect(Object.hasOwn(second as Rec, "uid")).toBe(false);
    } finally {
      await db.close();
    }
  });

  it("takes an empty string from the resolver, and undefined as no answer", async () => {
    const db = await open();
    try {
      await put(db, { id: "A", uid: "a", data: { link: { link_type: "Document", id: "B" } } });
      await put(db, { id: "B", uid: "b" });
      const routes: Route[] = [{ type: "thing", path: "/x/:uid?" }];
      const undefinedAnswer = await client(db, { routes, linkResolver: () => undefined }).getByID(
        "A",
      );
      expect(undefinedAnswer.url).toBe("/x/a");
      expect((undefinedAnswer.data as Rec).link).toStrictEqual({
        link_type: "Document",
        id: "B",
        type: "thing",
        tags: [],
        lang: "en-us",
        first_publication_date: "2026-01-01T00:00:00+0000",
        last_publication_date: "2026-01-02T00:00:00+0000",
        isBroken: false,
        uid: "b",
        url: "/x/b",
      });
      const empty = await client(db, { routes, linkResolver: () => "" }).getByID("A");
      expect(empty.url).toBe("");
      expect(((empty.data as Rec).link as Rec).url).toBe("");
    } finally {
      await db.close();
    }
  });

  it("lets a resolver's error through", async () => {
    const db = await open();
    try {
      await put(db, { id: "A", uid: "a" });
      const c = client(db, {
        linkResolver: () => {
          throw new RangeError("boom");
        },
      });
      await expect(c.getByID("A")).rejects.toBeInstanceOf(RangeError);
    } finally {
      await db.close();
    }
  });

  it("gives a document no url when there are no routes", async () => {
    const db = await open();
    try {
      await put(db, { id: "A", uid: "a", data: { link: { link_type: "Document", id: "A" } } });
      const doc = await client(db, { routes: [] }).getByID("A");
      expect(doc.url).toBeNull();
      expect((doc.data as Rec).link).toStrictEqual({
        link_type: "Document",
        id: "A",
        type: "thing",
        tags: [],
        lang: "en-us",
        first_publication_date: "2026-01-01T00:00:00+0000",
        last_publication_date: "2026-01-02T00:00:00+0000",
        isBroken: false,
        uid: "a",
      });
    } finally {
      await db.close();
    }
  });
});

describe("links wherever they sit", () => {
  async function linkDb(): Promise<Db> {
    const db = await open();
    await put(db, { id: "T", uid: "t", tags: ["one"] });
    await put(db, { id: "N", uid: "n", unpublished: true });
    await put(db, { id: "M", uid: "m", lang: "es-mx", group: "M" });
    return db;
  }
  const FILLED_T = {
    link_type: "Document",
    id: "T",
    type: "thing",
    tags: ["one"],
    lang: "en-us",
    first_publication_date: "2026-01-01T00:00:00+0000",
    last_publication_date: "2026-01-02T00:00:00+0000",
    isBroken: false,
    uid: "t",
    url: "/t",
  };
  const BROKEN = {
    link_type: "Document",
    id: "N",
    type: "broken_type",
    tags: [],
    lang: null,
    isBroken: true,
  };

  it("fills, breaks and leaves each link as the rules say, in one document", async () => {
    const db = await linkDb();
    try {
      await put(db, {
        id: "H",
        uid: "h",
        data: {
          link: {
            link_type: "Document",
            id: "T",
            key: "k1",
            text: "t",
            variant: "v",
            target: "_blank",
          },
          stale: {
            link_type: "Document",
            id: "T",
            url: "/old",
            uid: "old",
            slug: "old",
            type: "page",
            lang: "fr",
            tags: ["x"],
            data: { a: 1 },
            isBroken: true,
          },
          gone: {
            link_type: "Document",
            id: "Z",
            url: "/old",
            uid: "old",
            slug: "old",
            data: {},
            first_publication_date: "2020-01-01",
            last_publication_date: "2020-01-02",
            isBroken: false,
            key: "k2",
          },
          unpublished: { link_type: "Document", id: "N" },
          self: { link_type: "Document", id: "H" },
          other: { link_type: "Document", id: "M" },
          inner: {
            body: [
              {
                type: "paragraph",
                text: "x",
                spans: [
                  { start: 0, end: 1, type: "hyperlink", data: { link_type: "Document", id: "T" } },
                ],
              },
            ],
            image: {
              dimensions: { width: 1, height: 1 },
              url: "/cms/media/A1/a.jpg",
              linkTo: { link_type: "Document", id: "T" },
            },
            rows: [{ label: "r", link: { link_type: "Document", id: "T" } }],
            deep: { one: { two: { link_type: "Document", id: "T" } } },
          },
          unchanged: [
            { link_type: "Document" },
            { link_type: "Document", id: 7 },
            { link_type: "Any", text: "x" },
            { link_type: "Web", id: "T", url: "https://x.example" },
          ],
        },
      });
      const doc = await client(db, { routes: [{ type: "thing", path: "/:uid" }] }).getByID("H");
      const data = doc.data as Rec;
      expect(data.link).toStrictEqual({
        ...FILLED_T,
        key: "k1",
        text: "t",
        variant: "v",
        target: "_blank",
      });
      expect(data.stale).toStrictEqual(FILLED_T);
      expect(data.gone).toStrictEqual({
        link_type: "Document",
        id: "Z",
        type: "broken_type",
        tags: [],
        lang: null,
        isBroken: true,
        key: "k2",
      });
      expect(data.unpublished).toStrictEqual(BROKEN);
      expect((data.self as Rec).url).toBe("/h");
      expect((data.self as Rec).uid).toBe("h");
      expect((data.other as Rec).url).toBe("/m");
      const inner = data.inner as Rec;
      expect((inner.body as Rec[])[0]).toBeDefined();
      const span = ((inner.body as Rec[])[0]?.spans as Rec[])[0]?.data;
      expect(span).toStrictEqual(FILLED_T);
      expect((inner.image as Rec).linkTo).toStrictEqual(FILLED_T);
      expect(((inner.rows as Rec[])[0] as Rec).link).toStrictEqual(FILLED_T);
      expect(((inner.deep as Rec).one as Rec).two).toStrictEqual(FILLED_T);
      expect(data.unchanged).toStrictEqual([
        { link_type: "Document" },
        { link_type: "Document", id: 7 },
        { link_type: "Any", text: "x" },
        { link_type: "Web", id: "T", url: "https://x.example" },
      ]);
    } finally {
      await db.close();
    }
  });

  it("leaves a text that holds an id, and a Web link, untouched", async () => {
    const db = await linkDb();
    try {
      await put(db, {
        id: "H",
        uid: "h",
        data: { text: "T", web: { link_type: "Web", url: "https://x.example" } },
      });
      const doc = await client(db, { routes: [{ type: "thing", path: "/:uid" }] }).getByID("H");
      expect(doc.data).toStrictEqual({
        text: "T",
        web: { link_type: "Web", url: "https://x.example" },
      });
    } finally {
      await db.close();
    }
  });
});

describe("fetched data", () => {
  it("completes fetched data, leaves nested links without their own data, and copies each link's data", async () => {
    const db = await open();
    try {
      await put(db, { id: "C", uid: "c" });
      await put(db, {
        id: "B",
        uid: "b",
        data: {
          name: "B",
          size: 0,
          on: false,
          image: { dimensions: { width: 10, height: 10 }, url: "/cms/media/A1/a.jpg?rect=1,2,3,4" },
          link: { link_type: "Document", id: "C" },
          body: [],
          day: null,
        },
      });
      await put(db, {
        id: "A",
        uid: "a",
        data: {
          link: { link_type: "Document", id: "B" },
          rows: [{ label: "r", link: { link_type: "Document", id: "B" } }],
        },
      });
      const fetchLinks = [
        "thing.name",
        "thing.size",
        "thing.on",
        "thing.body",
        "thing.image",
        "thing.link",
        "thing.day",
        "thing.uid",
      ];
      const doc = await client(db, { routes: [{ type: "thing", path: "/:uid" }] }).getByID("A", {
        fetchLinks,
      });
      const expectedData = {
        name: "B",
        size: 0,
        on: false,
        image: {
          dimensions: { width: 10, height: 10 },
          url: `${ORIGIN}/cms/media/A1/a.jpg?rect=1,2,3,4&sig=rtyL0No1KvoadDBPwI6c29`,
        },
        link: {
          link_type: "Document",
          id: "C",
          type: "thing",
          tags: [],
          lang: "en-us",
          first_publication_date: "2026-01-01T00:00:00+0000",
          last_publication_date: "2026-01-02T00:00:00+0000",
          isBroken: false,
          uid: "c",
          url: "/c",
        },
        body: [],
        uid: "b",
      };
      const first = (doc.data as Rec).link as Rec;
      const second = (((doc.data as Rec).rows as Rec[])[0] as Rec).link as Rec;
      expect(first.data).toStrictEqual(expectedData);
      expect(second.data).toStrictEqual(expectedData);
      ((first.data as Rec).image as Rec).extra = 1;
      expect(Object.hasOwn((second.data as Rec).image as Rec, "extra")).toBe(false);
      expect(Object.hasOwn((first.data as Rec).image as Rec, "extra")).toBe(true);
    } finally {
      await db.close();
    }
  });
});

describe("addresses", () => {
  const A = "/cms/media/A1/a.jpg";
  const rows: [string, string, string][] = [
    ["plain", A, A],
    ["an empty query", `${A}?`, A],
    ["rect", `${A}?rect=1,2,3,4`, `${A}?rect=1,2,3,4&sig=rtyL0No1KvoadDBPwI6c29`],
    ["rect with %2C", `${A}?rect=1%2C2%2C3%2C4`, `${A}?rect=1,2,3,4&sig=rtyL0No1KvoadDBPwI6c29`],
    [
      "rect with a forged sig",
      `${A}?rect=1,2,3,4&sig=forged`,
      `${A}?rect=1,2,3,4&sig=rtyL0No1KvoadDBPwI6c29`,
    ],
    [
      "rect with a lone fp-y",
      `${A}?rect=1,2,3,4&fp-y=0.4`,
      `${A}?rect=1,2,3,4&sig=rtyL0No1KvoadDBPwI6c29`,
    ],
    [
      "focal point",
      `${A}?fp-x=0.4&fp-y=0.25`,
      `${A}?fp-x=0.4&fp-y=0.25&sig=dEItfr_KkNrklTXzSfbivm`,
    ],
    [
      "focal and rect in another order",
      `${A}?fp-y=0.25&fp-x=0.4&rect=1,2,3,4`,
      `${A}?rect=1,2,3,4&fp-x=0.4&fp-y=0.25&sig=x8RTjcA3k624BbYvZ2pYkL`,
    ],
    ["focal 0 and 1", `${A}?fp-x=0&fp-y=1`, `${A}?fp-x=0&fp-y=1&sig=UEj-BunCBOhIBxLhQcQIru`],
    ["a forged sig alone", `${A}?sig=forged`, A],
    ["w and auto", `${A}?w=100&auto=format`, A],
    ["one focal value", `${A}?fp-x=0.4`, A],
    ["focal 1.1", `${A}?fp-x=1.1&fp-y=0.4`, A],
    ["focal -0.1", `${A}?fp-x=-0.1&fp-y=0.4`, A],
    ["focal .4", `${A}?fp-x=.4&fp-y=0.4`, A],
    ["focal 0.40001", `${A}?fp-x=0.40001&fp-y=0.4`, A],
    ["rect with nothing", `${A}?rect=`, A],
    ["rect of three", `${A}?rect=1,2,3`, A],
    ["rect with no width", `${A}?rect=1,2,0,4`, A],
    ["rect with no height", `${A}?rect=1,2,3,0`, A],
    ["rect of five", `${A}?rect=1,2,3,4,5`, A],
    ["rect with a decimal", `${A}?rect=1.5,2,3,4`, A],
    ["rect too big", `${A}?rect=100000,2,3,4`, A],
    ["a space in the id", "/cms/media/a b/x.jpg?rect=1,2,3,4", "/cms/media/a b/x.jpg?rect=1,2,3,4"],
    ["just the prefix", "/cms/media/", "/cms/media/"],
  ];

  it.each(rows)("completes %s", async (_label, stored, returned) => {
    const db = await open();
    try {
      await put(db, {
        id: "I",
        uid: "i",
        data: { image: { dimensions: { width: 1, height: 1 }, url: stored } },
      });
      const doc = await client(db).getByID("I");
      expect((doc.data as Rec).image).toStrictEqual({
        dimensions: { width: 1, height: 1 },
        url: returned.startsWith("/cms") ? `${ORIGIN}${returned}` : returned,
      });
    } finally {
      await db.close();
    }
  });

  it("completes a Media link, and a view that has a crop", async () => {
    const db = await open();
    try {
      await put(db, {
        id: "I",
        uid: "i",
        data: {
          file: { link_type: "Media", url: "/cms/media/A1/a.pdf", name: "a.pdf", kind: "document" },
          image: {
            dimensions: { width: 1, height: 1 },
            url: `${A}?rect=1,2,3,4`,
            mobile: { dimensions: { width: 1, height: 1 }, url: `${A}?rect=1,2,3,4` },
            nothing: null,
            empty: {},
          },
        },
      });
      const data = (await client(db).getByID("I")).data as Rec;
      expect((data.file as Rec).url).toBe(`${ORIGIN}/cms/media/A1/a.pdf`);
      const image = data.image as Rec;
      expect(image.url).toBe(`${ORIGIN}${A}?rect=1,2,3,4&sig=rtyL0No1KvoadDBPwI6c29`);
      expect((image.mobile as Rec).url).toBe(
        `${ORIGIN}${A}?rect=1,2,3,4&sig=rtyL0No1KvoadDBPwI6c29`,
      );
      expect(image.nothing).toBeNull();
      expect(image.empty).toStrictEqual({});
    } finally {
      await db.close();
    }
  });

  it("leaves what is not an image of ours as it was", async () => {
    const db = await open();
    try {
      await put(db, {
        id: "I",
        uid: "i",
        data: {
          text: `${A}?rect=1,2,3,4`,
          web: { link_type: "Web", url: `${A}?rect=1,2,3,4` },
          prismic: {
            dimensions: { width: 1, height: 1 },
            url: "https://images.prismic.io/x/a.jpg?rect=1,2,3,4",
          },
          protocolRelative: { dimensions: { width: 1, height: 1 }, url: "//cms/media/A1/a.jpg" },
          noUrl: { dimensions: { width: 1, height: 1 }, url: null },
        },
      });
      const data = (await client(db).getByID("I")).data as Rec;
      expect(data).toStrictEqual({
        text: `${A}?rect=1,2,3,4`,
        web: { link_type: "Web", url: `${A}?rect=1,2,3,4` },
        prismic: {
          dimensions: { width: 1, height: 1 },
          url: "https://images.prismic.io/x/a.jpg?rect=1,2,3,4",
        },
        protocolRelative: { dimensions: { width: 1, height: 1 }, url: "//cms/media/A1/a.jpg" },
        noUrl: { dimensions: { width: 1, height: 1 }, url: null },
      });
    } finally {
      await db.close();
    }
  });

  it("gives another signature for another key, and the origin as given", async () => {
    const db = await open();
    try {
      await put(db, {
        id: "I",
        uid: "i",
        data: { image: { dimensions: { width: 1, height: 1 }, url: `${A}?rect=1,2,3,4` } },
      });
      const other = createClient({
        db,
        schema: SCHEMA,
        publicOrigin: "http://localhost:5173",
        imageKey: "another-key-0123456789abcdefghijkl",
      }) as ContentClient;
      const url = ((await other.getByID("I")).data as Rec).image as Rec;
      expect(url.url).toMatch(
        /^http:\/\/localhost:5173\/cms\/media\/A1\/a\.jpg\?rect=1,2,3,4&sig=[A-Za-z0-9_-]{22}$/,
      );
      expect(url.url).not.toBe(`${ORIGIN}${A}?rect=1,2,3,4&sig=rtyL0No1KvoadDBPwI6c29`);
    } finally {
      await db.close();
    }
  });
});

describe("odd rows", () => {
  it.each<[string, unknown]>([
    [
      "an object with __proto__ and constructor keys",
      JSON.parse('{"__proto__":{"a":1},"constructor":1}'),
    ],
    ["an array of null", [null]],
    ["an empty array", []],
    ["a nested array", [[1]]],
    ["an empty text", ""],
    ["zero", 0],
    ["false", false],
    ["null", null],
    ["a text", "text"],
    ["seven", 7],
  ])("returns the data of %s strictly equal", async (_label, value) => {
    const db = await open();
    try {
      await put(db, { id: "V", uid: "v", data: { wrap: value } });
      expect(((await client(db).getByID("V")).data as Rec).wrap).toStrictEqual(value);
    } finally {
      await db.close();
    }
  });

  it("returns arrays 900 deep as they are", async () => {
    const db = await open();
    try {
      let deep: unknown = [];
      for (let i = 0; i < 900; i++) deep = [deep];
      await put(db, { id: "V", uid: "v", data: { wrap: deep } });
      expect(((await client(db).getByID("V")).data as Rec).wrap).toStrictEqual(deep);
    } finally {
      await db.close();
    }
  });

  it("returns data that is an array as an array", async () => {
    const db = await open();
    try {
      await put(db, { id: "V", uid: "v", data: [] });
      expect((await client(db).getByID("V")).data).toStrictEqual([]);
    } finally {
      await db.close();
    }
  });

  it("reads a revision whose data and tags were bound as bytes", async () => {
    const db = await open();
    try {
      await put(db, { id: "V", uid: "v", data: { name: "é" }, tags: ["t"], asBytes: true });
      const doc = await client(db).getByID("V");
      expect(doc.data).toStrictEqual({ name: "é" });
      expect(doc.tags).toStrictEqual(["t"]);
    } finally {
      await db.close();
    }
  });

  it.each<[string | null, string | null]>([
    [null, null],
    ["yesterday", "yesterday"],
    ["2025-01-09T01:58:59.999Z", "2025-01-09T01:58:59+0000"],
    ["2025-01-09T03:58:59+02:00", "2025-01-09T01:58:59+0000"],
  ])("writes the date %s as %s", async (stored, written) => {
    const db = await open();
    try {
      await put(db, { id: "V", uid: "v", first: stored, last: stored });
      const doc = await client(db).getByID("V");
      expect(doc.first_publication_date).toBe(written);
      expect(doc.last_publication_date).toBe(written);
    } finally {
      await db.close();
    }
  });
});

describe("a call holds its own answer", () => {
  it("changes neither a second nor a third call when the first is changed", async () => {
    const db = await open();
    try {
      await put(db, { id: "X", uid: "x", data: { name: "one" }, tags: ["a"] });
      const c = client(db);
      const [first, second] = await Promise.all([c.getByID("X"), c.getByID("X")]);
      const original = JSON.parse(JSON.stringify(second)) as CmsDocument;
      (first.data as Rec).name = "changed";
      first.tags.push("b");
      expect(second).toStrictEqual(original);
      expect(await c.getByID("X")).toStrictEqual(original);
    } finally {
      await db.close();
    }
  });
});

describe("many links", () => {
  it("breaks 33,000 links to absent pages and fills the last, to itself", async () => {
    const db = await open();
    try {
      const rows = Array.from({ length: 33_000 }, (_, i) => ({
        label: String(i),
        link: { link_type: "Document", id: `nope-${i}` },
      }));
      rows.push({ label: "self", link: { link_type: "Document", id: "H" } });
      await put(db, { id: "H", uid: "h", data: { rows } });
      const doc = await client(db, { routes: [{ type: "thing", path: "/:uid" }] }).getByID("H");
      const out = (doc.data as Rec).rows as Rec[];
      expect(out).toHaveLength(33_001);
      expect(out.filter((row) => (row.link as Rec).isBroken === true)).toHaveLength(33_000);
      expect((out[33_000]?.link as Rec).url).toBe("/h");
    } finally {
      await db.close();
    }
  });
});
