// Tests C of docs/tasks/16-preview.md: what a preview's client reads, over a file and a server.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findSqld, startSqld } from "../db/local-server.ts";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { loadSchema } from "../schema/load.ts";
import { encode, pathsIn, strip } from "../tags.ts";
import {
  createClient,
  createPreviewClient,
  findPreview,
  NotFoundError,
  type ClientOptions,
  type CmsDocument,
  type ContentClient,
  type DocumentLink,
  type Preview,
} from "./index.ts";

const SIGNS = /[\u034f\u{e0120}-\u{e017e}]/u;
const binary = findSqld();
const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`;
const type = (id: string, repeatable = true) => ({
  id,
  label: id,
  repeatable,
  json: { Main: { title: { type: "Text" }, link: { type: "Link" } } },
});
const SCHEMA = loadSchema({
  customTypes: [type("home", false), type("page"), type("menu", false)],
  slices: [],
});

let dir: string;
let db: Db;
let stopServer: (() => Promise<void>) | undefined;
let statements: string[];

const options = (more: Partial<ClientOptions> = {}): ClientOptions => ({
  db,
  schema: SCHEMA,
  publicOrigin: "https://www.example.com",
  imageKey: "test-image-key-0123456789abcdefghij",
  routes: [
    { type: "home", path: "/" },
    { type: "page", path: "/:lang?/:uid" },
  ],
  ...more,
});

interface Made {
  type?: string;
  lang?: string;
  group?: string;
  /** The revisions in order, each a title; `uid` and `tags` are of all of them. */
  saved?: { title: string; reason?: "edit" | "conflict"; tags?: string[] }[];
  uid?: string | null;
  live?: number;
  first?: number;
  archived?: boolean;
  draft?: {
    title: string;
    uid?: string | null;
    release?: string;
    unpublish?: 0 | 1;
    minute?: number;
    link?: string;
  };
}
async function make(id: string, made: Made): Promise<void> {
  const { saved = [], uid = null, live, draft } = made;
  const run = (text: string, ...args: (string | number | null)[]) =>
    db.client.execute({ sql: text, args });
  const date = live === undefined ? null : at(made.first ?? 1);
  await run(
    `insert into documents (id, type, uid, lang, locale_group, first_published_at,
      last_published_at, archived_at, created_at, created_by) values (?,?,?,?,?,?,?,?,?,'u')`,
    ...[id, made.type ?? "page", live === undefined ? null : uid, made.lang ?? "en-us"],
    ...[made.group ?? id, date, date, made.archived ? at(9) : null, at(0)],
  );
  for (const [index, { title, reason = "edit", tags = [] }] of saved.entries()) {
    const { rows } = await run(
      `insert into revisions (document_id, data, uid, tags, reason, author, created_at)
        values (?,?,?,?,?,'u',?) returning id`,
      ...[id, JSON.stringify({ title }), uid, JSON.stringify(tags), reason, at(index)],
    );
    if (index !== live) continue;
    await run("update documents set published_revision = ? where id = ?", Number(rows[0]?.id), id);
  }
  if (draft === undefined) return;
  const { title, release = "next-publish", unpublish = 0, minute = 1, link } = draft;
  const data = { title, ...(link && { link: { link_type: "Document", id: link } }) };
  await run(
    `insert into drafts (document_id, release_id, data, uid, version, unpublish, updated_by, updated_at)
      values (?,?,?,?,1,?,'u',?)`,
    ...[id, release, JSON.stringify(data), draft.uid ?? null, unpublish, at(minute)],
  );
}

const releases = ["next-publish", "r-a", "r-b"];
async function world(): Promise<void> {
  for (const id of releases.slice(1)) {
    await db.client.execute({
      sql: "insert into releases (id, name, status, created_at) values (?, ?, 'open', ?)",
      args: [id, id, at(0)],
    });
  }
  await make("home", {
    type: "home",
    saved: [{ title: "Home, live" }],
    live: 0,
    draft: { title: "Home, draft", release: "r-a", link: "new" },
  });
  await make("menu", {
    type: "menu",
    saved: [{ title: "Menu, live" }],
    live: 0,
    draft: { title: "Menu, draft" },
  });
  await make("live", { uid: "live", saved: [{ title: "Live" }, { title: "Later" }], live: 0 });
  await make("changed", {
    uid: "changed",
    saved: [
      { title: "Changed, live", tags: ["old"] },
      { title: "Not live", tags: ["later"] },
    ],
    live: 0,
    draft: { title: "Changed, draft", uid: "changed", release: "r-a" },
  });
  await make("moves", {
    uid: "from",
    saved: [{ title: "Moves, live" }],
    live: 0,
    draft: { title: "Moves, draft", uid: "to", release: "r-a", link: "ends" },
  });
  await make("ends", {
    uid: "ends",
    saved: [{ title: "Ends, live" }],
    live: 0,
    draft: { title: "Ends, draft", uid: "ends", release: "r-a", unpublish: 1 },
  });
  await make("new", { draft: { title: "New, draft", uid: "new", release: "r-a", link: "to" } });
  await make("next", { draft: { title: "Next, draft", uid: "next" } });
  // Off the site, with nothing being written: the first once had a draft of its own refused.
  const off = [
    { title: "Before", tags: ["older"] },
    { title: "Off", tags: ["kept"] },
    { title: "Refused", reason: "conflict" as const },
  ];
  await make("off", { uid: "off", saved: off });
  await make("archived", { uid: "archived", saved: [{ title: "Archived" }], archived: true });
  // Taken up again: its tags are those of what was saved last.
  await make("again", { uid: "again", saved: off, draft: { title: "Again, draft", uid: "again" } });
}

const servers = [["file", undefined], ...(binary === undefined ? [] : [["sqld", binary]])] as [
  string,
  string | undefined,
][];
describe.each(servers)("over %s", (_, server) => {
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "cms-16-"));
    let url = `file:${join(dir, "cms.db")}`;
    if (server !== undefined) ({ url, stop: stopServer } = await startSqld(server, dir));
    db = openDb({ url });
    await migrate(db, migrations);
    await world();
    statements = [];
    const execute = db.client.execute.bind(db.client);
    db.client.execute = ((statement: { sql: string }) => {
      statements.push(statement.sql);
      return execute(statement as never);
    }) as typeof db.client.execute;
  });
  afterEach(async () => {
    await db.close();
    await stopServer?.();
    stopServer = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  const showing = (preview: Preview | undefined, more?: Partial<ClientOptions>) =>
    createPreviewClient(options(more), () => preview);
  // What a preview gives is tagged (docs/tasks/22-tags.md); these tests are of the words.
  const words = <T>(given: T): T => JSON.parse(strip(JSON.stringify(given))) as T;
  const titles = (docs: CmsDocument[]) => docs.map(({ data }) => words(data.title)).sort();
  const titleAt = (client: ContentClient, uid: string) =>
    client.getByUID("page", uid).then(
      ({ data }) => words(data.title),
      (error: unknown) => (error instanceof NotFoundError ? "none" : error),
    );

  // Tags that are not UTF-8, on the page that "moves" is drafted over.
  const badTags = () =>
    db.client.batch([
      `insert into revisions (document_id, data, uid, tags, reason, author, created_at)
        values ('moves', '{}', 'from', cast(x'5b22ff225d' as text), 'edit', 'u', '${at(9)}')`,
      "update documents set published_revision = last_insert_rowid() where id = 'moves'",
    ]);

  describe("findPreview: an address names a release (C1)", () => {
    it.each<[string, string, string | undefined]>([
      ["/", "r-a", "home"],
      ["/changed", "r-a", "changed"],
      ["/changed/", "r-a", "changed"],
      ["/%63hanged", "r-a", "changed"],
      ["/to", "r-a", "moves"],
      ["/from", "r-a", "moves"],
      ["/ends", "r-a", "ends"],
      ["/new", "r-a", "new"],
      ["/next", "next-publish", "next"],
      ["/again", "next-publish", "again"],
      // No draft of its own.
      ["/live", "next-publish", undefined],
      ["/off", "next-publish", undefined],
      ["/archived", "next-publish", undefined],
      ["/nope", "next-publish", undefined],
      // Never an address.
      ["", "next-publish", undefined],
      ["//changed", "next-publish", undefined],
      ["//evil.example/changed", "next-publish", undefined],
      ["/changed//", "next-publish", undefined],
      ["/Changed", "next-publish", undefined],
      ["/%", "next-publish", undefined],
      ["/%ff", "next-publish", undefined],
      ["/x' or 1=1 --", "next-publish", undefined],
      [`/${"a".repeat(20_000)}`, "next-publish", undefined],
      [`/${"/".repeat(20_000)}x`, "next-publish", undefined],
    ])("row %#", async (path, release, page) => {
      expect(await findPreview(options(), path)).toStrictEqual({ release, page });
    });

    it("reads an address as a browser does: letters outside ASCII, encoded or not", async () => {
      await make("cafe", { draft: { title: "Café", uid: "café", release: "r-b" } });
      const wanted = { release: "r-b", page: "cafe" };
      for (const path of ["/café", "/caf%C3%A9", "/caf%c3%a9"]) {
        expect(await findPreview(options(), path)).toStrictEqual(wanted);
      }
    });

    it("an encoded slash is no slash", async () => {
      await make("slash", { draft: { title: "Slash", uid: "a/b", release: "r-b" } });
      const wanted = { release: "r-b", page: "slash" };
      expect(await findPreview(options(), "/a%2Fb")).toStrictEqual(wanted);
      expect(await findPreview(options(), "/a%2fb")).toStrictEqual(wanted);
      expect((await findPreview(options(), "/a/b")).page).toBeUndefined();
    });

    it("goes by the site's own resolver, whole addresses and nulls included", async () => {
      const linkResolver = ({ uid, first_publication_date }: DocumentLink) =>
        uid === "changed"
          ? `/${String(first_publication_date?.slice(0, 4))}/changed`
          : uid === "next"
            ? `/${(first_publication_date as string).slice(0, 4)}/next`
            : uid === "new"
              ? "https://www.example.com/news/new?a=1#b"
              : uid === "to"
                ? "http://"
                : null;
      const asked = (path: string) => findPreview(options({ linkResolver, routes: [] }), path);
      expect(await asked("/news/new")).toStrictEqual({ release: "r-a", page: "new" });
      expect(await asked("/new")).toStrictEqual({ release: "next-publish", page: undefined });
      // "to" is given an address that is none, and so is this.
      expect(await asked("/%ff")).toStrictEqual({ release: "next-publish", page: undefined });
      // "next" was never published, and this resolver throws for it.
      expect(await asked("/2026/changed")).toStrictEqual({ release: "r-a", page: "changed" });
    });

    it("two drafts at one address: one that stays before one that ends, then the newest, then by id", async () => {
      const draft = { title: "x", uid: "same" };
      await make("z-old", { draft: { ...draft, release: "r-a", minute: 5 } });
      expect((await findPreview(options(), "/same")).page).toBe("z-old");
      await make("m-new", { draft: { ...draft, release: "r-b", minute: 6 } });
      expect(await findPreview(options(), "/same")).toStrictEqual({
        release: "r-b",
        page: "m-new",
      });
      await make("a-new", { draft: { ...draft, release: "r-a", minute: 6 } });
      expect((await findPreview(options(), "/same")).page).toBe("a-new");
      await make("a-ends", { draft: { ...draft, release: "r-b", minute: 7, unpublish: 1 } });
      expect((await findPreview(options(), "/same")).page).toBe("a-new");
      await make("zz-newest", { draft: { ...draft, release: "r-a", minute: 8 } });
      expect((await findPreview(options(), "/same")).page).toBe("zz-newest");
    });

    it("an address in another language, whichever language is the site's main one", async () => {
      await make("es", { lang: "es-us", draft: { title: "x", uid: "hola", release: "r-b" } });
      const wanted = { release: "r-b", page: "es" };
      expect(await findPreview(options(), "/es-us/hola")).toStrictEqual(wanted);
      const locales = [{ id: "es-us", name: "Spanish" }];
      expect(await findPreview(options({ locales }), "/hola")).toStrictEqual(wanted);
    });

    it("a page comes before what a site shows at an anchor on it", async () => {
      const linkResolver = ({ type, uid }: DocumentLink) =>
        type === "home"
          ? "/"
          : uid === "ann" || uid === "bob"
            ? `/${uid === "bob" ? "team" : ""}#${uid}`
            : null;
      const site = options({ linkResolver, routes: [] });
      await make("ann", { draft: { title: "Ann", uid: "ann", release: "r-b", minute: 9 } });
      await make("bob", { draft: { title: "Bob", uid: "bob", release: "r-b" } });
      expect(await findPreview(site, "/")).toStrictEqual({ release: "r-a", page: "home" });
      expect(await findPreview(site, "/team")).toStrictEqual({ release: "r-b", page: "bob" });
    });

    it("so does a page that leaves its address; an anchor may leave too, and a query is as one", async () => {
      const linkResolver = ({ uid }: DocumentLink) =>
        uid === "ann"
          ? "/team#ann"
          : uid === "bob"
            ? "/team?m=bob"
            : uid === "gone"
              ? "/none#gone"
              : `/${uid ?? ""}`;
      const site = options({ linkResolver, routes: [] });
      const live = { saved: [{ title: "Live" }], live: 0 };
      const draft = { title: "x", release: "r-b" };
      await make("team", {
        ...live,
        uid: "team",
        draft: { ...draft, uid: "crew", release: "r-a" },
      });
      for (const uid of ["ann", "bob"])
        await make(uid, { ...live, uid, draft: { ...draft, uid, minute: 9 } });
      await make("gone", { ...live, uid: "gone", draft: { ...draft, uid: "here" } });
      expect(await findPreview(site, "/team")).toStrictEqual({ release: "r-a", page: "team" });
      expect(await findPreview(site, "/none")).toStrictEqual({ release: "r-b", page: "gone" });
    });

    it("gives the resolver the tags and dates that a link has", async () => {
      const linkResolver = (link: DocumentLink) =>
        `/${link.tags.join()}/${link.first_publication_date?.slice(0, 16) ?? "new"}/${link.last_publication_date?.slice(0, 16) ?? "new"}/${link.uid ?? ""}`;
      const site = options({ linkResolver, routes: [] });
      await db.client.execute(
        `update documents set last_published_at = '${at(2)}' where id = 'changed'`,
      );
      const { url } = await showing({ release: "r-a", page: "changed" }, site).getByID("changed");
      expect(url).toBe("/old/2026-01-01T00:01/2026-01-01T00:02/changed");
      expect((await findPreview(site, url ?? "")).page).toBe("changed");
      expect((await findPreview(site, "/kept/new/new/again")).page).toBe("again");
    });

    it("one document whose tags are not UTF-8 stops no other's preview", async () => {
      await badTags();
      expect((await findPreview(options(), "/nope")).release).toBe("next-publish");
    });

    it("a draft's new address comes before one that another draft leaves", async () => {
      await make("taker", { draft: { title: "Taker", uid: "from", release: "r-b" } });
      expect(await findPreview(options(), "/from")).toStrictEqual({
        release: "r-b",
        page: "taker",
      });
      expect(await titleAt(showing({ release: "r-b", page: "taker" }), "from")).toBe("Taker");
    });
  });

  it("C2 a list is the site as it would be with that release published", async () => {
    const all = async (preview: Preview | undefined) =>
      titles(await showing(preview).dangerouslyGetAll());
    const live = ["Changed, live", "Ends, live", "Home, live", "Live", "Menu, live", "Moves, live"];
    expect(await all(undefined)).toStrictEqual(live);
    expect(titles(await createClient(options()).dangerouslyGetAll())).toStrictEqual(live);
    expect(await all({ release: "r-a", page: undefined })).toStrictEqual([
      ...["Changed, draft", "Home, draft", "Live", "Menu, live", "Moves, draft", "New, draft"],
    ]);
    // Nor is a page to be taken off in a list on its own preview.
    expect(await all({ release: "r-a", page: "ends" })).toStrictEqual(
      await all({ release: "r-a", page: undefined }),
    );
    expect(await all({ release: "next-publish", page: undefined })).toStrictEqual([
      ...["Again, draft", "Changed, live", "Ends, live", "Home, live", "Live", "Menu, draft"],
      ...["Moves, live", "Next, draft"],
    ]);
    for (const release of ["r-b", "nope", "", "' or 1=1 --"]) {
      expect(await all({ release, page: undefined })).toStrictEqual(live);
    }
  });

  it("C12 a list is in the order it will have once that release is published", async () => {
    await make("oldest", {
      uid: "oldest",
      saved: [{ title: "Oldest" }],
      live: 0,
      first: 0,
      draft: { title: "Oldest, draft", uid: "oldest", release: "r-a" },
    });
    const preview = { release: "r-a", page: undefined };
    const list = async (which: string, direction: "asc" | "desc") => {
      const docs = await showing(preview).getAllByType("page", {
        orderings: [{ field: `document.${which}_publication_date`, direction }],
      });
      return docs.map(({ id }) => id);
    };
    // The site's own order is the first date, then the id.
    const ids = (await showing(preview).getAllByType("page")).map(({ id }) => id);
    expect(ids).toStrictEqual(["oldest", "changed", "live", "moves", "new"]);
    expect(await list("first", "desc")).toStrictEqual([
      ...["new", "changed", "live", "moves", "oldest"],
    ]);
    const last = await list("last", "desc");
    expect(last.at(-1)).toBe("live");
    expect((await list("last", "asc"))[0]).toBe("live");
    const fresh = await showing(preview).getByUID("page", "new");
    expect([fresh.first_publication_date, fresh.last_publication_date]).toStrictEqual([null, null]);
  });

  it("C13 one page has an address: the one looked at, else a draft, else the live one", async () => {
    const draft = { title: "x", uid: "live", release: "r-b" };
    for (const id of ["a-one", "m-two", "z-three"]) await make(id, { draft });
    await make("fr", { lang: "fr-fr", draft });
    const got = async (page: string | undefined, lang?: string) => {
      const client = showing({ release: "r-b", page });
      return (await client.getByUID("page", "live", lang === undefined ? {} : { lang })).id;
    };
    for (const id of ["a-one", "m-two", "z-three"]) expect(await got(id)).toBe(id);
    expect(await got(undefined)).toBe("a-one");
    expect(await got("live")).toBe("a-one");
    expect(await got("fr")).toBe("a-one");
    expect([await got("fr", "*"), await got("m-two", "*")]).toStrictEqual(["fr", "m-two"]);
    // A draft takes no address in another language.
    await make("fin", { lang: "fr-fr", draft: { ...draft, uid: "ends" } });
    const client = showing({ release: "r-b", page: undefined });
    expect((await client.getByUID("page", "ends", { lang: "*" })).id).toBe("ends");
  });

  it("C3 each address, as it is live and in the release", async () => {
    const uids = ["live", "changed", "from", "to", "ends", "new", "next", "off", "archived"];
    const each = async (preview: Preview | undefined) => {
      const found = [];
      for (const uid of uids) found.push(await titleAt(showing(preview), uid));
      return found;
    };
    const none = "none";
    expect(await each(undefined)).toStrictEqual([
      ...["Live", "Changed, live", "Moves, live", none, "Ends, live", none, none, none, none],
    ]);
    expect(await each({ release: "r-a", page: "changed" })).toStrictEqual([
      ...["Live", "Changed, draft", none, "Moves, draft", none, "New, draft", none, none, none],
    ]);
    // A page to be taken off is there on its own preview alone.
    expect(await titleAt(showing({ release: "r-a", page: "ends" }), "ends")).toBe("Ends, draft");
  });

  it("C4 the whole answer for a page that is new, and for one that has been live", async () => {
    const client = showing({ release: "r-a", page: "new" });
    const common = {
      type: "page",
      href: "",
      slugs: [],
      linked_documents: [],
      lang: "en-us",
      alternate_languages: [],
    };
    expect(words(await client.getByID("changed"))).toStrictEqual({
      ...common,
      id: "changed",
      uid: "changed",
      url: "/changed",
      tags: ["old"],
      first_publication_date: "2026-01-01T00:01:00+0000",
      last_publication_date: "2026-01-01T00:01:00+0000",
      data: { title: "Changed, draft" },
    });
    expect(words(await client.getByUID("page", "new"))).toStrictEqual({
      ...common,
      id: "new",
      uid: "new",
      url: "/new",
      tags: [],
      first_publication_date: null,
      last_publication_date: null,
      // "to" is an address, and no document's id.
      data: {
        title: "New, draft",
        link: {
          link_type: "Document",
          id: "to",
          type: "broken_type",
          tags: [],
          lang: null,
          isBroken: true,
        },
      },
    });
    const again = await showing({ release: "next-publish", page: "again" }).getByID("again");
    expect([again.tags, words(again.data)]).toStrictEqual([["kept"], { title: "Again, draft" }]);
  });

  it("C4b a draft whose uid was cleared has none, and no address", async () => {
    await db.client.execute("update drafts set uid = null where document_id = 'changed'");
    const { uid, url } = await showing({ release: "r-a", page: undefined }).getByID("changed");
    expect([uid, url]).toStrictEqual([null, null]);
  });

  it("C5b a link inside fetched data leads where the release has its page", async () => {
    await db.client.execute(
      `update drafts set data = '{"link":{"link_type":"Document","id":"moves"}}' where document_id = 'new'`,
    );
    const client = showing({ release: "r-a", page: undefined });
    const { link } = (await client.getSingle("home", { fetchLinks: "page.link" })).data;
    expect(link).toMatchObject({ data: { link: { url: "/to", uid: "to" } } });
  });

  it("C5 a link leads where the release has its page, and is broken where it has none", async () => {
    const linkOf = async (preview: Preview | undefined, id: string) => {
      const { link } = (await showing(preview).getByID(id)).data as {
        link?: Record<string, unknown>;
      };
      return link && [link.url, link.uid, link.isBroken];
    };
    await db.client.execute(
      `update drafts set data = '{"link":{"link_type":"Document","id":"moves"}}' where document_id = 'new'`,
    );
    expect(await linkOf({ release: "r-a", page: "new" }, "home")).toStrictEqual([
      "/new",
      "new",
      false,
    ]);
    expect(await linkOf({ release: "r-a", page: "new" }, "new")).toStrictEqual([
      "/to",
      "to",
      false,
    ]);
    expect(await linkOf({ release: "r-a", page: "new" }, "moves")).toStrictEqual([
      undefined,
      undefined,
      true,
    ]);
    expect(await linkOf({ release: "r-a", page: "ends" }, "moves")).toStrictEqual([
      "/ends",
      "ends",
      false,
    ]);
    expect(await linkOf(undefined, "home")).toBeUndefined();
  });

  it("C6 fetchLinks and the other languages are read from the same release", async () => {
    await make("es", {
      lang: "es-us",
      group: "changed",
      draft: { title: "Cambiado", uid: "cambiado", release: "r-a" },
    });
    // No language of a page that is off the site, or is only drafted in another release.
    await make("fr", { lang: "fr-fr", group: "changed", saved: [{ title: "Off" }] });
    await make("de", { lang: "de-de", group: "changed", draft: { title: "x", uid: "x" } });
    const client = showing({ release: "r-a", page: undefined });
    const home = await client.getSingle("home", { fetchLinks: "page.title" });
    expect(words(home.data.link)).toMatchObject({ data: { title: "New, draft" } });
    const other = [{ id: "es", type: "page", lang: "es-us", uid: "cambiado" }];
    expect((await client.getByID("changed")).alternate_languages).toStrictEqual(other);
    const before = await showing(undefined).getByID("changed");
    expect(before.alternate_languages).toStrictEqual([]);
    const spanish = await client.getByUID("page", "cambiado", { lang: "es-us" });
    expect(spanish.url).toBe("/es-us/cambiado");
  });

  it("C7 a draft beats the live page whose address it takes, whichever came first", async () => {
    for (const [id, first] of [
      ["a-first", 0],
      ["z-last", 9],
    ] as const) {
      await make(id, {
        uid: id,
        saved: [{ title: `${id}, live` }],
        live: 0,
        first,
        draft: { title: `${id}, draft`, uid: "live", release: "r-b" },
      });
      expect(await titleAt(showing({ release: "r-b", page: id }), "live")).toBe(`${id}, draft`);
      await db.client.execute({ sql: "delete from drafts where document_id = ?", args: [id] });
    }
  });

  it("C8 a draft that cannot be read is an error with its name, for its release alone", async () => {
    await db.client.execute(
      "update drafts set data = cast(x'5b22ff225d' as text) where document_id = 'changed'",
    );
    const broken = showing({ release: "r-a", page: "changed" });
    for (const read of [broken.getByUID("page", "changed"), broken.dangerouslyGetAll()]) {
      await expect(read).rejects.toMatchObject({
        code: "INVALID_STORED_JSON",
        message: 'The draft data of document "changed" cannot be read as UTF-8 JSON.',
      });
    }
    await badTags();
    await expect(broken.getByID("moves")).rejects.toMatchObject({
      message: 'The published tags of document "moves" cannot be read as UTF-8 JSON.',
    });
    await db.client.execute(
      "update documents set published_revision = (select min(id) from revisions where document_id = 'moves') where id = 'moves'",
    );
    // It is found, a link to it still leads there, and the live page is as it was.
    expect((await findPreview(options(), "/changed")).page).toBe("changed");
    expect(await titleAt(broken, "to")).toBe("Moves, draft");
    expect(await titleAt(showing(undefined), "changed")).toBe("Changed, live");
  });

  it("C9 the view is asked for at each call, and an old client goes back to what is live", async () => {
    let preview: Preview | undefined = { release: "r-a", page: "changed" };
    const client = createPreviewClient(options(), () => preview);
    expect(await titleAt(client, "changed")).toBe("Changed, draft");
    preview = undefined;
    expect(await titleAt(client, "changed")).toBe("Changed, live");
  });

  it("C10 a client that is given no preview never names the table of drafts", async () => {
    const read = async (client: ContentClient) => {
      await client.getSingle("home", { fetchLinks: "page.title" });
      await client.getByUID("page", "live");
      await client.getByID("changed");
      await client.getAllByType("page", { orderings: "my.page.title" });
      await client.dangerouslyGetAll();
      await client.getRepository();
    };
    await read(createClient(options()));
    await read(showing(undefined));
    expect(statements.length).toBeGreaterThan(10);
    expect(statements.filter((text) => /drafts|coalesce/.test(text))).toStrictEqual([]);
    await showing({ release: "r-a", page: undefined }).getSingle("home");
    expect(statements.at(-1)).toMatch(/drafts/);
  });

  // Tests of docs/tasks/22-tags.md.
  it("C14 a preview's every call gives tagged texts, drafts and live ones, and nothing else tagged", async () => {
    const client = showing({ release: "r-a", page: "changed" });
    const params = { fetchLinks: "page.title" };
    const home = await client.getSingle("home", params);
    expect(home.data.title).toBe(`Home, draft${encode("home/title")}`);
    expect((home.data.link as { data: unknown }).data).toStrictEqual({
      title: `New, draft${encode("new/title")}`,
    });
    const all = [
      home,
      await showing({ release: "r-a", page: undefined }).getSingle("home"),
      await client.getByUID("page", "live"),
      await client.getByID("changed"),
      ...(await client.getAllByType("page")),
      ...(await client.dangerouslyGetAll()),
    ];
    for (const { data, ...envelope } of all) {
      expect(pathsIn(String(data.title))).toStrictEqual([`${envelope.id}/title`]);
      expect(JSON.stringify(envelope)).not.toMatch(SIGNS);
    }
  });

  it("C15 what is published is never tagged, by either client, nor asked about with a tag", async () => {
    const seen: string[] = [];
    const linkResolver = (link: DocumentLink) => {
      seen.push(JSON.stringify(link));
      return null;
    };
    const read = async (client: ContentClient) =>
      JSON.stringify([
        await client.getSingle("home", { fetchLinks: "page.title" }),
        await client.getByUID("page", "live"),
        await client.getByID("changed"),
        await client.getAllByType("page", { orderings: "my.page.title" }),
        await client.dangerouslyGetAll(),
        await client.getRepository(),
      ]);
    const live = await read(createClient(options()));
    expect(live).toContain("Changed, live");
    expect(live).not.toMatch(SIGNS);
    expect(await read(showing(undefined))).toBe(live);
    // And the search finds what there is to find.
    expect(await read(showing({ release: "r-a", page: "changed" }, { linkResolver }))).toMatch(
      SIGNS,
    );
    expect(seen.length).toBeGreaterThan(5);
    expect(seen.join()).not.toMatch(SIGNS);
  });

  it("C11 a database that is gone rejects, and is no missing page", async () => {
    await sql`drop table drafts`.execute(db.kysely);
    await expect(findPreview(options(), "/changed")).rejects.toThrow(/no such table/);
    const read = showing({ release: "r-a", page: undefined }).getSingle("home");
    await expect(read).rejects.not.toBeInstanceOf(NotFoundError);
  });
});
