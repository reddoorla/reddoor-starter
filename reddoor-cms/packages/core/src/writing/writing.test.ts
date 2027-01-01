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
import { tagDocument } from "../client/tagging.ts";
import { encode } from "../tags.ts";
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
        changed: { by: "u-erin", name: null, at: NOW },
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
        data: { ...EMPTY, title: "Two" },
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
        changed: { by: "u-erin", name: null, at: NOW },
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
        { ...draft, version: 9, uid: "newer", url: "/newer", data: EMPTY, meta: {} },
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
          data: { ...EMPTY, title: "Mine" },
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
        expect(draft?.data).toStrictEqual({ ...EMPTY, title: `n${winner}` });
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
    expect(await dump()).toBe(before);
    // Freed while a save waits, which is what mostly happens.
    const waiting = save();
    setTimeout(() => void lock.rollback(), 200);
    expect(kept(await waiting).draft?.version).toBe(2);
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

  it("W27 takes no tag and no part of one, whatever route and place it comes by", async () => {
    await make("p", { draft: { version: 1 } });
    const data = {
      title: "Big Words",
      text: [{ type: "paragraph", text: "Big Words", spans: [] }],
      rows: [{ note: "Big Words" }],
    };
    const before = await dump();
    const everyWay = async (body: object) => [
      await writer.create({ type: "page", uid: "new", release: NEXT.id, ...body }, ERIN),
      await writer.save("p", { version: 1, ...body }, ERIN),
      await writer.save("p", { version: 1, release: NEXT.id, ...body }, BOT),
    ];
    // What a preview gives, sent back as it is.
    const shown = { id: "p", type: "page", data: structuredClone(data) };
    tagDocument(SCHEMA, shown);
    const tag = encode("p/title");
    const sent: [object, string][] = [
      [{ data: shown.data }, "data/title"],
      [{ data: { title: "Big Words", text: shown.data.text } }, "data/text/0/text"],
      [{ data: { rows: shown.data.rows } }, "data/rows/0/note"],
      ...[tag, "\u034f", "\u{e0120}", "\u{e017e}"].map((sign): [object, string] => [
        { data: { title: `a${sign}b` } },
        "data/title",
      ]),
      [{ data: {}, meta: { title: { sample: `Big Words${tag}` } } }, "meta/title"],
      [{ data: {}, meta: { title: { sample: "a\u200bb" } } }, "meta/title"],
      [{ data: {}, meta: { text: { sample: "a" }, title: { sample: `a${tag}` } } }, "meta/title"],
      [{ data: {}, meta: { [`title${tag}`]: { decorative: true } } }, `meta/title${tag}`],
    ];
    for (const [body, field] of sent) {
      for (const answer of await everyWay(body)) {
        expect(told(answer), field).toStrictEqual([400, "hidden_character", field]);
      }
    }
    for (const answer of await everyWay({ data: {}, uid: `big${tag}` })) {
      expect(told(answer)).toStrictEqual([400, "bad_body", "uid"]);
    }
    expect(await dump()).toBe(before);
    // And its own signs are left to emoji, to the flag of a state and to a rare form of a letter.
    const title = "\u2764\ufe0f \u{1f3f4}\u{e0075}\u{e0073}\u{e007f} \u845b\u{e0100}";
    expect(kept(await writer.save("p", { version: 1, data: { title } }, ERIN)).draft?.data).toEqual(
      expect.objectContaining({ title }),
    );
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
    const saved = kept(await writer.save("p", { version: 1, data: fine }, ERIN)).draft?.data;
    const noted = fine.rows.map((row) => ({ ...row, note: null }));
    expect(saved).toStrictEqual({ ...EMPTY, ...fine, rows: noted });
    // Of a link to a page the address is not kept, so a script in it is not either.
    for (const [n, address] of SPELLED.entries()) {
      const data = { link: { link_type: "Document", id: "x", url: address } };
      const { draft } = kept(await writer.save("p", { version: n + 2, data }, ERIN));
      expect(draft?.data).toStrictEqual({ ...EMPTY, link: { link_type: "Document", id: "x" } });
    }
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
    const link = { link_type: "Any" };
    expect(first.draft?.data).toStrictEqual({
      ...EMPTY,
      legacy: data.legacy,
      rows: data.rows.map((row) => ({ ...row, link })),
      body: data.body.map((one) => ({ ...one, primary: { said: null, link, ...one?.primary } })),
    });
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
      [block({ url: "https://evil.example/x" }), "data/text/0/url"],
      [
        block({ linkTo: { link_type: "Media", url: "https://evil.example/x" } }),
        "data/text/0/linkTo/url",
      ],
    ];
    for (const [data, field] of nested) {
      expect(told(await save(1, data)), field).toStrictEqual([400, "foreign_asset", field]);
    }
    // An address is no key of what is inside a picture.
    for (const [data, field] of [
      [image(mine, { edit: { url: "https://evil.example/x" } }), "data/image/edit/url"],
      [block({ edit: { url: "//evil.example/x" } }), "data/text/0/edit/url"],
    ] as const) {
      expect(told(await save(1, data))).toStrictEqual([400, "bad_key", field]);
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
    expect(draft?.data).toStrictEqual({ ...EMPTY, ...good });
    expect(Object.keys(pictures)).toStrictEqual([good.image.url, good.text[0]?.url]);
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

  // Everything a model can hold, some of it twice nested, and ids that are easily mistaken.
  const FIELDS = {
    text: { type: "Text" },
    rich: { type: "StructuredText" },
    link: { type: "Link" },
    image: { type: "Image" },
    on: { type: "Boolean", config: { default_value: true } },
    off: { type: "Boolean" },
    size: { type: "Number" },
    kind: { type: "Select", config: { options: ["Loud"] } },
    colour: { type: "Color" },
    day: { type: "Date" },
    time: { type: "Timestamp" },
  };
  const inner = { type: "Group", config: { fields: FIELDS } };
  const nested = { type: "Group", config: { fields: { ...FIELDS, inner } } };
  const WIDE = Object.fromEntries(Array.from({ length: 300 }, (_, n) => [`f${n}`, FIELDS.text]));
  const FULL = loadSchema({
    customTypes: [
      {
        id: "page",
        label: "Page",
        repeatable: true,
        json: {
          Main: {
            uid: { type: "UID" },
            ...FIELDS,
            nested,
            wide: { type: "Group", config: { fields: WIDE } },
            data: { type: "Text" },
            links: {
              type: "Group",
              config: { fields: { link_type: { type: "Text" }, id: { type: "Text" } } },
            },
            zone: { type: "Slices", config: { choices: { all: {} } } },
          },
        },
      },
    ],
    slices: [
      { id: "all", variations: [{ id: "one", primary: { ...FIELDS, nested }, items: FIELDS }] },
    ],
  });
  const PLAIN = {
    text: null,
    rich: [],
    link: { link_type: "Any" },
    image: {},
    on: true,
    off: false,
    size: null,
    kind: null,
    colour: null,
    day: null,
    time: null,
  };
  const FILLED = { ...PLAIN, nested: [], wide: [], data: null, links: [], zone: [] };
  const own = "/cms/media/a1/a1.png";
  const shot = { url: own, dimensions: { width: 10, height: 10 } };
  const zone = (more: object) => ({
    zone: [{ id: "s", slice_type: "all", variation: "one", ...more }],
  });

  /** Makes a page of this data, or says why not. */
  const store = async (data: unknown) =>
    writer.create(
      { type: "page", uid: `u${Math.random()}`.replace(".", ""), release: "next-publish", data },
      ERIN,
    );
  const bytesOf = async (id: string) =>
    (await db.client.execute({ sql: "select data from drafts where document_id = ?", args: [id] }))
      .rows[0]?.data;
  /** The page as stored, after it was saved back twice as it was read, which changed no byte. */
  async function stays(answer: WriteAnswer): Promise<unknown> {
    const { id, draft, unknown } = kept(answer);
    const bytes = await bytesOf(id);
    for (const more of [0, 1]) {
      const version = Number(draft?.version) + more;
      const again = kept(await writer.save(id, { version, data: draft?.data }, ERIN));
      expect(await bytesOf(id)).toBe(bytes);
      expect(again.unknown).toStrictEqual(unknown);
    }
    return draft?.data;
  }

  describe("what is stored", () => {
    beforeEach(async () => {
      await asset("a1", 1000);
      writer = createWriter(optionsOf(db, { schema: FULL }));
    });

    it("W20 is what was checked: a link to a page is cut only where the model has a link", async () => {
      const mark = { link_type: "Document", id: "x" };
      const label = (data: object) => [p("abc", [{ start: 0, end: 1, type: "label", data }])];
      const bare: [object, string][] = [
        [{ rich: [{ ...p("All of my words"), ...mark }] }, "rich/0/link_type"],
        [
          { rich: [p("abc", [{ start: 0, end: 2, type: "strong", ...mark }])] },
          "rich/0/spans/0/link_type",
        ],
        [{ rich: label({ label: "x", ...mark }) }, "rich/0/spans/0/data/link_type"],
        [{ rich: [{ type: "image", ...shot, ...mark }] }, "rich/0/link_type"],
        [{ image: { ...shot, phone: { ...shot, ...mark } } }, "image/phone/link_type"],
        [
          { image: { ...shot, dimensions: { ...shot.dimensions, ...mark } } },
          "image/dimensions/link_type",
        ],
        [{ image: { ...shot, edit: mark } }, "image/edit/link_type"],
        // The client would take this row for a link, and drop what else is in it.
        [{ links: [mark] }, "links/0/link_type"],
      ];
      for (const [data, field] of bare) {
        expect(told(await store(data)), field).toStrictEqual([400, "bad_key", `data/${field}`]);
      }
      for (const data of [
        { rich: [{ ...p("x"), link_type: "Document" }] },
        { image: { ...shot, phone: { ...shot, link_type: "Document" } } },
      ]) {
        expect(told(await store(data))[1]).toBe("bad_key");
      }
      expect(
        await stays(
          await store({ links: [{ link_type: "Web", id: "x" }, { link_type: "Document" }] }),
        ),
      ).toStrictEqual({
        ...FILLED,
        links: [
          { link_type: "Web", id: "x" },
          { link_type: "Document", id: null },
        ],
      });

      const mine = { ...mark, key: "k", text: "Go", variant: "a", target: "_blank" };
      const sent = {
        ...mine,
        uid: "u",
        url: "/u",
        type: "page",
        lang: "en-us",
        tags: [],
        data: { a: 1 },
      };
      const put = (link: object) => ({
        link,
        rich: [...span(link), { type: "image", ...shot, linkTo: link }],
        nested: [{ link, inner: [{ link }] }],
        ...zone({ primary: { link }, items: [{ link }] }),
      });
      const [one, other] = [
        await stays(await store(put(sent))),
        await stays(await store(put(mine))),
      ];
      expect(one).toStrictEqual(other);
      expect(one).toMatchObject(put(mine));
    });

    it("W21 has every field of the model, at every depth, and is not changed by saving it", async () => {
      expect(await stays(await store({}))).toStrictEqual(FILLED);
      expect(await stays(await store(undefined))).toStrictEqual(FILLED);
      const all = { ...PLAIN, nested: [] };
      const row = { ...PLAIN, inner: [] };
      const slice = { id: "s", slice_type: "all", variation: "one" };
      const rows: [object, object][] = [
        [{ nested: [{}, { inner: [{}] }] }, { nested: [row, { ...row, inner: [PLAIN] }] }],
        [zone({}), { zone: [{ ...slice, primary: all, items: [] }] }],
        [zone({ primary: {} }), { zone: [{ ...slice, primary: all, items: [] }] }],
        [
          zone({ primary: { nested: [{ inner: [{}] }] }, items: [{}, { off: true }] }),
          {
            zone: [
              {
                ...slice,
                primary: { ...all, nested: [{ ...row, inner: [PLAIN] }] },
                items: [PLAIN, { ...PLAIN, off: true }],
              },
            ],
          },
        ],
        // What is sent stays, an empty value that is none of the field's included.
        [
          { on: false, text: "", link: { link_type: "Web" } },
          { on: false, text: "", link: { link_type: "Web" } },
        ],
      ];
      for (const [data, filled] of rows) {
        const made = await store(data);
        expect(await stays(made), JSON.stringify(data)).toStrictEqual({ ...FILLED, ...filled });
        // The same page, had it been saved and not made.
        const id = `s${rows.findIndex(([one]) => one === data)}`;
        await make(id, { draft: { version: 1 } });
        kept(await writer.save(id, { version: 1, data }, ERIN));
        // Its Booleans are off, whatever a new page has: nobody touched them.
        const off = String(await bytesOf(kept(made).id)).replaceAll('"on":true', '"on":false');
        expect(await bytesOf(id)).toBe(off);
      }
      // Fields that were sent keep their order, before the rest.
      const { id } = kept(await store({ size: 1, text: "x" }));
      expect(String(await bytesOf(id)).startsWith('{"size":1,"text":"x","rich":[]')).toBe(true);
      const wrong: [object, string, string][] = [
        [{ nested: null }, "bad_shape", "nested"],
        [{ nested: [null] }, "bad_shape", "nested/0"],
        [{ nested: [{ inner: {} }] }, "bad_shape", "nested/0/inner"],
        [{ rich: null }, "bad_shape", "rich"],
        [{ rich: [null] }, "bad_shape", "rich/0"],
        [{ rich: [{ type: "paragraph" }] }, "bad_shape", "rich/0/text"],
        [{ link: null }, "bad_shape", "link"],
        [{ link: {} }, "bad_shape", "link/link_type"],
        [{ link: { link_type: "constructor" } }, "bad_shape", "link/link_type"],
        [{ image: null }, "bad_shape", "image"],
        [{ off: null }, "bad_shape", "off"],
        [{ zone: {} }, "bad_shape", "zone"],
        [{ zone: [null] }, "bad_shape", "zone/0"],
        [zone({ primary: null }), "bad_shape", "zone/0/primary"],
        [zone({ items: null }), "bad_shape", "zone/0/items"],
        [zone({ items: [null] }), "bad_shape", "zone/0/items/0"],
        [zone({ slice_type: "gone" }), "slice_not_allowed", "zone/0/slice_type"],
        [zone({ slice_type: "constructor" }), "slice_not_allowed", "zone/0/slice_type"],
        [zone({ variation: "gone" }), "unknown_variation", "zone/0/variation"],
        [zone({ variation: "constructor" }), "unknown_variation", "zone/0/variation"],
      ];
      for (const [data, code, field] of wrong) {
        expect(told(await store(data)), field).toStrictEqual([400, code, `data/${field}`]);
      }
    });

    it("W22 is no more, once filled, than can be sent back", async () => {
      const large = [400, "too_large", "data"];
      // 11 empties a row, the rows and the rest: 200,000 values and no more, whoever put them there.
      expect(
        told(await store({ nested: Array.from({ length: 330_000 }, () => ({})) })),
      ).toStrictEqual(large);
      expect(
        told(await store({ nested: Array.from({ length: 12_000 }, () => ({})) })),
      ).toStrictEqual(large);
      // Filled to the end these would be 100 million, and more memory than there is.
      const wide = Array.from({ length: 330_000 }, () => ({}));
      expect(told(await store({ wide }))).toStrictEqual(large);
      const empty = Buffer.byteLength(JSON.stringify(FILLED)) - "null".length + '""'.length;
      const sized = (size: number) =>
        store({ text: "é".repeat(100) + "x".repeat(size - empty - 200) });
      expect(told(await sized(999_901))).toStrictEqual(large);
      const { id, draft } = kept(await sized(999_900));
      expect(await bytesOf(id)).toHaveLength(999_800);
      // The longest that saves it back: a draft started in a named release.
      const from = { base_revision: 1_234_567_890, release: "r".repeat(36) };
      const back = JSON.stringify({ ...from, data: draft?.data });
      expect(Buffer.byteLength(back)).toBeLessThanOrEqual(1_000_000);
    }, 20_000);

    // Each kind of object, whole: every key it may have.
    const LINK = { key: "k", text: "Go", variant: "a", target: "_blank" };
    const EDIT = { x: 0, y: 0, zoom: 1, background: "#fff" };
    const PIC = { ...shot, id: "a1", alt: "A", copyright: "C", edit: EDIT };
    const MEDIA = {
      link_type: "Media",
      ...LINK,
      id: "a1",
      url: own,
      name: "N",
      kind: "image",
      size: "1",
      width: "10",
      height: "10",
    };
    const WEB = { link_type: "Web", ...LINK, url: "https://x.example/100%" };
    const at0 = (data: object) => ({ start: 0, end: 1, ...data });
    // What puts one object of a kind, its whole form, and the field it is at.
    const KINDS: [string, (value: object) => object, object, string][] = [
      ["an empty link", (link) => ({ link }), { link_type: "Any", ...LINK }, "link"],
      ["a web link", (link) => ({ link }), WEB, "link"],
      ["a file", (link) => ({ link }), MEDIA, "link"],
      [
        "a hyperlink",
        (data) => ({ rich: [p("abc", [at0({ type: "hyperlink", data })])] }),
        WEB,
        "rich/0/spans/0/data",
      ],
      [
        "a picture's link",
        (linkTo) => ({ rich: [{ type: "image", ...shot, linkTo }] }),
        MEDIA,
        "rich/0/linkTo",
      ],
      ["a view", (phone) => ({ image: { ...shot, phone } }), PIC, "image/phone"],
      [
        "its size",
        (dimensions) => ({ image: { ...shot, dimensions } }),
        shot.dimensions,
        "image/dimensions",
      ],
      ["its edit", (edit) => ({ image: { ...shot, edit } }), EDIT, "image/edit"],
      [
        "a view's size",
        (dimensions) => ({ image: { ...shot, phone: { ...shot, dimensions } } }),
        shot.dimensions,
        "image/phone/dimensions",
      ],
      [
        "an image block",
        (one) => ({ rich: [one] }),
        { type: "image", ...PIC, linkTo: WEB },
        "rich/0",
      ],
      ["a text block", (one) => ({ rich: [one] }), { ...p("abc"), direction: "rtl" }, "rich/0"],
      ["a span", (one) => ({ rich: [p("abc", [one])] }), at0({ type: "em" }), "rich/0/spans/0"],
      [
        "a link's span",
        (one) => ({ rich: [p("abc", [one])] }),
        at0({ type: "hyperlink", data: WEB }),
        "rich/0/spans/0",
      ],
      [
        "a label",
        (data) => ({ rich: [p("abc", [at0({ type: "label", data })])] }),
        { label: "x" },
        "rich/0/spans/0/data",
      ],
    ];
    const HARM = {
      href: "javascript:alert(1)",
      style: "background:url(https://evil.example/x)",
      src: "https://evil.example/x",
      srcset: "https://evil.example/x",
      onclick: "alert(1)",
      class: "fixed inset-0",
      srcdoc: "<script>alert(1)</script>",
      oembed: { html: "<script>alert(1)</script>" },
      constructor: "x",
      only: null,
      "": "x",
    };

    it.each(KINDS)(
      "W23 has in %s the keys of its kind and no other",
      async (_name, put, whole, field) => {
        expect(await stays(await store(put(whole)))).toMatchObject(put(whole));
        for (const [key, value] of Object.entries(HARM)) {
          const answer = await store(put({ ...whole, [key]: value }));
          expect(told(answer), key).toStrictEqual([400, "bad_key", `data/${field}/${key}`]);
        }
        expect(told(await store(put({ ...whole, "a/b": 1 })))).toStrictEqual([
          400,
          "bad_key",
          `data/${field}`,
        ]);
      },
    );

    it("W24 has nothing that stops a page from being drawn or a site from being built", async () => {
      const link = (more: object) => ({ link: { link_type: "Web", url: "/x", ...more } });
      const picture = (more: object) => ({ image: { ...shot, ...more } });
      const block24 = (more: object) => ({ rich: [{ type: "image", ...shot, ...more }] });
      const rows: [object, string, string][] = [
        ...["text", "target", "variant"].flatMap((key) =>
          [7, true, {}, [], { toString: 1, valueOf: 1 }].flatMap(
            (value): [object, string, string][] => [
              [link({ [key]: value }), "bad_shape", `link/${key}`],
              [
                { link: { link_type: "Document", id: "x", [key]: value } },
                "bad_shape",
                `link/${key}`,
              ],
              [
                block24({ linkTo: { link_type: "Any", [key]: value } }),
                "bad_shape",
                `rich/0/linkTo/${key}`,
              ],
            ],
          ),
        ),
        [link({ key: {} }), "bad_shape", "link/key"],
        [{ link: { ...MEDIA, name: { toString: 1 } } }, "bad_shape", "link/name"],
        [picture({ copyright: [] }), "bad_shape", "image/copyright"],
        [picture({ id: true }), "bad_shape", "image/id"],
        [picture({ edit: "x" }), "bad_shape", "image/edit"],
        [picture({ edit: { x: {} } }), "bad_shape", "image/edit/x"],
        [{ rich: [{ ...p("x"), direction: {} }] }, "bad_shape", "rich/0/direction"],
        [zone({ version: {} }), "bad_shape", "zone/0/version"],
        [zone({ slice_label: 1 }), "bad_shape", "zone/0/slice_label"],
        [block24({ text: "x" }), "bad_key", "rich/0/text"],
        [block24({ text: "x", spans: [] }), "bad_key", "rich/0/text"],
        [block24({ spans: [] }), "bad_key", "rich/0/spans"],
        [block24({ items: [null] }), "bad_key", "rich/0/items"],
        [
          { rich: [p("abc", [at0({ type: "em", data: { label: "x" } })])] },
          "bad_key",
          "rich/0/spans/0/data",
        ],
        [block24({ linkTo: {} }), "bad_shape", "rich/0/linkTo"],
        [block24({ linkTo: { link_type: 5, url: "/x" } }), "bad_shape", "rich/0/linkTo"],
        [block24({ linkTo: "x" }), "bad_shape", "rich/0/linkTo"],
        ...[
          ...["/100%", "/%E0%A4%A", "/\\[", "#50%", "/x#%", " /100%"],
          // SvelteKit takes these for a path, though a browser goes to another site.
          ...[" //x.example/100%", "/\\x.example/100%", "\n//x.example/%", " //x.example/\\["],
          // On a page below the root, this is a path too.
          "\u00a0/..//x.example/100%",
          // SvelteKit takes this origin for the site's.
          ...["http://sveltekit-prerender/%zz", "HTTP://SvelteKit-Prerender/#%"],
          ...["\thttp://sveltekit-prerender/%", "https://www.example.com/100%"],
        ].flatMap((url): [object, string, string][] => [
          [link({ url }), "bad_address", "link/url"],
          [{ rich: span({ link_type: "Web", url }) }, "bad_address", "rich/0/spans/0/data/url"],
        ]),
      ];
      for (const [data, code, field] of rows) {
        expect(told(await store(data)), JSON.stringify(data)).toStrictEqual([
          400,
          code,
          `data/${field}`,
        ]);
      }
      const fine = [
        ...[
          "/100%25",
          "/é",
          "",
          "#",
          "/x?a=50%",
          "//x.example/100%",
          "https://x.example/100%",
          " https://x.example/100%",
          "https://www.example.com/100%25",
          "mailto:a@x.example?subject=5%",
          null,
        ].map((url) => link({ url })),
        link({ text: null, target: null, variant: null }),
        { link: { ...MEDIA, size: 1, width: null } },
        { link: { ...MEDIA, url: null } },
        { link: { ...MEDIA, url: "" } },
        picture({ online: null, tablet: {}, "a/b": shot, edit: null, copyright: null }),
        block24({ linkTo: null }),
        zone({ version: "x", slice_label: null }),
      ];
      for (const data of fine) {
        expect(await stays(await store(data)), JSON.stringify(data)).toMatchObject(data);
      }
    });

    it("W25 keeps what an imported page holds, where it is and as it is, and no more", async () => {
      const LIVE = "https://images.prismic.io/repo/a1_a1.png";
      const old = {
        url: LIVE,
        id: "a1",
        alt: null,
        copyright: null,
        dimensions: { width: 10, height: 10 },
      };
      const go = (more: object) => ({
        start: 0,
        end: 1,
        type: "hyperlink",
        data: { link_type: "Web", url: "/x", ...more },
      });
      const held: [object, string[]][] = [
        [{ image: { ...old, online: null } }, []],
        [{ image: { ...old, "a/b": old } }, []],
        [{ link: { link_type: "Media", url: "" } }, []],
        [{ link: { link_type: "Web", url: "/x", only: 1 } }, ["link/only"]],
        [{ link: { link_type: "Web", url: "/x", "a/b": 1 } }, ["link/a/b"]],
        [{ link: { link_type: "Any", url: "/x" } }, ["link/url"]],
        [{ image: { ...old, edit: { url: "/x" } } }, ["image/edit/url"]],
        [{ image: { ...old, phone: { ...old, on: "x" } } }, ["image/phone/on"]],
        [{ uid: "z", text: "x" }, ["uid"]],
        [
          {
            rich: [
              { ...p("x"), on: 1 },
              { type: "image", ...old, linkTo: { url: "/x" }, on: 1 },
            ],
          },
          ["rich/0/on", "rich/1/on", "rich/1/linkTo"],
        ],
        [
          { rich: [p("abc", [{ ...at0({ type: "em" }), on: 1 }, go({ on: 1 })])] },
          ["rich/0/spans/0/on", "rich/0/spans/1/data/on"],
        ],
        [
          zone({ primary: { was: { b: 1 } }, items: [{ was: 1 }] }),
          ["zone/0/primary/was", "zone/0/items/0/was"],
        ],
        [{ "a/b": 1, was: { "c/d": 1 } }, ["a/b", "was"]],
      ];
      const day = "2026-01-01T00:00:00+0000";
      for (const [n, [data, unknown]] of held.entries()) {
        const outer = {
          id: `h${n}`,
          type: "page",
          uid: `h${n}`,
          lang: "en-us",
          tags: [],
          first_publication_date: day,
          last_publication_date: day,
          alternate_languages: [],
        };
        const { documents, issues } = prepareDocuments(FULL, "repo", [{ ...outer, data }]);
        expect(issues).toStrictEqual([]);
        const stored = JSON.parse(documents[0]?.data ?? "") as object;
        // The importer names a file after its address, and the asset is kept under that name.
        await db.client.execute({
          sql: "update assets set filename = ? where id = 'a1'",
          args: [documents[0]?.pictures[0]?.filename ?? "a1.png"],
        });
        const [live] = await make(`h${n}`, { saved: [{ data: stored, uid: `h${n}` }], live: 0 });
        const start = { base_revision: live, release: "next-publish" };
        const answer = await writer.save(`h${n}`, { ...start, data: stored }, ERIN);
        expect(kept(answer).unknown, JSON.stringify(data)).toStrictEqual(unknown);
        expect(await stays(answer)).toMatchObject(stored);
        // A new page may have none of it.
        const fresh = await store(stored);
        if (unknown.length === 0) kept(fresh);
        else expect(refused(fresh).status).toBe(400);
      }

      const page = {
        link: { link_type: "Any", href: "javascript:x" },
        rich: [
          p("abc", [
            go({ style: "color:red" }),
            { ...at0({ type: "label" }), data: { label: "x", class: "y" } },
          ]),
          { ...p("b"), as: "h1" },
        ],
        image: { ...shot, phone: { ...shot, src: "/x" } },
      };
      await make("k", { draft: { version: 1, data: page } });
      const [first, second] = page.rich;
      const again = async (data: object) => writer.save("k", { version: 1, data }, ERIN);
      const gone: [object, string][] = [
        [{ link: { link_type: "Any", href: "javascript:y" } }, "link/href"],
        // It did no harm where no link was.
        [{ link: { link_type: "Web", url: "/x", href: "javascript:x" } }, "link/href"],
        [
          { rich: span({ link_type: "Web", url: "/x", href: "javascript:x" }) },
          "rich/0/spans/0/data/href",
        ],
        [{ link: { link_type: "Web", url: "/x", style: "color:red" } }, "link/style"],
        [{ rich: span({ link_type: "Web", url: "/x", class: "y" }) }, "rich/0/spans/0/data/class"],
        [{ rich: [{ ...p("abc", first?.spans), style: "color:red" }] }, "rich/0/style"],
        [{ rich: [{ ...second, type: "heading1" }] }, "rich/0/as"],
        [{ rich: [{ type: "image", ...shot, as: "h1" }] }, "rich/0/as"],
        [{ image: { ...shot, tablet: { ...shot, src: "/x" } } }, "image/tablet/src"],
        [{ rich: [{ type: "image", ...shot, src: "/x" }] }, "rich/0/src"],
        [zone({ primary: page }), "zone/0/primary/link/href"],
      ];
      for (const [data, field] of gone) {
        expect(told(await again(data)), field).toStrictEqual([400, "bad_key", `data/${field}`]);
      }
      // Moved in its own text, and with the rest of its link changed.
      const moved = {
        rich: [
          second,
          p("new"),
          p("abcd", [at0({ type: "em" }), go({ style: "color:red", url: "/y" })]),
        ],
      };
      expect(kept(await again(moved)).unknown).toStrictEqual([
        "rich/0/as",
        "rich/2/spans/1/data/style",
      ]);
      // What would stop the page is not kept, even so.
      for (const [n, data] of [
        { rich: [{ type: "image", ...shot, text: "x" }] },
        { rich: [{ type: "image", ...shot, spans: [] }] },
        { rich: [{ type: "image", ...shot, items: [] }] },
        { link: { link_type: "Web", url: "/x", target: { toString: 1 } } },
        { link: { link_type: "Web", url: "/100%" } },
        { rich: [{ ...p("x"), link_type: "Document", id: "x" }] },
      ].entries()) {
        await make(`w${n}`, { draft: { version: 1, data } });
        expect(refused(await writer.save(`w${n}`, { version: 1, data }, ERIN)).status).toBe(400);
      }
    });

    it("W26 is refused by a field that is right and short", async () => {
      const long = "k".repeat(250);
      const deep = Array.from({ length: 20 }).reduce<object>((value) => ({ [long]: value }), {
        url: "javascript:x",
      });
      const field = refused(await store({ text: "x", [long]: deep })).field;
      expect(field).toBe(`data/${long}`.slice(0, 200));
      expect(told(await writer.create({ [long]: 1 }, ERIN))[2]).toBe(long.slice(0, 200));
      // Beside many wrong keys, a key of 400,000 characters once took all the memory there is.
      const keys = Object.fromEntries(Array.from({ length: 40_000 }, (_, n) => [`o${n}`, 0]));
      const view = { image: { ...shot, ["k".repeat(400_000)]: { ...shot, ...keys } } };
      expect(told(await store(view))).toStrictEqual([400, "bad_key", "data/image"]);
      const rows: [object, string, string][] = [
        [{ data: 5 }, "bad_shape", "data/data"],
        [{ data: "a\u200Bb" }, "hidden_character", "data/data"],
        [{ url: "javascript:x" }, "bad_link_scheme", "data"],
        [{ data: { url: "javascript:x" } }, "bad_link_scheme", "data/data"],
        [{ ["k".repeat(257)]: 1 }, "bad_key", "data"],
        [{ data: { ["k".repeat(257)]: 1 } }, "bad_key", "data/data"],
        [
          {
            rich: Array.from({ length: 51 }, () =>
              p(
                "ab",
                Array.from({ length: 100 }, () => at0({ type: "em" })),
              ),
            ),
          },
          "too_many_spans",
          "data",
        ],
      ];
      for (const [data, code, name] of rows) {
        expect(told(await store(data)), name).toStrictEqual([400, code, name]);
      }
    });
  });

  describe("rows", () => {
    const FULLY = async () => {
      await asset("a1", 1000);
      writer = createWriter(optionsOf(db, { schema: FULL }));
    };
    const NEW = { type: "page", uid: "n", release: "next-publish" };
    // Rule 22, each pair: both fail, and the first of the table answers.
    it("X1 the order of the table", async () => {
      await release("shut", "Shut", "closed");
      await make("both", { type: "constructor", archived: true, draft: {} });
      await make("arch", { archived: true, draft: {} });
      await make("gone", { type: "constructor", draft: {} });
      await make("shut", { draft: { release: "shut" } });
      await make("other", { draft: { uid: "held", data: { title: "Other" } } });
      await make("mine", { draft: {} });
      const bad = { title: 1 };
      const foreign = {
        image: { url: "/cms/media/no/no.png", dimensions: { width: 1, height: 1 } },
      };
      const saves: [string, object, Who, string, string | undefined][] = [
        ["both", { version: 1, data: {} }, ERIN, "archived", undefined], // T2
        ["arch", { version: 1, data: {} }, BOT, "archived", undefined], // T4
        ["gone", { version: 1, data: {} }, BOT, "unknown_type", undefined], // T3
        ["shut", { version: 1, data: bad }, ERIN, "release_closed", undefined], // T5
        ["mine", { version: 1, uid: "held", data: foreign }, ERIN, "address_taken", "uid"], // T6
        ["mine", { version: 1, data: bad, meta: 1 }, ERIN, "bad_shape", "data/title"], // T7
      ];
      for (const [id, body, who, code, field] of saves) {
        expect(told(await writer.save(id, { ...body }, who)).slice(1), id).toStrictEqual([
          code,
          field,
        ]);
      }
      const creates: [object, string, string | undefined][] = [
        [{ uid: "A", release: "shut" }, "bad_body", "uid"], // T8
        [{ uid: "held", data: foreign }, "address_taken", "uid"], // T10
      ];
      for (const [more, code, field] of creates) {
        expect(told(await writer.create({ ...NEW, ...more }, ERIN)).slice(1)).toStrictEqual([
          code,
          field,
        ]);
      }
      await make("h", { type: "home" });
      expect(told(await writer.create({ type: "home", release: "shut" }, ERIN))[1]).toBe(
        "release_closed",
      ); // T9
    });
    it("X11 an address the draft gave up stays given up", async () => {
      await make("h", { type: "home", saved: [{ uid: "was" }], live: 0, draft: { uid: null } });
      expect(kept(await writer.save("h", { version: 1, data: {} }, ERIN)).uid).toBeNull();
    });
    it("X13 an address that is left out is looked for too", async () => {
      await make("off", { last: 1, saved: [{ uid: "same", reason: "unpublish" }] });
      const { id } = kept(
        await writer.create({ ...NEW, uid: "same", data: { title: "Since" } }, ERIN),
      );
      const answer = refused(await writer.save("off", { ...START, data: {} }, ERIN));
      expect([answer.code, answer.document]).toStrictEqual([
        "address_taken",
        { id, title: "Since" },
      ]);
    });
    it("X12 what the draft's own base holds is kept", async () => {
      const [, later] = await make("b", {
        saved: [{ data: { was: 1 } }, { data: {}, reason: "publish" }],
        live: 0,
        draft: { data: {} },
      });
      await db.kysely
        .updateTable("documents")
        .set({ published_revision: later ?? null })
        .where("id", "=", "b")
        .execute();
      expect(
        kept(await writer.save("b", { version: 1, data: { was: 1 } }, ERIN)).unknown,
      ).toStrictEqual(["was"]);
    });
    it("X14 X15 keys of the other call", async () => {
      await make("p", { draft: {} });
      expect(told(await writer.save("p", { version: 1, data: {}, lang: "es-us" }, ERIN))[2]).toBe(
        "lang",
      );
      expect(told(await writer.create({ ...NEW, base_revision: 1 }, ERIN))[2]).toBe(
        "base_revision",
      );
    });
    it("X16 another approved release stays approved", async () => {
      await release("ok", "One", "approved");
      await release("ok2", "Two", "approved");
      await make("p", { draft: { release: "ok" } });
      kept(await writer.save("p", { version: 1, data: {} }, ERIN));
      const { rows } = await db.client.execute(
        "select id, status from releases where id like 'ok%' order by id",
      );
      expect(rows.map(({ status }) => status)).toStrictEqual(["open", "approved"]);
    });
    it("X25 an imported address in capitals is another one", async () => {
      await make("p", { saved: [{ uid: "Held" }], live: 0 });
      kept(await writer.create({ ...NEW, uid: "held" }, ERIN));
    });
    it("X31 X32 X33 the order of the checks of data", async () => {
      await FULLY();
      const wrong = { link: { link_type: "Web", text: 7 } };
      expect(told(await store({ ...wrong, size: "x" }))[2]).toBe("data/size"); // T31
      expect(told(await store({ mystery: 1, ...wrong }))[2]).toBe("data/link/text"); // T32
      expect(told(await store({ size: "x", text: "x".repeat(1e6) }))[2]).toBe("data/size"); // T33
    });
    it("X34 the codes of an address that is not ours", async () => {
      await FULLY();
      const codes = async (url: string) => told(await store({ image: { ...shot, url } })).slice(1);
      expect(await codes("/logo.png")).toStrictEqual(["bad_image_url", "data/image"]);
      expect(await codes("https://evil.example/x.png")).toStrictEqual([
        "foreign_asset",
        "data/image/url",
      ]);
    });
    it("X41 to X60 what is near rule 16 and 17", async () => {
      await FULLY();
      const media = { link_type: "Media", id: "a1", url: own };
      for (const data of [
        { link: { ...media, name: 7, kind: 7 } }, // T41
        { link: { link_type: "Any", key: 7 } }, // T42
        { image: { ...shot, id: 7, copyright: 7 } }, // T43
        { link: { link_type: "Web", url: "HTTPS://x.example/100%" } }, // T46
        { image: { ...shot, constructor: shot } }, // T60
      ]) {
        expect(await stays(await store(data)), JSON.stringify(data)).toMatchObject(data);
      }
      const rows: [object, string][] = [
        ...["kind", "size", "width", "height"].map((key): [object, string] => [
          { link: { ...media, [key]: {} } },
          `link/${key}`,
        ]), // T44
        ...["y", "zoom", "background"].map((key): [object, string] => [
          { image: { ...shot, edit: { [key]: {} } } },
          `image/edit/${key}`,
        ]), // T45
        [{ rich: [{ type: "image", ...shot, text: null }] }, "rich/0/text"], // T47
        [{ image: { ...shot, edit: [] } }, "image/edit"], // T48
      ];
      for (const [data, field] of rows)
        expect(told(await store(data))[2], field).toBe(`data/${field}`);
    });
    it("X47 a text that is null, even in a page that has one", async () => {
      await FULLY();
      const data = { rich: [{ type: "image", ...shot, text: null }] };
      await make("w", { draft: { version: 1, data } });
      expect(told(await writer.save("w", { version: 1, data }, ERIN))[2]).toBe("data/rich/0/text");
    });
    it("X57 a row's unknown field does not go to another group", async () => {
      await FULLY();
      await make("p", { draft: { data: { nested: [{ was: 1 }] } } });
      expect(
        told(await writer.save("p", { version: 1, data: { wide: [{ was: 1 }] } }, ERIN))[2],
      ).toBe("data/wide/0/was");
    });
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
