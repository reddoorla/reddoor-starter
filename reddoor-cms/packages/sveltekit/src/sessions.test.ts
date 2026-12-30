// Tests H of docs/tasks/09-sessions.md: sessions through createCms, as a site makes it.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addPerson,
  directoryStore,
  loadSchema,
  migrate,
  migrations,
  openDb,
  startSession,
  type Db,
  type Role,
} from "@reddoorla/cms-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCms, type Cms, type CmsOptions } from "./create-cms.ts";

const EDITOR = "https://demo.example.app";
const API = "/cms/api/v1";
const ME = `GET ${API}/me`;
const LIST = `GET ${API}/documents`;
const DOCUMENTS = `${API}/documents`;
const STAY = `POST ${API}/auth/stay`;
const OUT = `POST ${API}/auth/sign-out`;
const EVERYWHERE = `POST ${API}/auth/sign-out-everywhere`;
const ALL = [ME, LIST, STAY, OUT, EVERYWHERE];
const CLEAR = "__Host-cms-session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax";
const NOBODY = { error: { code: "not_signed_in", message: "Sign in to do this." } };
const FAILED = { error: { code: "server_error", message: "Something went wrong. Try again." } };
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const T0 = Date.parse("2026-12-01T00:00:00.000Z");
const iso = (ms: number) => new Date(T0 + ms).toISOString();

let dir: string;
let db: Db;
let cms: Cms;
let options: CmsOptions;
let errors: unknown[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-09-"));
  db = openDb({ url: `file:${join(dir, "cms.db")}` });
  await migrate(db, migrations);
  errors = [];
  const json = { Main: { uid: { type: "UID" }, title: { type: "Text" } } };
  options = {
    db,
    schema: loadSchema({
      customTypes: [{ id: "page", label: "Page", repeatable: true, json }],
      slices: [],
    }),
    originals: directoryStore(join(dir, "originals")),
    imageKey: "test-image-key-0123456789abcdefghij",
    publicOrigin: "https://www.example.com",
    editorOrigin: EDITOR,
    onError: (error) => errors.push(error),
  };
  cms = createCms(options);
  clock(0);
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

const clock = (ms: number) => vi.useFakeTimers({ toFake: ["Date"], now: T0 + ms });

const person = async (role: Role, name: string | null = null): Promise<string> =>
  String(await addPerson(db.kysely, { email: `${role}@b.co`, name, role, by: "system:test" }));
/** What the browser of a person who signs in now sends from then on. */
async function signIn(id: string): Promise<string> {
  const set = await db.kysely.transaction().execute((tx) => startSession(tx, id, null));
  return String(set).split(";")[0] ?? "";
}

async function ask(line: string, cookie?: string, more: Record<string, string> = {}) {
  const [method = "", path = ""] = line.split(" ");
  const headers = {
    ...(method === "GET" ? {} : { Origin: EDITOR, "Content-Type": "application/json" }),
    ...(cookie === undefined ? {} : { Cookie: cookie }),
    ...more,
  };
  const request = new Request(`${EDITOR}${path}`, { method, headers });
  const input = {
    event: { url: new URL(request.url), request },
    resolve: async () => new Response("the site's own page"),
  } as unknown as Parameters<Cms["handle"]>[0];
  const answer = await cms.handle(input);
  const text = await answer.text();
  return {
    status: answer.status,
    body: (text !== "" && answer.headers.get("content-type") === "application/json"
      ? JSON.parse(text)
      : text) as unknown,
    set: answer.headers.getSetCookie(),
    cache: answer.headers.get("cache-control"),
  };
}
const statusOf = async (line: string, cookie?: string) => (await ask(line, cookie)).status;
const seen = async () =>
  (await db.kysely.selectFrom("sessions").select("seen_at").execute()).map((row) => row.seen_at);

describe("sessions through createCms", () => {
  it("H1 GET /me says who is signed in and until when, and does not move that", async () => {
    const days = { viewer: 7, editor: 7, publisher: 1, admin: 1 };
    for (const [role, idle] of Object.entries(days) as [Role, number][]) {
      clock(0);
      const name = role === "admin" ? null : `Erin ${role}`;
      const id = await person(role, name);
      const cookie = await signIn(id);
      const said = {
        ...{ status: 200, set: [], cache: "no-store" },
        body: {
          person: { id, name, email: `${role}@b.co`, role },
          session: { ends_at: iso(idle * DAY), can_stay: true },
        },
      };
      for (const ms of [0, 6 * MINUTE, idle * DAY - 1]) {
        clock(ms);
        expect(await ask(ME, cookie), `${role} ${ms}`).toStrictEqual(said);
      }
      expect(await statusOf(`HEAD ${API}/me`, cookie)).toBe(200);
      expect(await seen()).toStrictEqual([iso(0)]);
      clock(idle * DAY);
      expect(await ask(ME, cookie)).toStrictEqual({ ...said, status: 401, body: NOBODY });
      await db.kysely.deleteFrom("sessions").execute();
    }
  });

  it("H2 any other request moves it, after 5 minutes, and sends no cookie", async () => {
    const cookie = await signIn(await person("editor"));
    clock(5 * MINUTE);
    expect(await statusOf(LIST, cookie)).toBe(200);
    expect(await seen()).toStrictEqual([iso(0)]);
    clock(5 * MINUTE + 1);
    expect(await ask(LIST, cookie)).toStrictEqual({
      ...{ status: 200, body: { documents: [], more: false }, set: [], cache: "no-store" },
    });
    expect(await seen()).toStrictEqual([iso(5 * MINUTE + 1)]);
    expect((await ask(ME, cookie)).body).toMatchObject({
      session: { ends_at: iso(7 * DAY + 5 * MINUTE + 1), can_stay: true },
    });
    // A request that is refused for its role is one all the same.
    clock(DAY);
    await db.kysely.updateTable("people").set({ role: "viewer" }).execute();
    expect(await statusOf(`POST ${API}/documents`, cookie)).toBe(403);
    expect(await seen()).toStrictEqual([iso(DAY)]);
  });

  it("H3 staying moves it at once, and says when it cannot", async () => {
    const cookie = await signIn(await person("viewer"));
    clock(1);
    const stayed = await ask(STAY, cookie);
    expect(stayed).toStrictEqual(await ask(ME, cookie));
    expect(stayed.body).toMatchObject({ session: { ends_at: iso(7 * DAY + 1), can_stay: true } });
    for (const day of [6, 12, 18, 24]) {
      clock(day * DAY);
      expect(await statusOf(STAY, cookie)).toBe(200);
    }
    clock(25 * DAY);
    expect((await ask(STAY, cookie)).body).toMatchObject({
      session: { ends_at: iso(30 * DAY), can_stay: false },
    });
    clock(30 * DAY - 1);
    expect(await statusOf(STAY, cookie)).toBe(200);
    clock(30 * DAY);
    expect(await ask(STAY, cookie)).toStrictEqual({
      ...{ status: 401, body: NOBODY, set: [], cache: "no-store" },
    });
  });

  it("H4 signing out ends the session and clears the cookie, and says the same when there was none", async () => {
    const id = await person("editor");
    const [cookie, elsewhere] = [await signIn(id), await signIn(id)];
    const out = { status: 200, body: {}, set: [CLEAR], cache: "no-store" };
    expect(await ask(OUT, cookie)).toStrictEqual(out);
    expect(await ask(ME, cookie)).toMatchObject({ status: 401, body: NOBODY });
    expect(await statusOf(ME, elsewhere)).toBe(200);
    const held = await signIn(id);
    await db.kysely.updateTable("people").set({ held: 1 }).execute();
    for (const given of [cookie, held, undefined, "", "a=b", "__Host-cms-session=x"]) {
      expect(await ask(OUT, given), given).toStrictEqual(out);
    }
    await db.kysely.updateTable("people").set({ held: 0 }).execute();
    expect([await statusOf(ME, held), await statusOf(ME, elsewhere)]).toStrictEqual([401, 200]);
  });

  it("H5 signing out everywhere ends each session of theirs, this one too, and nobody else's", async () => {
    const id = await person("viewer");
    const [here, there] = [await signIn(id), await signIn(id)];
    const other = await signIn(await person("admin"));
    expect(await ask(EVERYWHERE, here)).toStrictEqual({
      ...{ status: 200, body: {}, set: [CLEAR], cache: "no-store" },
    });
    expect([
      ...[await statusOf(ME, here), await statusOf(ME, there), await statusOf(ME, other)],
    ]).toStrictEqual([401, 401, 200]);
    expect(await ask(EVERYWHERE, here)).toStrictEqual({
      ...{ status: 401, body: NOBODY, set: [], cache: "no-store" },
    });
  });

  it("H6 another site can end or prolong nothing, and no GET does", async () => {
    const cookie = await signIn(await person("editor"));
    clock(DAY);
    for (const line of [STAY, OUT, EVERYWHERE]) {
      for (const origin of ["https://www.example.com", "null", `${EDITOR}.evil.example`, ""]) {
        const { status, set } = await ask(line, cookie, { Origin: origin });
        expect([status, set], `${line} ${origin}`).toStrictEqual([403, []]);
      }
      // Without an Origin, as a form of an old browser sends it, and with a form's own type.
      const bare = await ask(line, cookie, { "Content-Type": "text/plain" });
      expect([bare.status, bare.set]).toStrictEqual([415, []]);
      const got = await ask(line.replace("POST", "GET"), cookie);
      expect([got.status, got.set]).toStrictEqual([405, []]);
      // A bearer header does not let a write past the origin check, here where no sign-in is asked.
      const token = await ask(line, cookie, { Authorization: "Bearer x", Origin: "null" });
      expect([token.status, token.set]).toStrictEqual([line === OUT ? 403 : 401, []]);
    }
    expect(await seen()).toStrictEqual([iso(0)]);
    expect(await statusOf(ME, cookie)).toBe(200);
  });

  it("H7 a person who is removed, held or given a lower role finds it so on the next request", async () => {
    const id = await person("admin");
    const cookie = await signIn(id);
    const write = `POST ${API}/documents`;
    const set = (change: { role?: Role; held?: 0 | 1; removed_at?: string | null }) =>
      db.kysely.updateTable("people").set(change).where("id", "=", id).execute();
    expect(await statusOf(write, cookie)).toBe(400);
    await set({ role: "viewer" });
    expect(await statusOf(write, cookie)).toBe(403);
    await set({ held: 1 });
    expect(await ask(LIST, cookie)).toMatchObject({ status: 401, body: NOBODY });
    await set({ held: 0, removed_at: iso(0) });
    for (const line of [ME, LIST, STAY, EVERYWHERE, "GET /preview/contact"]) {
      expect(await ask(line, cookie), line).toMatchObject({ status: 401, body: NOBODY, set: [] });
    }
  });

  it("H8 a page says the name of who saved it", async () => {
    const erin = await signIn(await person("editor", "Erin"));
    const tim = await signIn(await person("admin"));
    for (const [cookie, uid] of [
      [erin, "a"],
      [tim, "b"],
    ]) {
      const request = new Request(`${EDITOR}${API}/documents`, {
        method: "POST",
        headers: { Cookie: String(cookie), Origin: EDITOR, "Content-Type": "application/json" },
        body: JSON.stringify({ type: "page", uid, release: "next-publish", data: {} }),
      });
      const event = { url: new URL(request.url), request };
      const answer = await cms.handle({ event } as unknown as Parameters<Cms["handle"]>[0]);
      expect(answer.status).toBe(201);
    }
    const { documents } = (await ask(LIST, erin)).body as {
      documents: { uid: string; changed: object }[];
    };
    const names = documents
      .sort((a, b) => a.uid.localeCompare(b.uid))
      .map(({ uid, changed }) => [uid, changed]);
    expect(names).toMatchObject([
      ["a", { name: "Erin", at: iso(0) }],
      ["b", { name: "admin@b.co", at: iso(0) }],
    ]);
  });

  it("H9 over a database opened for reading, or one without the tables, nobody is signed in", async () => {
    const cookie = await signIn(await person("admin"));
    const bare = openDb({ url: `file:${join(dir, "bare.db")}` });
    await migrate(bare, migrations.slice(0, 2));
    try {
      for (const [other, told] of [
        [{ ...db, readOnly: true }, 0],
        [bare, 1],
      ] as const) {
        errors = [];
        cms = createCms({ ...options, db: other });
        for (const line of [ME, LIST, STAY, EVERYWHERE]) {
          expect(await ask(line, cookie), line).toStrictEqual({
            ...{ status: 401, body: NOBODY, set: [], cache: "no-store" },
          });
        }
        expect(errors).toHaveLength(told);
        expect(await statusOf(OUT)).toBe(200);
        expect(await statusOf(OUT, "__Host-cms-session=x")).toBe(200);
        expect(await statusOf(`GET ${API}/health`, cookie)).toBe(200);
        expect(await statusOf("GET /cms", cookie)).toBe(200);
        expect((await ask("GET /contact", cookie)).body).toBe("the site's own page");
        expect(await cms.createClient().getAllByType("page")).toStrictEqual([]);
      }
      // The copy for reading was asked to end one, and did not try.
      cms = createCms({ ...options, db: { ...db, readOnly: true } });
      expect(await ask(OUT, cookie)).toMatchObject({ status: 200, set: [CLEAR] });
      expect(await seen()).toHaveLength(1);
      // Without the tables a cookie that could be one fails, and is not said to be cleared.
      cms = createCms({ ...options, db: bare });
      expect(await ask(OUT, cookie)).toMatchObject({ status: 500, body: FAILED, set: [] });
    } finally {
      await bare.close();
    }
  });

  it("H13 a write whose body is slow is checked again once it is here: removed, held, a viewer, or signed out is refused, and nothing is written", async () => {
    const before = Number((await db.client.execute("select count(*) n from documents")).rows[0]?.n);
    const slow = async (cookie: string, change: () => Promise<unknown>): Promise<unknown[]> => {
      let rest = false;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"type":"page",'));
        },
        async pull(controller) {
          if (rest) return;
          rest = true;
          await change();
          controller.enqueue(new TextEncoder().encode(PAGE_TAIL));
          controller.close();
        },
      });
      const request = new Request(`${EDITOR}${DOCUMENTS}`, {
        method: "POST",
        headers: { Origin: EDITOR, "Content-Type": "application/json", Cookie: cookie },
        body,
        duplex: "half",
      } as RequestInit);
      const input = {
        event: { url: new URL(request.url), request },
        resolve: async () => new Response("the site's own page"),
      } as unknown as Parameters<Cms["handle"]>[0];
      const answer = await cms.handle(input);
      const text = await answer.json();
      return [answer.status, text.error?.code];
    };
    let made = 0;
    const fresh = async () => {
      made += 1;
      return String(
        await addPerson(db.kysely, {
          email: `slow${made}@b.co`,
          name: null,
          role: "editor",
          by: "system:test",
        }),
      );
    };
    // A page a good editor would make: the control below makes it, so the refusals are the look's.
    const PAGE_TAIL = '"release":"next-publish","uid":"slow","data":{"title":"Slow"}}';
    const id = await fresh();
    const cookie = await signIn(id);
    const set = (who: string, change: Record<string, unknown>) => () =>
      db.kysely.updateTable("people").set(change).where("id", "=", who).execute();
    expect(await slow(cookie, set(id, { removed_at: iso(0) }))).toStrictEqual([
      401,
      "not_signed_in",
    ]);
    const second = await fresh();
    const held = await signIn(second);
    expect(await slow(held, set(second, { held: 1 }))).toStrictEqual([401, "not_signed_in"]);
    const third = await fresh();
    const viewer = await signIn(third);
    expect(
      await slow(viewer, () =>
        db.kysely.updateTable("people").set({ role: "viewer" }).where("id", "=", third).execute(),
      ),
    ).toStrictEqual([403, "not_allowed"]);
    const fourth = await fresh();
    const out = await signIn(fourth);
    expect(await slow(out, () => ask(OUT, out))).toStrictEqual([401, "not_signed_in"]);
    const after = Number((await db.client.execute("select count(*) n from documents")).rows[0]?.n);
    expect(after).toBe(before);
    // The control: the same body, from a person who is still a good editor, is made.
    const good = await fresh();
    expect(await slow(await signIn(good), () => Promise.resolve())).toStrictEqual([201, undefined]);
    const written = Number(
      (await db.client.execute("select count(*) n from documents")).rows[0]?.n,
    );
    expect(written).toBe(before + 1);
  });

  it("H13b a body that is bad in itself is a 400, whoever sent it is by then", async () => {
    const id = await person("editor");
    const cookie = await signIn(id);
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          await db.kysely.updateTable("people").set({ held: 1 }).where("id", "=", id).execute();
          controller.enqueue(new TextEncoder().encode("{"));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const request = new Request(`${EDITOR}${DOCUMENTS}`, {
      method: "POST",
      headers: { Origin: EDITOR, "Content-Type": "application/json", Cookie: cookie },
      body,
      duplex: "half",
    } as RequestInit);
    const input = { event: { url: new URL(request.url), request } };
    const answer = await cms.handle(input as unknown as Parameters<Cms["handle"]>[0]);
    expect(answer.status).toBe(400);
  });

  it("H14 a request from another site, or a prefetch, does not prolong a session, and the editor's own does", async () => {
    const cookie = await signIn(await person("editor"));
    clock(6 * MINUTE);
    expect((await ask(LIST, cookie, { "Sec-Fetch-Site": "cross-site" })).status).toBe(200);
    expect(await seen()).toStrictEqual([iso(0)]);
    expect((await ask(LIST, cookie, { "Sec-Purpose": "prefetch" })).status).toBe(200);
    expect(await seen()).toStrictEqual([iso(0)]);
    expect((await ask(LIST, cookie, { "Sec-Fetch-Site": "same-origin" })).status).toBe(200);
    expect(await seen()).toStrictEqual([iso(6 * MINUTE)]);
  });

  it("H10 what fails is a 500 that names nothing, but for the mark, which is only reported", async () => {
    const cookie = await signIn(await person("editor"));
    const token = cookie.slice("__Host-cms-session=".length);
    const real = db.client.execute.bind(db.client);
    let failing = /./s;
    vi.spyOn(db.client, "execute").mockImplementation(((statement: { sql: string }) =>
      failing.test(statement.sql)
        ? Promise.reject(new Error(`failed: ${statement.sql}`))
        : real(statement as never)) as never);
    for (const line of ALL) {
      expect(await ask(line, cookie), line).toMatchObject({ status: 500, body: FAILED, set: [] });
    }
    clock(DAY);
    failing = /^\s*(?:update|delete)/i;
    for (const line of [STAY, OUT, EVERYWHERE]) {
      expect(await ask(line, cookie), line).toMatchObject({ status: 500, body: FAILED, set: [] });
    }
    expect(errors).toHaveLength(ALL.length + 3);
    expect(await statusOf(LIST, cookie)).toBe(200);
    expect(errors).toHaveLength(ALL.length + 4);
    expect(errors.map(String).join()).not.toContain(token);
    vi.restoreAllMocks();
    expect(await statusOf(ME, cookie)).toBe(200);
  });

  it("H11 a session that ends between the gate and the answer is a 401", async () => {
    for (const line of [ME, STAY]) {
      const cookie = await signIn(await person(line === ME ? "editor" : "viewer"));
      const real = db.client.execute.bind(db.client);
      let looks = 0;
      vi.spyOn(db.client, "execute").mockImplementation((async (statement: { sql: string }) => {
        looks += 1;
        if (looks === 2) await real("delete from sessions");
        return real(statement as never);
      }) as never);
      expect(await ask(line, cookie), line).toStrictEqual({
        ...{ status: 401, body: NOBODY, set: [], cache: "no-store" },
      });
      expect(looks).toBeGreaterThan(1);
      vi.restoreAllMocks();
    }
  });

  it("H12 a session's token is nobody as a bearer token, or beside one", async () => {
    const cookie = await signIn(await person("admin"));
    const token = cookie.slice("__Host-cms-session=".length);
    for (const line of [ME, LIST]) {
      for (const sent of [undefined, cookie]) {
        const headers = { Authorization: `Bearer ${token}` };
        expect((await ask(line, sent, headers)).status).toBe(401);
      }
      expect(await statusOf(`${line}?token=${token}`)).toBe(401);
    }
  });
});
