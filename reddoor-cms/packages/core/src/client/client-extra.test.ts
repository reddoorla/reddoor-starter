// Rows that kill the mutants client.test.ts and sign.test.ts leave alive.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { imageSignature, verifyImageSignature } from "../media/sign.ts";
import { loadSchema } from "../schema/load.ts";
import {
  createClient,
  NotFoundError,
  QueryError,
  type ClientOptions,
  type CmsDocument,
  type ContentClient,
  type Route,
} from "./index.ts";

type Rec = Record<string, unknown>;
const KEY = "test-image-key-0123456789abcdefghij";
const ORIGIN = "https://www.example.com";
const PATHS: readonly Route[] = [{ type: "all", path: "/:uid" }];

const model = (id: string, fields: Record<string, string>) => ({
  id,
  label: id.toUpperCase(),
  repeatable: true,
  status: true,
  format: "custom",
  json: { Main: Object.fromEntries(Object.entries(fields).map(([k, type]) => [k, { type }])) },
});
const SCHEMA = loadSchema({
  customTypes: [
    model("all", {
      uid: "UID",
      slug: "UID",
      name: "Text",
      body: "StructuredText",
      choice: "Select",
      on: "Boolean",
      size: "Number",
      tint: "Color",
      day: "Date",
      at: "Timestamp",
      link: "Link",
      toString: "Text",
    }),
    model("other", { uid: "Text", name: "Text" }),
  ],
  slices: [],
});

let dir: string;
let db: Db;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "client-05x-"));
  db = openDb({ url: `file:${join(dir, "test.db")}` });
  await migrate(db, migrations);
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

interface Put {
  type?: string;
  uid?: string | null;
  lang?: string;
  group?: string;
  data?: unknown;
  tags?: string[];
  first?: string | null;
  // The document whose revision published_revision is pointed at; null leaves it unpublished.
  live?: string | null;
}

async function put(id: string, row: Put = {}): Promise<void> {
  const uid = row.uid === undefined ? id : row.uid;
  const first = row.first === undefined ? "2026-01-01T00:00:00.000Z" : row.first;
  await db.client.execute({
    sql: "insert into documents (id, type, uid, lang, locale_group, first_published_at, last_published_at, created_at, created_by) values (?, ?, ?, ?, ?, ?, '2026-01-02T00:00:00.000Z', '', '')",
    args: [id, row.type ?? "all", uid, row.lang ?? "en-us", row.group ?? id, first],
  });
  const data = row.data === undefined ? {} : row.data;
  await db.client.execute({
    sql: "insert into revisions (document_id, data, uid, tags, reason, author, created_at) values (?, ?, ?, ?, 'import', '', '')",
    args: [id, JSON.stringify(data), uid, JSON.stringify(row.tags ?? [])],
  });
  if (row.live === null) return;
  await db.client.execute({
    sql: "update documents set published_revision = (select id from revisions where document_id = ?) where id = ?",
    args: [row.live ?? id, id],
  });
}

const client = (extra: Partial<ClientOptions> = {}): ContentClient =>
  createClient({
    db,
    schema: SCHEMA,
    publicOrigin: ORIGIN,
    imageKey: KEY,
    routes: PATHS,
    ...extra,
  });
const to = (id: string): Rec => ({ link_type: "Document", id });
const ids = (docs: CmsDocument[]): string => docs.map((doc) => doc.id).join(" ");

async function caught(run: () => unknown): Promise<Error> {
  try {
    await run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("nothing was thrown");
}
async function refused(run: () => unknown, message: string): Promise<void> {
  const error = await caught(run);
  expect(error).toBeInstanceOf(QueryError);
  expect({ name: error.name, message: error.message }).toStrictEqual({
    name: "QueryError",
    message,
  });
}
async function missing(run: () => unknown): Promise<void> {
  const error = await caught(run);
  expect(error).toBeInstanceOf(NotFoundError);
  expect({ name: error.name, message: error.message }).toStrictEqual({
    name: "NotFoundError",
    message: "No documents were returned",
  });
}

describe("stored addresses, at each bound", () => {
  const A = "/cms/media/A1/a.jpg";
  const id64 = "x".repeat(64);
  const signed = (id: string, rect: string, fpX = "", fpY = ""): string =>
    `sig=${imageSignature(KEY, { id, rect, fpX, fpY })}`;

  // What comes after the origin; undefined when the address is only given the origin.
  it.each<[string, string | undefined]>([
    [`/cms/media/${id64}/A.JPG?rect=1,2,3,4`, `${signed(id64, "1,2,3,4")}`],
    [`/cms/media/${id64}x/a.jpg?rect=1,2,3,4`, undefined],
    [`${A}#rect=1,2,3,4`, undefined],
    [`${A}?rect=1,2,3,4\nx`, undefined],
    ["/cms/media/A1/a b.jpg?rect=1,2,3,4", undefined],
    ["/cms/media/x y/cms/media/A1/a.jpg?rect=1,2,3,4", undefined],
    [`${A}?rect=0,0,1,1`, `${signed("A1", "0,0,1,1")}`],
    [`${A}?rect=99999,99999,99999,99999`, `${signed("A1", "99999,99999,99999,99999")}`],
    [`${A}?rect=5,1,2,3,4`, ""],
    [`${A}?rect=100000,2,3,4`, ""],
    [`${A}?rect=1,100000,3,4`, ""],
    [`${A}?rect=1,2,100000,4`, ""],
    [`${A}?rect=1,2,3,100000`, ""],
    [`${A}?rect=1,2,00,4`, ""],
    [`${A}?rect=1,2,3,00`, ""],
    [`${A}?rect=1,2,3,4&rect=5,6,7,8`, `${signed("A1", "1,2,3,4")}`],
    [`${A}?fp-x=0.1234&fp-y=1.0000`, `${signed("A1", "", "0.1234", "1.0000")}`],
    [`${A}?fp-x=0.4&fp-y=1.1`, ""],
    [`${A}?fp-x=0.4&fp-y=1.00000`, ""],
    [`${A}?fp-x=0.4&fp-y=0.`, ""],
    [`${A}?fp-x=10.5&fp-y=0.4`, ""],
  ])("completes %j", async (stored, sig) => {
    await put("I", { data: { image: { dimensions: {}, url: stored } } });
    const { url } = ((await client().getByID("I")).data as { image: { url: string } }).image;
    if (sig === undefined) expect(url).toBe(ORIGIN + stored);
    else if (sig === "") expect(url).toBe(ORIGIN + A);
    else expect(url.split(/[?&]/).at(-1)).toBe(sig);
  });

  it("goes by the shape of a file, and by nothing less", async () => {
    const untouched = {
      list: { dimensions: [], url: A },
      none: { dimensions: null, url: A },
      text: { dimensions: "1x1", url: A },
      web: { link_type: "Web", url: A },
      elsewhere: { link_type: "Media", url: "/cms/other/a.pdf" },
      inside: { link_type: "Media", url: `https://x.example${A}` },
    };
    await put("I", { data: { ...untouched, both: { link_type: "Any", dimensions: {}, url: A } } });
    expect((await client().getByID("I")).data).toStrictEqual({
      ...untouched,
      both: { link_type: "Any", dimensions: {}, url: ORIGIN + A },
    });
  });
});

describe("the signature, byte by byte", () => {
  const image = { id: "a", rect: "", fpX: "", fpY: "" };
  // Worked out apart, with Python's hmac over the UTF-8 bytes.
  it("signs the UTF-8 bytes of the message with every byte of the key", () => {
    expect(imageSignature(`${KEY}é `, { ...image, id: "é" })).toBe("VhcugEvwcDHupWwg2uMoKH");
  });

  it("refuses a signature that differs in one character, wherever it is", () => {
    const good = imageSignature(KEY, image);
    for (let i = 0; i < good.length; i++) {
      const bad = good.slice(0, i) + (good[i] === "A" ? "B" : "A") + good.slice(i + 1);
      expect(verifyImageSignature(KEY, image, bad)).toBe(false);
    }
  });
});

describe("which documents", () => {
  it("lists as alternates only what is live, each as it is, in order", async () => {
    await put("E", { group: "G" });
    await put("z", { group: "G", lang: "de-de", type: "other", uid: "" });
    await put("a", { group: "G", lang: "de-de" });
    await put("s", { group: "G" });
    // Its published revision is another document's, so it is not published.
    await put("X", { group: "G", lang: "fr-fr", live: "E" });
    await put("2", { group: "H" });
    await put("3", { group: "H", lang: "de-de" });
    const all = await client().dangerouslyGetAll();
    expect(all.map((doc) => [doc.id, doc.alternate_languages])).toStrictEqual([
      ["2", [{ id: "3", type: "all", lang: "de-de", uid: "3" }]],
      [
        "E",
        [
          { id: "a", type: "all", lang: "de-de", uid: "a" },
          { id: "z", type: "other", lang: "de-de", uid: "" },
          { id: "s", type: "all", lang: "en-us", uid: "s" },
        ],
      ],
      [
        "s",
        [
          { id: "a", type: "all", lang: "de-de", uid: "a" },
          { id: "z", type: "other", lang: "de-de", uid: "" },
          { id: "E", type: "all", lang: "en-us", uid: "E" },
        ],
      ],
    ]);
  });

  it("takes the first by date, then by id as text, an absent date before any", async () => {
    await put("c", { first: "2026-01-03T00:00:00.000Z" });
    await put("a", { first: "2026-01-02T00:00:00.000Z" });
    await put("B", { first: "2026-01-02T00:00:00.000Z" });
    await put("d", { first: null });
    expect(ids(await client().getAllByType("all"))).toBe("d B a c");
    expect((await client().getSingle("all")).id).toBe("d");
  });

  it("keeps the methods with no lang to the main language, and an empty lang to none", async () => {
    await put("s", { lang: "es-mx" });
    const c = client();
    await missing(() => c.getSingle("all"));
    await missing(() => c.getByUID("all", "s"));
    expect(await c.getAllByType("all")).toStrictEqual([]);
    expect(await c.getAllByType("all", { lang: "" })).toStrictEqual([]);
    expect(await c.dangerouslyGetAll({ lang: "ES-MX" })).toStrictEqual([]);
  });

  it("matches a type, uid and id exactly, never as a pattern", async () => {
    await put("a");
    const c = client();
    await missing(() => c.getByID("%"));
    await missing(() => c.getByID(""));
    await missing(() => c.getByUID("all", ""));
    await missing(() => c.getByUID("all", "A"));
    expect(await c.getAllByType("a%")).toStrictEqual([]);
  });
});

describe("links", () => {
  it("takes only link_type Document, and looks for nothing inside a link", async () => {
    const any = { link_type: "Any", id: "T" };
    await put("T");
    await put("H", {
      data: { any, link: { ...to("T"), text: "t", extra: to("T") }, again: to("T") },
    });
    const data = (await client().getByID("H")).data as Record<string, Rec>;
    expect(data.any).toStrictEqual(any);
    expect(data.link?.extra).toStrictEqual(to("T"));
    // Two links to one page do not share their tags.
    (data.link?.tags as string[]).push("mine");
    expect(data.again?.tags).toStrictEqual([]);
  });

  it("leaves to the routes an answer that is no string", async () => {
    await put("a");
    const c = client({ linkResolver: (() => 7) as never });
    expect((await c.getByID("a")).url).toBe("/a");
  });

  it("asks for a document's own address before those of its links", async () => {
    await put("T");
    await put("H", { data: { link: to("T") } });
    const asked: string[] = [];
    const linkResolver = (link: { id: string }) => void asked.push(link.id);
    await client({ linkResolver: linkResolver as never }).getByID("H");
    expect(asked).toStrictEqual(["H", "T"]);
  });
});

describe("fetchLinks", () => {
  const fetched = async (data: unknown, fetchLinks: string): Promise<unknown> => {
    await put("T", { data });
    await put("H", { data: { link: to("T") } });
    return ((await client().getByID("H", { fetchLinks })).data as { link: Rec }).link.data;
  };

  it("keeps an empty text, and goes on after a field that is null", async () => {
    expect(await fetched({ name: "", day: null, size: 1 }, "all.day,all.name , all.size")).toEqual({
      name: "",
      size: 1,
    });
  });

  it("reads own fields only", async () => {
    expect(await fetched({}, "all.toString")).toBeUndefined();
  });

  it("reads a target whose data is null", async () => {
    expect(await fetched(null, "all.name")).toBeUndefined();
  });

  it("fills a link in fetched data, one alone too, with four statements at most", async () => {
    await put("C");
    await put("T", { data: { link: to("C") } });
    await put("U", { data: { link: to("T") } });
    await put("H", { data: { link: to("T") } });
    await put("I", { data: { link: to("T"), more: to("U") } });
    const spy = vi.spyOn(db.client, "execute");
    const read = async (id: string) => {
      spy.mockClear();
      const doc = await client().getByID(id, { fetchLinks: "all.link" });
      return {
        data: doc.data as Record<string, { data?: { link: Rec } }>,
        n: spy.mock.calls.length,
      };
    };
    const one = await read("H");
    expect(one.data.link?.data?.link).toMatchObject({ isBroken: false, url: "/C" });
    expect(one.n).toBe(4);
    const two = await read("I");
    expect(two.data.more?.data?.link).toMatchObject({ isBroken: false, url: "/T" });
    expect(two.data.link?.data?.link).toMatchObject({ isBroken: false, url: "/C" });
    expect(two.n).toBe(4);
  });

  it("asks nothing more when the nested targets are known, or there are none", async () => {
    await put("T", { data: { link: to("T") } });
    await put("H", { data: { link: to("T") } });
    const spy = vi.spyOn(db.client, "execute");
    await client().getByID("H", { fetchLinks: "all.link" });
    expect(spy).toHaveBeenCalledTimes(3);
  });
});

describe("orderings by each sortable type", () => {
  const p = (...texts: string[]) => texts.map((text) => ({ type: "paragraph", text, spans: [] }));
  const IMAGE = { type: "image", url: "/x", dimensions: {} };
  // The values of a, b, c and so on, and the order going up. Undefined leaves the field out.
  it.each<[string, unknown[], string]>([
    ["slug", ["z", "y", "x"], "c b a"],
    ["name", ["", undefined, "a"], "b a c"],
    ["choice", ["Z", "a"], "b a"],
    ["tint", ["#fff", "#000"], "b a"],
    ["day", ["2026-02-01", "2026-01-01"], "b a"],
    ["at", ["2026-02-01T00:00:00+0000", "2026-01-01T00:00:00+0000"], "b a"],
    ["size", [0, undefined, -1, "5"], "b d c a"],
    ["on", [true, false, undefined], "c b a"],
    ["body", [[], undefined, [IMAGE], p("")], "a b c d"],
    ["body", [p("b"), [{ text: "a" }, null, IMAGE], []], "c b a"],
    ["body", [p("ab"), p("a", "c")], "b a"],
    ["toString", ["a", undefined], "b a"],
  ])("orders %s %j", async (field, values, up) => {
    for (const [i, value] of values.entries()) {
      await put("abcd".charAt(i), { data: { [field]: value } });
    }
    const c = client();
    expect(ids(await c.getAllByType("all", { orderings: `my.all.${field}` }))).toBe(up);
  });

  it("keeps the order of equal absent values going down, and goes on to the next entry", async () => {
    await put("a", { data: { size: 1 } });
    await put("b", { data: { size: 2 } });
    await put("c");
    const c = client();
    expect(ids(await c.getAllByType("all", { orderings: "my.all.name desc" }))).toBe("a b c");
    const two = ["my.all.name", { field: "my.all.size", direction: "desc" } as const];
    expect(ids(await c.getAllByType("all", { orderings: two }))).toBe("b a c");
  });

  it("counts another type as lowest, and reads a uid that is no UID field from data", async () => {
    await put("a", { data: { name: "x" } });
    await put("b", { type: "other", uid: "1", data: { uid: "2", name: "y" } });
    await put("c", { type: "other", uid: "2", data: { uid: "1", name: "x" } });
    const c = client();
    expect(ids(await c.dangerouslyGetAll({ orderings: "my.other.name" }))).toBe("a c b");
    expect(ids(await c.dangerouslyGetAll({ orderings: "my.other.uid" }))).toBe("a c b");
    expect(ids(await c.dangerouslyGetAll({ orderings: "my.all.name desc" }))).toBe("a b c");
  });

  it("counts a document whose data is null as lowest", async () => {
    await put("a", { data: { name: "x" } });
    await put("b", { data: null });
    expect(ids(await client().getAllByType("all", { orderings: "my.all.name" }))).toBe("b a");
  });

  it("takes a text form with spaces round it and between", async () => {
    await put("a", { data: { name: "x" } });
    await put("b", { data: { name: "y" } });
    expect(ids(await client().getAllByType("all", { orderings: " my.all.name   desc " }))).toBe(
      "b a",
    );
  });
});

describe("refusals of a call", () => {
  const notField = (name: string) =>
    `orderings: "${name}" is not a publication date or a my.type.field of this site's models.`;
  const direction = 'orderings: the direction of "my.all.name" must be asc or desc.';

  it.each<[unknown, string]>([
    [{ orderings: {} }, notField("")],
    [{ orderings: { field: "my.all.name desc" } }, notField("my.all.name desc")],
    [{ orderings: "x.all.name" }, notField("x.all.name")],
    [{ orderings: "my.toString.name" }, notField("my.toString.name")],
    [{ orderings: "my.all.valueOf" }, notField("my.all.valueOf")],
    [{ orderings: { field: "my.all.name", direction: null } }, direction],
    [{ orderings: { field: "my.all.name", direction: "" } }, direction],
    [{ orderings: { field: "my.all.name", direction: "DESC" } }, direction],
    [{ filters: null }, 'The option "filters" is not supported.'],
    [{ page: 2 }, 'The option "page" is not supported.'],
    [{ fetchLinks: "all.name," }, `fetchLinks: "" is not a type.field of this site's models.`],
  ])("refuses %j, before any statement", async (options, message) => {
    const spy = vi.spyOn(db.client, "execute");
    await refused(() => client().getAllByType("all", options as never), message);
    expect(spy).not.toHaveBeenCalled();
  });

  it("checks the type of getByUID, before the uid", async () => {
    await refused(() => client().getByUID(7 as never, 7 as never), "type must be a string.");
  });
});

describe("refusals of a client", () => {
  const ORIGINS =
    "publicOrigin must be an https origin with nothing after the host, such as https://www.example.com.";
  const KEYS = "imageKey must be a string of at least 32 characters.";
  const LOCALES = "locales must list one language or more, each with an id of its own and a name.";
  const locale = (id: unknown) => ({ locales: [{ id, name: "x" }] });
  const route = (over: Rec) => ({ routes: [PATHS[0], { type: "all", path: "/", ...over }] });

  it.each<[Rec, string]>([
    [{ publicOrigin: "http://localhost.example.com" }, ORIGINS],
    [{ publicOrigin: "http://notlocalhost" }, ORIGINS],
    [{ publicOrigin: "ftp://localhost" }, ORIGINS],
    [{ imageKey: Array.from({ length: 32 }, () => "x") }, KEYS],
    [{ locales: null }, LOCALES],
    [{ locales: { id: "en-us", name: "x" } }, LOCALES],
    [{ locales: [null] }, LOCALES],
    [locale(7), LOCALES],
    [locale("a_b"), LOCALES],
    [locale("a b"), LOCALES],
    [locale("a*"), LOCALES],
    [locale("*a"), LOCALES],
    [locale("a".repeat(65)), LOCALES],
    [{ routes: [null] }, "routes[0].type must be the id of a custom type."],
    [route({ type: ["all"] }), "routes[1].type must be the id of a custom type."],
    [route({ uid: null }), "routes[1].uid must be a string."],
    [route({ lang: null }), "routes[1].lang must be a string."],
    [route({ resolvers: undefined }), "routes[1].resolvers is not supported."],
    [
      route({ path: "/a%20b" }),
      "routes[1].path must start with / and hold only plain parts, :uid, :uid?, :lang and :lang?.",
    ],
    // Several wrong at once: the first in rule 9's order is named.
    [{ publicOrigin: "", imageKey: "", routes: [{}], locales: [] }, ORIGINS],
    [{ imageKey: "", routes: [{}], locales: [] }, KEYS],
    [{ routes: [{}], locales: [] }, "routes[0].type must be the id of a custom type."],
  ])("refuses %j", async (options, message) => {
    expect((await caught(() => client(options))).message).toBe(message);
  });

  it("accepts a language id of 64 characters, and names each language and type", async () => {
    const id = "a".repeat(64);
    expect(await client({ locales: [{ id, name: "x" }] }).getRepository()).toStrictEqual({
      languages: [{ id, name: "x", is_master: true }],
      types: { all: "ALL", other: "OTHER" },
    });
  });
});

describe("addresses of documents", () => {
  it.each<[string | null, Omit<Route, "type">[], string | null]>([
    ["", [{ path: "/x/:uid" }], null],
    ["", [{ path: "/x/:uid?" }], null],
    ["a/é", [{ path: "/x/:uid" }], "/x/a%2F%C3%A9"],
    ["a/é", [{ path: "/x/:uid?" }], "/x/a%2F%C3%A9"],
    ["a", [{ path: "/~A.b_c-1" }], "/~A.b_c-1"],
    [
      "a",
      [
        { path: "/1", uid: "a", lang: "en-us" },
        { path: "/2", uid: "a", lang: "en-us" },
      ],
      "/2",
    ],
  ])("gives uid %j with %j the address %j", async (uid, paths, url) => {
    await put("D", { uid });
    const routes = paths.map((path) => ({ type: "all", ...path }));
    expect((await client({ routes }).getByID("D")).url).toBe(url);
  });

  it("does not take another type's route", async () => {
    await put("D");
    const routes = [...PATHS, { type: "other", path: "/no" }];
    expect((await client({ routes }).getByID("D")).url).toBe("/D");
  });
});
