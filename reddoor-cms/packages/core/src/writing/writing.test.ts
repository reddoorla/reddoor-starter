// Tests W of docs/tasks/14-writing.md. Every expected answer is typed by hand.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientOptions } from "../client/index.ts";
import { findSqld, startSqld } from "../db/local-server.ts";
import { migrate, ReadOnlyError } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import type { ReleaseStatus, RevisionReason } from "../db/schema.ts";
import type { Who } from "../gate/index.ts";
import { prepareDocuments } from "../import/prepare.ts";
import { createReader } from "../reading/index.ts";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import { createWriter, type Refusal, type WriteAnswer, type Writer } from "./index.ts";

const binary = findSqld();
const NOW = "2026-01-02T03:04:05.678Z";
const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`;
const ERIN: Who = { kind: "person", id: "u-erin", role: "editor" };
const BOT: Who = { kind: "token", id: "t-bot", role: "editor", scope: "full" };
const NEXT = { id: "next-publish", name: "Next publish" };
const FIX = { id: "r-fix", name: "Contact fixes" };

const SCHEMA = loadSchema({
  customTypes: [
    {
      id: "home",
      label: "Home page",
      repeatable: false,
      json: { Main: { title: { type: "Text" } } },
    },
    {
      id: "page",
      label: "Page",
      repeatable: true,
      json: {
        Main: {
          uid: { type: "UID" },
          title: { type: "Text" },
          text: { type: "StructuredText" },
          link: { type: "Link" },
          image: { type: "Image" },
          size: { type: "Number" },
          kind: { type: "Select", config: { options: ["Loud"] } },
          rows: {
            type: "Group",
            config: { fields: { note: { type: "Text" }, link: { type: "Link" } } },
          },
          body: { type: "Slices", config: { choices: { quote: {} } } },
        },
      },
    },
    {
      id: "post",
      label: "Post",
      repeatable: true,
      json: { Main: { uid: { type: "UID" }, title: { type: "Text" } } },
    },
  ],
  slices: [
    {
      id: "quote",
      variations: ["default", "wide"].map((id) => ({
        id,
        primary: { said: { type: "Text" }, link: { type: "Link" } },
        items: { cite: { type: "Text" } },
      })),
    },
  ],
});

let dir: string;
let url: string;
let db: Db;
let writer: Writer;
let stopServer: (() => Promise<void>) | undefined;
const extra: Db[] = [];

const optionsOf = (one: Db, more: Partial<ClientOptions> = {}): ClientOptions => ({
  db: one,
  schema: SCHEMA,
  publicOrigin: "https://www.example.com",
  imageKey: "test-image-key-0123456789abcdefghij",
  routes: [{ type: "page", path: "/:lang?/:uid" }],
  locales: [
    { id: "en-us", name: "English" },
    { id: "es-us", name: "Spanish" },
  ],
  ...more,
});

async function open(kind: "file" | "sqld"): Promise<void> {
  dir = await mkdtemp(join(tmpdir(), "cms-14-"));
  url = `file:${join(dir, "cms.db")}`;
  if (kind === "sqld") ({ url, stop: stopServer } = await startSqld(binary ?? "", dir));
  db = openDb({ url });
  await migrate(db, migrations);
  writer = createWriter(optionsOf(db));
}

afterEach(async () => {
  vi.useRealTimers();
  for (const one of [db, ...extra.splice(0)]) await one.close();
  await stopServer?.();
  stopServer = undefined;
  await rm(dir, { recursive: true, force: true });
});

/** Another connection to the same database, as another function instance has. */
function another(): Writer {
  const one = openDb({ url });
  extra.push(one);
  return createWriter(optionsOf(one));
}

async function release(id: string, name: string, status: ReleaseStatus = "open"): Promise<void> {
  const approved = status === "approved";
  await db.kysely
    .insertInto("releases")
    .values({
      id,
      name,
      made_from: null,
      status,
      review_asked_by: "u-1",
      reviewer: "u-2",
      review_outcome: approved ? "approved" : null,
      review_note: "Looks good",
      reviewed_by: approved ? "u-2" : null,
      reviewed_at: approved ? at(9) : null,
      recorded_versions: approved ? "{}" : null,
      scheduled_for: null,
      scheduled_by: null,
      claimed_at: null,
      published_by: null,
      published_at: null,
      created_at: at(0),
      created_by: "u-1",
    })
    .execute();
}

interface Saved {
  data?: unknown;
  uid?: string | null;
  meta?: unknown;
  reason?: RevisionReason;
}
interface Made {
  type?: string;
  lang?: string;
  archived?: boolean;
  last?: number;
  saved?: Saved[];
  live?: number; // which of `saved` is live
  draft?: Saved & { release?: string; version?: number };
}

async function make(id: string, made: Made): Promise<number[]> {
  const { type = "page", lang = "en-us", archived = false, saved = [], live, draft } = made;
  await db.kysely
    .insertInto("documents")
    .values({
      id,
      type,
      uid: null,
      lang,
      locale_group: id,
      published_revision: null,
      last_draft_version: made.last ?? (draft === undefined ? 0 : (draft.version ?? 1)),
      first_published_at: null,
      last_published_at: null,
      archived_at: archived ? at(50) : null,
      created_at: at(0),
      created_by: "u-1",
    })
    .execute();
  const ids: number[] = [];
  for (const { data = {}, uid = null, meta = {}, reason = "edit" } of saved) {
    const row = await db.kysely
      .insertInto("revisions")
      .values({
        document_id: id,
        data: JSON.stringify(data),
        meta: JSON.stringify(meta),
        uid,
        reason,
        release_id: null,
        author: "u-1",
        created_at: at(ids.length + 1),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    ids.push(row.id);
  }
  if (live !== undefined) {
    await db.kysely
      .updateTable("documents")
      .set({ published_revision: ids[live] ?? null, uid: saved[live]?.uid ?? null })
      .where("id", "=", id)
      .execute();
  }
  if (draft !== undefined) {
    await db.kysely
      .insertInto("drafts")
      .values({
        document_id: id,
        release_id: draft.release ?? "next-publish",
        base_revision: live === undefined ? null : (ids[live] ?? null),
        data: JSON.stringify(draft.data ?? {}),
        uid: draft.uid ?? null,
        version: draft.version ?? 1,
        meta: JSON.stringify(draft.meta ?? {}),
        updated_by: "u-1",
        updated_at: at(20),
      })
      .execute();
  }
  return ids;
}

/** Every row a write could touch. */
async function dump(): Promise<string> {
  const tables = ["documents", "revisions", "drafts", "releases", "assets", "audit"];
  const found = await Promise.all(
    tables.map(async (name) => (await db.client.execute(`select * from ${name}`)).rows),
  );
  return JSON.stringify(found);
}

function kept(answer: WriteAnswer) {
  if ("refused" in answer) throw new Error(JSON.stringify(answer.refused));
  return answer.document;
}
function refused(answer: WriteAnswer): Refusal {
  if ("document" in answer) throw new Error("It was taken.");
  return answer.refused;
}
const told = (answer: WriteAnswer) => {
  const { status, code, field } = refused(answer);
  return [status, code, field];
};

const EMPTY = {
  title: null,
  text: [],
  link: { link_type: "Any" },
  image: {},
  size: null,
  kind: null,
  rows: [],
  body: [],
};
const START = { base_revision: null, release: "next-publish" };

describe.each(["file", "sqld"] as const)("writing over %s", (kind) => {
  describe.skipIf(kind === "sqld" && binary === undefined)("", () => {
    beforeEach(() => open(kind));

    it("W1 makes a page: its document, its draft, and an answer that is a reader's", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) });
      const input = { type: "page", uid: "contact", release: "next-publish" };
      const document = kept(await writer.create({ ...input, data: { title: "Contact" } }, ERIN));
      const { id } = document;
      expect(id).toMatch(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/);
      const { unknown, ...rest } = document;
      expect(rest).toStrictEqual({
        id,
        type: "page",
        lang: "en-us",
        title: "Contact",
        uid: "contact",
        url: "/contact",
        status: "draft",
        on_site: false,
        archived: false,
        release: NEXT,
        changed: { by: "u-erin", at: NOW },
        live: null,
        draft: {
          version: 1,
          base_revision: null,
          uid: "contact",
          url: "/contact",
          unpublish: false,
          data: { ...EMPTY, title: "Contact" },
          meta: {},
        },
        pictures: {},
      });
      expect(unknown).toStrictEqual([]);
      expect(await createReader(optionsOf(db)).get(id)).toStrictEqual(rest);
      const { rows } = await db.client.execute("select * from documents");
      expect(rows.map((row) => ({ ...row }))).toStrictEqual([
        {
          id,
          type: "page",
          uid: null,
          lang: "en-us",
          locale_group: id,
          published_revision: null,
          last_draft_version: 1,
          first_published_at: null,
          last_published_at: null,
          archived_at: null,
          created_at: NOW,
          created_by: "u-erin",
        },
      ]);
      expect((await db.client.execute("select * from revisions")).rows).toHaveLength(0);
    });

    it("W2 saves a draft: a new version each time, and what is left out stays", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) });
      await release("r-fix", "Contact fixes");
      const notes = { title: { sample: "Your title" } };
      const [live] = await make("p", {
        saved: [{ data: { title: "Old" }, uid: "old" }],
        live: 0,
        last: 7,
        draft: { data: { title: "One" }, uid: "new", meta: notes, release: "r-fix", version: 5 },
      });
      const first = kept(await writer.save("p", { version: 5, data: { title: "Two" } }, ERIN));
      const draft = {
        version: 8,
        base_revision: live,
        uid: "new",
        url: "/new",
        unpublish: false,
        data: { title: "Two" },
        meta: notes,
      };
      expect(first).toStrictEqual({
        id: "p",
        type: "page",
        lang: "en-us",
        title: "Two",
        uid: "new",
        url: "/new",
        status: "changed",
        on_site: true,
        archived: false,
        release: FIX,
        changed: { by: "u-erin", at: NOW },
        live: {
          revision: live,
          uid: "old",
          url: "/old",
          published_at: null,
          data: { title: "Old" },
          meta: {},
        },
        draft,
        pictures: {},
        unknown: [],
      });
      const input = { version: 8, release: "r-fix", uid: "newer", data: {}, meta: {} };
      const second = kept(await writer.save("p", input, BOT));
      expect([second.draft, second.changed.by]).toStrictEqual([
        { ...draft, version: 9, uid: "newer", url: "/newer", data: {}, meta: {} },
        "t-bot",
      ]);
      expect((await db.client.execute("select * from revisions")).rows).toHaveLength(1);
    });

    it("W3 starts a draft from what is live, or from the newest revision when nothing is", async () => {
      const notes = { image: { decorative: true } };
      const [live, later] = await make("live", {
        saved: [
          { data: { title: "Live" }, uid: "live", meta: notes },
          { data: { title: "Later" }, uid: "later" },
        ],
        live: 0,
      });
      const base = { base_revision: live, release: "next-publish", data: { title: "Mine" } };
      expect(
        told(await writer.save("live", { ...base, base_revision: later }, ERIN)),
      ).toStrictEqual([409, "published", undefined]);
      const { draft, release: into } = kept(await writer.save("live", base, ERIN));
      expect([draft, into]).toStrictEqual([
        {
          version: 1,
          base_revision: live,
          uid: "live",
          url: "/live",
          unpublish: false,
          data: { title: "Mine" },
          meta: notes,
        },
        NEXT,
      ]);
      await make("off", {
        last: 3,
        saved: [
          { uid: "a" },
          { uid: "off", reason: "unpublish", meta: notes },
          { uid: "refused", reason: "conflict" },
        ],
      });
      const off = kept(await writer.save("off", { ...START, data: {} }, ERIN)).draft;
      expect([off?.version, off?.base_revision, off?.uid, off?.meta]).toStrictEqual([
        4,
        null,
        "off",
        notes,
      ]);
      await make("bare", {});
      const bare = kept(await writer.save("bare", { ...START, uid: "bare", data: {} }, ERIN)).draft;
      expect([bare?.uid, bare?.meta]).toStrictEqual(["bare", {}]);
    });

    it("W4 lets exactly one of many saves at once win, on one connection and on several", async () => {
      await make("one", { draft: { version: 1 } });
      await make("many", { draft: { version: 1 } });
      await make("start", {});
      const others = [writer, another(), another(), another()];
      const race = async (id: string, from: object, writers: Writer[]) => {
        const answers = await Promise.all(
          writers.map((each, n) => each.save(id, { ...from, data: { title: `n${n}` } }, ERIN)),
        );
        const winner = answers.findIndex((answer) => "document" in answer);
        const draft = kept(answers[winner] as WriteAnswer).draft;
        expect(draft?.data).toStrictEqual({ title: `n${winner}` });
        for (const answer of answers.filter((_, n) => n !== winner)) {
          const { code, document } = refused(answer);
          expect([code, document]).toMatchObject(["stale", { draft }]);
        }
        expect((await createReader(optionsOf(db)).get(id))?.draft).toStrictEqual(draft);
        return draft?.version;
      };
      expect(
        await race(
          "one",
          { version: 1 },
          Array.from({ length: 6 }, () => writer),
        ),
      ).toBe(2);
      expect(await race("many", { version: 1 }, [...others, ...others])).toBe(2);
      expect(await race("start", START, others)).toBe(1);
    });

    it("W5 lets one of two new pages have an address, and one Home be made", async () => {
      const others = [writer, another(), another()];
      const page = { type: "page", uid: "same", release: "next-publish", data: { title: "Same" } };
      const home = { type: "home", release: "next-publish" };
      for (const [input, code] of [
        [page, "address_taken"],
        [home, "only_one"],
      ] as const) {
        const answers = await Promise.all(others.map((each) => each.create(input, ERIN)));
        const made = answers.filter((answer) => "document" in answer).map(kept);
        expect(made).toHaveLength(1);
        const { id, title } = made[0] as { id: string; title: string };
        const lost = answers.filter((answer) => "refused" in answer).map(refused);
        expect(lost.map((one) => [one.code, one.document])).toStrictEqual([
          [code, { id, title }],
          [code, { id, title }],
        ]);
      }
      expect((await db.client.execute("select * from documents")).rows).toHaveLength(2);
    });

    it("W6 leaves nothing of a write that fails half way, and the next one works", async () => {
      await release("ok", "Checked", "approved");
      await make("p", { draft: { version: 1, release: "ok" } });
      const before = await dump();
      const save = () => writer.save("p", { version: 1, data: { title: "New" } }, ERIN);
      for (const event of ["update", "insert"]) {
        await db.client.execute(`create trigger broken after ${event} on drafts
          begin select raise(abort, 'broken'); end`);
        const input = { type: "home", release: "ok" };
        const write = event === "update" ? save() : writer.create(input, ERIN);
        await expect(write).rejects.toThrow("broken");
        await db.client.execute("drop trigger broken");
        expect(await dump()).toBe(before);
      }
      expect(kept(await save()).draft?.version).toBe(2);
    });
  });
});

describe("writing", () => {
  beforeEach(() => open("file"));

  it("W7 throws when the database stays busy, leaves it as it was, and saves after", async () => {
    await make("p", { draft: { version: 1 } });
    const before = await dump();
    const holder = openDb({ url });
    extra.push(holder);
    const lock = await holder.client.transaction("write");
    const save = () => writer.save("p", { version: 1, data: { title: "New" } }, ERIN);
    await expect(save()).rejects.toMatchObject({ code: "SQLITE_BUSY" });
    // Freed while a save waits, which is what mostly happens.
    const waiting = save();
    setTimeout(() => void lock.rollback(), 200);
    expect(kept(await waiting).draft?.version).toBe(2);
    expect(await dump()).not.toBe(before);
  });

  it("W8 refuses each write that meets another state, says what is there, and changes nothing", async () => {
    await release("r-fix", "Contact fixes");
    for (const status of ["scheduled", "publishing", "published", "closed"] as const) {
      await release(`r-${status}`, status, status);
      await make(`in-${status}`, { draft: { release: `r-${status}` } });
    }
    const [live = 0] = await make("live", { saved: [{ uid: "live" }], live: 0 });
    await make("draft", { draft: { release: "r-fix", version: 4 } });
    await make("published", {
      last: 4,
      saved: [{ uid: "a" }, { uid: "a", reason: "publish" }, { uid: "a", reason: "conflict" }],
      live: 1,
    });
    await make("taken-off", { last: 4, saved: [{ uid: "b", reason: "unpublish" }] });
    await make("discarded", {
      last: 4,
      saved: [{ uid: "c", reason: "publish" }, { reason: "edit" }, { reason: "conflict" }],
      live: 0,
    });
    await make("archived", { archived: true });
    await make("gone", { type: "constructor", draft: {} });
    const before = await dump();
    const reader = createReader(optionsOf(db));
    const FIX_FIRST = "This page's draft is in Contact fixes. Name that release.";
    const NAME = "Name the release this goes into.";
    const SET = "This release is set to publish. A publisher can cancel the schedule.";
    const DONE = "This release is finished. Choose another.";
    const AWAY = "This page was changed while you were away.";
    const OUT = "This page was published while you were away.";
    const gone = "The changes to this page were discarded.";
    const named = (id: string) => ({ release: { id: `r-${id}`, name: id } });
    // id, body, who: status, code, message, and what else is in the answer ("page": as it now is).
    const rows: [string, object, Who, number, string, string, (object | "page")?][] = [
      ["nope", { version: 1 }, ERIN, 404, "not_found", "There is no document with this id."],
      [
        "archived",
        START,
        ERIN,
        409,
        "archived",
        "This page is archived. Bring it back to change it.",
      ],
      [
        "gone",
        { version: 1 },
        ERIN,
        409,
        "unknown_type",
        "This site no longer has this kind of page.",
      ],
      ["draft", { version: 3 }, ERIN, 409, "stale", AWAY, "page"],
      ["draft", { version: 5 }, ERIN, 409, "stale", AWAY, "page"],
      ["draft", START, ERIN, 409, "stale", AWAY, "page"],
      ["draft", { version: 3, release: "r-fix" }, BOT, 409, "stale", AWAY, "page"],
      ["published", { version: 4 }, ERIN, 409, "published", OUT, "page"],
      ["taken-off", { version: 4 }, ERIN, 409, "published", OUT, "page"],
      ["live", { ...START, base_revision: live + 1 }, ERIN, 409, "published", OUT, "page"],
      ["live", START, ERIN, 409, "published", OUT, "page"],
      ["discarded", { version: 4 }, ERIN, 409, "discarded", gone, "page"],
      ["discarded", { version: 4, release: "r-fix" }, BOT, 409, "discarded", gone, "page"],
      [
        "draft",
        { version: 4, release: "next-publish" },
        ERIN,
        409,
        "in_other_release",
        FIX_FIRST,
        { field: "release", release: FIX },
      ],
      [
        "draft",
        { version: 4, release: "next-publish" },
        BOT,
        409,
        "in_other_release",
        FIX_FIRST,
        { field: "release", release: FIX },
      ],
      [
        "draft",
        { version: 4 },
        BOT,
        409,
        "in_other_release",
        FIX_FIRST,
        { field: "release", release: FIX },
      ],
      [
        "draft",
        { version: 1 },
        BOT,
        409,
        "in_other_release",
        FIX_FIRST,
        { field: "release", release: FIX },
      ],
      [
        "live",
        { base_revision: live },
        BOT,
        409,
        "in_other_release",
        NAME,
        { field: "release", release: null },
      ],
      ["live", { base_revision: live }, ERIN, 400, "bad_body", NAME, { field: "release" }],
      [
        "live",
        { base_revision: live, release: "nope" },
        ERIN,
        404,
        "not_found",
        "There is no release with this id.",
        { field: "release" },
      ],
      ["in-scheduled", { version: 1 }, ERIN, 409, "release_scheduled", SET, named("scheduled")],
      ["in-publishing", { version: 1 }, ERIN, 409, "release_scheduled", SET, named("publishing")],
      [
        "live",
        { base_revision: live, release: "r-scheduled" },
        BOT,
        409,
        "release_scheduled",
        SET,
        named("scheduled"),
      ],
      [
        "live",
        { base_revision: live, release: "r-published" },
        ERIN,
        409,
        "release_closed",
        DONE,
        named("published"),
      ],
      [
        "live",
        { base_revision: live, release: "r-closed" },
        ERIN,
        409,
        "release_closed",
        DONE,
        named("closed"),
      ],
    ];
    for (const [id, body, who, status, code, message, more] of rows) {
      const answer = refused(await writer.save(id, { data: {}, ...body }, who));
      const rest = more === "page" ? { document: await reader.get(id) } : more;
      expect(answer, `${id} ${JSON.stringify(body)}`).toStrictEqual({
        status,
        code,
        message,
        ...rest,
      });
    }
    const page = { type: "page", uid: "new" };
    const made: [object, Who, number, string, string, object][] = [
      [{}, BOT, 409, "in_other_release", NAME, { field: "release", release: null }],
      [{}, ERIN, 400, "bad_body", NAME, { field: "release" }],
      [{ release: "r-scheduled" }, ERIN, 409, "release_scheduled", SET, named("scheduled")],
      [{ release: "r-published" }, ERIN, 409, "release_closed", DONE, named("published")],
      [
        { release: "" },
        ERIN,
        404,
        "not_found",
        "There is no release with this id.",
        { field: "release" },
      ],
    ];
    for (const [body, who, status, code, message, more] of made) {
      expect(refused(await writer.create({ ...page, ...body }, who))).toStrictEqual({
        status,
        code,
        message,
        ...more,
      });
    }
    expect(await dump()).toBe(before);
  });

  it("W9 takes an approval back with any write, and leaves every other release alone", async () => {
    const statuses = ["open", "in_review", "approved", "failed"] as const;
    for (const status of statuses) await release(status, status, status);
    const releases = async () =>
      (await db.client.execute("select * from releases order by id")).rows;
    const before = await releases();
    const opened = before.map((row) =>
      row.id === "approved"
        ? {
            ...row,
            status: "open",
            review_outcome: null,
            reviewed_by: null,
            reviewed_at: null,
            recorded_versions: null,
          }
        : { ...row },
    );
    for (const status of statuses) await make(status, { draft: { release: status } });
    // A refused write leaves the approval.
    await writer.save("approved", { version: 1, data: { title: 1 } }, ERIN);
    expect(await releases()).toStrictEqual(before);
    for (const id of statuses) kept(await writer.save(id, { version: 1, data: {} }, ERIN));
    expect((await releases()).map((row) => ({ ...row }))).toStrictEqual(opened);
    await db.client.execute("update releases set status = 'approved' where id = 'approved'");
    kept(await writer.create({ type: "home", release: "approved" }, ERIN));
    expect((await releases()).map((row) => ({ ...row }))).toStrictEqual(opened);
  });

  it("W10 takes an address that is free and plain, and says who has one that is not", async () => {
    const create = (uid: unknown, more: object = {}) =>
      writer.create({ type: "page", uid, release: "next-publish", ...more }, ERIN);
    for (const uid of ["a", "7", "contact-us", "a_b", "a--b", "x".repeat(100)]) {
      expect(kept(await create(uid)).uid).toBe(uid);
    }
    const wrong = [
      undefined,
      null,
      "",
      "A",
      "é",
      "a b",
      "a/b",
      "a.b",
      "-a",
      "a-",
      "_a",
      "a\n",
      ".",
    ];
    for (const uid of [
      ...wrong,
      "..",
      "a%2f",
      "x".repeat(101),
      7,
      {},
      ["a"],
      "cms",
      "preview",
      "index",
    ]) {
      expect(told(await create(uid)), String(uid)).toStrictEqual([400, "bad_body", "uid"]);
    }
    expect(told(await create("home", { type: "home" }))).toStrictEqual([400, "bad_body", "uid"]);

    await make("live", { saved: [{ data: { title: "Live one" }, uid: "held" }], live: 0 });
    await make("moving", {
      saved: [{ data: { title: "Before" }, uid: "from" }],
      live: 0,
      draft: { data: { title: "Moving" }, uid: "to" },
    });
    await make("away", { archived: true, draft: { data: { title: "Away" }, uid: "away" } });
    await make("mine", { draft: { uid: "Ünïcode.old", version: 1 } });
    const taken: [string, string, string][] = [
      ["held", "live", "Live one"],
      ["from", "moving", "Moving"],
      ["to", "moving", "Moving"],
      ["away", "away", "Away"],
    ];
    for (const [uid, id, title] of taken) {
      const answer = {
        status: 409,
        code: "address_taken",
        message: `That address is used by ${title}.`,
        field: "uid",
        document: { id, title },
      };
      expect(refused(await create(uid))).toStrictEqual(answer);
      const input = { version: 1, uid, data: {} };
      expect(refused(await writer.save("mine", input, ERIN))).toStrictEqual(answer);
    }
    // Another type or language has addresses of its own.
    kept(await create("held", { type: "post" }));
    expect(kept(await create("held", { lang: "es-us" })).url).toBe("/es-us/held");
    // An imported address stays while nobody changes it, and a page may keep or go back to its own.
    const save = async (id: string, version: number, uid?: unknown) =>
      writer.save(id, { version, data: {}, ...(uid === undefined ? {} : { uid }) }, ERIN);
    expect(kept(await save("mine", 1)).uid).toBe("Ünïcode.old");
    expect(kept(await save("mine", 2, "Ünïcode.old")).uid).toBe("Ünïcode.old");
    expect(told(await save("mine", 3, "Ünïcode.new"))).toStrictEqual([400, "bad_body", "uid"]);
    expect(told(await save("mine", 3, null))).toStrictEqual([400, "bad_body", "uid"]);
    expect(kept(await save("moving", 1, "from")).uid).toBe("from");
    await make("home", { type: "home", draft: {} });
    expect(kept(await save("home", 1, null)).uid).toBeNull();
    expect(told(await save("home", 2, "home"))).toStrictEqual([400, "bad_body", "uid"]);
  });

  it("W11 makes a page that may exist once only once in a language, archived or not", async () => {
    await make("h", { type: "home", archived: true });
    const input = { type: "home", release: "next-publish" };
    expect(refused(await writer.create(input, ERIN))).toStrictEqual({
      status: 409,
      code: "only_one",
      message: "There can be only one Home page.",
      field: "type",
      document: { id: "h", title: "Home page" },
    });
    const {
      lang,
      uid,
      url: address,
    } = kept(await writer.create({ ...input, lang: "es-us" }, ERIN));
    expect([lang, uid, address]).toStrictEqual(["es-us", null, null]);
  });

  it("W12 refuses a body that is not as it should be, by the field that is wrong", async () => {
    await make("p", { draft: { version: 1 } });
    const before = await dump();
    const page = { type: "page", uid: "x", release: "next-publish" };
    const creates: [object, string][] = [
      [{ ...page, title: "X" }, "title"],
      [{ ...page, version: 1 }, "version"],
      ...[undefined, null, 7, "", "Page", "constructor", "__proto__", ["page"]].map(
        (type): [object, string] => [{ ...page, type }, "type"],
      ),
      ...[null, "", "fr", 7].map((lang): [object, string] => [{ ...page, lang }, "lang"]),
      ...[null, 7, [], {}].map((id): [object, string] => [{ ...page, release: id }, "release"]),
      ...[null, 7, "x", []].map((data): [object, string] => [{ ...page, data }, "data"]),
      ...[null, 7, "x", []].map((meta): [object, string] => [{ ...page, meta }, "meta"]),
    ];
    for (const [body, field] of creates) {
      const answer = await writer.create(body as Record<string, unknown>, ERIN);
      expect(told(answer), JSON.stringify(body)).toStrictEqual([400, "bad_body", field]);
    }
    const save = { version: 1, data: {} };
    const saves: [object, string][] = [
      [{ ...save, relase: "next-publish" }, "relase"],
      [{ ...save, type: "page" }, "type"],
      [{ ...save, base_revision: null }, "version"],
      [{ data: {} }, "version"],
      ...[null, 0, -1, 1.5, "1", 2 ** 53, []].map((version): [object, string] => [
        { ...save, version },
        "version",
      ]),
      ...[0, "1", 1.5, {}].map((base): [object, string] => [
        { base_revision: base, data: {} },
        "base_revision",
      ]),
      ...[null, 7, {}].map((id): [object, string] => [{ ...save, release: id }, "release"]),
      ...[undefined, null, "{}", []].map((data): [object, string] => [{ ...save, data }, "data"]),
    ];
    for (const [body, field] of saves) {
      const answer = await writer.save("p", body as Record<string, unknown>, ERIN);
      expect(told(answer), JSON.stringify(body)).toStrictEqual([400, "bad_body", field]);
    }
    expect(await dump()).toBe(before);
  });

  it("W13 takes notes on a field, a sample text or decorative, and nothing else", async () => {
    await make("p", { draft: { version: 1 } });
    const save = (version: number, meta: unknown) =>
      writer.save("p", { version, data: {}, meta }, ERIN);
    const good = {
      "body/0/primary/said": { sample: "" },
      image: { decorative: true },
      "rows/1/note": { sample: "Two", decorative: true },
    };
    expect(kept(await save(1, good)).draft?.meta).toStrictEqual(good);
    const notes = [null, true, "x", [], {}, { sample: 1 }, { sample: null }, { decorative: false }];
    for (const note of [...notes, { decorative: "true" }, { sample: "x", by: "u-1" }]) {
      expect(told(await save(2, { "a/b": note })), JSON.stringify(note)).toStrictEqual([
        400,
        "bad_body",
        "meta/a/b",
      ]);
    }
  });

  // Threat row 2: a stored script. Each is tried in a page that is made and in one that is saved.
  const web = (address: string) => ({ link_type: "Web", url: address });
  const p = (text: string, spans: unknown[] = []) => ({ type: "paragraph", text, spans });
  const span = (data: unknown) => [p("abc", [{ start: 0, end: 1, type: "hyperlink", data }])];
  const quote = (primary: object, id = "q1", variation = "default") => ({
    id,
    slice_type: "quote",
    variation,
    primary,
    items: [],
  });
  const SPELLED = [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " javascript:alert(1)",
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "\u0001javascript:alert(1)",
    "javascript&colon;alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:x",
    "blob:https://x/1",
    "file:///etc/passwd",
    "view-source:https://x",
  ];

  it("W14 refuses script wherever it is put", async () => {
    await make("p", { draft: { version: 1 } });
    const before = await dump();
    const places: [(address: string) => object, string][] = [
      [(a) => ({ link: web(a) }), "data/link"],
      [(a) => ({ link: { link_type: "Any", url: a } }), "data/link"],
      [(a) => ({ link: { link_type: "Document", id: "x", url: a } }), "data/link"],
      [(a) => ({ link: { link_type: "Media", url: a } }), "data/link"],
      [(a) => ({ text: span(web(a)) }), "data/text/0/spans/0/data"],
      [(a) => ({ rows: [{ link: web(a) }] }), "data/rows/0/link"],
      [(a) => ({ body: [quote({ link: web(a) })] }), "data/body/0/primary/link"],
      [(a) => ({ mystery: web(a) }), "data/mystery"],
      [(a) => ({ mystery: [{ deep: { url: a } }] }), "data/mystery/0/deep"],
    ];
    const rows: [object, string, string][] = places.flatMap(([put, field]) =>
      SPELLED.map((a): [object, string, string] => [put(a), "bad_link_scheme", field]),
    );
    const embed = { type: "embed", oembed: { html: "<script>alert(1)</script>" } };
    const click = { ...web("/x"), onclick: "alert(1)" };
    rows.push(
      [{ text: [embed] }, "unknown_block", "data/text/0/type"],
      [{ text: [{ type: "script", text: "x", spans: [] }] }, "unknown_block", "data/text/0/type"],
      [
        { body: [{ ...quote({}), slice_type: "raw" }] },
        "slice_not_allowed",
        "data/body/0/slice_type",
      ],
      [{ body: [quote({}, "q", "raw")] }, "unknown_variation", "data/body/0/variation"],
      [{ body: [{ ...quote({}), __html: "x" }] }, "unknown_slice_key", "data/body/0/__html"],
      [{ body: [quote({}), quote({})] }, "duplicate_slice_id", "data/body/1/id"],
      [{ link: click }, "bad_key", "data/link/onclick"],
      [{ link: { ...web("/x"), ONFOCUS: 1 } }, "bad_key", "data/link/ONFOCUS"],
      [{ text: span(click) }, "bad_key", "data/text/0/spans/0/data/onclick"],
      [{ text: [{ ...p("x"), onclick: "x" }] }, "bad_key", "data/text/0/onclick"],
      [{ mystery: "<img onerror=alert(1)>" }, "unknown_field", "data/mystery"],
      [{ body: [quote({ html: "<script>" })] }, "unknown_field", "data/body/0/primary/html"],
      [{ rows: [{ html: "<script>" }] }, "unknown_field", "data/rows/0/html"],
      [{ "rows/0/html": "<script>", rows: [{ html: 1 }] }, "bad_key", "data"],
      [{ kind: "<script>" }, "bad_option", "data/kind"],
      [{ size: "1" }, "bad_shape", "data/size"],
      [{ title: "a\u200Bb" }, "hidden_character", "data/title"],
      [{ uid: "other" }, "bad_body", "data/uid"],
    );
    for (const [data, code, field] of rows) {
      for (const answer of [
        await writer.save("p", { version: 1, data }, ERIN),
        await writer.create({ type: "page", uid: "n", release: "next-publish", data }, ERIN),
      ]) {
        const { status, message, ...said } = refused(answer);
        expect([status, said], JSON.stringify(data)).toStrictEqual([400, { code, field }]);
        expect(message).not.toMatch(/script|raw|alert/);
      }
    }
    expect(await dump()).toBe(before);

    // And what is no script is kept as it was sent.
    const fine = {
      title: "<script>alert(1)</script> is text, and so is javascript:alert(1)",
      text: span({ ...web("https://example.com/?a=1&b=2#c"), target: "_blank" }),
      link: web("mailto:erin@example.com"),
      rows: [{ link: web("tel:+15550100") }, { link: web("/contact") }, { link: web("#top") }],
      uid: null,
      size: -0.5,
    };
    expect(
      kept(await writer.save("p", { version: 1, data: fine }, ERIN)).draft?.data,
    ).toStrictEqual(fine);
  });

  it("W15 keeps an unknown field that is as it was, wherever its block or row went", async () => {
    const old = {
      legacy: { b: [1, 2], a: "x" },
      rows: [
        { note: "1", was: "r1" },
        { note: "2", was: "r2" },
      ],
      body: [quote({ said: "A", was: "b" }), quote({ was: "w" }, "q2", "wide")],
    };
    const [live] = await make("p", { saved: [{ data: old, uid: "p" }], live: 0 });
    await make("d", { draft: { version: 1, data: { drafted: 1 } } });
    const start = { base_revision: live, release: "next-publish" };
    const [r1, r2] = old.rows;
    const [b1, b2] = old.body;
    const refusals: [object, string][] = [
      [{ legacy: { b: [2, 1], a: "x" } }, "data/legacy"],
      [{ legacy: { ...old.legacy, c: 1 } }, "data/legacy"],
      [{ legacy2: old.legacy }, "data/legacy2"],
      [{ rows: [{ was: "r3" }] }, "data/rows/0/was"],
      [{ rows: [r1, { was: "b" }] }, "data/rows/1/was"],
      [{ was: "r1" }, "data/was"],
      // Another layout of the block, whose own unknown field held something else.
      [{ body: [b1, quote({ was: "b" }, "q2", "wide")] }, "data/body/1/primary/was"],
      [{ legacy: web("javascript:x") }, "data/legacy"],
    ];
    for (const [data, field] of refusals) {
      const { status, field: named } = refused(await writer.save("p", { ...start, data }, ERIN));
      expect([status, named]).toStrictEqual([400, field]);
    }
    const data = {
      legacy: { a: "x", b: [1, 2] },
      rows: [r2, r1, r2],
      body: [b2, b1, { ...b1, id: "q3" }],
    };
    const first = kept(await writer.save("p", { ...start, data }, ERIN));
    expect(first.draft?.data).toStrictEqual(data);
    expect(first.unknown).toStrictEqual([
      "legacy",
      "rows/0/was",
      "rows/1/was",
      "rows/2/was",
      "body/0/primary/was",
      "body/1/primary/was",
      "body/2/primary/was",
    ]);
    // Dropped in one save, it can still come back: it is the live page's.
    kept(await writer.save("p", { version: 1, data: {} }, ERIN));
    kept(await writer.save("p", { version: 2, data }, ERIN));
    // One the draft alone holds, from before the model lost it.
    expect(
      kept(await writer.save("d", { version: 1, data: { drafted: 1 } }, ERIN)).unknown,
    ).toEqual(["drafted"]);
    expect(told(await writer.save("d", { version: 2, data: { drafted: 2 } }, ERIN))).toStrictEqual([
      400,
      "unknown_field",
      "data/drafted",
    ]);
  });

  async function asset(id: string, width: number | null, filename = `${id}.png`): Promise<void> {
    await db.kysely
      .insertInto("assets")
      .values({
        id,
        filename,
        mime: "image/png",
        size: 1,
        width,
        height: width,
        sha256: id,
        alt: null,
        credit: null,
        store_key: id,
        replaced_by: null,
        created_by: "u-1",
        created_at: at(0),
        hidden_at: null,
      })
      .execute();
  }

  it("W16 takes the pictures and files of this site, as the client writes their address", async () => {
    await asset("a1", 1000);
    await asset("flat", null);
    await make("p", { draft: { version: 1 } });
    const mine = "/cms/media/a1/a1.png";
    const pic = (address: unknown, more: object = {}) => ({
      url: address,
      alt: null,
      dimensions: { width: 10, height: 10 },
      ...more,
    });
    const image = (address: unknown, more?: object) => ({ image: pic(address, more) });
    const block = (more: object) => ({ text: [{ type: "image", ...pic(mine), ...more }] });
    const FOREIGN = [
      "https://evil.example/x.png",
      "//evil.example/x.png",
      `https://www.example.com${mine}`,
      `https://cms.invalid${mine}`,
      "/cms/media/a1/other.png",
      "/cms/media/A1/a1.png",
      "/cms/media/nope/nope.png",
      "/cms/media/a1/..",
      `${mine}/../../../../api/v1/health`,
      `${mine}#x`,
      `${mine}?`,
      `${mine}\n`,
      `${mine}?rect=0,0,10,10&sig=AAAAAAAAAAAAAAAAAAAAAA`,
      `${mine}?rect=0,0,0,10`,
      `${mine}?rect=0%2C0%2C10%2C10`,
      `${mine}?rect=0,0,10,10&rect=0,0,20,20`,
      `${mine}?fp-x=0.5`,
      `${mine}?fp-x=2&fp-y=0`,
      `${mine}?width=100`,
      "/logo.png",
      "",
    ];
    const save = (version: number, data: object) => writer.save("p", { version, data }, ERIN);
    for (const address of FOREIGN) {
      const { status, code, field, message } = refused(await save(1, image(address)));
      expect(message).toBe("This picture or file is not one of this site's.");
      expect([status, /^(foreign_asset|bad_image_url)$/.test(code)], address).toStrictEqual([
        400,
        true,
      ]);
      expect(field).toMatch(/^data\/image(\/url)?$/);
      if (address === "") continue;
      const media = { link: { link_type: "Media", id: "a1", url: address } };
      expect(told(await save(1, media)), address).toStrictEqual([
        400,
        "foreign_asset",
        "data/link/url",
      ]);
    }
    const nested: [object, string][] = [
      [image(mine, { phone: pic("https://evil.example/x") }), "data/image/phone/url"],
      [image(mine, { edit: { url: "https://evil.example/x" } }), "data/image/edit/url"],
      [block({ url: "https://evil.example/x" }), "data/text/0/url"],
      [block({ edit: { url: "//evil.example/x" } }), "data/text/0/edit/url"],
      [
        block({ linkTo: { link_type: "Media", url: "https://evil.example/x" } }),
        "data/text/0/linkTo/url",
      ],
    ];
    for (const [data, field] of nested) {
      expect(told(await save(1, data)), field).toStrictEqual([400, "foreign_asset", field]);
    }
    expect(told(await save(1, image(mine, { onerror: "alert(1)" })))).toStrictEqual([
      400,
      "bad_shape",
      "data/image/onerror",
    ]);
    expect(told(await save(1, block({ onerror: "alert(1)" })))).toStrictEqual([
      400,
      "bad_key",
      "data/text/0/onerror",
    ]);
    for (const [address, inside] of [
      [`${mine}?rect=0,0,1000,1000`, true],
      [`${mine}?rect=1,0,1000,1000`, false],
      [`${mine}?rect=0,1,1000,1000`, false],
      ["/cms/media/flat/flat.png?rect=0,0,1,1", false],
    ] as const) {
      const answer = await writer.create(
        { type: "page", uid: inside ? "in" : "out", release: "next-publish", data: image(address) },
        ERIN,
      );
      if (inside) kept(answer);
      else expect(told(answer), address).toStrictEqual([400, "bad_rect", "data/image/url"]);
    }
    const good = {
      image: pic(`${mine}?rect=0,0,500,500&fp-x=0.25&fp-y=1`, { phone: pic(mine), tablet: {} }),
      link: { link_type: "Media", id: "a1", url: "/cms/media/flat/flat.png", name: "Flat" },
      text: [
        {
          type: "image",
          ...pic(`${mine}?fp-x=0&fp-y=0.5`),
          linkTo: web("https://elsewhere.example/"),
        },
      ],
    };
    const { draft, pictures } = kept(await save(1, good));
    expect(draft?.data).toStrictEqual(good);
    expect(Object.keys(pictures)).toStrictEqual([good.image.url, good.text[0]?.url]);
  });

  it("W17 keeps of a link to a page only its id and what is the link's own", async () => {
    const own = {
      link_type: "Document",
      id: "x",
      key: "k",
      text: "Go",
      variant: "a",
      target: "_blank",
    };
    const filled = { uid: "u", url: "/u", type: "page", lang: "en-us", tags: [], isBroken: false };
    const data = { link: { ...own, ...filled }, text: span({ ...filled, ...own }) };
    const input = { type: "page", uid: "n", release: "next-publish", data };
    expect(kept(await writer.create(input, ERIN)).draft?.data).toStrictEqual({
      ...EMPTY,
      link: own,
      text: span(own),
    });
  });

  it("W18 saves each CalTex page back byte for byte", async () => {
    const schema = loadSchema(caltexInput());
    const { documents, assets, issues } = prepareDocuments(
      schema,
      "caltex-landing",
      readFixture("content/documents.json"),
    );
    expect(issues).toStrictEqual([]);
    expect(documents).toHaveLength(5);
    for (const { id, filename } of assets) await asset(id, 10_000, filename);
    writer = createWriter(optionsOf(db, { schema }));
    for (const { id, type, uid, data } of documents) {
      const [live] = await make(id, { type, saved: [{ data: JSON.parse(data), uid }], live: 0 });
      const input = { ...START, base_revision: live, data: JSON.parse(data) as object };
      expect(kept(await writer.save(id, input, ERIN)).unknown).toStrictEqual([]);
      const { rows } = await db.client.execute({
        sql: "select data, uid from drafts where document_id = ?",
        args: [id],
      });
      expect([rows[0]?.data, rows[0]?.uid]).toStrictEqual([data, uid]);
    }
  });

  it("W19 writes nothing through a connection that is for reading", async () => {
    const before = await dump();
    writer = createWriter(optionsOf({ ...db, readOnly: true }));
    const input = { type: "home", release: "next-publish" };
    await expect(writer.create(input, ERIN)).rejects.toThrow(ReadOnlyError);
    await expect(writer.save("p", { version: 1, data: {} }, ERIN)).rejects.toThrow(ReadOnlyError);
    expect(await dump()).toBe(before);
  });
});
