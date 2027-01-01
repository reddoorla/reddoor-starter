// Tests S of docs/tasks/09-sessions.md. Every time is given, but where one says otherwise.
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findSqld, startSqld } from "../db/local-server.ts";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import type { Role } from "../db/schema.ts";
import {
  addPerson,
  endSession,
  endSessionsOf,
  identifyBySession,
  NO_SESSION_COOKIE,
  readSession,
  startSession,
  staySignedIn,
} from "./index.ts";

const binary = findSqld();
const NAME = "__Host-cms-session";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse("2026-12-01T00:00:00.000Z");
const at = (ms: number) => new Date(T0 + ms);
const iso = (ms: number) => at(ms).toISOString();
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const SET =
  /^__Host-cms-session=([\w-]{43}); Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/;
const IDLE: Record<Role, number> = { viewer: 7, editor: 7, publisher: 1, admin: 1 };

describe.each(["file", "sqld"] as const)("sessions, over %s", (engine) => {
  describe.skipIf(engine === "sqld" && binary === undefined)("on a database", () => {
    let dir: string;
    let stop: (() => Promise<void>) | undefined;
    let db: Db;
    let two: Db;
    let people = 0;

    beforeAll(async () => {
      dir = await mkdtemp(join(tmpdir(), "cms-09-"));
      let url = `file:${join(dir, "cms.db")}`;
      if (engine === "sqld") ({ url, stop } = await startSqld(String(binary), join(dir, "sqld")));
      db = openDb({ url });
      two = openDb({ url });
      await migrate(db, migrations);
    });
    beforeEach(() => db.kysely.deleteFrom("sessions").execute());
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });
    afterAll(async () => {
      await db.close();
      await two.close();
      await stop?.();
      await rm(dir, { recursive: true, force: true });
    });

    async function person(role: Role = "editor", name: string | null = "Erin"): Promise<string> {
      people += 1;
      const email = `p${people}@b.co`;
      const id = await addPerson(db.kysely, { email, name, role, by: "system:test" });
      return String(id);
    }
    const start = (id: string, cookie: string | null = null, now = 0, on = db) =>
      on.kysely.transaction().execute((tx) => startSession(tx, id, cookie, at(now)));
    /** Signs a person in and gives the Cookie header their browser then sends. */
    async function signIn(id: string, now = 0, cookie: string | null = null): Promise<string> {
      const token = SET.exec((await start(id, cookie, now)) ?? "")?.[1];
      if (token === undefined) throw new Error("not signed in");
      return `${NAME}=${token}`;
    }
    const hashOf = (cookie: string) => sha(cookie.slice(NAME.length + 1));
    const rowOf = async (cookie: string) => {
      const found = await db.kysely
        .selectFrom("sessions")
        .selectAll()
        .where("hash", "=", hashOf(cookie))
        .execute();
      return found[0];
    };
    const seen = async (cookie: string) => (await rowOf(cookie))?.seen_at;
    const setSeen = (cookie: string, ms: number) =>
      db.kysely
        .updateTable("sessions")
        .set({ seen_at: iso(ms) })
        .where("hash", "=", hashOf(cookie))
        .execute();
    const change = (id: string, set: { role?: Role; held?: 0 | 1; removed_at?: string }) =>
      two.kysely.updateTable("people").set(set).where("id", "=", id).execute();
    const alive = async (cookie: string, ms: number) =>
      (await readSession(db, cookie, at(ms))) !== undefined;
    /** Every statement sent while `work` runs, each with its values. */
    async function sent(work: () => Promise<unknown>): Promise<string[]> {
      const spy = vi.spyOn(db.client, "execute");
      await work();
      const calls = spy.mock.calls.map((call) => JSON.stringify(call));
      spy.mockRestore();
      return calls;
    }
    // The clock is the gate's own here. A busy database would wait on it, so none is busy.
    async function identify(cookie: string, ms: number, quiet = false, on = db) {
      vi.useFakeTimers({ toFake: ["Date"], now: at(ms) });
      const errors: unknown[] = [];
      try {
        const ask = identifyBySession(on, (error) => errors.push(error));
        return { found: await ask({ kind: "cookie", cookie }, quiet), errors };
      } finally {
        vi.useRealTimers();
      }
    }

    it("S1 starts with a new token in the cookie, whose hash alone is stored", async () => {
      const id = await person("admin", null);
      const [one, other] = [await start(id), await start(id)];
      const [, token = ""] = SET.exec(one ?? "") ?? [];
      const [, second = ""] = SET.exec(other ?? "") ?? [];
      expect(Buffer.from(token, "base64url")).toHaveLength(32);
      expect(second).toMatch(/^[\w-]{43}$/);
      expect(second).not.toBe(token);
      expect(await rowOf(`${NAME}=${token}`)).toStrictEqual({
        ...{ hash: sha(token), person_id: id, started_at: iso(0), seen_at: iso(0) },
      });
      const rows = await db.kysely.selectFrom("sessions").selectAll().execute();
      expect(rows).toHaveLength(2);
      expect(JSON.stringify(rows)).not.toContain(token);
      expect(await readSession(db, `${NAME}=${token}`, at(0))).toStrictEqual({
        person: { id, name: null, email: `p${people}@b.co`, role: "admin" },
        endsAt: iso(DAY),
        canStay: true,
      });
    });

    it("S2 asks the database nothing for a cookie that cannot be a token", async () => {
      const cookie = await signIn(await person());
      const token = cookie.slice(NAME.length + 1);
      const none = [
        ...["", ";", "a=b", token, `=${cookie}`, NAME, `${NAME}=`, `x${cookie}`, `cms=${token}`],
        ...[`${NAME}=${token.slice(1)}`, `${cookie}a`, `${NAME}="${token}"`, `${NAME}= ${token}`],
        ...[`${NAME} =${token}`, `${NAME}==${token.slice(1)}`, `${NAME}=${token.slice(1)}%41`],
        ...[`${NAME}=${token.slice(1)}é`, `${cookie}, ${cookie}`, `${NAME}=${sha(token)}`],
        // Two of the name, whichever is the real one.
        ...[`${cookie}; ${cookie}`, `${NAME}=; ${cookie}`, `${cookie}; ${NAME}=`],
        ...[`${NAME}=+${token.slice(1)}`, `${NAME}=/${token.slice(1)}`],
        ...[`${cookie}; a=b; ${NAME}=x`, `${NAME}=${"A".repeat(43)}; ${cookie}`],
        // Whitespace that is not a space or tab is part of the name a browser reads.
        ...[`\u00a0${cookie}`, `\v${cookie}`, `\f${cookie}`, `\ufeff${cookie}`],
        ...[`${cookie}\u00a0`, `${cookie}\u00a0; a=b`],
        // Another case is another cookie.
        ...[cookie.replace("__Host", "__host"), cookie.replace("session", "Session")],
        ...[`${NAME}=x; `.repeat(5000), "a".repeat(200_000), ";".repeat(200_000)],
      ];
      const calls = await sent(async () => {
        for (const header of [...none, null]) {
          expect(await readSession(db, header, at(1)), header?.slice(0, 200)).toBeUndefined();
          expect(await staySignedIn(db, header, at(1))).toBeUndefined();
        }
        for (const header of none) expect((await identify(header, 1)).found).toBeNull();
      });
      expect(calls).toStrictEqual([]);
      expect(none).toHaveLength(37);
      for (const header of [
        `a=b; ${cookie}`,
        `${cookie};a=b`,
        ` ${cookie}`,
        `a=b; \t ${cookie}`,
        `;;${cookie};`,
        `${cookie}; \u00a0${NAME}=x`,
      ]) {
        expect((await readSession(db, header, at(1)))?.person.role, header).toBe("editor");
      }
    });

    it("S3 is nobody alike when it is unknown, ended, too old, held or removed", async () => {
      const [ended, old, held, removed, good] = await Promise.all(
        Array.from({ length: 5 }, () => person()),
      );
      const cookies = {
        unknown: `${NAME}=${"A".repeat(43)}`,
        ended: await signIn(String(ended)),
        old: await signIn(String(old), -8 * DAY),
        held: await signIn(String(held)),
        removed: await signIn(String(removed)),
      };
      const fine = await signIn(String(good));
      await endSession(db.kysely, cookies.ended);
      await change(String(held), { held: 1 });
      await change(String(removed), { removed_at: iso(0) });
      for (const [why, cookie] of Object.entries(cookies)) {
        const row = await rowOf(cookie);
        expect(await readSession(db, cookie, at(1)), why).toBeUndefined();
        expect(await staySignedIn(db, cookie, at(1)), why).toBeUndefined();
        for (const quiet of [true, false]) {
          expect(await identify(cookie, 6 * MINUTE, quiet), why).toStrictEqual({
            ...{ found: null, errors: [] },
          });
        }
        expect(await rowOf(cookie), why).toStrictEqual(row);
      }
      expect(await alive(fine, 1)).toBe(true);
    });

    it("S4 ends 7 days after it was seen, or 1 for a publisher and an admin, to the millisecond", async () => {
      for (const [role, days] of Object.entries(IDLE) as [Role, number][]) {
        const id = await person(role);
        const cookie = await signIn(id);
        const end = days * DAY;
        expect([await alive(cookie, end - 1), await alive(cookie, end)], role).toStrictEqual([
          ...[true, false],
        ]);
        expect((await readSession(db, cookie, at(end - 1)))?.endsAt).toBe(iso(end));
        const last = { found: { who: { kind: "person", id, role } }, errors: [] };
        expect((await identify(cookie, end, false)).found).toBeNull();
        expect(await seen(cookie)).toBe(iso(0));
        expect(await identify(cookie, end - 1, false)).toStrictEqual(last);
        expect(await seen(cookie)).toBe(iso(end - 1));
        expect([await alive(cookie, 2 * end - 2), await alive(cookie, 2 * end - 1)]).toStrictEqual([
          ...[true, false],
        ]);
      }
    });

    it("S5 ends 30 days after its start, however often it is seen", async () => {
      for (const role of ["viewer", "admin"] as const) {
        const cookie = await signIn(await person(role));
        for (let hours = 12; hours < 30 * 24; hours += 12) {
          expect((await identify(cookie, hours * HOUR)).found, String(hours)).not.toBeNull();
        }
        await setSeen(cookie, 30 * DAY - 1);
        expect([await alive(cookie, 30 * DAY - 1), await alive(cookie, 30 * DAY)]).toStrictEqual([
          ...[true, false],
        ]);
        expect(await staySignedIn(db, cookie, at(30 * DAY))).toBeUndefined();
        expect((await identify(cookie, 30 * DAY)).found).toBeNull();
      }
    });

    it("S6 goes by the role the person has now", async () => {
      const id = await person("editor");
      const cookie = await signIn(id);
      expect(await alive(cookie, 2 * DAY)).toBe(true);
      await change(id, { role: "publisher" });
      expect([await alive(cookie, DAY - 1), await alive(cookie, DAY)]).toStrictEqual([true, false]);
      expect((await identify(cookie, 2 * DAY)).found).toBeNull();
      expect(await staySignedIn(db, cookie, at(2 * DAY))).toBeUndefined();
      const now = await readSession(db, cookie, at(HOUR));
      expect([now?.person.role, now?.endsAt]).toStrictEqual(["publisher", iso(DAY)]);
      expect((await identify(cookie, HOUR, true)).found?.who.role).toBe("publisher");
      await change(id, { role: "viewer" });
      expect((await identify(cookie, 2 * DAY, true)).found?.who.role).toBe("viewer");
    });

    it("S7 a clock that went back by more than 5 minutes ends it, and never moves its mark back", async () => {
      const cookie = await signIn(await person(), HOUR);
      const back = HOUR - 5 * MINUTE;
      expect([await alive(cookie, back), await alive(cookie, back - 1)]).toStrictEqual([
        ...[true, false],
      ]);
      expect((await identify(cookie, back - 1)).found).toBeNull();
      expect((await identify(cookie, back)).found).not.toBeNull();
      const stayed = await staySignedIn(db, cookie, at(back));
      expect(stayed?.endsAt).toBe(iso(HOUR + 7 * DAY));
      expect(await seen(cookie)).toBe(iso(HOUR));
      // One a year ahead lasts no longer for it.
      const far = await signIn(await person(), 365 * DAY);
      expect([await alive(far, 0), await alive(far, 364 * DAY)]).toStrictEqual([false, false]);
    });

    it("S8 marks it seen only when the last mark is more than 5 minutes old, and never when quiet", async () => {
      const cookie = await signIn(await person());
      const look = (ms: number, quiet = false) =>
        sent(async () => expect((await identify(cookie, ms, quiet)).found).not.toBeNull());
      expect(await look(5 * MINUTE)).toHaveLength(1);
      expect(await seen(cookie)).toBe(iso(0));
      expect(await look(5 * MINUTE + 1, true)).toHaveLength(1);
      expect(await look(DAY, true)).toHaveLength(1);
      expect(await seen(cookie)).toBe(iso(0));
      expect(await look(5 * MINUTE + 1)).toHaveLength(2);
      expect(await seen(cookie)).toBe(iso(5 * MINUTE + 1));
      expect(await look(10 * MINUTE + 1)).toHaveLength(1);
      expect((await rowOf(cookie))?.started_at).toBe(iso(0));
    });

    it("S9 leaves the person signed in when the mark cannot be written, and reports it", async () => {
      const id = await person();
      const cookie = await signIn(id);
      const boom = new Error("disk full");
      const real = db.client.execute.bind(db.client);
      vi.spyOn(db.client, "execute").mockImplementation(((statement: { sql: string }) =>
        /^\s*update/i.test(statement.sql)
          ? Promise.reject(boom)
          : real(statement as never)) as never);
      expect(await identify(cookie, HOUR)).toStrictEqual({
        ...{ found: { who: { kind: "person", id, role: "editor" } }, errors: [boom] },
      });
      await expect(staySignedIn(db, cookie, at(HOUR))).rejects.toBe(boom);
      vi.restoreAllMocks();
      expect(await seen(cookie)).toBe(iso(0));
    });

    it("S9b a mark that fails is not tried again by those who waited for it, and the next request tries", async () => {
      const cookies = [
        await signIn(await person()),
        await signIn(await person()),
        await signIn(await person()),
      ];
      const later = await signIn(await person());
      const real = db.client.execute.bind(db.client);
      let release!: () => void;
      const held = new Promise<void>((done) => {
        release = done;
      });
      let fail = true;
      let updates = 0;
      vi.spyOn(db.client, "execute").mockImplementation(((statement: { sql: string }) => {
        if (!/^\s*update/i.test(statement.sql)) return real(statement as never);
        updates += 1;
        return held.then(() => {
          if (fail) throw new Error("locked");
          return real(statement as never);
        });
      }) as never);
      const errors: unknown[] = [];
      vi.useFakeTimers({ toFake: ["Date"], now: at(HOUR) });
      const ask = identifyBySession(db, (error) => errors.push(error));
      const asks = cookies.map((cookie) => ask({ kind: "cookie", cookie }, false));
      await vi.waitFor(() => expect(updates).toBe(1));
      // Asked while the mark is under way: its find runs, and its mark is queued behind the first.
      const asked = ask({ kind: "cookie", cookie: later }, false);
      await new Promise((done) => setTimeout(done, 20));
      release();
      expect((await Promise.all([...asks, asked])).every((found) => found !== null)).toBe(true);
      expect([updates, errors]).toStrictEqual([1, [expect.any(Error)]]);
      // The next request, after the failure, marks.
      fail = false;
      vi.setSystemTime(at(HOUR + 6 * MINUTE));
      expect(await ask({ kind: "cookie", cookie: cookies[0] ?? "" }, false)).not.toBeNull();
      expect([updates, errors]).toStrictEqual([2, [expect.any(Error)]]);
      expect(await seen(cookies[0] ?? "")).toBe(iso(HOUR + 6 * MINUTE));
    });

    it("S9c two people at once are both marked: one request's mark does not stop the other's", async () => {
      const [mine, theirs] = [await signIn(await person()), await signIn(await person())];
      vi.useFakeTimers({ toFake: ["Date"], now: at(HOUR) });
      const ask = identifyBySession(db, () => undefined);
      const found = await Promise.all(
        [mine, theirs].map((cookie) => ask({ kind: "cookie", cookie }, false)),
      );
      expect(found).not.toContain(null);
      expect([await seen(mine), await seen(theirs)]).toStrictEqual([iso(HOUR), iso(HOUR)]);
    });

    // Over file: only. A server holds its lock for 5 s, and that is its own figure, not this one.
    it.skipIf(engine !== "file")(
      "S9d four people, asked while a write holds the lock, are each answered within 2.6 s of the first, and one failure is reported",
      async () => {
        // Due at once: signed in and last seen 10 minutes ago, by the real clock that `ask` reads below.
        // From T0 the sessions would have ended 30 days later, on 2026-12-31.
        const old = Date.now() - T0 - 10 * MINUTE;
        const cookies = [await signIn(await person(), old), await signIn(await person(), old)];
        cookies.push(await signIn(await person(), old), await signIn(await person(), old));
        const lock = await two.client.transaction("write");
        const errors: unknown[] = [];
        const ask = identifyBySession(db, (error) => errors.push(error));
        try {
          await lock.execute("update people set name = name");
          const t0 = performance.now();
          const answered: number[] = [];
          const waits = [0, 500, 1_000, 1_000];
          const asks = cookies.map(async (cookie, n) => {
            await new Promise((done) => setTimeout(done, waits[n] ?? 0));
            const found = await ask({ kind: "cookie", cookie }, false);
            answered.push(performance.now() - t0);
            return found;
          });
          expect((await Promise.all(asks)).every((found) => found !== null)).toBe(true);
          // The lock is held for the 2 s that a file: statement retries a busy write (db/dialect.ts). The
          // rest is slack, for a loaded machine: the figure is 2.6 s, not 2.0 s.
          expect(Math.max(...answered)).toBeLessThan(2_600);
          expect(errors).toHaveLength(1);
        } finally {
          await lock.rollback();
        }
      },
      20_000,
    );

    it("S22 signing out with a token nobody has sends no delete, even while a write is held elsewhere", async () => {
      const mine = await signIn(await person());
      const stranger = `${NAME}=${"B".repeat(43)}`;
      const lock = await two.client.transaction("write");
      try {
        await lock.execute("update people set name = name");
        const calls = await sent(() => endSession(db.kysely, stranger));
        expect(calls.join()).not.toMatch(/delete/i);
        expect(await alive(mine, 1)).toBe(true);
      } finally {
        await lock.rollback();
      }
      // A good token still ends, once the lock is gone.
      await endSession(db.kysely, mine);
      expect(await alive(mine, 1)).toBe(false);
    });

    it("S10 brings nothing back that ends between the look and the mark", async () => {
      const acts: Record<string, (id: string, cookie: string) => Promise<unknown>> = {
        "signed out": (_, cookie) => endSession(two.kysely, cookie),
        "signed out everywhere": (id) => endSessionsOf(two.kysely, id),
        removed: (id) => change(id, { removed_at: iso(0) }),
        held: (id) => change(id, { held: 1 }),
        "given a higher role": (id) => change(id, { role: "admin" }),
      };
      for (const [what, act] of Object.entries(acts)) {
        const id = await person();
        const cookie = await signIn(id);
        const real = db.client.execute.bind(db.client);
        let acted = 0;
        vi.spyOn(db.client, "execute").mockImplementation((async (statement: { sql: string }) => {
          if (/^\s*update/i.test(statement.sql)) {
            acted += 1;
            await act(id, cookie);
          }
          return real(statement as never);
        }) as never);
        // Idle for 2 days: fine for an editor, too long for an admin.
        const { found, errors } = await identify(cookie, 2 * DAY);
        vi.restoreAllMocks();
        // This request had been let in before it happened. The next one is not.
        expect([found?.who.id, errors, acted], what).toStrictEqual([id, [], 1]);
        expect((await rowOf(cookie))?.seen_at, what).toBe(
          what.startsWith("signed out") ? undefined : iso(0),
        );
        expect(await alive(cookie, 2 * DAY), what).toBe(false);
      }
    });

    it("S11 ends for good when it is ended and prolonged at once, on two connections", async () => {
      for (let round = 0; round < 12; round += 1) {
        const id = await person();
        const cookie = await signIn(id);
        const end = () =>
          round % 2 ? endSession(two.kysely, cookie) : endSessionsOf(two.kysely, id);
        await Promise.all([
          staySignedIn(db, cookie, at(HOUR)),
          end(),
          staySignedIn(db, cookie, at(2 * HOUR)),
          staySignedIn(two, cookie, at(3 * HOUR)),
        ]);
        expect(await rowOf(cookie)).toBeUndefined();
        expect(await staySignedIn(db, cookie, at(4 * HOUR))).toBeUndefined();
      }
    });

    it("S12 a new one ends the browser's old one, whoever's it was, and clears the person's dead ones", async () => {
      const [erin, tim] = [await person("editor"), await person("admin")];
      const timHere = await signIn(tim);
      const timDead = await signIn(tim, -DAY);
      const cookies = {
        dead: await signIn(erin, -7 * DAY),
        // Seen today, but 30 days old.
        aged: await signIn(erin, -30 * DAY),
        idle: await signIn(erin, -7 * DAY + 1),
      };
      await setSeen(cookies.aged, 0);
      const elsewhere = await signIn(erin, -DAY);
      expect(await rowOf(cookies.dead)).toBeUndefined();
      const now = await signIn(erin, 0, `a=b; ${timHere}`);
      const left = Object.fromEntries(
        await Promise.all(
          Object.entries({ ...cookies, elsewhere, now, timHere, timDead }).map(
            async ([name, cookie]) => [name, (await rowOf(cookie)) !== undefined] as const,
          ),
        ),
      );
      expect(left).toStrictEqual({
        ...{ dead: false, aged: false, idle: true, elsewhere: true, now: true },
        ...{ timHere: false, timDead: true },
      });
      expect((await readSession(db, now, at(0)))?.person.id).toBe(erin);
      // Two of the name: both end.
      await signIn(tim, 0, `${now}; ${elsewhere}`);
      expect([await rowOf(now), await rowOf(elsewhere)]).toStrictEqual([undefined, undefined]);
    });

    it("S12b starts none when the old one, or a dead one, cannot be ended", async () => {
      const id = await person();
      const old = await signIn(id);
      const dead = await signIn(await person(), -8 * DAY);
      const deadId = String((await rowOf(dead))?.person_id);
      await db.client.execute(
        "CREATE TRIGGER stuck BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'stuck'); END",
      );
      try {
        await expect(start(id, old)).rejects.toThrow("stuck");
        await expect(start(deadId)).rejects.toThrow("stuck");
      } finally {
        await db.client.execute("DROP TRIGGER stuck");
      }
      expect(await db.kysely.selectFrom("sessions").select("hash").execute()).toHaveLength(2);
    });

    it("S13 starts none for a person who is held, removed or unknown, and then changes nothing", async () => {
      const [held, removed, other] = [await person(), await person(), await person()];
      const mine = await signIn(other);
      const theirs = await signIn(held, -8 * DAY);
      await change(held, { held: 1 });
      await change(removed, { removed_at: iso(0) });
      for (const id of [held, removed, "nobody", "", `${other}' or 1=1 --`]) {
        expect(await start(id, mine), id).toBeUndefined();
      }
      expect([await alive(mine, 1), (await rowOf(theirs)) !== undefined]).toStrictEqual([
        ...[true, true],
      ]);
      expect(await db.kysely.selectFrom("sessions").select("hash").execute()).toHaveLength(2);
    });

    it("S14 is made with its person in one transaction, or not at all", async () => {
      const mine = await signIn(await person());
      const make = (email: string, fail: boolean) =>
        db.kysely.transaction().execute(async (tx) => {
          const id = await addPerson(tx, { email, name: null, role: "admin", by: "system:setup" });
          const cookie = await startSession(tx, String(id), mine, at(0));
          if (fail) throw new Error("the passkey was not saved");
          return cookie;
        });
      await expect(make("whole@b.co", true)).rejects.toThrow("the passkey was not saved");
      expect(await alive(mine, 1)).toBe(true);
      const rows = await db.kysely.selectFrom("sessions").select("hash").execute();
      expect(rows).toHaveLength(1);
      const cookie = SET.exec((await make("whole@b.co", false)) ?? "")?.[1];
      expect(await alive(mine, 1)).toBe(false);
      expect((await readSession(db, `${NAME}=${cookie}`, at(1)))?.person.email).toBe("whole@b.co");
    });

    it("S15 started eight times at once from one browser, all are good and the old one is over", async () => {
      const id = await person();
      const old = await signIn(id);
      const started = await Promise.all(
        Array.from({ length: 8 }, (_, n) => start(id, old, 0, n % 2 ? db : two)),
      );
      const cookies = started.map((set) => `${NAME}=${SET.exec(set ?? "")?.[1]}`);
      expect(new Set(cookies).size).toBe(8);
      expect(await Promise.all(cookies.map((cookie) => alive(cookie, 1)))).toStrictEqual(
        Array.from({ length: 8 }, () => true),
      );
      expect(await alive(old, 1)).toBe(false);
    });

    it("S16 ends what the cookie holds, or all of one person's, and no other", async () => {
      const [erin, tim] = [await person(), await person()];
      const [a, b, c, d, t] = [
        ...[await signIn(erin), await signIn(erin), await signIn(erin), await signIn(erin)],
        await signIn(tim),
      ];
      const left = async () =>
        Promise.all([a, b, c, d, t].map(async (cookie) => alive(String(cookie), 1)));
      for (const nothing of [null, "", "a=b", `${NAME}=`, `${NAME}=${"A".repeat(43)}`]) {
        await endSession(db.kysely, nothing);
      }
      await endSessionsOf(db.kysely, "nobody");
      expect(await left()).toStrictEqual([true, true, true, true, true]);
      await endSession(db.kysely, String(a));
      expect(await left()).toStrictEqual([false, true, true, true, true]);
      // Two of the name sign nobody in, and both end.
      await endSession(db.kysely, `${b}; x=y; ${c}; ${NAME}=`);
      expect(await left()).toStrictEqual([false, false, false, true, true]);
      await signIn(erin);
      await endSessionsOf(db.kysely, erin);
      expect(await left()).toStrictEqual([false, false, false, false, true]);
      // A no-break space before the name makes another name, so this ends nothing.
      await endSession(db.kysely, `\u00a0${t}`);
      expect(await left()).toStrictEqual([false, false, false, false, true]);
      expect(await db.kysely.selectFrom("sessions").select("person_id").execute()).toStrictEqual([
        { person_id: tim },
      ]);
      const many = Array.from({ length: 300 }, (_, n) => `${NAME}=${String(n).padStart(43, "0")}`);
      await endSession(db.kysely, [...many, t].join("; "));
      expect(await left()).toStrictEqual([false, false, false, false, false]);
    });

    it("S17 staying moves the end at once, and never past the 30 days", async () => {
      const cookie = await signIn(await person("viewer"));
      const said = async (ms: number, stay = true) => {
        const found = await (stay ? staySignedIn : readSession)(db, cookie, at(ms));
        return [found?.endsAt, found?.canStay];
      };
      expect(await said(1)).toStrictEqual([iso(7 * DAY + 1), true]);
      expect(await said(6 * DAY, false)).toStrictEqual([iso(7 * DAY + 1), true]);
      for (const day of [6, 12, 18]) {
        expect(await said(day * DAY)).toStrictEqual([iso((day + 7) * DAY), true]);
      }
      expect(await said(23 * DAY - 1)).toStrictEqual([iso(30 * DAY - 1), true]);
      expect(await said(23 * DAY)).toStrictEqual([iso(30 * DAY), false]);
      expect(await said(29 * DAY)).toStrictEqual([iso(30 * DAY), false]);
      expect(await said(29 * DAY, false)).toStrictEqual([iso(30 * DAY), false]);
      expect(await said(30 * DAY)).toStrictEqual([undefined, undefined]);
      // One that has ended is not brought back, though its row is still there.
      const idle = await signIn(await person("admin"));
      expect(await staySignedIn(db, idle, at(DAY))).toBeUndefined();
      expect(await seen(idle)).toBe(iso(0));
    });

    it("S18 a token, and a database opened for reading, are nobody, without a question", async () => {
      const cookie = await signIn(await person("admin"));
      const token = cookie.slice(NAME.length + 1);
      const calls = await sent(async () => {
        const ask = identifyBySession(db, () => undefined);
        expect(await ask({ kind: "token", token }, false)).toBeNull();
        expect(await ask({ kind: "token", token: cookie }, false)).toBeNull();
        const copy = { ...db, readOnly: true };
        expect(await identify(cookie, 1, false, copy)).toStrictEqual({ found: null, errors: [] });
      });
      expect(calls).toStrictEqual([]);
      expect((await identify(cookie, 1)).found).not.toBeNull();
    });

    it("S19 no statement has the token in it, nor what an error says", async () => {
      const id = await person();
      const calls: string[] = [];
      let cookie = "";
      const spy = vi.spyOn(db.client, "transaction").mockImplementation(async () => {
        const tx = await two.client.transaction("write");
        const real = tx.execute.bind(tx);
        tx.execute = ((statement: never) => {
          calls.push(JSON.stringify(statement));
          return real(statement);
        }) as never;
        return tx;
      });
      cookie = await signIn(id);
      spy.mockRestore();
      calls.push(
        ...(await sent(async () => {
          await identify(cookie, HOUR);
          await staySignedIn(db, cookie, at(2 * HOUR));
          await endSession(db.kysely, cookie);
        })),
      );
      expect(calls.length).toBeGreaterThan(6);
      expect(calls.join()).toContain(hashOf(cookie));
      expect(calls.join()).not.toContain(cookie.slice(NAME.length + 1));
    });
  });

  describe.skipIf(engine === "sqld" && binary === undefined)("on one that is not ready", () => {
    it("S20 with no tables nobody is signed in and it is reported; what else fails is thrown", async () => {
      const dir = await mkdtemp(join(tmpdir(), "cms-09-"));
      const server = engine === "sqld" ? await startSqld(String(binary), join(dir, "sqld")) : null;
      const db = openDb({ url: server?.url ?? `file:${join(dir, "cms.db")}` });
      try {
        await migrate(db, migrations.slice(0, 2));
        const errors: unknown[] = [];
        const ask = identifyBySession(db, (error) => errors.push(error));
        const token = "A".repeat(43);
        const cookie = `${NAME}=${token}`;
        expect(await ask({ kind: "cookie", cookie }, false)).toBeNull();
        expect(errors.map(String)).toStrictEqual([
          expect.stringMatching(/no such table: sessions/) as string,
        ]);
        expect(String(errors[0])).not.toMatch(new RegExp(`${token}|${sha(token)}`));
        await expect(readSession(db, cookie)).rejects.toThrow(/no such table/);
        // Another table's absence, and a database that is gone, are not "nobody".
        const boom = [new Error("no such table: people_old"), new Error("socket hang up")];
        for (const error of boom) {
          vi.spyOn(db.client, "execute").mockRejectedValueOnce(error);
          await expect(ask({ kind: "cookie", cookie }, false)).rejects.toBe(error);
        }
        expect(errors).toHaveLength(1);
      } finally {
        vi.restoreAllMocks();
        await db.close();
        await server?.stop();
        await rm(dir, { recursive: true, force: true });
      }
    });
  });
});

it("S21 the cookie that clears it has the same name and attributes, and no value", () => {
  expect(NO_SESSION_COOKIE).toBe(
    "__Host-cms-session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax",
  );
});
