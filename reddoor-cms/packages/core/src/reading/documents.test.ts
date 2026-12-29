// Tests D of docs/tasks/13-reading.md. Every expected row is typed by hand.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, type ClientOptions, type DocumentLink } from "../client/index.ts";
import { findSqld, startSqld } from "../db/local-server.ts";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import type { RevisionReason } from "../db/schema.ts";
import { imageSignature } from "../media/sign.ts";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import { createReader, type DocumentSummary, type ListFilter, type Reader } from "./index.ts";

const KEY = "test-image-key-0123456789abcdefghij";
const binary = findSqld();
const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`;

const SCHEMA = loadSchema({
  customTypes: [
    {
      id: "home",
      label: "Home page",
      repeatable: false,
      json: { Main: { title: { type: "Text" }, menu: { type: "Text" } } },
    },
    {
      id: "page",
      label: "Page",
      repeatable: true,
      json: {
        Main: {
          uid: { type: "UID" },
          lead: { type: "Text" },
          title: { type: "StructuredText" },
          rows: { type: "Group", config: { fields: { note: { type: "Text" } } } },
          kind: { type: "Select", config: { options: ["Loud", "Quiet"] } },
          link: { type: "Link" },
          body: { type: "Slices", config: { choices: { quote: {} } } },
        },
      },
    },
    {
      id: "post",
      label: "Post",
      repeatable: true,
      json: { Main: { "odd name": { type: "Text" }, head: { type: "Text" } } },
    },
    { id: "bare", label: "Bare", repeatable: true, json: { Main: { size: { type: "Number" } } } },
  ],
  slices: [
    {
      id: "quote",
      variations: [
        {
          id: "default",
          primary: { said: { type: "Text" } },
          items: { cite: { type: "Text" } },
        },
      ],
    },
  ],
});

let dir: string;
let db: Db;
let reader: Reader;
let stopServer: (() => Promise<void>) | undefined;

const options = (more: Partial<ClientOptions> = {}): ClientOptions => ({
  db,
  schema: SCHEMA,
  publicOrigin: "https://www.example.com",
  imageKey: KEY,
  routes: [
    { type: "home", path: "/:lang?" },
    { type: "page", path: "/:lang?/:uid" },
  ],
  ...more,
});

interface Saved {
  data: unknown;
  uid?: string | null;
  tags?: string[];
  meta?: unknown;
  reason?: RevisionReason;
  by: string;
  at: string;
}
interface Made {
  type?: string;
  lang?: string;
  archived?: boolean;
  saved?: Saved[];
  // Which of `saved` is live.
  live?: number;
  draft?: Saved & { release?: string; version?: number; unpublish?: 0 | 1 };
}

async function make(id: string, made: Made): Promise<number[]> {
  const { type = "page", lang = "en-us", archived = false, saved = [], live, draft } = made;
  const { kysely } = db;
  await kysely
    .insertInto("documents")
    .values({
      id,
      type,
      uid: null,
      lang,
      locale_group: id,
      first_published_at: live === undefined ? null : at(1),
      last_published_at: live === undefined ? null : at(2),
      archived_at: archived ? at(50) : null,
      created_at: at(0),
      created_by: "u-maker",
    })
    .execute();
  const ids: number[] = [];
  for (const one of saved) {
    const row = await kysely
      .insertInto("revisions")
      .values({
        document_id: id,
        data: JSON.stringify(one.data),
        meta: JSON.stringify(one.meta ?? {}),
        uid: one.uid ?? null,
        tags: JSON.stringify(one.tags ?? []),
        reason: one.reason ?? "edit",
        author: one.by,
        created_at: one.at,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    ids.push(row.id);
  }
  if (live !== undefined) {
    await kysely
      .updateTable("documents")
      .set({ published_revision: ids[live] ?? null, uid: saved[live]?.uid ?? null })
      .where("id", "=", id)
      .execute();
  }
  if (draft !== undefined) {
    await kysely
      .insertInto("drafts")
      .values({
        document_id: id,
        release_id: draft.release ?? "next-publish",
        base_revision: live === undefined ? null : (ids[live] ?? null),
        data: JSON.stringify(draft.data),
        uid: draft.uid ?? null,
        version: draft.version ?? 1,
        meta: JSON.stringify(draft.meta ?? {}),
        unpublish: draft.unpublish ?? 0,
        updated_by: draft.by,
        updated_at: draft.at,
      })
      .execute();
  }
  return ids;
}

const release = (id: string, name: string) =>
  db.kysely
    .insertInto("releases")
    .values({
      id,
      name,
      status: "open",
      created_at: at(0),
      created_by: "u-maker",
    })
    .execute();

const heading = (text: string) => ({ title: [{ type: "heading1", text, spans: [] }] });

// One document of each kind. The minutes put them in the order they are listed here.
async function world(): Promise<void> {
  await release("r-fix", "Contact fixes");
  await release("r-empty", "Nothing yet");
  await make("changed", {
    saved: [{ data: heading("Old name"), uid: "old", by: "u-1", at: at(5) }],
    live: 0,
    draft: { data: heading("New name"), uid: "new", by: "u-2", at: at(40) },
  });
  await make("draft", {
    draft: { data: heading("  Not out yet "), release: "r-fix", by: "u-3", at: at(39) },
  });
  await make("home", {
    type: "home",
    saved: [{ data: { title: "Welcome", menu: "About us" }, by: "system:import", at: at(38) }],
    live: 0,
  });
  await make("live", {
    saved: [
      { data: heading("Before"), uid: "contact", by: "u-1", at: at(3) },
      { data: { ...heading("Contact us"), lead: "Lead" }, uid: "contact", by: "u-2", at: at(37) },
      { data: heading("After"), uid: "contact", by: "u-3", at: at(49) },
    ],
    live: 1,
  });
  await make("off", {
    lang: "es-us",
    saved: [
      { data: heading("Older"), uid: "off", by: "u-1", at: at(4) },
      { data: heading("Taken off"), uid: "off", reason: "unpublish", by: "u-2", at: at(36) },
      { data: heading("Refused"), uid: "refused", reason: "conflict", by: "u-3", at: at(48) },
    ],
  });
  await make("post", {
    type: "post",
    saved: [{ data: { "odd name": "No", head: "First text" }, uid: "p", by: "u-1", at: at(35) }],
    live: 0,
  });
  await make("bare", {
    type: "bare",
    saved: [{ data: { size: 3 }, uid: "bare-1", by: "u-1", at: at(34) }],
    live: 0,
  });
  await make("gone", {
    type: "constructor",
    saved: [{ data: heading("A type no more"), by: "u-1", at: at(33) }],
    live: 0,
  });
  await make("empty", {});
  await make("archived", {
    archived: true,
    saved: [{ data: heading("Put away"), uid: "away", by: "u-1", at: at(45) }],
  });
}

const ARCHIVED: DocumentSummary = {
  id: "archived",
  type: "page",
  lang: "en-us",
  title: "Put away",
  uid: "away",
  url: "/away",
  status: "unpublished",
  on_site: false,
  archived: true,
  release: null,
  changed: { by: "u-1", name: null, at: at(45) },
};
const WORLD: DocumentSummary[] = [
  {
    id: "changed",
    type: "page",
    lang: "en-us",
    title: "New name",
    uid: "new",
    url: "/new",
    status: "changed",
    on_site: true,
    archived: false,
    release: { id: "next-publish", name: "Next publish" },
    changed: { by: "u-2", name: null, at: at(40) },
  },
  {
    id: "draft",
    type: "page",
    lang: "en-us",
    title: "Not out yet",
    uid: null,
    url: null,
    status: "draft",
    on_site: false,
    archived: false,
    release: { id: "r-fix", name: "Contact fixes" },
    changed: { by: "u-3", name: null, at: at(39) },
  },
  {
    id: "home",
    type: "home",
    lang: "en-us",
    title: "Home page",
    uid: null,
    url: "/",
    status: "live",
    on_site: true,
    archived: false,
    release: null,
    changed: { by: "system:import", name: null, at: at(38) },
  },
  {
    id: "live",
    type: "page",
    lang: "en-us",
    title: "Contact us",
    uid: "contact",
    url: "/contact",
    status: "live",
    on_site: true,
    archived: false,
    release: null,
    changed: { by: "u-2", name: null, at: at(37) },
  },
  {
    id: "off",
    type: "page",
    lang: "es-us",
    title: "Taken off",
    uid: "off",
    url: "/es-us/off",
    status: "unpublished",
    on_site: false,
    archived: false,
    release: null,
    changed: { by: "u-2", name: null, at: at(36) },
  },
  {
    id: "post",
    type: "post",
    lang: "en-us",
    title: "First text",
    uid: "p",
    url: null,
    status: "live",
    on_site: true,
    archived: false,
    release: null,
    changed: { by: "u-1", name: null, at: at(35) },
  },
  {
    id: "bare",
    type: "bare",
    lang: "en-us",
    title: "bare-1",
    uid: "bare-1",
    url: null,
    status: "live",
    on_site: true,
    archived: false,
    release: null,
    changed: { by: "u-1", name: null, at: at(34) },
  },
  {
    id: "gone",
    type: "constructor",
    lang: "en-us",
    title: "Untitled",
    uid: null,
    url: null,
    status: "live",
    on_site: true,
    archived: false,
    release: null,
    changed: { by: "u-1", name: null, at: at(33) },
  },
  {
    id: "empty",
    type: "page",
    lang: "en-us",
    title: "Untitled",
    uid: null,
    url: null,
    status: "unpublished",
    on_site: false,
    archived: false,
    release: null,
    changed: { by: "u-maker", name: null, at: at(0) },
  },
];

describe.each(["file", "sqld"] as const)("the documents over %s", (kind) => {
  if (kind === "sqld" && binary === undefined) {
    it.skip("needs sqld", () => undefined);
    return;
  }
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "cms-13-"));
    let url = `file:${join(dir, "cms.db")}`;
    if (kind === "sqld") ({ url, stop: stopServer } = await startSqld(String(binary), dir));
    db = openDb({ url });
    await migrate(db, migrations);
    reader = createReader(options());
  });
  afterEach(async () => {
    await db.close();
    await stopServer?.();
    stopServer = undefined;
    await rm(dir, { recursive: true, force: true });
  });
  const ids = async (filter: ListFilter) =>
    (await reader.list(filter))?.documents.map(({ id }) => id);

  it("D1 lists every document but the archived, the last changed first, each row whole", async () => {
    expect(await reader.list({})).toStrictEqual({ documents: [], more: false });
    await world();
    expect(await reader.list({})).toStrictEqual({ documents: WORLD, more: false });
    expect(await reader.list({ archived: true })).toStrictEqual({
      documents: [ARCHIVED, ...WORLD],
      more: false,
    });
  });

  it("D2 filters by type and by the release a draft is in", async () => {
    await world();
    expect(await ids({ type: "home" })).toStrictEqual(["home"]);
    expect(await ids({ type: "page" })).toStrictEqual(["changed", "draft", "live", "off", "empty"]);
    expect(await ids({ type: "page", archived: true })).toStrictEqual([
      ...["archived", "changed", "draft", "live", "off", "empty"],
    ]);
    expect(await ids({ release: "r-fix" })).toStrictEqual(["draft"]);
    expect(await ids({ release: "next-publish" })).toStrictEqual(["changed"]);
    expect(await ids({ release: "next-publish", type: "home" })).toStrictEqual([]);
    expect(await ids({ release: "r-empty" })).toStrictEqual([]);
    for (const none of ["r-none", "", "R-FIX", "r-fix\0", "' or 1=1 --"]) {
      expect(await reader.list({ release: none }), none).toBeUndefined();
    }
  });

  it("D3 searches what a person can read: the title, the address and the text of the page", async () => {
    await world();
    const words = {
      ...heading("Our Story"),
      lead: "Fifty percent, 50% off_",
      rows: [{ note: "A note's text" }],
      kind: "Loud",
      link: { link_type: "Web", url: "https://secret.example", text: "Read on" },
      body: [
        {
          slice_type: "quote",
          variation: "default",
          primary: { said: 'She said "yes"' },
          items: [{ cite: "José MÉNDEZ" }],
        },
      ],
    };
    await make("words", { saved: [{ data: words, uid: "our-story", by: "u-1", at: at(9) }] });
    const rows: [string, string[]][] = [
      ["our st", ["words"]],
      ["OUR-STORY", ["words"]],
      ["50% OFF_", ["words"]],
      ["%", ["words"]],
      ["_", ["words"]],
      ["note's", ["words"]],
      ['said "YES"', ["words"]],
      ["josé", ["words"]],
      ["MÉNDEZ", ["words"]],
      ["read on", ["words"]],
      // Neither a choice, an address in a link, a key nor a block's name is text.
      ["loud", []],
      ["secret", []],
      ["slice", []],
      ["heading1", []],
      ["default", []],
      // What the list shows: the draft, not what is live under it; the label of a single type.
      ["new name", ["changed"]],
      ["old", []],
      ["HOME P", ["home"]],
      ["about us", ["home"]],
      ["welcome", ["home"]],
      ["post", []],
      ["refused", []],
      ["put away", []],
      ["\0", []],
      ["\\", []],
    ];
    for (const [q, found] of rows) expect(await ids({ q }), q).toStrictEqual(found);
    expect(await ids({ q: "put away", archived: true })).toStrictEqual(["archived"]);
    expect(await ids({ q: "contact", type: "home" })).toStrictEqual([]);
    expect(await ids({ q: "name", release: "next-publish" })).toStrictEqual(["changed"]);
    // SQLite folds only A to Z.
    expect(await ids({ q: "méndez" })).toStrictEqual([]);
  });

  it("D4 holds 1,000 documents and says when there are more, with none of their data", async () => {
    // Each has 12 KB of data, so all of it would be past what one answer of sqld can hold.
    const data = JSON.stringify({ ...heading("Long"), lead: "x".repeat(12_000) });
    await sql`insert into documents (id, type, uid, lang, locale_group, created_at, created_by)
      with recursive n (i) as (select 1000 union all select i + 1 from n where i < 2000)
      select 'd' || (3000 - i), 'page', 'u' || i, 'en-us', 'g' || i, ${at(0)}, 'x' from n`.execute(
      db.kysely,
    );
    await sql`insert into revisions (document_id, data, uid, reason, author, created_at)
      select id, ${data}, uid, 'import', 'x', ${at(1)} from documents`.execute(db.kysely);
    await sql`update documents set published_revision =
      (select id from revisions where document_id = documents.id)`.execute(db.kysely);
    const all = await reader.list({});
    expect(all?.more).toBe(true);
    // One moment for all, as after an import: then by address.
    expect(all?.documents.map(({ uid }) => uid)).toStrictEqual(
      Array.from({ length: 1000 }, (_, index) => `u${1000 + index}`),
    );
    expect(JSON.stringify(all).length).toBeLessThan(300_000);
    await sql`update documents set archived_at = ${at(2)} where id = 'd1000'`.execute(db.kysely);
    const fewer = await reader.list({});
    expect([fewer?.more, fewer?.documents.length]).toStrictEqual([false, 1000]);
    if (kind === "sqld") {
      await expect(createClient(options()).getAllByType("page")).rejects.toMatchObject({
        code: "RESPONSE_TOO_LARGE",
      });
    }
  });

  it("D5 gives one document: its row, what is live and its draft, each as it is stored", async () => {
    await world();
    const cut = "/cms/media/a_-1/x.png?rect=0,0,10,20&fp-x=0.5&fp-y=0.25";
    const whole = "/cms/media/a_-1/x.png";
    const picture = (url: string) => ({ url, alt: null, dimensions: { width: 10, height: 20 } });
    const live = {
      zeta: "a field the schema does not know",
      ...heading("Live <b>é\u2028"),
      link: { link_type: "Document", id: "home" },
      hero: picture(whole),
    };
    const draft = { ...live, hero: picture(cut), body: [{ id: "s$1", primary: { p: [] } }] };
    const [first] = await make("both", {
      saved: [{ data: live, uid: "a", tags: ["t"], meta: { b: 1, a: [] }, by: "u-1", at: at(5) }],
      live: 0,
      draft: {
        data: draft,
        uid: "b",
        version: 7,
        meta: { hero: { decorative: true } },
        unpublish: 1,
        release: "r-fix",
        by: "u-2",
        at: at(6),
      },
    });
    const got = await reader.get("both");
    expect(got).toStrictEqual({
      id: "both",
      type: "page",
      lang: "en-us",
      title: "Live <b>é",
      uid: "b",
      url: "/b",
      status: "changed",
      on_site: true,
      archived: false,
      release: { id: "r-fix", name: "Contact fixes" },
      changed: { by: "u-2", name: null, at: at(6) },
      live: {
        revision: first,
        uid: "a",
        url: "/a",
        published_at: at(2),
        data: live,
        meta: { b: 1, a: [] },
      },
      draft: {
        version: 7,
        base_revision: first,
        uid: "b",
        url: "/b",
        unpublish: true,
        data: draft,
        meta: { hero: { decorative: true } },
      },
      pictures: {
        [cut]: `${cut}&sig=${imageSignature(KEY, { id: "a_-1", rect: "0,0,10,20", fpX: "0.5", fpY: "0.25" })}`,
      },
    });
    // Byte for byte, the order of the keys included.
    expect(JSON.stringify(got?.live?.data)).toBe(JSON.stringify(live));
    expect(JSON.stringify(got?.draft?.data)).toBe(JSON.stringify(draft));
    // A draft that has taken the address away has none, whatever is live.
    await make("bared", {
      saved: [{ data: {}, uid: "had-one", by: "u-1", at: at(5) }],
      live: 0,
      draft: { data: {}, uid: null, by: "u-1", at: at(6) },
    });
    const bared = await reader.get("bared");
    expect([bared?.title, bared?.uid, bared?.live?.uid]).toStrictEqual([
      "Untitled",
      null,
      "had-one",
    ]);
    expect([bared?.draft?.uid, bared?.draft?.url]).toStrictEqual([null, null]);
    expect(await ids({ q: "had-one" })).toStrictEqual([]);
    // The row is the list's, and a document that is not live, or has no draft, says null.
    for (const row of [...WORLD, ARCHIVED]) {
      const { live, draft, pictures, ...rest } = (await reader.get(row.id)) ?? {};
      expect(rest).toStrictEqual(row);
      expect([live === null, draft === null], row.id).toStrictEqual([
        !row.on_site,
        row.release === null,
      ]);
      expect(pictures).toStrictEqual({});
    }
    for (const none of ["nope", "LIVE", ""]) expect(await reader.get(none)).toBeUndefined();
  });

  it("D6 gives the five CalTex documents back byte for byte, and names them", async () => {
    const documents = readFixture("content/documents.json") as {
      id: string;
      type: string;
      uid: string | null;
      data: unknown;
    }[];
    reader = createReader(options({ schema: loadSchema(caltexInput()) }));
    for (const { id, type, uid, data } of documents) {
      const saved = [{ data, uid, by: "system:import", at: at(5) }];
      await make(id, { type, saved, live: 0 });
      expect(JSON.stringify((await reader.get(id))?.live?.data)).toBe(JSON.stringify(data));
    }
    const { documents: rows = [] } = (await reader.list({})) ?? {};
    expect(rows.map(({ title, url }) => [title, url])).toStrictEqual([
      ["Home", "/"],
      ["AED Programs", "/aed-programs"],
      ["Grants & Community", "/community"],
      ["Contact Us", "/contact"],
      ["Our Story", "/our-story"],
    ]);
  });

  it("D7 lists a document whose stored bytes are bad, and refuses to give it", async () => {
    await make("ok", { saved: [{ data: heading("Fine"), uid: "ok", by: "u-1", at: at(5) }] });
    await make("bad", {});
    // {"title":[{"text":"a<FF>"}]}, and the tag "<FF>".
    await sql`insert into revisions (document_id, data, tags, uid, reason, author, created_at)
      values ('bad', cast(x'7B227469746C65223A5B7B2274657874223A2261FF227D5D7D' as text),
        cast(x'5B22FF225D' as text), 'bad', 'edit', 'u-1', ${at(4)})`.execute(db.kysely);
    await sql`update documents set published_revision =
      (select max(id) from revisions) where id = 'bad'`.execute(db.kysely);
    const rows = (await reader.list({}))?.documents.map(({ id, title }) => [id, title]);
    expect(rows).toStrictEqual([
      ["ok", "Fine"],
      ["bad", "a\uFFFD"],
    ]);
    await expect(reader.get("bad")).rejects.toThrow(
      new Error('The stored JSON of document "bad" cannot be read.'),
    );
    expect((await reader.get("ok"))?.title).toBe("Fine");
    // {"a":"<FF>"} in `meta` alone.
    await sql`insert into revisions (document_id, data, meta, reason, author, created_at)
      values ('bad', '{}', cast(x'7B2261223A22FF227D' as text), 'edit', 'u-1', ${at(4)})`.execute(
      db.kysely,
    );
    await sql`update documents set published_revision =
      (select max(id) from revisions) where id = 'bad'`.execute(db.kysely);
    await expect(reader.get("bad")).rejects.toMatchObject({
      message: 'The stored JSON of document "bad" cannot be read.',
      cause: expect.any(TypeError) as unknown,
    });
  });

  it("D8 cuts a title at 200 characters, and passes over one that is blank or no text", async () => {
    const saved = (data: unknown) => [{ data, uid: "u", by: "u-1", at: at(5) }];
    const rows: [unknown, string][] = [
      [heading("é😀".repeat(150)), "é😀".repeat(100)],
      [heading(" \n"), "u"],
      [heading(`${" ".repeat(200)}Late`), "u"],
      [{ title: [], lead: "The lead is not the title" }, "u"],
      [{ title: null }, "u"],
      [{ title: "of another shape" }, "u"],
      [{ title: [{ type: "image", url: "/x" }, { text: "second" }] }, "u"],
      [{}, "u"],
    ];
    for (const [index, [data, title]] of rows.entries()) {
      await make(`t${index}`, { saved: saved(data) });
      expect((await reader.get(`t${index}`))?.title, String(index)).toBe(title);
    }
    // Two of one moment, neither with an address, are in the order of their ids.
    await make("b", { type: "bare" });
    await make("a", { type: "bare" });
    expect(await ids({ type: "bare" })).toStrictEqual(["a", "b"]);
  });

  it("D9 asks the site's linkResolver for the address, before its routes", async () => {
    await make("x", {
      lang: "es-us",
      saved: [{ data: {}, uid: "a", tags: ["news"], by: "u-1", at: at(5) }],
      live: 0,
      draft: { data: {}, uid: "b", by: "u-1", at: at(6) },
    });
    const asked: DocumentLink[] = [];
    const linkResolver = (link: DocumentLink) => {
      asked.push(link);
      return link.uid === "b" ? "/from-resolver" : null;
    };
    const locales = [
      { id: "es-us", name: "Spanish" },
      { id: "en-us", name: "English" },
    ];
    const found = await createReader(options({ linkResolver, locales })).get("x");
    expect([found?.url, found?.draft?.url, found?.live?.url]).toStrictEqual([
      "/from-resolver",
      "/from-resolver",
      "/a",
    ]);
    expect(asked[0]).toStrictEqual({
      link_type: "Document",
      id: "x",
      uid: "b",
      type: "page",
      tags: ["news"],
      lang: "es-us",
      first_publication_date: "2026-01-01T00:01:00+0000",
      last_publication_date: "2026-01-01T00:02:00+0000",
      isBroken: false,
    });
  });

  // A second schema, for what the first has no example of.
  const MORE = loadSchema({
    customTypes: [
      {
        id: "odd",
        label: "Odd",
        repeatable: true,
        json: {
          Main: {
            code: { type: "UID" },
            kind: { type: "Select", config: { options: ["Loud"] } },
            "Sub-2": { type: "Text" },
            Title: { type: "Text" },
            subtitle: { type: "Text" },
            outer: {
              type: "Group",
              config: {
                fields: {
                  inner: { type: "Group", config: { fields: { deep: { type: "Text" } } } },
                },
              },
            },
          },
        },
      },
      { id: "menu", label: "The MENÚ Bar", repeatable: false, json: { Main: {} } },
    ],
    slices: [
      { id: "one", variations: [{ id: "default", primary: {}, items: {} }] },
      {
        id: "two",
        variations: [
          { id: "default", primary: {}, items: {} },
          { id: "wide", primary: { banner: { type: "Text" } }, items: {} },
        ],
      },
    ],
  });

  it("D10 takes the title from the first text field, and searches every text there is", async () => {
    const { imageKey, publicOrigin } = options();
    // No routes, as a site may leave them out.
    reader = createReader({ db, schema: MORE, imageKey, publicOrigin });
    const data = {
      kind: "Loud",
      "Sub-2": "Right",
      Title: "Wrong",
      subtitle: 4242,
      outer: [{ inner: [{ deep: "Far down" }] }],
      hero: { url: "/cms/media/a/x.png", alt: "Seen in the picture" },
      body: [{ slice_type: "two", variation: "wide", primary: { banner: "Broad" }, items: [] }],
    };
    await make("odd", { type: "odd", saved: [{ data, uid: "The-Odd-One", by: "u-1", at: at(5) }] });
    await make("menu", { type: "menu" });
    const { documents = [] } = (await reader.list({})) ?? {};
    expect(documents.map(({ title, url }) => [title, url])).toStrictEqual([
      ["Right", null],
      ["The MENÚ Bar", null],
    ]);
    const rows: [string, string[]][] = [
      ["far down", ["odd"]],
      ["broad", ["odd"]],
      ["the-odd", ["odd"]],
      ["odd-o", ["odd"]],
      ["menú b", ["menu"]],
      ["the menú", ["menu"]],
      // A number is no text, and neither is what a picture is described by.
      ["4242", []],
      ["picture", []],
    ];
    for (const [q, found] of rows) expect(await ids({ q }), q).toStrictEqual(found);
    for (const type of ["od_", "ODD", "%"]) expect(await ids({ type }), type).toStrictEqual([]);
  });

  it("D11 keeps apart what a draft was begun from, what is live and what was saved since", async () => {
    const one = (name: string, minute: number, uid: string | null = null) => ({
      ...{ data: heading(name), uid, by: "u-1", at: at(minute) },
    });
    // Archived, live at its second revision, saved once more, and a draft begun from the first.
    // The draft is older than what is live.
    await release("r-fix", "Contact fixes");
    const [first, second] = await make("x", {
      archived: true,
      saved: [one("One", 3), one("Two", 8), one("Three", 9)],
      live: 1,
      draft: { ...one("Draft", 5, "mine"), release: "r-fix", by: "u-2" },
    });
    await db.kysely
      .updateTable("drafts")
      .set({ base_revision: first ?? null })
      .execute();
    await db.kysely
      .updateTable("releases")
      .set({ status: "in_review" })
      .where("id", "=", "r-fix")
      .execute();
    const got = await reader.get("x");
    expect([got?.draft?.base_revision, got?.live?.revision]).toStrictEqual([first, second]);
    expect([got?.live?.uid, got?.draft?.uid]).toStrictEqual([null, "mine"]);
    expect([got?.status, got?.archived]).toStrictEqual(["changed", true]);
    // The address a draft is to have is searched.
    expect(await ids({ q: "mine", archived: true })).toStrictEqual(["x"]);
    expect(got?.changed).toStrictEqual({ by: "u-2", name: null, at: at(5) });
    expect(got?.release).toStrictEqual({ id: "r-fix", name: "Contact fixes" });
  });

  it("D12 maps the stored pictures of what is live and of no other address", async () => {
    const cut = "/cms/media/a/x.png?rect=0,0,10,20";
    const data = {
      hero: { url: cut },
      none: { url: "/cms/media/a/x.png?dpr=2" },
      pages: { url: "/search?rect=0,0,10,20" },
      other: { url: `https://other.example${cut}` },
      lead: "/cms/media/b/x.png?rect=0,0,10,20",
    };
    await make("x", { saved: [{ data, by: "u-1", at: at(5) }], live: 0 });
    expect((await reader.get("x"))?.pictures).toStrictEqual({
      [cut]: `${cut}&sig=${imageSignature(KEY, { id: "a", rect: "0,0,10,20", fpX: "", fpY: "" })}`,
      "/cms/media/a/x.png?dpr=2": "/cms/media/a/x.png",
    });
  });

  it("D13 orders one moment by the live address, those with none first", async () => {
    const saved = (uid: string) => [{ data: {}, uid, by: "u-1", at: at(5) }];
    await make("1", { type: "page", saved: saved("b"), live: 0 });
    await make("2", { type: "home", saved: saved("c"), live: 0 });
    await make("3", { type: "page", saved: saved("d") });
    await make("4", { type: "page", saved: saved("a"), live: 0 });
    expect(await ids({})).toStrictEqual(["3", "4", "1", "2"]);
  });

  // Test D14 of docs/tasks/09-sessions.md.
  it("D14 names who changed it last: by name, else by email, in one statement", async () => {
    const people = [
      { id: "u-1", email: "erin@b.co", name: "Erin" },
      { id: "u-2", email: "tim@b.co", name: null },
      // Removed, and their address is somebody else's now.
      { id: "u-3", email: "erin2@b.co", name: "Old Erin", removed_at: at(1) },
      { id: "u-5", email: "erin2@b.co", name: "New Erin", held: 1 as const },
      { id: "u-maker", email: "maker@b.co", name: "Maker" },
    ];
    for (const person of people) {
      await db.kysely
        .insertInto("people")
        .values({ role: "editor", created_at: at(0), created_by: "system:setup", ...person })
        .execute();
    }
    const saved = (by: string, minute: number) => [{ data: {}, by, at: at(minute) }];
    await make("draft", { saved: saved("u-1", 8), draft: { data: {}, by: "u-2", at: at(9) } });
    await make("saved", { saved: saved("u-1", 7), live: 0 });
    await make("removed", { saved: saved("u-3", 6) });
    await make("import", { saved: saved("system:import", 5) });
    await make("token", { saved: saved("U-1", 4) });
    await make("made", {});
    await make("held", { saved: saved("u-5", 3) });
    const spy = vi.spyOn(db.client, "execute");
    const list = await reader.list({});
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    const names = {
      ...{ draft: "tim@b.co", saved: "Erin", removed: "Old Erin" },
      ...{ import: null, token: null, made: "Maker", held: "New Erin" },
    };
    expect(
      Object.fromEntries(list?.documents.map(({ id, changed }) => [id, changed.name]) ?? []),
    ).toStrictEqual(names);
    for (const [id, name] of Object.entries(names)) {
      expect((await reader.get(id))?.changed.name, id).toBe(name);
    }
  });
});
