// Tests of docs/tasks/11-mail.md through createCms, as a site makes it. The mail is captured: none
// leaves this file.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  addPerson,
  directoryStore,
  keyedHash,
  loadSchema,
  MailFailed,
  migrate,
  migrations,
  openDb,
  type Db,
  type MailMessage,
  type Role,
} from "@reddoorla/cms-core";
import {
  capturedMail,
  findSqld,
  readMail,
  startSqld,
  TestBrowser,
} from "@reddoorla/cms-core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCms, type Cms, type CmsOptions } from "./create-cms.ts";

const binary = findSqld();
const EDITOR = "https://demo.example.app";
const API = "/cms/api/v1";
const SECRET = "planted0secret0planted0secret0planted0";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const T0 = Date.parse("2026-12-01T00:00:00.000Z");
const iso = (ms: number) => new Date(T0 + ms).toISOString();
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const token = () => randomBytes(32).toString("base64url");
const SET =
  /^__Host-cms-session=([\w-]{43}); Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/;

const error = (code: string, message: string, field?: string) => ({
  error: { code, message, ...(field === undefined ? {} : { field }) },
});
const NOTHING = error("not_found", "There is nothing at this address.");
const FAILED = error("server_error", "Something went wrong. Try again.");
const BAD_EMAIL = error("bad_email", "Give an email address, such as erin@example.com.", "email");
const BAD_CODE = error("bad_code", "A code has 8 letters and digits.", "code");
const NO_CODE = error(
  "code_refused",
  "This code can't sign you in. Check it, or ask for a new one.",
);
const USED = error(
  "link_used",
  "This link has been used, or is not one of ours. Ask for a new one.",
);
const EXPIRED = error("link_expired", "This link has expired. Ask for a new one.");
const MANY_MAILS = error(
  "too_many",
  "Too many mails were asked for. Use the last one you got, or wait ten minutes and try again.",
);
const MANY_MAILS_DAY = error(
  "too_many",
  "Too many mails were asked for this address today. Use a passkey, or ask an admin for a sign-in link.",
);
const MANY_CODES = error(
  "too_many",
  "Too many wrong codes for this address. Use the link in the mail, or try a code again tomorrow.",
);
const TOO_MANY = error(
  "too_many",
  "Too many tries from your network. Wait ten minutes, then try again.",
);
const READ_ONLY = error("read_only", "Nobody can sign in here: this is a copy to read.");
const NO_TOKEN = error("not_allowed", "A token can't do this.");
const NEEDS_PASSKEY = error("needs_passkey", "This link needs a passkey.");
const OVER = error("link_over", "Ask the person who invited you for a new link.");
const INVITE_USED = error("link_used", "This invite has been used. Sign in.");
const LINK_USED = error("link_used", "This link has been used. Sign in.");

interface Said {
  status: number;
  body: unknown;
  set: string[];
  retry: string | null;
}
type Options = Parameters<TestBrowser["create"]>[0];

describe.each(["file", "sqld"] as const)("mail, over %s", (engine) => {
  describe.skipIf(engine === "sqld" && binary === undefined)("on a database", () => {
    let dir: string;
    let stop: (() => Promise<void>) | undefined;
    let db: Db;
    let two: Db;
    let cms: Cms;
    let options: CmsOptions;
    let mail: ReturnType<typeof capturedMail>;
    let errors: unknown[];
    let waits: Promise<unknown>[];
    const browser = new TestBrowser(EDITOR);

    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), "cms-11-"));
      let url = `file:${join(dir, "cms.db")}`;
      if (engine === "sqld") ({ url, stop } = await startSqld(String(binary), join(dir, "sqld")));
      db = openDb({ url });
      two = openDb({ url });
      await migrate(db, migrations);
      [errors, waits, mail] = [[], [], capturedMail()];
      options = {
        db,
        schema: loadSchema({ customTypes: [], slices: [] }),
        originals: directoryStore(join(dir, "originals")),
        imageKey: "test-image-key-0123456789abcdefghij",
        publicOrigin: "https://www.example.com",
        editorOrigin: EDITOR,
        mail,
        secret: SECRET,
        onError: (thrown) => errors.push(thrown),
      };
      cms = createCms(options);
      clock(0);
    });
    afterEach(async () => {
      await settle();
      vi.useRealTimers();
      vi.restoreAllMocks();
      await db.close();
      await two.close();
      await stop?.();
      stop = undefined;
      await rm(dir, { recursive: true, force: true });
    });

    const clock = (ms: number) => vi.useFakeTimers({ toFake: ["Date"], now: T0 + ms });
    const other = () => createCms({ ...options, db: two });
    /** Waits for what goes on after the answers, as the platform does. */
    const settle = async () => {
      while (waits.length > 0) await Promise.all(waits.splice(0));
    };

    function send(
      line: string,
      body?: unknown,
      cookie?: string,
      { on = cms, platform, ...headers }: { on?: Cms; [name: string]: unknown } = {},
    ): Promise<Response> {
      const [method = "", path = ""] = line.split(" ");
      const request = new Request(`${EDITOR}${API}${path}`, {
        method,
        headers: {
          ...(method === "GET" ? {} : { Origin: EDITOR, "Content-Type": "application/json" }),
          ...(cookie === undefined ? {} : { Cookie: cookie }),
          ...(headers as Record<string, string>),
        },
        ...(body === undefined
          ? {}
          : { body: typeof body === "string" ? body : JSON.stringify(body) }),
      });
      const context = { waitUntil: (work: Promise<unknown>) => void waits.push(work) };
      return Promise.resolve(
        on.handle({
          event: { url: new URL(request.url), request, platform: platform ?? { context } },
          resolve: () => Promise.reject(new Error("resolve ran")),
        } as unknown as Parameters<Cms["handle"]>[0]),
      );
    }
    async function ask(...of: Parameters<typeof send>): Promise<Said> {
      const answer = await send(...of);
      return {
        status: answer.status,
        body: await answer.json(),
        set: answer.headers.getSetCookie(),
        retry: answer.headers.get("retry-after"),
      };
    }
    const said = (status: number, body: unknown, retry: string | null = null): Said => ({
      ...{ status, body, set: [], retry },
    });
    const from = (address: string) => ({ "x-nf-client-connection-ip": address });
    const cookieIn = ({ status, body, set }: Said): string => {
      expect([status, body], JSON.stringify(body)).toStrictEqual([200, {}]);
      expect(set).toHaveLength(1);
      expect(set[0]).toMatch(SET);
      return String(set[0]).split(";")[0] ?? "";
    };
    const meOf = async (cookie: string) => {
      const { status, body } = await ask("GET /me", undefined, cookie);
      return status === 200 ? (body as { person: { id: string; email: string } }).person : status;
    };

    const TABLES =
      "people sessions passkeys challenges invites setup_codes audit limits emailed_links".split(
        " ",
      );
    async function all(...but: string[]): Promise<Record<string, Record<string, unknown>[]>> {
      const rows = await Promise.all(
        TABLES.filter((name) => !but.includes(name)).map(
          async (name) =>
            [
              name,
              (await two.client.execute(`select * from ${name}`)).rows.map((r) => ({ ...r })),
            ] as const,
        ),
      );
      return Object.fromEntries(rows);
    }
    const links = async () => (await all()).emailed_links ?? [];
    const limits = async () => (await all()).limits ?? [];

    const person = async (email: string, role: Role = "editor") =>
      String(await addPerson(db.kysely, { email, name: null, role, by: "system:test" }));
    const hold = (id: string) =>
      two.kysely.updateTable("people").set({ held: 1 }).where("id", "=", id).execute();
    const remove = (id: string) =>
      two.kysely
        .updateTable("people")
        .set({ removed_at: iso(0) })
        .where("id", "=", id)
        .execute();
    /** Forgets what was counted: a test of something else asks for many mails. */
    const uncount = () => two.kysely.deleteFrom("limits").execute();

    /** Asks for a mail, and reads it as the person does. */
    async function mailed(email: string, to?: string) {
      const before = mail.sent.length;
      expect(await ask("POST /auth/email", { email, to })).toStrictEqual(said(200, {}));
      await settle();
      expect(mail.sent).toHaveLength(before + 1);
      return readMail(mail.sent[before] as MailMessage);
    }
    const finish = (given: string, cookie?: string, more = {}) =>
      ask("POST /auth/link/finish", { token: given }, cookie, more);
    const typed = (email: string, code: string, cookie?: string, more = {}) =>
      ask("POST /auth/code", { email, code }, cookie, more);
    /** A code that is not `code`, a new one for each `n` up to 1,000. */
    const wrong = (n = 0) => `ZZZZZ${String(n).padStart(3, "0")}`;

    async function invite({
      emailed = 1,
      role = "editor",
      user = null,
      ms = 7 * DAY,
      email = "new@b.co",
    }: {
      emailed?: 0 | 1;
      role?: Role | null;
      user?: string | null;
      ms?: number;
      email?: string;
    } = {}) {
      const [id, given] = [randomUUID(), token()];
      await db.kysely
        .insertInto("invites")
        .values({
          ...{ id, hash: sha(given), email, emailed, role, user_id: user, used_at: null },
          ...{ expires_at: new Date(Date.now() + ms).toISOString(), created_by: "system:test" },
        })
        .execute();
      return { id, token: given };
    }
    /** Runs `change` on another connection right before the site's next transaction opens. */
    function beforeCommit(change: () => Promise<unknown>) {
      const { client } = db;
      const open = client.transaction.bind(client);
      vi.spyOn(client, "transaction").mockImplementationOnce((async (mode: "write") => {
        await change();
        return open(mode);
      }) as typeof client.transaction);
    }

    // ---- asking

    it("A1 one mail is one row, with nothing in it that signs in", async () => {
      const id = await person("erin@b.co");
      const before = await all("limits", "emailed_links");
      clock(MINUTE);
      const { address, token: given, to, code } = await mailed(" Erin@B.co ", "/cms/pages/a");
      const [one] = mail.sent;
      const link = `${EDITOR}/cms/sign-in#token=${given}&to=%2Fcms%2Fpages%2Fa`;
      expect(address.href).toBe(link);
      expect(to).toBe("/cms/pages/a");
      expect(given).toMatch(/^[\w-]{43}$/);
      const [row, ...more] = await links();
      expect(more).toStrictEqual([]);
      const plain = code.replace("-", "");
      expect(row).toStrictEqual({
        ...{ id: row?.id, hash: sha(given), person_id: id, ends_at: iso(11 * MINUTE) },
        code_hash: keyedHash(SECRET, "emailed code")(`${String(row?.id)} ${plain}`),
        ...{ tries: 0, used_at: null },
      });
      expect(one).toStrictEqual({
        ...{ to: "erin@b.co", subject: "Sign in to www.example.com", key: row?.id },
        text: expect.stringContaining(`\n\n${link}\n\n`) as string,
      });
      expect(await all("limits", "emailed_links")).toStrictEqual(before);
      const address_ = keyedHash(SECRET, "address in a limit")("erin@b.co");
      expect(await limits()).toStrictEqual([
        { key: `mail-address:${sha(address_)}`, count: 1, window_ends_at: iso(11 * MINUTE) },
        { key: `mail-address-day:${sha(address_)}`, count: 1, window_ends_at: iso(MINUTE + DAY) },
      ]);
    });

    it("A2 with an account, without, held and removed: one answer, and one mail in all", async () => {
      await person("erin@b.co");
      await hold(await person("held@b.co"));
      await remove(await person("gone@b.co"));
      const answers = [];
      for (const email of ["erin@b.co", "nobody@b.co", "held@b.co", "gone@b.co"]) {
        const answer = await send("POST /auth/email", { email }, undefined, from("203.0.113.9"));
        const headers = [...answer.headers].map(([name, value]) => [
          name,
          value.replace(/'nonce-[^']+'/g, "'nonce'"),
        ]);
        answers.push([answer.status, headers, await answer.text()]);
      }
      await settle();
      expect(answers[0]?.[0]).toBe(200);
      expect(answers[0]?.[2]).toBe("{}");
      for (const answer of answers) expect(answer).toStrictEqual(answers[0]);
      expect(mail.sent.map(({ to }) => to)).toStrictEqual(["erin@b.co"]);
      expect(await links()).toHaveLength(1);
      // Removed and added again: the mail is the new person's.
      const again = await person("gone@b.co");
      await mailed("gone@b.co");
      expect(await links()).toContainEqual(expect.objectContaining({ person_id: again }));
      expect(errors).toStrictEqual([]);
    });

    it("A3 before the answer only the limits are asked, and after it both kinds ask the same", async () => {
      await person("erin@b.co");
      const statements: string[] = [];
      const { client } = db;
      const execute = client.execute.bind(client);
      vi.spyOn(client, "execute").mockImplementation((async (what: { sql: string }) => {
        statements.push(what.sql);
        return execute(what as never);
      }) as typeof client.execute);
      const seen: string[][] = [];
      for (const email of ["erin@b.co", "nobody@b.co"]) {
        await ask("POST /auth/email", { email }, undefined, from("203.0.113.9"));
        const atAnswer = statements.splice(0);
        expect(waits).toHaveLength(1);
        expect(mail.sent).toHaveLength(email === "erin@b.co" ? 0 : 1);
        await settle();
        seen.push(atAnswer, statements.splice(0));
      }
      const [before, after, before2, after2] = seen as [string[], string[], string[], string[]];
      expect(before).toHaveLength(3);
      for (const statement of before) expect(statement).toMatch(/^\s*INSERT INTO limits /);
      expect(after).toHaveLength(3);
      expect([before2, after2]).toStrictEqual([before, after]);
    });

    it("A4 where the platform has no waitUntil, the work runs on", async () => {
      await person("erin@b.co");
      const platforms = [{}, { context: {} }, { context: { waitUntil: 1 } }, { env: {} }];
      for (const platform of platforms) {
        const got = await ask("POST /auth/email", { email: "erin@b.co" }, undefined, { platform });
        expect(got).toStrictEqual(said(200, {}));
      }
      expect(waits).toHaveLength(0);
      await vi.waitFor(() => expect(mail.sent).toHaveLength(platforms.length), 5_000);
    });

    it("A8 a waitUntil that throws at once is reported, and the answer is still 200", async () => {
      await person("erin@b.co");
      const context = {
        waitUntil: () => {
          throw new Error("The platform refused the work.");
        },
      };
      const got = await ask("POST /auth/email", { email: "erin@b.co" }, undefined, { platform: { context } }); // prettier-ignore
      expect(got).toStrictEqual(said(200, {}));
      expect(errors).toStrictEqual([new Error("The platform refused the work.")]);
      // The work runs on where the platform lets it.
      await vi.waitFor(() => expect(mail.sent).toHaveLength(1), 5_000);
    });

    it("A5 a page that is not the editor's own is dropped without an error", async () => {
      await person("erin@b.co");
      const away = ["https://evil.co/", "//evil.co", "/cms/../x", "", 1, null, { a: 1 }];
      for (const to of [...away, "/cms/call-this-number", "/cms/sign-in", "/cms/setup"]) {
        await uncount();
        const { address } = await mailed("erin@b.co", to as string);
        expect(address.hash).toMatch(/^#token=[\w-]{43}$/);
      }
    });

    it("A6 what is no address is a 400 that counts nothing", async () => {
      for (const email of [
        "",
        "erin",
        "erin@b",
        "é@b.co",
        "a@b.co\nBcc: c@d.co",
        null,
        1,
        ["erin@b.co"],
        undefined,
      ]) {
        expect(await ask("POST /auth/email", { email }), String(email)).toStrictEqual(
          said(400, BAD_EMAIL),
        );
      }
      for (const [body, status] of [
        ["", 400],
        ["[]", 400],
        ["{", 400],
        [`{"email":"${"a".repeat(100_000)}"}`, 413],
      ] as const) {
        expect((await ask("POST /auth/email", body)).status).toBe(status);
      }
      expect(waits).toHaveLength(0);
      expect(await limits()).toStrictEqual([]);
    });

    it("A7 nothing that was typed, and no header, is in the mail but the page", async () => {
      await person("erin@b.co");
      const body = {
        email: "ERIN@b.co",
        to: "/cms/pages/planted",
        subject: "planted",
        from: "planted",
      };
      const hosts = { Host: "evil.co", "X-Forwarded-Host": "evil.co", Referer: "https://evil.co/" };
      await ask("POST /auth/email", body, undefined, hosts);
      await settle();
      const [one] = mail.sent as [MailMessage];
      expect(Object.keys(one).sort()).toStrictEqual(["key", "subject", "text", "to"]);
      expect(JSON.stringify(one)).not.toMatch(/evil|ERIN/);
      expect(one.text.split("planted")).toHaveLength(2);
      expect(one.text).not.toContain("erin");
    });

    // ---- the limits

    it("M1 five mails to one address in ten minutes, the same with and without an account", async () => {
      await person("erin@b.co");
      const sent = [await mailed("erin@b.co")];
      for (const email of ["erin@b.co", "nobody@b.co"]) {
        const n = email === "erin@b.co" ? 4 : 5;
        for (let i = 0; i < n; i += 1) {
          expect((await ask("POST /auth/email", { email })).status).toBe(200);
        }
        const over = said(429, MANY_MAILS, "600");
        expect(await ask("POST /auth/email", { email })).toStrictEqual(over);
        // In another spelling, and from anywhere.
        const loud = { email: ` ${email.toUpperCase()}` };
        const got = await ask("POST /auth/email", loud, undefined, from("203.0.113.77"));
        expect(got).toStrictEqual(over);
      }
      await settle();
      expect(mail.sent).toHaveLength(5);
      expect(await links()).toHaveLength(5);
      // What was sent works on, and somebody else's address is not touched.
      await person("sam@b.co");
      await mailed("sam@b.co");
      cookieIn(await finish(String(sent[0]?.token)));
      clock(10 * MINUTE);
      await mailed("erin@b.co");
    });

    it("M2 twenty from one network, whatever the addresses; another is untouched", async () => {
      for (let n = 0; n < 20; n += 1) {
        const here = from(n % 2 === 0 ? "2001:db8:1:2::1" : `2001:DB8:1:2::${n}`);
        const got = await ask("POST /auth/email", { email: `a${n}@b.co` }, undefined, here);
        expect(got.status).toBe(200);
      }
      await person("erin@b.co");
      const before = await limits();
      const got = await ask("POST /auth/email", { email: "erin@b.co" }, undefined, from("2001:db8:1:2::ffff")); // prettier-ignore
      expect(got).toStrictEqual(said(429, MANY_MAILS, "600"));
      // Refused for the network, so the address has lost nothing.
      expect(await limits()).toStrictEqual(before);
      expect(before).toHaveLength(41);
      const there = await ask("POST /auth/email", { email: "erin@b.co" }, undefined, from("2001:db8:1:3::1")); // prettier-ignore
      expect(there.status).toBe(200);
    });

    it("M3 twelve asks at once on two servers send five", async () => {
      await person("erin@b.co");
      const sites = [cms, other()];
      const got = await Promise.all(
        Array.from({ length: 12 }, (_, n) =>
          ask("POST /auth/email", { email: "erin@b.co" }, undefined, { on: sites[n % 2] as Cms }),
        ),
      );
      expect(got.filter(({ status }) => status === 200)).toHaveLength(5);
      expect(got.filter(({ status }) => status === 429)).toHaveLength(7);
      await settle();
      expect(mail.sent).toHaveLength(5);
    });

    it("M4 an ask takes away what is over: rows a day past their end, and counts", async () => {
      const id = await person("erin@b.co");
      const row = (ms: number) => ({
        ...{ id: randomUUID(), hash: sha(token()), code_hash: sha("a"), person_id: id },
        ...{ ends_at: iso(ms), used_at: null },
      });
      const now = 3 * DAY;
      const [gone, kept] = [row(now - DAY), row(now - DAY + 1)];
      await db.kysely.insertInto("emailed_links").values([gone, kept]).execute();
      const counts = [
        { key: "over", count: 9, window_ends_at: iso(now) },
        { key: "live", count: 9, window_ends_at: iso(now + 1) },
      ];
      await db.kysely.insertInto("limits").values(counts).execute();
      clock(now);
      // By an ask for nobody, too.
      await ask("POST /auth/email", { email: "nobody@b.co" });
      await settle();
      expect((await links()).map((one) => one.id)).toStrictEqual([kept.id]);
      expect((await limits()).map(({ key }) => String(key).split(":")[0]).sort()).toStrictEqual([
        "live",
        "mail-address",
        "mail-address-day",
      ]);
    });

    it("M5 what a stranger leaves behind: twenty asks, then 300 codes", async () => {
      const here = from("203.0.113.9");
      for (let n = 0; n < 25; n += 1) await ask("POST /auth/email", { email: `a${n}@b.co` }, undefined, here); // prettier-ignore
      await settle();
      const empty = Object.fromEntries(TABLES.map((name) => [name, 0]));
      const count = async () =>
        Object.fromEntries(Object.entries(await all()).map(([name, rows]) => [name, rows.length]));
      // One for the network and one for each address, and one a day for each address too.
      expect(await count()).toStrictEqual({ ...empty, limits: 41 });
      for (let n = 0; n < 10; n += 1) await typed(`b${n}@b.co`, wrong(n), undefined, here);
      expect(await count()).toStrictEqual({ ...empty, limits: 52 });
      await db.kysely.updateTable("limits").set({ count: 300 }).where("key", "like", "sign-in:%").execute(); // prettier-ignore
      const before = await all();
      for (const [path, body] of [
        ["code", { email: "c@b.co", code: wrong() }],
        ["link", { token: token() }],
        ["link/finish", { token: token() }],
        ["invite/continue", { token: token() }],
      ] as const) {
        expect(await ask(`POST /auth/${path}`, body, undefined, here)).toStrictEqual(
          said(429, TOO_MANY, "600"),
        );
      }
      expect(await all()).toStrictEqual(before);
      clock(DAY);
      await ask("POST /auth/email", { email: "a@b.co" });
      await settle();
      expect(await count()).toStrictEqual({ ...empty, limits: 2 });
    }, 20_000);

    it("M6 thirty mails a day to one address, taken over hours: the 31st is refused, with or without an account", async () => {
      await person("erin@b.co");
      await person("sam@b.co");
      for (let n = 0; n < 30; n += 1) {
        clock(n * 20 * MINUTE);
        for (const email of ["erin@b.co", "nobody@b.co"]) {
          expect(await ask("POST /auth/email", { email })).toStrictEqual(said(200, {}));
        }
      }
      await settle();
      expect(mail.sent).toHaveLength(30);
      clock(600 * MINUTE);
      for (const email of ["erin@b.co", "nobody@b.co"]) {
        expect(await ask("POST /auth/email", { email })).toStrictEqual(
          said(429, MANY_MAILS_DAY, String(DAY / 1000)),
        );
      }
      // A mail that the ten-minute limit refuses does not count against the day: five pass, the sixth is that.
      await person("fast@b.co");
      for (let n = 0; n < 5; n += 1) await mailed("fast@b.co");
      expect(await ask("POST /auth/email", { email: "fast@b.co" })).toStrictEqual(
        said(429, MANY_MAILS, "600"),
      );
      const fast = sha(keyedHash(SECRET, "address in a limit")("fast@b.co"));
      const counted = (await limits()).filter(({ key }) => key === `mail-address-day:${fast}`);
      expect(counted).toMatchObject([{ count: 5 }]);
      // Another address is untouched.
      await mailed("sam@b.co");
      // The day ends, and the address is taken again.
      clock(DAY);
      await mailed("erin@b.co");
      expect(await ask("POST /auth/email", { email: "nobody@b.co" })).toStrictEqual(said(200, {}));
      await settle();
    }, 20_000);

    it("M8 what an ask and a try look for is found by an index", async () => {
      for (const [statement, index] of [
        ["delete from limits where window_ends_at <= ''", "limits_by_end"],
        ["delete from emailed_links where ends_at <= ''", "emailed_links_by_end"],
        ["update emailed_links set tries = 1 where person_id = ''", "emailed_links_by_person"],
      ] as const) {
        const { rows } = await db.client.execute(`explain query plan ${statement}`);
        expect(JSON.stringify(rows)).toContain(index);
      }
    });

    // ---- the link

    it("L1 a link says whom it signs in and spends nothing; its button signs them in, once", async () => {
      const id = await person("erin@b.co", "publisher");
      const { token: given, code } = await mailed("erin@b.co");
      const before = await all("limits");
      for (let n = 0; n < 3; n += 1) {
        const got = await ask("POST /auth/link", { token: given });
        expect(got).toStrictEqual(said(200, { state: "usable", email: "erin@b.co" }));
      }
      expect(await all("limits")).toStrictEqual(before);
      clock(MINUTE);
      const cookie = cookieIn(await finish(given));
      expect(await meOf(cookie)).toMatchObject({ id, email: "erin@b.co", role: "publisher" });
      const { audit, sessions, emailed_links: rows } = await all();
      expect(rows).toMatchObject([{ used_at: iso(MINUTE), tries: 0 }]);
      expect(sessions).toMatchObject([{ person_id: id, started_at: iso(MINUTE) }]);
      expect(audit).toStrictEqual([
        {
          ...{ id: audit?.[0]?.id, at: iso(MINUTE), actor: id, action: "signed_in" },
          ...{ object: rows?.[0]?.id, detail: '{"how":"link"}', result: "ok" },
        },
      ]);
      // Used: the link, its page and its code.
      for (const path of ["link", "link/finish"]) {
        expect(await ask(`POST /auth/${path}`, { token: given })).toStrictEqual(said(410, USED));
      }
      expect(await typed("erin@b.co", code)).toStrictEqual(said(401, NO_CODE));
    });

    it("L2 it ends after ten minutes, and for a day it still says whose it was", async () => {
      await person("erin@b.co");
      const { token: given, code } = await mailed("erin@b.co");
      const state = async () => (await ask("POST /auth/link", { token: given })).body;
      clock(10 * MINUTE - 1);
      expect(await state()).toStrictEqual({ state: "usable", email: "erin@b.co" });
      clock(10 * MINUTE);
      const before = await all("limits");
      expect(await state()).toStrictEqual({ state: "expired", email: "erin@b.co" });
      expect(await finish(given)).toStrictEqual(said(410, EXPIRED));
      expect(await typed("erin@b.co", code)).toStrictEqual(said(401, NO_CODE));
      expect(await all("limits")).toStrictEqual(before);
      clock(DAY + 10 * MINUTE);
      await mailed("erin@b.co");
      expect(await state()).toStrictEqual(USED);
      // The last moment works, for both.
      for (const how of ["link", "code"]) {
        const at = (how === "link" ? 3 : 4) * DAY;
        clock(at);
        const next = await mailed("erin@b.co");
        clock(at + 10 * MINUTE - 1);
        cookieIn(await (how === "link" ? finish(next.token) : typed("erin@b.co", next.code)));
      }
    });

    it("L3 used, unknown, held and removed have one answer at both steps", async () => {
      const [erin, sam] = [await person("erin@b.co"), await person("sam@b.co")];
      const [held, removed] = [await mailed("erin@b.co"), await mailed("sam@b.co")];
      await hold(erin);
      await remove(sam);
      const kim = await person("kim@b.co");
      const used = await mailed("kim@b.co");
      cookieIn(await finish(used.token));
      const [row] = (await links()).filter(({ person_id }) => person_id === kim);
      const tokens = [
        ...[held.token, removed.token, used.token, token(), String(row?.hash), String(row?.id)],
        ...["", "a", `${used.token}a`, "x".repeat(50_000), null, undefined, 1, [used.token], {}],
      ];
      // An invite's token is no sign-in link, and the other way round.
      tokens.push((await invite()).token);
      const before = await all("limits");
      for (const given of tokens) {
        for (const path of ["link", "link/finish"]) {
          const got = await ask(`POST /auth/${path}`, { token: given });
          expect(got, `${path} ${String(given).slice(0, 50)}`).toStrictEqual(said(410, USED));
        }
      }
      expect(await ask("POST /auth/invite", { token: used.token })).toStrictEqual(said(410, OVER));
      expect(await all("limits")).toStrictEqual(before);
    });

    it("L4 one link in eight browsers on two servers: one is signed in", async () => {
      await person("erin@b.co");
      const { token: given } = await mailed("erin@b.co");
      const sites = [cms, other()];
      const got = await Promise.all(
        Array.from({ length: 8 }, (_, n) => finish(given, undefined, { on: sites[n % 2] })),
      );
      expect(got.map(({ status }) => status).sort()).toStrictEqual([200, ...Array(7).fill(410)]);
      for (const one of got) if (one.status === 410) expect(one).toStrictEqual(said(410, USED));
      const { sessions, audit } = await all();
      expect([sessions?.length, audit?.length]).toStrictEqual([1, 1]);
      expect(errors).toStrictEqual([]);
    });

    it("L5 a link and its code at once, five times over: one of the two", async () => {
      await person("erin@b.co");
      for (let round = 1; round <= 5; round += 1) {
        const { token: given, code } = await mailed("erin@b.co");
        const got = await Promise.all([
          finish(given, undefined, round % 2 === 0 ? { on: other() } : {}),
          typed("erin@b.co", code),
        ]);
        expect(got.filter(({ status }) => status === 200)).toHaveLength(1);
        expect(got.filter(({ status }) => status === 401 || status === 410)).toHaveLength(1);
        expect((await all()).sessions).toHaveLength(round);
        expect((await all()).audit).toHaveLength(round);
      }
    }, 20_000);

    it("L6 it goes to the link's person, whoever is signed in there; that session ends", async () => {
      await person("erin@b.co");
      const admin = await person("admin@b.co", "admin");
      const cookie = cookieIn(await finish((await mailed("admin@b.co")).token));
      expect(await meOf(cookie)).toMatchObject({ id: admin });
      const next = await mailed("erin@b.co");
      const erin = cookieIn(await finish(next.token, cookie));
      expect(await meOf(erin)).toMatchObject({ email: "erin@b.co" });
      expect(await meOf(cookie)).toBe(401);
      const again = cookieIn(await typed("admin@b.co", (await mailed("admin@b.co")).code, erin));
      expect(await meOf(again)).toMatchObject({ id: admin });
      expect(await meOf(erin)).toBe(401);
    });

    it("L7 the moment after the look: held, removed, used or ended, and nothing is written", async () => {
      const id = await person("erin@b.co");
      const free = () => two.kysely.updateTable("people").set({ held: 0, removed_at: null }).execute(); // prettier-ignore
      const set = (what: object) => () =>
        two.kysely.updateTable("emailed_links").set(what).execute();
      const changes: [string, () => Promise<unknown>][] = [
        ["held", () => hold(id)],
        ["removed", () => remove(id)],
        ["used", set({ used_at: iso(0) })],
        ["ended", set({ ends_at: iso(0) })],
        ["deleted", () => two.kysely.deleteFrom("emailed_links").execute()],
      ];
      for (const [name, change] of changes) {
        for (const how of ["link", "code"]) {
          await uncount();
          await two.kysely.deleteFrom("emailed_links").execute();
          const { token: given, code } = await mailed("erin@b.co");
          beforeCommit(change);
          const got = await (how === "link" ? finish(given) : typed("erin@b.co", code));
          expect(got, `${name} ${how}`).toStrictEqual(
            how === "link" ? said(410, USED) : said(401, NO_CODE),
          );
          const { sessions, audit, emailed_links: rows } = await all();
          expect([sessions, audit]).toStrictEqual([[], []]);
          if (name === "held" || name === "removed")
            expect(rows).toMatchObject([{ used_at: null }]);
          await free();
        }
      }
    }, 20_000);

    it("L8 people are signed in as they are now, and a mail counts as a recent sign-in", async () => {
      const id = await person("erin@b.co", "admin");
      const { token: given } = await mailed("erin@b.co");
      await two.kysely.updateTable("people").set({ role: "viewer" }).execute();
      const cookie = cookieIn(await finish(given));
      expect(await meOf(cookie)).toMatchObject({ id, role: "viewer" });
      const { body, status } = await ask("POST /me/passkeys", {}, cookie);
      expect(status).toBe(200);
      const { answer } = browser.create((body as { options: Options }).options);
      expect((await ask("POST /me/passkeys/new/finish", { answer }, cookie)).status).toBe(201);
      clock(15 * MINUTE);
      expect((await ask("POST /me/passkeys", {}, cookie)).status).toBe(403);
    });

    it("L9 a sign-in ends the person's other mails: by mail, a handed link, a removal; a refused one ends none", async () => {
      const id = await person("erin@b.co");
      await person("sam@b.co");
      const sam = await mailed("sam@b.co");
      // By mail: the first link signs in, the second and the code of the third are refused.
      await uncount();
      const [one, two_, three] = [await mailed("erin@b.co"), await mailed("erin@b.co"), await mailed("erin@b.co")]; // prettier-ignore
      const { token: handedOver } = await invite({ role: null, user: id });
      cookieIn(await finish(one.token));
      // A link that an admin handed over stays: it is for saving a passkey.
      expect((await ask("POST /auth/invite", { token: handedOver })).status).toBe(200);
      expect(await finish(two_.token)).toStrictEqual(said(410, USED));
      expect(await typed("erin@b.co", three.code)).toStrictEqual(said(401, NO_CODE));
      // A handed link, which signs in with a passkey: the mails are ended too.
      await uncount();
      const [four, five] = [await mailed("erin@b.co"), await mailed("erin@b.co")];
      const { token: handed } = await invite({ role: null, user: id });
      const { body } = await ask("POST /auth/invite/passkey", { token: handed });
      const { answer } = browser.create((body as { options: Options }).options);
      const cookie = cookieIn(await ask("POST /auth/invite/finish", { token: handed, answer }));
      expect(await finish(four.token)).toStrictEqual(said(410, USED));
      expect(await typed("erin@b.co", five.code)).toStrictEqual(said(401, NO_CODE));
      // A removal of a passkey: the same.
      await uncount();
      const [six, seven] = [await mailed("erin@b.co"), await mailed("erin@b.co")];
      const [passkey] = (await all()).passkeys ?? [];
      expect(await ask(`DELETE /me/passkeys/${passkey?.id}`, undefined, cookie)).toStrictEqual(
        said(200, {}),
      );
      expect(await finish(six.token)).toStrictEqual(said(410, USED));
      expect(await typed("erin@b.co", seven.code)).toStrictEqual(said(401, NO_CODE));
      // A refused sign-in, held at its commit: it ends none, and the mails still work.
      await uncount();
      const [eight, nine] = [await mailed("erin@b.co"), await mailed("erin@b.co")];
      beforeCommit(() => hold(id));
      expect(await typed("erin@b.co", nine.code)).toStrictEqual(said(401, NO_CODE));
      await two.kysely.updateTable("people").set({ held: 0 }).where("id", "=", id).execute();
      cookieIn(await finish(eight.token));
      // Another person's mail is not touched.
      cookieIn(await finish(sam.token));
    }, 20_000);

    // ---- the code

    it("C1 the code signs in, however it is typed, and uses the link up", async () => {
      const id = await person("erin@b.co");
      const forms = [
        (code: string) => code,
        (code: string) => code.replace("-", ""),
        (code: string) => ` ${code.toLowerCase().replace("-", " ")}\n`,
        (code: string) => code.replaceAll("0", "O").replaceAll("1", "l").replaceAll("V", "u"),
      ];
      for (const form of forms) {
        await uncount();
        const { token: given, code } = await mailed("erin@b.co");
        const cookie = cookieIn(await typed(" ERIN@b.co ", form(code)));
        expect(await meOf(cookie)).toMatchObject({ id });
        expect(await finish(given)).toStrictEqual(said(410, USED));
        expect(await typed("erin@b.co", code)).toStrictEqual(said(401, NO_CODE));
      }
      const { audit, emailed_links: rows } = await all();
      expect(audit).toHaveLength(4);
      for (const row of audit ?? []) {
        expect(row).toMatchObject({ actor: id, action: "signed_in", detail: '{"how":"code"}' });
        expect(rows?.map((one) => one.id)).toContain(row.object);
      }
    });

    it("C2 what can be no code, or no address, is a 400 and no try", async () => {
      await person("erin@b.co");
      await mailed("erin@b.co");
      const before = await all();
      for (const code of [
        "",
        "K7QM",
        "K7QM-2XRPA",
        "K7QM-2XR!",
        null,
        1,
        ["K7QM2XRP"],
        undefined,
      ]) {
        const got = await ask("POST /auth/code", { email: "erin@b.co", code });
        expect(got, String(code)).toStrictEqual(said(400, BAD_CODE));
        expect(await ask("POST /auth/code", { email: "nobody@b.co", code })).toStrictEqual(got);
      }
      for (const email of ["", "erin", null]) {
        expect(await ask("POST /auth/code", { email, code: wrong() })).toStrictEqual(
          said(400, BAD_EMAIL),
        );
      }
      expect(await all()).toStrictEqual(before);
    });

    it("C3 wrong, expired, used, somebody else's, no account, held and removed: one answer", async () => {
      for (const name of ["erin", "sam"]) await person(`${name}@b.co`);
      const [old, used] = [await person("old@b.co"), await person("used@b.co")];
      const [held, gone] = [await person("held@b.co"), await person("gone@b.co")];
      const expired = await mailed("old@b.co");
      clock(10 * MINUTE);
      const codes: Record<string, string> = { old: expired.code, erin: wrong(), nobody: wrong() };
      codes.held = (await mailed("held@b.co")).code;
      codes.gone = (await mailed("gone@b.co")).code;
      codes.used = (await mailed("used@b.co")).code;
      cookieIn(await typed("used@b.co", codes.used));
      await mailed("erin@b.co");
      codes.sam = (await mailed("erin@b.co")).code;
      await mailed("sam@b.co");
      await hold(held);
      await remove(gone);
      const answers = [];
      for (const [name, code] of Object.entries(codes)) {
        const answer = await send("POST /auth/code", { email: `${name}@b.co`, code });
        const headers = [...answer.headers].map(([key, value]) => [
          key,
          value.replace(/'nonce-[^']+'/g, "'nonce'"),
        ]);
        answers.push([answer.status, headers, await answer.json()]);
      }
      expect(answers).toHaveLength(7);
      expect([answers[0]?.[0], answers[0]?.[2]]).toStrictEqual([401, NO_CODE]);
      for (const answer of answers) expect(answer).toStrictEqual(answers[0]);
      expect((await all()).sessions).toHaveLength(1);
      // No try is counted where no code could be right: used, expired, held, removed.
      const rows = await links();
      const tried = (one: string) => rows.find(({ person_id }) => person_id === one)?.tries;
      expect([held, gone, used, old].map(tried)).toStrictEqual([0, 0, 1, 0]);
    }, 20_000);

    it("C4 after five wrong codes the code is dead, its link is not, nor is the next mail", async () => {
      await person("erin@b.co");
      const first = await mailed("erin@b.co");
      for (let n = 0; n < 5; n += 1) {
        expect(await typed("erin@b.co", wrong(n))).toStrictEqual(said(401, NO_CODE));
      }
      expect(await typed("erin@b.co", first.code)).toStrictEqual(said(401, NO_CODE));
      expect(await links()).toMatchObject([{ tries: 5, used_at: null }]);
      // The next mail's code works beside the dead one, and signs in.
      cookieIn(await typed("erin@b.co", (await mailed("erin@b.co")).code));
      // The link of a mail whose code is dead works.
      const second = await mailed("erin@b.co");
      for (let n = 0; n < 5; n += 1) await typed("erin@b.co", wrong(n));
      cookieIn(await finish(second.token));
      // The fifth may be the right one.
      const third = await mailed("erin@b.co");
      for (let n = 0; n < 4; n += 1) await typed("erin@b.co", wrong(n));
      cookieIn(await typed("erin@b.co", third.code));
    }, 20_000);

    it("C5 a try counts on every live mail of the person, and on nobody else's", async () => {
      await person("erin@b.co");
      await person("sam@b.co");
      const old = await mailed("sam@b.co");
      clock(MINUTE);
      const [one, two_, sams] = [await mailed("erin@b.co"), await mailed("erin@b.co"), await mailed("sam@b.co")]; // prettier-ignore
      await typed("erin@b.co", wrong());
      const tries = async () => {
        const rows = await links();
        return [one, two_, sams, old].map(
          ({ token: given }) => rows.find(({ hash }) => hash === sha(given))?.tries,
        );
      };
      expect(await tries()).toStrictEqual([1, 1, 0, 0]);
      // A code signs in, and the other mail of the person is ended by it.
      cookieIn(await typed("erin@b.co", two_.code));
      expect(await typed("erin@b.co", one.code)).toStrictEqual(said(401, NO_CODE));
      clock(10 * MINUTE);
      await typed("sam@b.co", wrong());
      // The one that is over is left alone.
      expect((await tries()).slice(2)).toStrictEqual([1, 0]);
    });

    it("C6 thirty wrong codes at once on two servers: five are compared, twenty counted", async () => {
      await person("erin@b.co");
      const { code, token: given } = await mailed("erin@b.co");
      const sites = [cms, other()];
      const got = await Promise.all(
        Array.from({ length: 30 }, (_, n) =>
          typed("erin@b.co", wrong(n), undefined, { on: sites[n % 2] }),
        ),
      );
      expect(got.filter(({ status }) => status === 401)).toHaveLength(20);
      expect(got.filter(({ status }) => status === 429)).toHaveLength(10);
      expect(await links()).toMatchObject([{ tries: 5 }]);
      expect(await typed("erin@b.co", code)).toStrictEqual(said(429, MANY_CODES, "86400"));
      cookieIn(await finish(given));
    });

    it("C7 a right code among the first twenty at once is one of five compared, or none", async () => {
      await person("erin@b.co");
      for (const place of [0, 4, 5, 6, 12, 19]) {
        await uncount();
        const { code } = await mailed("erin@b.co");
        const got = await Promise.all(
          Array.from({ length: 20 }, (_, n) =>
            typed(
              "erin@b.co",
              n === place ? code : wrong(n),
              undefined,
              n % 2 ? { on: other() } : {},
            ),
          ),
        );
        // Over sqld the order of the tries is not always the order they were sent in: either is right.
        expect([200, 401]).toContain(got[place]?.status);
        expect(got.filter(({ status }) => status === 200).length).toBeLessThanOrEqual(1);
        expect(got.filter(({ status }) => status !== 200 && status !== 401)).toStrictEqual([]);
        const [row] = (await links()).slice(-1);
        expect(Number(row?.tries)).toBeLessThanOrEqual(5);
        await two.kysely.deleteFrom("emailed_links").execute();
      }
    }, 20_000);

    it("C8 the right code thirty times at once signs in once", async () => {
      await person("erin@b.co");
      const { code } = await mailed("erin@b.co");
      const sites = [cms, other()];
      const got = await Promise.all(
        Array.from({ length: 30 }, (_, n) =>
          typed("erin@b.co", code, undefined, { on: sites[n % 2] }),
        ),
      );
      expect(got.filter(({ status }) => status === 200)).toHaveLength(1);
      expect((await all()).sessions).toHaveLength(1);
      expect(errors).toStrictEqual([]);
    });

    it("C9 twenty wrong codes a day for an address, with an account or without; links work on", async () => {
      await person("erin@b.co");
      const over = said(429, MANY_CODES, "86400");
      for (const email of ["erin@b.co", "nobody@b.co"]) {
        const day = email === "erin@b.co" ? 0 : 3 * DAY;
        clock(day);
        const day20 = await Promise.all(
          Array.from({ length: 20 }, (_, n) =>
            typed(email, wrong(n), undefined, from(`203.0.113.${n}`)),
          ),
        );
        expect(day20.map(({ status }) => status)).toStrictEqual(Array(20).fill(401));
        expect(await typed(email, wrong())).toStrictEqual(over);
        expect(await typed(email.toUpperCase(), wrong())).toStrictEqual(over);
        if (email !== "erin@b.co") continue;
        const { code } = await mailed(email);
        expect(await typed(email, code)).toStrictEqual(over);
        // It was not compared, so nothing was counted on the mail.
        expect(await links()).toMatchObject([{ tries: 0 }]);
        clock(DAY - 1);
        const next = await mailed(email);
        expect(await typed(email, next.code)).toStrictEqual(over);
        cookieIn(await finish(next.token));
        const last = await mailed(email);
        clock(DAY);
        cookieIn(await typed(email, last.code));
      }
    });

    it("C10 a right code is given back: nineteen wrong and any number of right ones", async () => {
      await person("erin@b.co");
      await Promise.all(Array.from({ length: 19 }, (_, n) => typed("erin@b.co", wrong(n))));
      for (let n = 0; n < 4; n += 1) cookieIn(await typed("erin@b.co", (await mailed("erin@b.co")).code)); // prettier-ignore
      expect((await limits()).find(({ key }) => String(key).startsWith("emailed-code:"))?.count).toBe(19); // prettier-ignore
      expect((await typed("erin@b.co", wrong())).status).toBe(401);
      expect((await typed("erin@b.co", wrong())).status).toBe(429);
    });

    it("C11 a code's hash is good for its own row and its own secret alone", async () => {
      await person("erin@b.co");
      const [one, two_] = [await mailed("erin@b.co"), await mailed("erin@b.co")];
      const elsewhere = createCms({ ...options, secret: token() });
      expect(await typed("erin@b.co", one.code, undefined, { on: elsewhere })).toStrictEqual(
        said(401, NO_CODE),
      );
      const [a, b] = await links();
      expect(a?.code_hash).not.toBe(b?.code_hash);
      // Moved to the other row, it opens nothing.
      await two.kysely.updateTable("emailed_links").set({ code_hash: String(a?.code_hash) }).where("id", "=", String(b?.id)).execute(); // prettier-ignore
      await two.kysely.deleteFrom("emailed_links").where("id", "=", String(a?.id)).execute();
      for (const { code } of [one, two_]) {
        expect(await typed("erin@b.co", code)).toStrictEqual(said(401, NO_CODE));
      }
    });

    it("C12 no refusal comes sooner than a quarter of a second, account or none", async () => {
      const id = await person("erin@b.co");
      const { code } = await mailed("erin@b.co");
      const took = async (email: string, given: string) => {
        const start = performance.now();
        expect((await typed(email, given)).status).toBe(401);
        return performance.now() - start;
      };
      expect(await took("erin@b.co", wrong())).toBeGreaterThan(245);
      expect(await took("nobody@b.co", wrong())).toBeGreaterThan(245);
      // Refused later on, by the transaction.
      beforeCommit(() => hold(id));
      expect(await took("erin@b.co", code)).toBeGreaterThan(245);
      // The code was right, so its try is given back: the one wrong code is what is counted.
      const counts = (await limits()).filter(({ key }) => String(key).startsWith("emailed-code:"));
      expect(counts.map(({ count }) => count).sort()).toStrictEqual([1, 1]);
    });

    /** Runs `before` on each statement of the site's own connection, first. */
    const spyOn = (before: (sql: string) => Promise<unknown> | undefined) => {
      const { client } = db;
      const execute = client.execute.bind(client);
      vi.spyOn(client, "execute").mockImplementation((async (what: { sql: string }) => {
        await before(what.sql);
        return execute(what as never);
      }) as typeof client.execute);
    };

    it("C13 twenty codes at once, the right one last: its try is past the five counted, so 401", async () => {
      await person("erin@b.co");
      const { code, token: given } = await mailed("erin@b.co");
      const sites = [cms, other()];
      const got = await Promise.all(
        Array.from({ length: 20 }, (_, n) =>
          typed("erin@b.co", n === 19 ? code : wrong(n), undefined, { on: sites[n % 2] }),
        ),
      );
      expect(got[19]).toStrictEqual(said(401, NO_CODE));
      expect(got.filter(({ status }) => status === 200)).toHaveLength(0);
      expect(await links()).toMatchObject([{ tries: 5, used_at: null }]);
      cookieIn(await finish(given));
    });

    it("C14 the quarter of a second runs beside the look, and hides how long it took", async () => {
      await person("erin@b.co");
      await mailed("erin@b.co");
      spyOn((sql) => (sql.includes("emailed_links") ? sleep(240) : undefined));
      const start = performance.now();
      expect((await typed("erin@b.co", wrong())).status).toBe(401);
      expect(performance.now() - start).toBeLessThan(450);
    });

    it("A9 the work starts a quarter of a second after the answer, and no statement comes before", async () => {
      await person("erin@b.co");
      const times: number[] = [];
      spyOn((sql) => void (sql.includes("limits") && /insert/i.test(sql) ? 0 : times.push(performance.now()))); // prettier-ignore
      await ask("POST /auth/email", { email: "erin@b.co" });
      const answered = performance.now();
      await settle();
      expect(Number(times[0]) - answered).toBeGreaterThan(200);
    });

    it("A10 waitUntil keeps its this", async () => {
      await person("erin@b.co");
      class Context {
        got: unknown[] = [];
        waitUntil(work: Promise<unknown>) {
          this.got.push(work);
          waits.push(work);
        }
      }
      const context = new Context();
      const got = await ask("POST /auth/email", { email: "erin@b.co" }, undefined, { platform: { context } }); // prettier-ignore
      expect(got.status).toBe(200);
      expect(context.got).toHaveLength(1);
    });

    it("M7 the network's window is ten minutes", async () => {
      await ask("POST /auth/email", { email: "a@b.co" }, undefined, from("203.0.113.9"));
      const network = (await limits()).filter(({ key }) => String(key).startsWith("mail-ip:"));
      expect(network.map((row) => row.window_ends_at)).toStrictEqual([iso(10 * MINUTE)]);
    });

    it("C15 codes are counted under a keyed hash of the address", async () => {
      await typed("erin@b.co", wrong());
      const hashed = keyedHash(SECRET, "address in a limit")("erin@b.co");
      expect((await limits()).map(({ key }) => key)).toStrictEqual([`emailed-code:${sha(hashed)}`]);
    });

    // ---- an invite, without a passkey

    it("I5 an invite cancelled the moment before its transaction makes no account", async () => {
      const { token: given } = await invite();
      beforeCommit(() => two.kysely.deleteFrom("invites").execute());
      expect(await ask("POST /auth/invite/continue", { token: given })).toStrictEqual(
        said(410, OVER),
      );
      expect((await all()).people).toStrictEqual([]);
    });

    it("I1 an emailed invite is continued: an account, no session, and then a code", async () => {
      const { id, token: given } = await invite({ role: "publisher" });
      expect(await ask("POST /auth/invite", { token: given })).toStrictEqual(
        said(200, { kind: "invite", email: "new@b.co", without_passkey: true }),
      );
      clock(MINUTE);
      expect(await ask("POST /auth/invite/continue", { token: given })).toStrictEqual(
        said(200, {}),
      );
      const { people, audit, sessions, invites, passkeys } = await all();
      expect(people).toStrictEqual([
        {
          ...{ id: people?.[0]?.id, email: "new@b.co", name: null, role: "publisher", held: 0 },
          ...{ created_at: iso(MINUTE), created_by: "system:test", removed_at: null },
        },
      ]);
      expect(audit).toStrictEqual([
        {
          ...{ id: audit?.[0]?.id, at: iso(MINUTE), actor: people?.[0]?.id },
          ...{ action: "invite_continued", object: id, detail: "{}", result: "ok" },
        },
      ]);
      expect(invites).toMatchObject([{ used_at: iso(MINUTE) }]);
      expect([sessions, passkeys]).toStrictEqual([[], []]);
      for (const path of ["invite", "invite/continue", "invite/passkey"]) {
        expect(await ask(`POST /auth/${path}`, { token: given })).toStrictEqual(
          said(410, INVITE_USED),
        );
      }
      const cookie = cookieIn(await typed("new@b.co", (await mailed("new@b.co")).code));
      expect(await meOf(cookie)).toMatchObject({ email: "new@b.co", role: "publisher" });
    });

    it("I2 one handed over, a sign-in link, and a site with no mail need the passkey", async () => {
      const id = await person("erin@b.co");
      const none = createCms({ ...options, mail: undefined });
      const cases: [string, { token: string }, Cms, object][] = [
        ["handed over", await invite({ emailed: 0 }), cms, { kind: "invite", email: "new@b.co" }],
        ["no mail", await invite(), none, { kind: "invite", email: "new@b.co" }],
        ["a sign-in link", await invite({ role: null, user: id }), cms, { kind: "sign_in", email: "erin@b.co" }], // prettier-ignore
      ];
      const before = await all();
      for (const [name, { token: given }, on, what] of cases) {
        const got = await ask("POST /auth/invite/continue", { token: given }, undefined, { on });
        expect(got, name).toStrictEqual(said(409, NEEDS_PASSKEY));
        expect(await ask("POST /auth/invite", { token: given }, undefined, { on })).toStrictEqual(
          said(200, { ...what, without_passkey: false }),
        );
      }
      expect(await all()).toStrictEqual(before);
    });

    it("I3 one that is used, over, unknown, or for somebody with an account is as before", async () => {
      const id = await person("erin@b.co");
      const used = await invite({ role: null, user: id });
      await two.kysely
        .updateTable("invites")
        .set({ used_at: iso(0) })
        .execute();
      const cases: [string, object][] = [
        [used.token, LINK_USED],
        [(await invite({ ms: 0 })).token, OVER],
        [(await invite({ email: "erin@b.co" })).token, OVER],
        ...[token(), "", "x".repeat(50_000)].map((given): [string, object] => [given, OVER]),
      ];
      const before = await all();
      for (const [given, what] of cases) {
        expect(await ask("POST /auth/invite/continue", { token: given })).toStrictEqual(
          said(410, what),
        );
      }
      expect(await all()).toStrictEqual(before);
    });

    it("I4 continued six times at once, and beside a passkey: one account", async () => {
      const sites = [cms, other()];
      const one = await invite();
      const got = await Promise.all(
        Array.from(
          { length: 6 },
          (_, n) =>
          ask("POST /auth/invite/continue", { token: one.token }, undefined, { on: sites[n % 2] as Cms }), // prettier-ignore
        ),
      );
      expect(got.map(({ status }) => status).sort()).toStrictEqual([200, ...Array(5).fill(410)]);
      for (let round = 0; round < 4; round += 1) {
        const { token: given } = await invite({ email: `r${round}@b.co` });
        const { body } = await ask("POST /auth/invite/passkey", { token: given });
        const { answer } = browser.create((body as { options: Options }).options);
        const both = await Promise.all([
          ask("POST /auth/invite/continue", { token: given }),
          ask("POST /auth/invite/finish", { token: given, answer }, undefined, { on: other() }),
        ]);
        expect(both.map(({ status }) => status).sort()).toStrictEqual([200, 410]);
        const { people, passkeys, sessions } = await all();
        expect(people).toHaveLength(2 + round);
        expect(passkeys?.length).toBe(sessions?.length);
      }
    });

    // ---- passkeys, where there is mail

    it("P1 the only passkey can go, after a recent sign-in, and a code brings its person back", async () => {
      await person("erin@b.co");
      const cookie = cookieIn(await finish((await mailed("erin@b.co")).token));
      const { body } = await ask("POST /me/passkeys", {}, cookie);
      const { answer } = browser.create((body as { options: Options }).options);
      const added = await ask("POST /me/passkeys/new/finish", { answer }, cookie);
      const line = `DELETE /me/passkeys/${(added.body as { id: string }).id}`;
      const none = createCms({ ...options, mail: undefined });
      expect((await ask(line, undefined, cookie, { on: none })).status).toBe(409);
      clock(15 * MINUTE);
      expect((await ask(line, undefined, cookie)).status).toBe(403);
      const recent = cookieIn(await typed("erin@b.co", (await mailed("erin@b.co")).code));
      expect(await ask(line, undefined, recent)).toStrictEqual(said(200, {}));
      expect((await all()).passkeys).toStrictEqual([]);
      expect(await meOf(recent)).toMatchObject({ email: "erin@b.co" });
      cookieIn(await typed("erin@b.co", (await mailed("erin@b.co")).code));
    });

    // ---- what goes wrong

    it("F1 a mail that fails takes its row away, and is told of without the address", async () => {
      await person("erin@b.co");
      const kept = await mailed("erin@b.co");
      const [first] = await links();
      let lost: MailMessage | undefined;
      const failing = (thrown: unknown, sync = false) =>
        createCms({
          ...options,
          mail: {
            from: "a@b.co",
            send: (one) => {
              lost = one;
              if (sync) throw thrown;
              return Promise.reject(thrown);
            },
          },
        });
      const told = new Error("The mail adapter failed to send.");
      const cases: [Cms, Error][] = [
        [failing(new Error("550 <erin@b.co> unknown")), told],
        [failing(new Error("erin@b.co"), true), told],
        [failing("erin@b.co"), told],
        [failing(undefined), told],
        [failing(new MailFailed("Resend refused a mail: 422.")), new MailFailed("Resend refused a mail: 422.")], // prettier-ignore
      ];
      for (const [on, report] of cases) {
        await uncount();
        errors.length = 0;
        const got = await ask("POST /auth/email", { email: "erin@b.co" }, undefined, { on });
        expect(got).toStrictEqual(said(200, {}));
        await settle();
        expect(errors).toStrictEqual([report]);
        expect((errors[0] as Error).cause).toBeUndefined();
        expect(await links()).toStrictEqual([first]);
        const { code, token: given } = readMail(lost as MailMessage);
        expect(await typed("erin@b.co", code)).toStrictEqual(said(401, NO_CODE));
        expect(await finish(given)).toStrictEqual(said(410, USED));
        await two.kysely.updateTable("emailed_links").set({ tries: 0 }).execute();
      }
      cookieIn(await finish(kept.token));
    }, 20_000);

    it("F2 when the row cannot be taken away either, both are told, and nothing is unhandled", async () => {
      await person("erin@b.co");
      const send_ = vi.fn(async () => {
        await two.client.execute(
          "create trigger planted before delete on emailed_links begin select raise(abort, 'planted'); end",
        );
        throw new Error("erin@b.co");
      });
      const on = createCms({ ...options, mail: { from: "a@b.co", send: send_ } });
      await ask("POST /auth/email", { email: "erin@b.co" }, undefined, { on });
      await settle();
      expect(send_).toHaveBeenCalledTimes(1);
      expect(errors.map(String)).toStrictEqual([
        "Error: The mail adapter failed to send.",
        expect.stringContaining("planted"),
      ]);
      expect(JSON.stringify(errors) + String(errors)).not.toContain("erin@b.co");
    });

    it("F3 a database that fails after the answer sends no mail, and is told", async () => {
      await person("erin@b.co");
      await two.client.execute(
        "create trigger planted before insert on emailed_links begin select raise(abort, 'planted'); end",
      );
      expect(await ask("POST /auth/email", { email: "erin@b.co" })).toStrictEqual(said(200, {}));
      await settle();
      expect(mail.sent).toStrictEqual([]);
      expect(errors.map(String)).toStrictEqual([expect.stringContaining("planted")]);
    });

    it("F4 a sign-in that fails half way leaves nothing, and can be done again", async () => {
      await person("erin@b.co");
      for (const table of ["sessions", "audit"]) {
        for (const how of ["link", "code"]) {
          await uncount();
          const { token: given, code } = await mailed("erin@b.co");
          const go = () => (how === "link" ? finish(given) : typed("erin@b.co", code));
          await two.client.execute(
            `create trigger planted before insert on ${table} begin select raise(abort, 'planted'); end`,
          );
          const before = await all("limits", "emailed_links");
          expect(await go(), `${table} ${how}`).toStrictEqual(said(500, FAILED));
          expect(await all("limits", "emailed_links")).toStrictEqual(before);
          await two.client.execute("drop trigger planted");
          cookieIn(await go());
        }
      }
      const { token: given } = await invite();
      await two.client.execute(
        "create trigger planted before insert on audit begin select raise(abort, 'planted'); end",
      );
      const before = await all("limits");
      expect((await ask("POST /auth/invite/continue", { token: given })).status).toBe(500);
      expect(await all("limits")).toStrictEqual(before);
      await two.client.execute("drop trigger planted");
      expect((await ask("POST /auth/invite/continue", { token: given })).status).toBe(200);
    });

    it("F5 a person removed or held while a mail is asked for gets nothing that works", async () => {
      const capture = mail.send;
      for (const [n, change] of [remove, hold, remove, hold].entries()) {
        const email = `r${n}@b.co`;
        const id = await person(email);
        // Two before the work, and two between the row and the mail.
        if (n >= 2) {
          mail.send = async (message) => {
            await change(id);
            return capture(message);
          };
        }
        await ask("POST /auth/email", { email });
        if (n < 2) await change(id);
        await settle();
        expect(mail.sent).toHaveLength(n < 2 ? 0 : 1);
        for (const one of mail.sent.splice(0)) {
          const { token: given, code } = readMail(one);
          expect(await finish(given)).toStrictEqual(said(410, USED));
          expect(await typed(email, code)).toStrictEqual(said(401, NO_CODE));
        }
      }
      expect((await all()).sessions).toStrictEqual([]);
      expect(errors).toStrictEqual([]);
    });

    // ---- the start, and the doors

    it("D1 a site with half a mail does not start, and what it says repeats no value", () => {
      const secretless = "mail needs a secret: give createCms `secret`, from CMS_SECRET.";
      const senderless =
        "mail.from must be an address, such as cms@example.com or Example <cms@example.com>.";
      const weak = /^secret must be at least 128 random bits in plain characters, such as `openssl/;
      const cases: [Partial<CmsOptions>, string | RegExp][] = [
        [{ secret: undefined }, secretless],
        [{ secret: " " }, secretless],
        [{ secret: "hunter2" }, weak],
        // With no mail, too: the build hook will be encrypted with it.
        [{ secret: "hunter2", mail: undefined }, weak],
        ...["", "hunter2", "a@b.co\nBcc: hunter2@b.co"].map(
          (sender): [Partial<CmsOptions>, string] => [
            { mail: { ...mail, from: sender } },
            senderless,
          ],
        ),
      ];
      for (const [more, words] of cases) {
        const start = () => createCms({ ...options, ...more });
        expect(start).toThrow(words);
        expect(start).not.toThrow(/hunter2/);
      }
      createCms({ ...options, mail: undefined, secret: undefined });
    });

    it("D2 without mail the four routes are not there, and health says so", async () => {
      const on = createCms({ ...options, mail: undefined });
      const health = async (site: Cms) => (await ask("GET /health", undefined, undefined, { on: site })).body; // prettier-ignore
      expect(await health(on)).toStrictEqual({ database: true, mail_set_up: false });
      expect(await health(cms)).toStrictEqual({ database: true, mail_set_up: true });
      for (const path of ["email", "link", "link/finish", "code"]) {
        for (const method of ["POST", "GET", "PUT"]) {
          for (const body of method === "GET" ? [undefined] : [{}, "", { email: "erin@b.co" }]) {
            expect(await ask(`${method} /auth/${path}`, body, undefined, { on })).toStrictEqual(
              said(404, NOTHING),
            );
          }
        }
      }
      await db.close();
      expect(await health(cms)).toStrictEqual({ database: false, mail_set_up: true });
    });

    it("D3 no page elsewhere, no form, no token and no GET gets in", async () => {
      await person("erin@b.co");
      const { token: given, code } = await mailed("erin@b.co");
      const invited = await invite();
      const before = await all();
      const bodies: Record<string, object> = {
        email: { email: "erin@b.co" },
        link: { token: given },
        "link/finish": { token: given },
        code: { email: "erin@b.co", code },
        "invite/continue": { token: invited.token },
      };
      for (const [path, body] of Object.entries(bodies)) {
        const post = (headers: object) =>
          ask(`POST /auth/${path}`, body, undefined, { ...headers });
        for (const Origin of [
          "https://www.example.com",
          "null",
          `${EDITOR}.evil.co`,
          "http://demo.example.app",
        ]) {
          // prettier-ignore
          expect((await post({ Origin })).status).toBe(403);
        }
        expect((await post({ "Content-Type": "text/plain" })).status).toBe(415);
        expect(await post({ Authorization: "Bearer a" })).toStrictEqual(said(403, NO_TOKEN));
        expect((await ask(`GET /auth/${path}`)).status).toBe(405);
      }
      expect(waits).toHaveLength(0);
      expect(await all()).toStrictEqual(before);
      cookieIn(await finish(given));
    });

    it("D4 over a database that can only be read, each route says so and writes nothing", async () => {
      await person("erin@b.co");
      const { token: given, code } = await mailed("erin@b.co");
      const { token: invited } = await invite();
      const before = await all();
      const copy = createCms({ ...options, db: { ...db, readOnly: true } });
      const lines: [string, unknown, number][] = [
        ["email", { email: "erin@b.co" }, 500],
        ["link", { token: given }, 200],
        ["link/finish", { token: given }, 500],
        ["code", { email: "erin@b.co", code }, 500],
        ["invite/continue", { token: invited }, 500],
      ];
      for (const [path, body] of lines) {
        const got = await ask(`POST /auth/${path}`, body, undefined, { on: copy });
        expect(got, path).toStrictEqual(said(503, READ_ONLY));
      }
      expect(waits).toHaveLength(0);
      expect(errors).toStrictEqual([]);
      expect(await all()).toStrictEqual(before);
      if (engine === "sqld") return;
      // One that was not opened as a copy, and refuses the write itself: alike with an account or not.
      await db.client.execute("pragma query_only = 1");
      for (const [path, body, status] of lines) {
        expect((await ask(`POST /auth/${path}`, body)).status, path).toBe(status);
      }
      expect((await ask("POST /auth/email", { email: "nobody@b.co" })).status).toBe(500);
      expect(errors.map(String).join()).toMatch(/readonly/i);
      expect(waits).toHaveLength(0);
      await db.client.execute("pragma query_only = 0");
      expect(await all()).toStrictEqual(before);
    });

    it("D5 no address, token, code or hash is in an audit row, an answer or a report", async () => {
      const [erin, sam] = ["erin.secret@b.co", "sam.secret@b.co"];
      const secrets: Record<string, string> = { erin, sam, nobody: "nobody.secret@b.co", SECRET };
      const answers: string[] = [];
      const note = async (...of: Parameters<typeof ask>) => {
        const got = await ask(...of);
        answers.push(JSON.stringify(got.body));
        const [cookie] = got.set;
        if (cookie !== undefined)
          secrets[`session ${answers.length}`] = SET.exec(cookie)?.[1] ?? "";
        return got;
      };
      const plant = (one: MailMessage) => {
        const { token: given, code } = readMail(one);
        const n = Object.keys(secrets).length;
        secrets[`token ${n}`] = given;
        secrets[`token's hash ${n}`] = sha(given);
        secrets[`code ${n}`] = code;
        secrets[`plain code ${n}`] = code.replace("-", "");
        return { given, code };
      };
      const request = async (email: string) => {
        await uncount();
        await note("POST /auth/email", { email });
        await settle();
        return plant(mail.sent.at(-1) as MailMessage);
      };
      await person(erin);
      const { token: invited } = await invite({ email: sam });
      secrets["invite's token"] = invited;
      await note("POST /auth/invite/continue", { token: invited });
      for (const email of [erin, sam]) {
        const one = await request(email);
        await note("POST /auth/link/finish", { token: one.given });
        await note("POST /auth/link/finish", { token: one.given });
        const next = await request(email);
        await note("POST /auth/code", { email, code: wrong() });
        await note("POST /auth/code", { email, code: next.code });
      }
      await note("POST /auth/email", { email: secrets.nobody });
      await note("POST /auth/code", { email: secrets.nobody, code: wrong() });
      // Everything that can fail for a reason of ours.
      for (const table of ["emailed_links", "sessions", "audit", "limits"]) {
        const one = await request(erin);
        await uncount();
        await two.client.execute(
          `create trigger planted before insert on ${table} begin select raise(abort, 'planted'); end`,
        );
        await note("POST /auth/email", { email: erin });
        await settle();
        await note("POST /auth/link/finish", { token: one.given });
        await note("POST /auth/code", { email: erin, code: one.code });
        await two.client.execute("drop trigger planted");
      }
      await db.client.execute("alter table people rename to away");
      for (const [path, body] of [
        ["email", { email: erin }],
        ["link", { token: token() }],
        ["code", { email: erin, code: wrong() }],
      ] as const) {
        // prettier-ignore
        await note(`POST /auth/${path}`, body);
      }
      await settle();
      await db.client.execute("alter table away rename to people");
      const failing = createCms({
        ...options,
        mail: {
          from: "a@b.co",
          send: (one) => {
            plant(one);
            return Promise.reject(new Error(JSON.stringify(one)));
          },
        },
      });
      await uncount();
      await note("POST /auth/email", { email: erin }, undefined, { on: failing });
      await settle();

      expect(errors.length).toBeGreaterThan(8);
      const reports = errors.map((thrown) => {
        const { message, stack, cause } = thrown as Error;
        return [String(thrown), message, stack, String(cause), JSON.stringify(thrown)].join("\n");
      });
      const tables = await all("people", "invites");
      const places = {
        audit: JSON.stringify(tables.audit),
        reports: reports.join("\n"),
        answers: answers.join("\n"),
      };
      expect(tables.audit?.length).toBeGreaterThan(4);
      for (const [place, held] of Object.entries(places)) {
        for (const [name, secret] of Object.entries(secrets)) {
          expect(secret.length, name).toBeGreaterThan(7);
          expect(held.includes(secret), `${name} in ${place}`).toBe(false);
        }
      }
      // What must never be stored as it is. An address is in `people` and `invites` alone.
      const everything = JSON.stringify(tables);
      for (const [name, secret] of Object.entries(secrets)) {
        if (/hash/.test(name)) continue;
        expect(everything.includes(secret), `${name} in a table`).toBe(false);
      }
      // Nor as a plain hash, which could be tried for each address and each of 2^40 codes.
      for (const [name, secret] of Object.entries(secrets)) {
        if (!/^(erin|sam|nobody|code|plain)/.test(name)) continue;
        expect(everything.includes(sha(secret)), `${name}'s hash in a table`).toBe(false);
      }
      // The control: the look finds what is there.
      const hashes = Object.entries(secrets).filter(([name]) => name.startsWith("token's hash"));
      expect(hashes.some(([, hash]) => everything.includes(hash))).toBe(true);
    }, 20_000);
  });
});
