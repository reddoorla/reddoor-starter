// Tests of docs/tasks/10-setup-and-passkeys.md through createCms, as a site makes it. The answers
// are made and signed by a device of our own (@reddoorla/cms-core/testing).
import { createHash, createSign, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addPerson,
  directoryStore,
  endSessionsOf,
  loadSchema,
  migrate,
  migrations,
  openDb,
  type Db,
  type Role,
} from "@reddoorla/cms-core";
import {
  certified,
  findSqld,
  otherKey,
  selfAttested,
  startSqld,
  TestBrowser,
  type Bend,
  type TestPasskey,
} from "@reddoorla/cms-core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCms, type Cms, type CmsOptions } from "./create-cms.ts";

const binary = findSqld();
const EDITOR = "https://demo.example.app";
const API = "/cms/api/v1";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const T0 = Date.parse("2026-12-01T00:00:00.000Z");
const iso = (ms: number) => new Date(T0 + ms).toISOString();
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const token = () => randomBytes(32).toString("base64url");
/** The person a user handle is for: the part before its dot (rule 16). */
const personOf = (handle: string) =>
  Buffer.from(handle, "base64url").toString().split(".")[0] ?? "";
const SET =
  /^__Host-cms-session=([\w-]{43}); Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/;

const error = (code: string, message: string, field?: string) => ({
  error: { code, message, ...(field === undefined ? {} : { field }) },
});
const NOTHING = error("not_found", "There is nothing at this address.");
const NOBODY = error("not_signed_in", "Sign in to do this.");
const FAILED = error("server_error", "Something went wrong. Try again.");
const WRONG_CODE = error("wrong_code", "This is not the setup code.", "code");
const TAKEN = error("address_taken", "Somebody has an account with this address.", "email");
const TOO_LONG = error("challenge_over", "This took too long. Try again.");
const NOT_SAVED = error("passkey_refused", "This passkey couldn't be saved. Try again.");
const NOT_IN = error("passkey_refused", "This passkey can't sign you in.");
const KNOWN = error("passkey_known", "This passkey is saved already. Use it to sign in.");
const BAD_ANSWER = error("bad_answer", "This is not a browser's answer.", "answer");
const BAD_NAME = error("bad_name", "This name can't be used.", "name");
const OVER = error("link_over", "Ask the person who invited you for a new link.");
const INVITE_USED = error("link_used", "This invite has been used. Sign in.");
const LINK_USED = error("link_used", "This link has been used. Sign in.");
const AGAIN = error("sign_in_again", "Sign in again to change your passkeys.");
const ONLY = error(
  "only_passkey",
  "This is the only passkey you have. Add another before you remove it.",
);
const TWENTY = error(
  "too_many_passkeys",
  "Nobody can have more than 20 passkeys. Remove one first.",
);
const TOO_MANY = error(
  "too_many",
  "Too many tries from your network. Wait ten minutes, then try again.",
);
const READ_ONLY = error("read_only", "Nobody can sign in here: this is a copy to read.");
const NO_TOKEN = error("not_allowed", "A token can't do this.");
const NO_PASSKEY = error("not_found", "You have no such passkey.");

interface Options {
  challenge: string;
  rp: { id: string };
  user: { id: string };
  rpId: string;
  excludeCredentials: { id: string }[];
}
interface Said {
  status: number;
  body: unknown;
  set: string[];
  retry: string | null;
}

describe.each(["file", "sqld"] as const)("passkeys, over %s", (engine) => {
  describe.skipIf(engine === "sqld" && binary === undefined)("on a database", () => {
    let dir: string;
    let url: string;
    let stop: (() => Promise<void>) | undefined;
    let db: Db;
    let two: Db;
    let cms: Cms;
    let options: CmsOptions;
    let errors: unknown[];
    let code: string;
    const browser = new TestBrowser(EDITOR);

    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), "cms-10-"));
      url = `file:${join(dir, "cms.db")}`;
      if (engine === "sqld") ({ url, stop } = await startSqld(String(binary), join(dir, "sqld")));
      db = openDb({ url });
      two = openDb({ url });
      await migrate(db, migrations);
      errors = [];
      code = randomBytes(32).toString("hex");
      options = {
        db,
        schema: loadSchema({ customTypes: [], slices: [] }),
        originals: directoryStore(join(dir, "originals")),
        imageKey: "test-image-key-0123456789abcdefghij",
        publicOrigin: "https://www.example.com",
        editorOrigin: EDITOR,
        setupCode: code,
        onError: (thrown) => errors.push(thrown),
      };
      cms = createCms(options);
      clock(0);
    });
    afterEach(async () => {
      vi.useRealTimers();
      vi.restoreAllMocks();
      await db.close();
      await two.close();
      await stop?.();
      stop = undefined;
      await rm(dir, { recursive: true, force: true });
    });

    const clock = (ms: number) => vi.useFakeTimers({ toFake: ["Date"], now: T0 + ms });

    /** The other server of the site, on a connection of its own. */
    const other = () => createCms({ ...options, db: two });

    async function ask(
      line: string,
      body?: unknown,
      cookie?: string,
      { on = cms, ...headers }: { on?: Cms; [name: string]: unknown } = {},
    ): Promise<Said> {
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
      const input = {
        event: { url: new URL(request.url), request },
        resolve: () => Promise.reject(new Error("resolve ran")),
      } as unknown as Parameters<Cms["handle"]>[0];
      const answer = await on.handle(input);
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
    const optionsOf = ({ status, body }: Said): Options => {
      expect(status, JSON.stringify(body)).toBe(200);
      return (body as { options: Options }).options;
    };
    /** The cookie a browser sends from then on. */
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

    const TABLES = "people sessions passkeys challenges invites setup_codes audit limits".split(
      " ",
    );
    /** What every table here holds, on a connection that is not the site's. */
    async function all(...but: string[]): Promise<Record<string, unknown[]>> {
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
    const count = async () =>
      Object.fromEntries(Object.entries(await all()).map(([name, rows]) => [name, rows.length]));

    async function setUp(email = "admin@b.co") {
      const asked = optionsOf(await ask("POST /setup", { code, email }));
      const { passkey, answer } = browser.create(asked);
      const cookie = cookieIn(await ask("POST /setup/finish", { code, answer }));
      const id = personOf(passkey.userHandle);
      return { id, passkey, cookie };
    }
    /** What task 12 will do. */
    async function link(more: {
      email?: string;
      role?: Role | null;
      user?: string | null;
      by?: string;
      ms?: number;
    }) {
      const {
        email = "erin@b.co",
        role = "editor",
        user = null,
        by = "system:test",
        ms = 7 * DAY,
      } = more;
      const [id, given] = [randomUUID(), token()];
      await db.kysely
        .insertInto("invites")
        .values({
          ...{ id, hash: sha(given), email, emailed: 0, role, user_id: user, used_at: null },
          ...{ expires_at: new Date(Date.now() + ms).toISOString(), created_by: by },
        })
        .execute();
      return { id, token: given };
    }
    const signInLink = (user: string, email = "x@b.co") => link({ user, role: null, email });
    async function follow(given: string, bend: Bend = {}, cookie?: string) {
      const asked = optionsOf(await ask("POST /auth/invite/passkey", { token: given }));
      const { passkey, answer } = browser.create(asked, bend);
      const done = await ask("POST /auth/invite/finish", { token: given, answer }, cookie);
      return { passkey, done, answer };
    }
    /** Somebody new, by an invite. */
    async function join_(email: string, role: Role = "editor") {
      const { token: given } = await link({ email, role });
      const { passkey, done } = await follow(given);
      const id = personOf(passkey.userHandle);
      return { id, passkey, cookie: cookieIn(done) };
    }
    async function comeIn(passkey: TestPasskey, bend: Bend = {}, cookie?: string): Promise<Said> {
      const asked = optionsOf(await ask("POST /auth/passkey", {}));
      return ask(
        "POST /auth/passkey/finish",
        { answer: browser.get(passkey, asked, bend) },
        cookie,
      );
    }
    async function add(cookie: string, name?: unknown, bend: Bend = {}) {
      const asked = optionsOf(await ask("POST /me/passkeys", {}, cookie));
      const { passkey, answer } = browser.create(asked, bend);
      return { passkey, done: await ask("POST /me/passkeys/new/finish", { answer, name }, cookie) };
    }
    const mine = async (cookie: string) =>
      ((await ask("GET /me/passkeys", undefined, cookie)).body as { passkeys: { id: string }[] })
        .passkeys;
    const hold = (id: string) =>
      two.kysely.updateTable("people").set({ held: 1 }).where("id", "=", id).execute();
    const remove = (id: string) =>
      two.kysely
        .updateTable("people")
        .set({ removed_at: iso(0) })
        .where("id", "=", id)
        .execute();

    // ---- setup

    it("E1 setup makes one admin, whole, and then there is no setup", async () => {
      const first = await ask("POST /setup", { code: ` ${code}\n`, email: " Admin@B.co " });
      const asked = optionsOf(first);
      const id = personOf(asked.user.id);
      expect(id).toMatch(/^[\da-f-]{36}$/);
      expect(asked.challenge).toMatch(/^[\w-]{43}$/);
      expect(first).toStrictEqual(
        said(200, {
          options: {
            challenge: asked.challenge,
            rp: { name: "Reddoor CMS", id: "demo.example.app" },
            user: { id: asked.user.id, name: "admin@b.co", displayName: "admin@b.co" },
            pubKeyCredParams: [-7, -8, -257].map((alg) => ({ alg, type: "public-key" })),
            timeout: 300_000,
            attestation: "none",
            excludeCredentials: [],
            authenticatorSelection: {
              ...{ residentKey: "required", userVerification: "required" },
              requireResidentKey: true,
            },
            extensions: { credProps: true },
            hints: [],
          },
        }),
      );
      const waiting = await all();
      expect(waiting).toStrictEqual({
        ...{ people: [], sessions: [], passkeys: [], invites: [], setup_codes: [], audit: [] },
        limits: [],
        challenges: [
          {
            ...{ hash: sha(asked.challenge), purpose: "setup", subject: sha(code) },
            ...{ person_id: id, email: "admin@b.co", ends_at: iso(5 * MINUTE) },
          },
        ],
      });
      clock(MINUTE);
      const { passkey, answer } = browser.create(asked, { counter: 3 });
      const done = await ask("POST /setup/finish", { code, answer, name: " My phone " });
      const cookie = cookieIn(done);
      const now = iso(MINUTE);
      const { passkeys, audit, sessions, ...rest } = await all();
      expect(rest).toStrictEqual({
        ...{ challenges: [], invites: [], limits: [] },
        people: [
          {
            ...{ id, email: "admin@b.co", name: null, role: "admin", held: 0 },
            ...{ created_at: now, created_by: "system:setup", removed_at: null },
          },
        ],
        setup_codes: [{ hash: sha(code), used_at: now, user_id: id }],
      });
      expect(passkeys).toStrictEqual([
        {
          ...{ id: (passkeys?.[0] as { id: string }).id, credential_id: passkey.id, person_id: id },
          public_key: expect.stringMatching(/^[\w-]{100,}$/) as string,
          ...{ counter: 3, transports: '["internal"]', name: "My phone" },
          ...{ created_at: now, last_used_at: null },
        },
      ]);
      expect(audit).toStrictEqual([
        {
          ...{ id: (audit?.[0] as { id: string }).id, at: now, actor: id, action: "setup_used" },
          ...{ object: null, detail: "{}", result: "ok" },
        },
      ]);
      expect(sessions).toMatchObject([{ person_id: id, started_at: now, seen_at: now }]);
      expect(await meOf(cookie)).toStrictEqual({
        ...{ id, email: "admin@b.co", name: null, role: "admin" },
      });
      for (const step of ["/setup", "/setup/finish"]) {
        expect(await ask(`POST ${step}`, { code, email: "b@b.co", answer })).toStrictEqual(
          said(404, NOTHING),
        );
      }
    });

    it("E2 closed setup is a 404, whatever is sent, and writes nothing", async () => {
      const { cookie } = await setUp();
      const used = cms;
      const before = await all();
      const closed: [string, Cms][] = [
        ["no code", createCms({ ...options, setupCode: undefined })],
        ["an empty one", createCms({ ...options, setupCode: "" })],
        ["a blank one", createCms({ ...options, setupCode: " \n" })],
        ["one that was used", used],
        [
          "a copy to read",
          createCms({ ...options, setupCode: token(), db: { ...db, readOnly: true } }),
        ],
      ];
      const answer = browser.create({ challenge: token(), rp: {}, user: { id: "" } }).answer;
      for (const [name, on] of closed) {
        for (const body of ["", "{", "[]", {}, { code }, { code, email: "b@b.co", answer }]) {
          for (const step of ["/setup", "/setup/finish"]) {
            for (const more of [{}, { Authorization: "Bearer a" }]) {
              const got = await ask(`POST ${step}`, body, cookie, { on, ...more });
              expect(got, `${name} ${step}`).toStrictEqual(said(404, NOTHING));
            }
          }
        }
      }
      expect(await all()).toStrictEqual(before);
      expect(errors).toStrictEqual([]);
    });

    it("E3 a wrong code is refused at both steps, and nothing is told or written", async () => {
      const asked = optionsOf(await ask("POST /setup", { code, email: "admin@b.co" }));
      const { answer } = browser.create(asked);
      const before = await all();
      const wrong = [code.slice(1), `${code}0`, code.toUpperCase(), sha(code), "", token()];
      for (const given of [...wrong, null, 1, [code], { code }, undefined]) {
        for (const [step, more] of [
          ["/setup", { email: "admin@b.co" }],
          ["/setup", { email: "none" }],
          ["/setup/finish", { answer }],
        ] as const) {
          expect(await ask(`POST ${step}`, { code: given, ...more })).toStrictEqual(
            said(403, WRONG_CODE),
          );
        }
      }
      expect(await all()).toStrictEqual(before);
      cookieIn(await ask("POST /setup/finish", { code, answer }));
    });

    it("E4 two at once: one admin, and nothing of the other is left", async () => {
      const emails = ["a@b.co", "b@b.co", "c@b.co", "d@b.co"];
      const answers = [];
      for (const email of emails) {
        const asked = optionsOf(await ask("POST /setup", { code, email }));
        answers.push(browser.create(asked).answer);
      }
      const sites = [cms, other()];
      const done = await Promise.all(
        answers.map((answer, n) =>
          ask("POST /setup/finish", { code, answer }, undefined, { on: sites[n % 2] as Cms }),
        ),
      );
      const won = done.filter(({ status }) => status === 200);
      expect(won).toHaveLength(1);
      expect(done.filter(({ status }) => status !== 200)).toStrictEqual(
        [1, 2, 3].map(() => said(404, NOTHING)),
      );
      expect(await count()).toStrictEqual({
        ...{ people: 1, sessions: 1, passkeys: 1, setup_codes: 1, audit: 1 },
        ...{ challenges: 0, invites: 0, limits: 0 },
      });
      const me = await meOf(cookieIn(won[0] as Said));
      expect(me).toMatchObject({ email: emails[done.findIndex(({ status }) => status === 200)] });
    });

    it("E5 a cancelled prompt spends nothing: the code works again, a day later too", async () => {
      optionsOf(await ask("POST /setup", { code, email: "admin@b.co" }));
      optionsOf(await ask("POST /setup", { code, email: "admin@b.co" }));
      clock(DAY);
      await setUp();
      expect(await count()).toMatchObject({ people: 1, setup_codes: 1, challenges: 0 });
    });

    it("E6 an address that has an account is a 409 at both steps; one that is none a 400", async () => {
      const asked = optionsOf(await ask("POST /setup", { code, email: "admin@b.co" }));
      const { answer } = browser.create(asked);
      const person = {
        email: "admin@b.co",
        name: null,
        role: "viewer",
        by: "system:test",
      } as const;
      const id = String(await addPerson(db.kysely, person));
      expect(await ask("POST /setup", { code, email: "ADMIN@b.co" })).toStrictEqual(
        said(409, TAKEN),
      );
      expect(await ask("POST /setup/finish", { code, answer })).toStrictEqual(said(409, TAKEN));
      expect(await count()).toStrictEqual({
        ...{ people: 1, sessions: 0, passkeys: 0, setup_codes: 0, audit: 0 },
        ...{ challenges: 0, invites: 0, limits: 0 },
      });
      const bad = error("bad_email", "Give an email address, such as erin@example.com.", "email");
      for (const email of ["", "admin", "a@b", "a@b.co, c@d.co", null, 7, ["a@b.co"], undefined]) {
        expect(await ask("POST /setup", { code, email })).toStrictEqual(said(400, bad));
      }
      await remove(id);
      await setUp();
    });

    it("E7 a new code recovers a site that has people; the old one stays used", async () => {
      const old = await setUp("one@b.co");
      const was = code;
      code = token();
      const before = cms;
      cms = createCms({ ...options, setupCode: code });
      expect(await ask("POST /setup", { code: was, email: "two@b.co" })).toStrictEqual(
        said(403, WRONG_CODE),
      );
      const now = await setUp("two@b.co");
      expect(await meOf(now.cookie)).toMatchObject({ email: "two@b.co", role: "admin" });
      expect(await meOf(old.cookie)).toMatchObject({ email: "one@b.co", role: "admin" });
      for (const on of [before, cms]) {
        const got = await ask("POST /setup", { code, email: "c@b.co" }, undefined, { on });
        expect(got).toStrictEqual(said(404, NOTHING));
      }
    });

    it("E8 an answer for one code does not finish setup with the next", async () => {
      const asked = optionsOf(await ask("POST /setup", { code, email: "admin@b.co" }));
      const { answer } = browser.create(asked);
      const next = token();
      const on = createCms({ ...options, setupCode: next });
      const got = await ask("POST /setup/finish", { code: next, answer }, undefined, { on });
      expect(got).toStrictEqual(said(400, TOO_LONG));
      expect(await count()).toMatchObject({ people: 0, setup_codes: 0, challenges: 0 });
    });

    // ---- challenges

    it("C1 an answer works once, right or wrong", async () => {
      const { passkey } = await setUp();
      const asked = optionsOf(await ask("POST /auth/passkey", {}));
      const answer = browser.get(passkey, asked);
      cookieIn(await ask("POST /auth/passkey/finish", { answer }));
      expect(await ask("POST /auth/passkey/finish", { answer })).toStrictEqual(said(400, TOO_LONG));

      const again = optionsOf(await ask("POST /auth/passkey", {}));
      const wrong = browser.get(passkey, again, { uv: false });
      expect(await ask("POST /auth/passkey/finish", { answer: wrong })).toStrictEqual(
        said(401, NOT_IN),
      );
      const right = browser.get(passkey, again);
      expect(await ask("POST /auth/passkey/finish", { answer: right })).toStrictEqual(
        said(400, TOO_LONG),
      );
    });

    it("C1b so does the answer that makes a passkey, at setup, by a link and under Account", async () => {
      const { cookie } = await setUp();
      cms = createCms({ ...options, setupCode: (code = token()) });
      const invite = await link({});
      const steps: [string, string, Record<string, unknown>][] = [
        ["/setup", "/setup/finish", { code, email: "two@b.co" }],
        ["/auth/invite/passkey", "/auth/invite/finish", { token: invite.token }],
        ["/me/passkeys", "/me/passkeys/new/finish", {}],
      ];
      for (const [first, last, body] of steps) {
        const asked = optionsOf(await ask(`POST ${first}`, body, cookie));
        const before = await count();
        const wrong = { ...body, answer: browser.create(asked, { uv: false }).answer };
        expect(await ask(`POST ${last}`, wrong, cookie), last).toStrictEqual(said(400, NOT_SAVED));
        const right = { ...body, answer: browser.create(asked).answer };
        expect(await ask(`POST ${last}`, right, cookie), last).toStrictEqual(said(400, TOO_LONG));
        expect(await count(), last).toStrictEqual({ ...before, challenges: 0 });
      }
    });

    it("C2 the same answer eight times at once, on two servers, signs in once", async () => {
      const { passkey } = await setUp();
      await db.kysely.deleteFrom("sessions").execute();
      const asked = optionsOf(await ask("POST /auth/passkey", {}));
      const answer = browser.get(passkey, asked);
      const sites = [cms, other()];
      const done = await Promise.all(
        Array.from({ length: 8 }, (_, n) =>
          ask("POST /auth/passkey/finish", { answer }, undefined, { on: sites[n % 2] as Cms }),
        ),
      );
      expect(done.map(({ status }) => status).sort()).toStrictEqual([200, ...Array(7).fill(400)]);
      expect(await count()).toMatchObject({ sessions: 1, challenges: 0 });
    });

    it("C3 it ends after 5 minutes, and every options route clears what is over", async () => {
      const { passkey, cookie } = await setUp();
      const asked = optionsOf(await ask("POST /auth/passkey", {}));
      clock(5 * MINUTE - 1);
      cookieIn(
        await ask("POST /auth/passkey/finish", { answer: browser.get(passkey, asked) }, cookie),
      );
      clock(0);
      const late = optionsOf(await ask("POST /auth/passkey", {}));
      clock(5 * MINUTE);
      const answer = browser.get(passkey, late);
      expect(await ask("POST /auth/passkey/finish", { answer })).toStrictEqual(said(400, TOO_LONG));

      const invite = await link({});
      const fresh = cookieIn(await comeIn(passkey));
      cms = createCms({ ...options, setupCode: (code = token()) });
      const routes: [string, unknown, string?][] = [
        ["/auth/passkey", {}],
        ["/auth/invite/passkey", { token: invite.token }],
        ["/setup", { code, email: "new@b.co" }],
        ["/me/passkeys", {}, fresh],
      ];
      for (const [path, body, as] of routes) {
        clock(5 * MINUTE);
        optionsOf(await ask("POST /auth/passkey", {}));
        optionsOf(await ask("POST /auth/passkey", {}));
        clock(10 * MINUTE - 1);
        optionsOf(await ask(`POST ${path}`, body, as));
        expect((await all()).challenges?.length, path).toBeGreaterThanOrEqual(3);
        clock(10 * MINUTE);
        optionsOf(await ask(`POST ${path}`, body, as));
        expect(await count(), path).toMatchObject({ challenges: 2 });
        await db.kysely.deleteFrom("challenges").execute();
      }
    });

    it("C4 a challenge for one purpose, person, link or code is refused for any other", async () => {
      const admin = await setUp();
      const erin = await join_("erin@b.co");
      cms = createCms({ ...options, setupCode: (code = token()) });
      const [one, other_] = [await link({ email: "one@b.co" }), await link({ email: "two@b.co" })];
      const renewal = await signInLink(erin.id);
      const starts: Record<string, () => Promise<Said>> = {
        setup: () => ask("POST /setup", { code, email: "new@b.co" }),
        one: () => ask("POST /auth/invite/passkey", { token: one.token }),
        other: () => ask("POST /auth/invite/passkey", { token: other_.token }),
        renewal: () => ask("POST /auth/invite/passkey", { token: renewal.token }),
        admin: () => ask("POST /me/passkeys", {}, admin.cookie),
        erin: () => ask("POST /me/passkeys", {}, erin.cookie),
        signIn: () => ask("POST /auth/passkey", {}),
      };
      type Finish = (challenge: string) => Promise<Said>;
      const make = (challenge: string) =>
        browser.create({ challenge, rp: { id: "demo.example.app" }, user: { id: "" } }).answer;
      const finishes: Record<string, Finish> = {
        setup: (c) => ask("POST /setup/finish", { code, answer: make(c) }),
        one: (c) => ask("POST /auth/invite/finish", { token: one.token, answer: make(c) }),
        other: (c) => ask("POST /auth/invite/finish", { token: other_.token, answer: make(c) }),
        renewal: (c) => ask("POST /auth/invite/finish", { token: renewal.token, answer: make(c) }),
        admin: (c) => ask("POST /me/passkeys/new/finish", { answer: make(c) }, admin.cookie),
        erin: (c) => ask("POST /me/passkeys/new/finish", { answer: make(c) }, erin.cookie),
        signIn: (c) => {
          const options = { challenge: c, rpId: "demo.example.app" };
          return ask("POST /auth/passkey/finish", { answer: browser.get(erin.passkey, options) });
        },
      };
      const before = await count();
      for (const [made, start] of Object.entries(starts)) {
        for (const [used, finish] of Object.entries(finishes)) {
          if (made === used) continue;
          const { challenge } = optionsOf(await start());
          expect(await finish(challenge), `${made} for ${used}`).toStrictEqual(said(400, TOO_LONG));
          expect(await count()).toStrictEqual(before);
        }
      }
      // Nor when a link and a person had one id: what a challenge is for is looked at by itself.
      const invite = await link({ email: "three@b.co" });
      const row = db.kysely.updateTable("invites").set({ id: erin.id });
      await row.where("id", "=", invite.id).execute();
      for (const [path, body, as, finish] of [
        ["/auth/invite/passkey", { token: invite.token }, undefined, finishes.erin],
        [
          "/me/passkeys",
          {},
          erin.cookie,
          (c: string) => ask("POST /auth/invite/finish", { token: invite.token, answer: make(c) }),
        ],
      ] as const) {
        const { challenge } = optionsOf(await ask(`POST ${path}`, body, as));
        expect(await (finish as Finish)(challenge), path).toStrictEqual(said(400, TOO_LONG));
      }
      // The control: each one for itself. The first two make a person, and `one` is used up.
      for (const [made, start] of Object.entries(starts)) {
        const { challenge } = optionsOf(await start());
        const { status } = await (finishes[made] as Finish)(challenge);
        expect(status, made).toBe(made === "admin" || made === "erin" ? 201 : 200);
      }
    });

    // ---- what the browser's answer must say

    const flip = (text: string) => `${text.slice(0, -4)}${text.at(-4) === "A" ? "B" : "A"}AAA`;
    // Each is one honest answer with one thing bent.
    const BENT: [string, Bend][] = [
      ["the public site's origin", { origin: "https://www.example.com" }],
      ["a host beside the editor's", { origin: "https://evil.example.app" }],
      ["a host under the editor's", { origin: "https://a.demo.example.app" }],
      ["the editor's without https", { origin: "http://demo.example.app" }],
      ["the editor's on another port", { origin: "https://demo.example.app:8443" }],
      ["the editor's with a slash", { origin: "https://demo.example.app/" }],
      ["another id", { rpId: "www.example.com" }],
      ["the id one level up", { rpId: "example.app" }],
      ["nobody verified", { uv: false }],
      ["nobody there", { up: false }],
      ["the other ceremony's type", { type: "payment.get" }],
      ["inside another site's page", { client: { crossOrigin: true } }],
      ["and it says which", { client: { crossOrigin: true, topOrigin: "https://evil.example" } }],
      ["a page above it", { client: { topOrigin: "https://evil.example" } }],
    ];

    it("X1 a new passkey is refused for each thing that is not as asked, and nothing stays", async () => {
      const { token: given } = await link({});
      const before = await all("limits");
      const bent: [string, Bend][] = [
        ...BENT,
        ["the type of a sign-in", { type: "webauthn.get" }],
        ["an algorithm that was not asked for", { algorithm: "ES384" }],
        ["an id of 1,024 bytes", { id: randomBytes(1024) }],
        ["an empty id", { id: new Uint8Array() }],
        ["none, with a statement", { attestation: () => ["none", new Map([["alg", -7]])] }],
        ["no such format", { attestation: () => ["cms", new Map()] }],
        ["packed, signed by another", { attestation: (a, h) => selfAttested(a, h, otherKey()) }],
        ["packed, with no signature", { attestation: () => ["packed", new Map()] }],
        [
          "packed, with one key more",
          {
            attestation: (a, h, k) => {
              const [format, statement] = selfAttested(a, h, k);
              return [format, new Map([...statement, ["ecdaaKeyId", "a"]])];
            },
          },
        ],
      ];
      for (const [name, bend] of bent) {
        const { done } = await follow(given, bend);
        // An id of no length, or of more than 1,023 bytes, is seen before anything else.
        const seen = bend.id === undefined ? NOT_SAVED : BAD_ANSWER;
        expect(done, name).toStrictEqual(said(400, seen));
        await db.kysely.deleteFrom("challenges").execute();
        expect(await all("limits"), name).toStrictEqual(before);
      }
      // The browser's id for it is not the one its device signed.
      const asked = optionsOf(await ask("POST /auth/invite/passkey", { token: given }));
      const { answer } = browser.create(asked);
      answer.id = answer.rawId = token();
      expect(await ask("POST /auth/invite/finish", { token: given, answer })).toStrictEqual(
        said(400, NOT_SAVED),
      );
      expect(errors).toStrictEqual([]);
      cookieIn((await follow(given)).done);
    });

    it("X2 an answer with a certificate is refused, in six formats", async () => {
      const crl = "https://crl.example.invalid/list";
      const { token: given } = await link({});
      const { done, answer } = await follow(given, { attestation: certified(crl) });
      expect(done).toStrictEqual(said(400, NOT_SAVED));
      expect(Buffer.from(answer.response.attestationObject, "base64url").includes(crl)).toBe(true);
      const formats = ["fido-u2f", "android-key", "android-safetynet", "tpm", "apple"];
      for (const format of formats) {
        const attestation: Bend["attestation"] = (...of) => [format, certified(crl)(...of)[1]];
        expect((await follow(given, { attestation })).done, format).toStrictEqual(
          said(400, NOT_SAVED),
        );
      }
      expect(await count()).toMatchObject({ people: 0, passkeys: 0 });
    });

    it("X3 each algorithm that is asked for works, and a device that vouches for itself", async () => {
      const bends: Bend[] = [
        { algorithm: "ES256" },
        { algorithm: "EdDSA" },
        { algorithm: "RS256" },
        { attestation: selfAttested },
        { id: randomBytes(1023) },
        { id: randomBytes(16) },
      ];
      for (const [n, bend] of bends.entries()) {
        const { token: given } = await link({ email: `p${n}@b.co` });
        const { passkey, done } = await follow(given, bend);
        cookieIn(done);
        expect(await meOf(cookieIn(await comeIn(passkey)))).toMatchObject({ email: `p${n}@b.co` });
      }
    });

    it("X4 a sign-in is refused for each thing that is not as asked, with one answer", async () => {
      const erin = await join_("erin@b.co");
      const sam = await join_("sam@b.co");
      await db.kysely.deleteFrom("sessions").execute();
      const before = await all("limits");
      const stranger = browser.create({
        ...{ challenge: "", rp: { id: "demo.example.app" }, user: { id: erin.passkey.userHandle } },
      }).passkey;
      const bent: [string, TestPasskey, Bend][] = [
        ...BENT.map(([name, bend]) => [name, erin.passkey, bend] as [string, TestPasskey, Bend]),
        ["the type of a new passkey", erin.passkey, { type: "webauthn.create" }],
        ["another key", erin.passkey, { key: otherKey() }],
        ["a passkey nobody has", stranger, {}],
        ["one person's id, another's key", { ...erin.passkey, key: sam.passkey.key }, {}],
        ["another person's handle", erin.passkey, { userHandle: sam.passkey.userHandle }],
        ["a handle that is nobody's", erin.passkey, { userHandle: "AAAA" }],
      ];
      for (const [name, passkey, bend] of bent) {
        expect(await comeIn(passkey, bend), name).toStrictEqual(said(401, NOT_IN));
        expect(await all("limits"), name).toStrictEqual(before);
      }
      const asked = optionsOf(await ask("POST /auth/passkey", {}));
      const answer = browser.get(erin.passkey, asked);
      answer.response.signature = flip(answer.response.signature);
      expect(await ask("POST /auth/passkey/finish", { answer })).toStrictEqual(said(401, NOT_IN));
      expect(errors).toStrictEqual([]);
      cookieIn(await comeIn(erin.passkey, { userHandle: null }));
      cookieIn(await comeIn(erin.passkey));
    });

    it("X5 an answer that is none is a 400, and uses no challenge up", async () => {
      const { passkey } = await setUp();
      const asked = optionsOf(await ask("POST /auth/passkey", {}));
      const good = browser.get(passkey, asked);
      const { answer: made } = browser.create({ ...asked, rp: { id: "" }, user: { id: "" } });
      const client = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64url");
      const { token: given } = await link({});
      const cases = (answer: typeof good | typeof made): unknown[] => {
        const { response } = answer;
        const parts = Object.keys(response).filter(
          (name) => name !== "transports" && name !== "userHandle",
        );
        return [
          ...[undefined, null, "", "a", 1, true, [], {}, [answer], { ...answer, response: null }],
          ...[
            { ...answer, response: [] },
            { ...answer, response: "a" },
          ],
          ...[undefined, null, 1, "", "a b", "a=", "é", ["a"], "a".repeat(1365)].flatMap((id) => [
            { ...answer, id },
            { ...answer, id, rawId: id },
            { ...answer, rawId: id },
          ]),
          ...[undefined, "", "publickey", ["public-key"]].map((type) => ({ ...answer, type })),
          ...parts.flatMap((name) =>
            [undefined, null, 1, "", "a+b", "a=", {}, ["a"], "a".repeat(10_001)].map((value) => ({
              ...answer,
              response: { ...response, [name]: value },
            })),
          ),
          ...[
            ...["AAAA", Buffer.from("{").toString("base64url"), client(null), client([])],
            ...[client("a"), client({}), client({ challenge: 1 }), client({ challenge: "a" })],
            ...[
              client({ challenge: [asked.challenge] }),
              client({ challenge: `${asked.challenge}=` }),
            ],
          ].map((clientDataJSON) => ({ ...answer, response: { ...response, clientDataJSON } })),
        ];
      };
      for (const answer of [
        ...cases(good),
        ...[1, {}, ["a"], "a".repeat(10_001)].map((userHandle) => ({
          ...good,
          response: { ...good.response, userHandle },
        })),
        made,
      ]) {
        const got = await ask("POST /auth/passkey/finish", { answer });
        expect(got, JSON.stringify(answer)?.slice(0, 200)).toStrictEqual(said(400, BAD_ANSWER));
      }
      for (const answer of [...cases(made), good]) {
        const got = await ask("POST /auth/invite/finish", { token: given, answer });
        expect(got, JSON.stringify(answer)?.slice(0, 200)).toStrictEqual(said(400, BAD_ANSWER));
      }
      expect(await count()).toMatchObject({ challenges: 1, limits: 0 });
      expect(errors).toStrictEqual([]);
      cookieIn(await ask("POST /auth/passkey/finish", { answer: good }));
    });

    it("X6 attestations made of anything at all are a 400, and never a 500", async () => {
      const { token: given } = await link({});
      const deep = Buffer.alloc(7000, 0x81);
      const odd = [
        ...Array.from({ length: 60 }, (_, n) => randomBytes(1 + n * 3)),
        ...[deep, Buffer.from([0xa0]), Buffer.from([0xf6]), Buffer.from("bf", "hex")],
        ...[Buffer.from("a163666d74646e6f6e65", "hex"), Buffer.from("5bffffffffffffffff", "hex")],
      ];
      for (const bytes of odd) {
        const asked = optionsOf(await ask("POST /auth/invite/passkey", { token: given }));
        const { answer } = browser.create(asked);
        answer.response.attestationObject = bytes.toString("base64url");
        const got = await ask("POST /auth/invite/finish", { token: given, answer });
        expect(got, bytes.toString("hex").slice(0, 100)).toStrictEqual(said(400, NOT_SAVED));
      }
      expect(errors).toStrictEqual([]);
    });

    it("X7 of the transports only the known are kept, each once", async () => {
      const { token: given } = await link({});
      const asked = optionsOf(await ask("POST /auth/invite/passkey", { token: given }));
      const { answer } = browser.create(asked);
      answer.response.transports = ["usb", "nfc", "usb", "<b>", 1, null, { a: 1 }];
      const cookie = cookieIn(await ask("POST /auth/invite/finish", { token: given, answer }));
      const { passkeys } = await all();
      expect(passkeys).toMatchObject([{ transports: '["nfc","usb"]', name: null }]);
      const { answer: more } = browser.create(
        optionsOf(await ask("POST /me/passkeys", {}, cookie)),
      );
      (more.response as { transports: unknown }).transports = "usb";
      expect((await ask("POST /me/passkeys/new/finish", { answer: more }, cookie)).status).toBe(
        201,
      );
    });

    // ---- links

    it("L1 an invite makes the person it was for, whole, and is used up", async () => {
      const { id: by } = await setUp();
      const invite = await link({ email: "erin@b.co", role: "publisher", by });
      expect(await ask("POST /auth/invite", { token: invite.token })).toStrictEqual(
        said(200, { kind: "invite", email: "erin@b.co", without_passkey: false }),
      );
      const before = await count();
      const asked = optionsOf(await ask("POST /auth/invite/passkey", { token: invite.token }));
      expect(asked.user).toStrictEqual({
        ...{ id: asked.user.id, name: "erin@b.co", displayName: "erin@b.co" },
      });
      expect(asked.excludeCredentials).toStrictEqual([]);
      clock(MINUTE);
      const { answer } = browser.create(asked);
      const cookie = cookieIn(
        await ask("POST /auth/invite/finish", { token: invite.token, answer }),
      );
      const id = personOf(asked.user.id);
      expect(await meOf(cookie)).toStrictEqual({
        ...{ id, email: "erin@b.co", name: null, role: "publisher" },
      });
      expect(await count()).toStrictEqual({
        ...{ ...before, people: 2, sessions: 2, passkeys: 2, audit: 2 },
      });
      const { people, invites, audit } = await all();
      expect(people).toContainEqual(
        expect.objectContaining({ id, created_by: by, created_at: iso(MINUTE) }),
      );
      expect(invites).toMatchObject([{ id: invite.id, used_at: iso(MINUTE) }]);
      expect(audit).toContainEqual(
        expect.objectContaining({
          ...{ actor: id, action: "invite_used", object: invite.id, detail: "{}", result: "ok" },
        }),
      );
    });

    it("L2 a sign-in link signs its person in as they are, and leaves their passkeys", async () => {
      const erin = await join_("erin@b.co", "viewer");
      const renewal = await signInLink(erin.id, "old@b.co");
      expect(await ask("POST /auth/invite", { token: renewal.token })).toStrictEqual(
        said(200, { kind: "sign_in", email: "erin@b.co", without_passkey: false }),
      );
      // The device that has one of them is told which, so it does not make another (L2).
      const listed = optionsOf(await ask("POST /auth/invite/passkey", { token: renewal.token }));
      expect(listed.excludeCredentials.map(({ id }) => id)).toStrictEqual([erin.passkey.id]);
      await db.kysely.updateTable("people").set({ role: "editor", name: "Erin" }).execute();
      const { passkey, done } = await follow(renewal.token);
      // A handle of its own, holding the same person's id (rule 16).
      expect(passkey.userHandle).not.toBe(erin.passkey.userHandle);
      expect(personOf(passkey.userHandle)).toBe(erin.id);
      expect(await meOf(cookieIn(done))).toStrictEqual({
        ...{ id: erin.id, email: "erin@b.co", name: "Erin", role: "editor" },
      });
      const { audit } = await all();
      expect(audit).toContainEqual(
        expect.objectContaining({ actor: erin.id, action: "link_used", object: renewal.id }),
      );
      cookieIn(await comeIn(erin.passkey));
      cookieIn(await comeIn(passkey));
      expect(await count()).toMatchObject({ people: 1, passkeys: 2 });
      expect(await ask("POST /auth/invite", { token: renewal.token })).toStrictEqual(
        said(410, LINK_USED),
      );
    });

    it("H1 each options asks for a handle of its own, holding the person's id before a dot; a sign-in with any other handle is one 401", async () => {
      // Two options for one person: the handles differ, are at most 64 bytes, and begin with the id.
      const expectHandles = (asked: Options[], who: string) => {
        const [first, second] = asked.map((o) => o.user.id);
        expect(first).not.toBe(second);
        for (const handle of [first, second]) {
          expect(Buffer.from(String(handle), "base64url").length).toBeLessThanOrEqual(64);
          expect(personOf(String(handle))).toBe(who);
        }
      };
      // Setup makes a person for each options it gives, so each handle holds its own person's id.
      const setups = [
        optionsOf(await ask("POST /setup", { code, email: "admin@b.co" })),
        optionsOf(await ask("POST /setup", { code, email: "admin@b.co" })),
      ];
      const [first, second] = setups.map((o) => o.user.id);
      expect(first).not.toBe(second);
      for (const handle of [first, second]) {
        expect(Buffer.from(String(handle), "base64url").length).toBeLessThanOrEqual(64);
        expect(personOf(String(handle))).toMatch(/^[\da-f-]{36}$/);
      }
      const admin = cookieIn(
        await ask("POST /setup/finish", {
          code,
          answer: browser.create(setups[1] as Options).answer,
        }),
      );
      expect(await meOf(admin)).toMatchObject({ id: personOf(String(second)) });
      // An invite makes a person for each options it gives, as setup does: each handle holds its own.
      const invite = await link({ email: "erin@b.co" });
      const invited = [
        optionsOf(await ask("POST /auth/invite/passkey", { token: invite.token })),
        optionsOf(await ask("POST /auth/invite/passkey", { token: invite.token })),
      ];
      const [inviteFirst, inviteSecond] = invited.map((o) => o.user.id);
      expect(inviteFirst).not.toBe(inviteSecond);
      const { answer } = browser.create(invited[1] as Options);
      const erinCookie = cookieIn(
        await ask("POST /auth/invite/finish", { token: invite.token, answer }),
      );
      expect(await meOf(erinCookie)).toMatchObject({ id: personOf(String(inviteSecond)) });
      const sam = await join_("sam@b.co");
      const renewal = await signInLink(sam.id, "sam@b.co");
      const linked = [
        optionsOf(await ask("POST /auth/invite/passkey", { token: renewal.token })),
        optionsOf(await ask("POST /auth/invite/passkey", { token: renewal.token })),
      ];
      expectHandles(linked, sam.id);
      // Account: two options, asked by the signed-in person.
      const own = [
        optionsOf(await ask("POST /me/passkeys", {}, sam.cookie)),
        optionsOf(await ask("POST /me/passkeys", {}, sam.cookie)),
      ];
      expectHandles(own, sam.id);
      // Sign-in: a handle with no dot, an empty one, and junk are each one 401, and the passkey's own signs in.
      for (const [name, userHandle] of [
        ["no dot, the id alone", Buffer.from(sam.id).toString("base64url")],
        ["an empty one", ""],
        ["junk", "a="],
      ] as const) {
        expect(await comeIn(sam.passkey, { userHandle }), name).toStrictEqual(said(401, NOT_IN));
      }
      cookieIn(await comeIn(sam.passkey));
      expect(errors).toStrictEqual([]);
    });

    it("L3 every other link has one of two answers, the same at each step", async () => {
      const [erin, held, gone] = [
        await join_("erin@b.co"),
        await join_("held@b.co"),
        await join_("gone@b.co"),
      ];
      await hold(held.id);
      await remove(gone.id);
      const used = await link({ email: "used@b.co" });
      cookieIn((await follow(used.token)).done);
      const lapsed = await link({ email: "used2@b.co" });
      cookieIn((await follow(lapsed.token)).done);
      await db.kysely
        .updateTable("invites")
        .set({ expires_at: iso(-1) })
        .where("id", "=", lapsed.id)
        .execute();
      const cancelled = await link({ email: "c@b.co" });
      await db.kysely.deleteFrom("invites").where("id", "=", cancelled.id).execute();
      const cases: [string, unknown, unknown][] = [
        ["used", used.token, INVITE_USED],
        ["used, and since expired", lapsed.token, INVITE_USED],
        ["expired this moment", (await link({ email: "e@b.co", ms: 0 })).token, OVER],
        ["expired", (await link({ email: "e@b.co", ms: -DAY })).token, OVER],
        ["cancelled", cancelled.token, OVER],
        ["unknown", token(), OVER],
        ["an address with an account", (await link({ email: "erin@b.co" })).token, OVER],
        ["an address that is held", (await link({ email: "held@b.co" })).token, OVER],
        ["somebody held", (await signInLink(held.id)).token, OVER],
        ["somebody removed", (await signInLink(gone.id)).token, OVER],
        ["nobody at all", (await signInLink(randomUUID())).token, OVER],
        ["its hash", sha(used.token), OVER],
        ["", "", OVER],
        ["no text", undefined, OVER],
        ["a list", [used.token], OVER],
        ["a longer one", `${used.token}a`, OVER],
        ["one with a line break", `${used.token}\n`, OVER],
      ];
      const bad = await link({ email: "e2@b.co" });
      await db.kysely.updateTable("invites").set({ expires_at: "soon" }).where("id", "=", bad.id).execute(); // prettier-ignore
      cases.push(["a time that is none", bad.token, OVER]);
      const { answer } = browser.create({ challenge: token(), rp: {}, user: { id: "" } });
      const before = await all("limits");
      for (const [name, given, body] of cases) {
        for (const step of ["", "/passkey", "/finish"]) {
          expect(
            await ask(`POST /auth/invite${step}`, { token: given, answer }),
            `${name} ${step}`,
          ).toStrictEqual(said(410, body));
        }
      }
      expect(await all("limits")).toStrictEqual(before);
      // An address whose person is removed is free again.
      const back = await link({ email: "gone@b.co" });
      const { done } = await follow(back.token);
      expect(await meOf(cookieIn(done))).not.toMatchObject({ id: gone.id });
      expect(await meOf(erin.cookie)).toMatchObject({ id: erin.id });
    });

    it("L4 browsers that race one link: one wins, and nothing of the others is left", async () => {
      const erin = await join_("erin@b.co");
      const before = await count();
      for (const made of [await link({ email: "new@b.co" }), await signInLink(erin.id)]) {
        const answers = [];
        for (let n = 0; n < 6; n += 1) {
          const asked = optionsOf(await ask("POST /auth/invite/passkey", { token: made.token }));
          answers.push(browser.create(asked).answer);
        }
        const sites = [cms, other()];
        const done = await Promise.all(
          answers.map((answer, n) =>
            ask("POST /auth/invite/finish", { token: made.token, answer }, undefined, {
              on: sites[n % 2] as Cms,
            }),
          ),
        );
        expect(done.map(({ status }) => status).sort()).toStrictEqual([200, ...Array(5).fill(410)]);
      }
      expect(await count()).toStrictEqual({
        ...before,
        ...{ people: 2, passkeys: 3, sessions: 3, audit: 3, invites: 3 },
      });
    });

    it("L5 what changed while the prompt was open is looked at again", async () => {
      const erin = await join_("erin@b.co");
      type Change = (id: string) => Promise<unknown>;
      const gain: Change = () =>
        addPerson(two.kysely, { email: "new@b.co", name: null, role: "viewer", by: "system:test" });
      const cancel: Change = (id) =>
        two.kysely.deleteFrom("invites").where("id", "=", id).execute();
      const changes: [string, () => Promise<{ id: string; token: string }>, Change][] = [
        ["cancelled", () => link({ email: "c@b.co" }), cancel],
        ["expired", () => link({ email: "e@b.co", ms: MINUTE }), async () => clock(MINUTE)],
        ["held", () => signInLink(erin.id), () => hold(erin.id)],
        ["removed", () => signInLink(erin.id), () => remove(erin.id)],
        ["gained an account", () => link({ email: "new@b.co" }), gain],
      ];
      for (const [name, make, change] of changes) {
        clock(0);
        await two.kysely.updateTable("people").set({ held: 0 }).execute();
        const made = await make();
        const asked = optionsOf(await ask("POST /auth/invite/passkey", { token: made.token }));
        const { answer } = browser.create(asked);
        await change(made.id);
        const before = await all("limits");
        const got = await ask("POST /auth/invite/finish", { token: made.token, answer });
        expect(got, name).toStrictEqual(said(410, OVER));
        expect(await all("limits"), name).toStrictEqual(before);
      }
    });

    /** Runs `change` on another connection right before the site's next transaction opens. */
    function beforeCommit(change: () => Promise<unknown>) {
      const { client } = db;
      const open = client.transaction.bind(client);
      vi.spyOn(client, "transaction").mockImplementationOnce((async (mode: "write") => {
        await change();
        return open(mode);
      }) as typeof client.transaction);
    }

    it("L6 and again inside the transaction: the moment after every look is closed", async () => {
      const erin = await join_("erin@b.co");
      const sam = await join_("sam@b.co");
      const refused: [string, () => Promise<Said>, () => Promise<unknown>, Said][] = [];
      const invite = await link({ email: "new@b.co" });
      const renewal = await signInLink(erin.id);
      const start = async (given: string) => {
        const asked = optionsOf(await ask("POST /auth/invite/passkey", { token: given }));
        const { answer } = browser.create(asked);
        return () => ask("POST /auth/invite/finish", { token: given, answer });
      };
      const free = () => two.kysely.updateTable("people").set({ held: 0 }).execute();
      const added = async () => {
        const { answer } = browser.create(
          optionsOf(await ask("POST /me/passkeys", {}, sam.cookie)),
        );
        return () => ask("POST /me/passkeys/new/finish", { answer }, sam.cookie);
      };
      const signedIn = async (passkey: TestPasskey) => {
        const answer = browser.get(passkey, optionsOf(await ask("POST /auth/passkey", {})));
        return () => ask("POST /auth/passkey/finish", { answer });
      };
      const samPasskeys = () =>
        two.kysely.deleteFrom("passkeys").where("person_id", "=", sam.id).execute();
      refused.push(
        [
          "an invite cancelled",
          await start(invite.token),
          () => two.kysely.deleteFrom("invites").where("id", "=", invite.id).execute(),
          said(410, OVER),
        ],
        ["a link's person held", await start(renewal.token), () => hold(erin.id), said(410, OVER)],
        ["a sign-in held", await signedIn(erin.passkey), () => hold(erin.id), said(401, NOT_IN)],
        ["an adding held", await added(), () => hold(sam.id), said(401, NOBODY)],
        [
          "an adding signed out",
          await added(),
          () => endSessionsOf(two.kysely, sam.id),
          said(401, NOBODY),
        ],
        ["a passkey removed", await signedIn(sam.passkey), samPasskeys, said(401, NOT_IN)],
      );
      for (const [name, run, change, answer] of refused) {
        await free();
        const [people, before] = [(await all()).people, await count()];
        beforeCommit(change);
        expect(await run(), name).toStrictEqual(answer);
        const now = await count();
        expect(now.people, name).toBe(before.people);
        expect(now.audit, name).toBe(before.audit);
        expect(Number(now.passkeys), name).toBeLessThanOrEqual(Number(before.passkeys));
        expect(Number(now.sessions), name).toBeLessThanOrEqual(Number(before.sessions));
        expect(people).toHaveLength(2);
      }
    });

    it("L7 in a browser signed in as somebody else it goes to the link's person", async () => {
      const admin = await setUp();
      const { token: given } = await link({ email: "erin@b.co", role: "viewer" });
      const { done } = await follow(given, {}, admin.cookie);
      const cookie = cookieIn(done);
      expect(await meOf(cookie)).toMatchObject({ email: "erin@b.co", role: "viewer" });
      // The browser holds one session, so the admin's ended; and the admin has no new passkey.
      expect(await meOf(admin.cookie)).toBe(401);
      expect(await mine(cookieIn(await comeIn(admin.passkey)))).toHaveLength(1);
    });

    it("L8 a sign-in link used, or a passkey removed, ends the person's other unused sign-in links; nobody else's", async () => {
      const erin = await join_("erin@b.co");
      const sam = await join_("sam@b.co");
      const [older, newer] = [await signInLink(erin.id), await signInLink(erin.id)];
      const samsLink = await signInLink(sam.id, "x@b.co");
      const invite = await link({ email: "new@b.co" });
      cookieIn((await follow(newer.token)).done);
      expect(await ask("POST /auth/invite", { token: older.token })).toStrictEqual(said(410, OVER));
      expect(await ask("POST /auth/invite", { token: samsLink.token })).toStrictEqual(
        said(200, { kind: "sign_in", email: "sam@b.co", without_passkey: false }),
      );
      expect(await ask("POST /auth/invite", { token: invite.token })).toStrictEqual(
        said(200, { kind: "invite", email: "new@b.co", without_passkey: false }),
      );
      // A finish that fails deletes none: the audit row is planted to fail.
      const pending = await signInLink(erin.id);
      await two.client.execute(
        "create trigger planted before insert on audit begin select raise(abort, 'planted'); end",
      );
      expect((await follow(pending.token)).done.status).toBe(500);
      await two.client.execute("drop trigger planted");
      expect(await ask("POST /auth/invite", { token: pending.token })).toStrictEqual(
        said(200, { kind: "sign_in", email: "erin@b.co", without_passkey: false }),
      );
      // A removal of one of her passkeys ends the links she has not used.
      const waiting = await signInLink(erin.id);
      const [first] = await mine(erin.cookie);
      expect(await ask(`DELETE /me/passkeys/${first?.id}`, undefined, erin.cookie)).toStrictEqual(
        said(200, {}),
      );
      expect(await ask("POST /auth/invite", { token: waiting.token })).toStrictEqual(
        said(410, OVER),
      );
      expect(await ask("POST /auth/invite", { token: samsLink.token })).toStrictEqual(
        said(200, { kind: "sign_in", email: "sam@b.co", without_passkey: false }),
      );
    });

    it("Z1 a used link keeps saying it was used when the person's others are ended; a removal refused ends none", async () => {
      const erin = await join_("erin@b.co");
      const used = await signInLink(erin.id);
      const waiting = await signInLink(erin.id);
      const [only] = await mine(erin.cookie);
      // Refused, with 409 and with 404: no link ends.
      expect(await ask(`DELETE /me/passkeys/${only?.id}`, undefined, erin.cookie)).toStrictEqual(
        said(409, ONLY),
      );
      expect(
        await ask(`DELETE /me/passkeys/${randomUUID()}`, undefined, erin.cookie),
      ).toStrictEqual(said(404, NO_PASSKEY));
      const here = said(200, { kind: "sign_in", email: "erin@b.co", without_passkey: false });
      expect(await ask("POST /auth/invite", { token: waiting.token })).toStrictEqual(here);
      // The used link is used now: it ends the waiting one, and keeps saying it was used.
      const cookie = cookieIn((await follow(used.token)).done);
      const last = await signInLink(erin.id);
      // A removal whose audit row fails ends no link: the deletion is in its transaction.
      await two.client.execute(
        "create trigger planted before insert on audit begin select raise(abort, 'planted'); end",
      );
      expect((await ask(`DELETE /me/passkeys/${only?.id}`, undefined, cookie)).status).toBe(500);
      await two.client.execute("drop trigger planted");
      expect(await ask("POST /auth/invite", { token: last.token })).toStrictEqual(here);
      // And one whose links cannot be ended keeps the passkey.
      await two.client.execute(
        "create trigger planted before delete on invites begin select raise(abort, 'planted'); end",
      );
      expect((await ask(`DELETE /me/passkeys/${only?.id}`, undefined, cookie)).status).toBe(500);
      await two.client.execute("drop trigger planted");
      expect(await mine(cookie)).toHaveLength(2);
      expect(await ask(`DELETE /me/passkeys/${only?.id}`, undefined, cookie)).toStrictEqual(
        said(200, {}),
      );
      expect(await ask("POST /auth/invite", { token: used.token })).toStrictEqual(
        said(410, LINK_USED),
      );
      expect(await ask("POST /auth/invite", { token: last.token })).toStrictEqual(said(410, OVER));
    });

    // ---- signing in

    it("S1 a passkey signs its person in, names nobody before, and is marked and logged", async () => {
      const erin = await join_("erin@b.co");
      const first = await ask("POST /auth/passkey", {});
      const asked = optionsOf(first);
      expect(first).toStrictEqual(
        said(200, {
          options: {
            ...{ rpId: "demo.example.app", challenge: asked.challenge, timeout: 300_000 },
            userVerification: "required",
          },
        }),
      );
      clock(MINUTE);
      const answer = browser.get(erin.passkey, asked, { counter: 5 });
      const cookie = cookieIn(await ask("POST /auth/passkey/finish", { answer }, erin.cookie));
      expect(await meOf(cookie)).toMatchObject({ id: erin.id });
      // Signing in ends the session the browser had.
      expect(await meOf(erin.cookie)).toBe(401);
      const { passkeys, audit } = await all();
      expect(passkeys).toMatchObject([{ counter: 5, last_used_at: iso(MINUTE) }]);
      const { id } = passkeys?.[0] as { id: string };
      expect(
        audit?.filter((row) => (row as { action: string }).action === "signed_in"),
      ).toMatchObject([
        {
          ...{ actor: erin.id, at: iso(MINUTE), object: id, detail: '{"how":"passkey"}' },
          result: "ok",
        },
      ]);
    });

    it("S2 held and removed people are the same 401, and leave no trace", async () => {
      const [erin, sam] = [await join_("erin@b.co"), await join_("sam@b.co")];
      await hold(erin.id);
      await remove(sam.id);
      const before = await all("limits");
      for (const { passkey } of [erin, sam]) {
        expect(await comeIn(passkey)).toStrictEqual(said(401, NOT_IN));
        expect(await all("limits")).toStrictEqual(before);
      }
    });

    it("S3 a counter that stands still or goes back is refused; one that never counts is not", async () => {
      const { passkey } = await setUp();
      for (const counter of [0, 0, 1, 2, 9]) cookieIn(await comeIn(passkey, { counter }));
      for (const counter of [9, 8, 1, 0]) {
        expect(await comeIn(passkey, { counter }), `${counter}`).toStrictEqual(said(401, NOT_IN));
      }
      cookieIn(await comeIn(passkey, { counter: 10 }));
      // Two copies of one passkey at once: both read 10, and only one may move it to 11.
      const answers = [];
      for (let n = 0; n < 4; n += 1) {
        const asked = optionsOf(await ask("POST /auth/passkey", {}));
        answers.push(browser.get(passkey, asked, { counter: 11 }));
      }
      const sites = [cms, other()];
      const done = await Promise.all(
        answers.map((answer, n) =>
          ask("POST /auth/passkey/finish", { answer }, undefined, { on: sites[n % 2] as Cms }),
        ),
      );
      expect(done.map(({ status }) => status).sort()).toStrictEqual([200, 401, 401, 401]);
    });

    // ---- one's own passkeys

    it("O1 lists, adds and removes one's own, and only shows our ids", async () => {
      const erin = await join_("erin@b.co");
      const sam = await join_("sam@b.co");
      clock(MINUTE);
      const { passkey, done } = await add(erin.cookie, "  Laptop  ");
      const [first, second, ...more] = await mine(erin.cookie);
      expect(done).toStrictEqual(said(201, { id: second?.id }));
      expect([first, second, more]).toStrictEqual([
        { id: first?.id, name: null, created_at: iso(0), last_used_at: null },
        { id: second?.id, name: "Laptop", created_at: iso(MINUTE), last_used_at: null },
        [],
      ]);
      const asked = optionsOf(await ask("POST /me/passkeys", {}, erin.cookie));
      expect(new Set(asked.excludeCredentials)).toStrictEqual(
        new Set([erin.passkey, passkey].map(({ id }) => ({ id, type: "public-key" }))),
      );
      expect(asked.user.id).not.toBe(erin.passkey.userHandle);
      expect(personOf(asked.user.id)).toBe(erin.id);

      const elsewhere = cookieIn(await comeIn(passkey));
      const [theirs] = await mine(sam.cookie);
      const before = await all("limits");
      for (const id of [String(theirs?.id), randomUUID(), erin.passkey.id, "a"]) {
        expect(await ask(`DELETE /me/passkeys/${id}`, undefined, erin.cookie)).toStrictEqual(
          said(404, NO_PASSKEY),
        );
      }
      expect(await all("limits")).toStrictEqual(before);
      // Sam has one passkey: an id that is none of his is a 404, not the last-one 409.
      expect(await ask(`DELETE /me/passkeys/${randomUUID()}`, undefined, sam.cookie)).toStrictEqual(
        said(404, NO_PASSKEY),
      );
      expect(await ask(`DELETE /me/passkeys/${first?.id}`, undefined, erin.cookie)).toStrictEqual(
        said(200, {}),
      );
      // The other browser's session is over, this one's and the other person's are not.
      expect(await meOf(elsewhere)).toBe(401);
      expect(await meOf(erin.cookie)).toMatchObject({ id: erin.id });
      expect(await meOf(sam.cookie)).toMatchObject({ id: sam.id });
      expect(await comeIn(erin.passkey)).toStrictEqual(said(401, NOT_IN));
      cookieIn(await comeIn(passkey));
      const { audit } = await all();
      const mineOnly = (audit as { actor: string; action: string; object: string }[])
        .filter(({ actor, action }) => actor === erin.id && action.startsWith("passkey"))
        .map(({ action, object }) => [action, object]);
      expect(mineOnly).toStrictEqual(
        expect.arrayContaining([
          ["passkey_added", second?.id],
          ["passkey_removed", first?.id],
        ]),
      );
      expect(mineOnly).toHaveLength(2);
    });

    it("O2 the only one stays, and removals at once leave one", async () => {
      const erin = await join_("erin@b.co");
      const [only] = await mine(erin.cookie);
      const before = await all();
      expect(await ask(`DELETE /me/passkeys/${only?.id}`, undefined, erin.cookie)).toStrictEqual(
        said(409, ONLY),
      );
      expect(await all()).toStrictEqual(before);
      for (let round = 0; round < 5; round += 1) {
        while ((await mine(erin.cookie)).length < 3) await add(erin.cookie);
        const sites = [cms, other()];
        const done = await Promise.all(
          (await mine(erin.cookie)).map(({ id }, n) =>
            ask(`DELETE /me/passkeys/${id}`, undefined, erin.cookie, { on: sites[n % 2] as Cms }),
          ),
        );
        expect(done.map(({ status }) => status).sort()).toStrictEqual([200, 200, 409]);
        expect(await mine(erin.cookie)).toHaveLength(1);
      }
    });

    it("O3 adding and removing need a session that started in the last 15 minutes", async () => {
      const erin = await join_("erin@b.co");
      const second = await add(erin.cookie);
      const start = 0;
      clock(start + 15 * MINUTE - 1);
      const asked = optionsOf(await ask("POST /me/passkeys", {}, erin.cookie));
      const { answer } = browser.create(asked);
      clock(start + 15 * MINUTE);
      const before = await all("sessions", "limits");
      const [first] = await mine(erin.cookie);
      const tries = () =>
        Promise.all([
          ask("POST /me/passkeys", {}, erin.cookie),
          ask("POST /me/passkeys/new/finish", { answer }, erin.cookie),
          ask(`DELETE /me/passkeys/${first?.id}`, undefined, erin.cookie),
        ]);
      expect(await tries()).toStrictEqual([1, 2, 3].map(() => said(403, AGAIN)));
      // Staying signed in does not make it young.
      expect((await ask("POST /auth/stay", undefined, erin.cookie)).status).toBe(200);
      expect(await tries()).toStrictEqual([1, 2, 3].map(() => said(403, AGAIN)));
      expect(await all("sessions", "limits")).toStrictEqual(before);
      const cookie = cookieIn(await comeIn(second.passkey, {}, erin.cookie));
      expect(await ask(`DELETE /me/passkeys/${first?.id}`, undefined, cookie)).toStrictEqual(
        said(200, {}),
      );
      expect((await add(cookie)).done.status).toBe(201);
    });

    it("O4 nobody has more than 20, by a link or by two at once", async () => {
      const erin = await join_("erin@b.co");
      const [held] = (await all()).passkeys as Record<string, unknown>[];
      for (let n = 0; n < 18; n += 1) {
        await db.kysely
          .insertInto("passkeys")
          .values({ ...held, id: randomUUID(), credential_id: token() } as never)
          .execute();
      }
      const answers = [];
      for (let n = 0; n < 3; n += 1) {
        const asked = optionsOf(await ask("POST /me/passkeys", {}, erin.cookie));
        answers.push(browser.create(asked).answer);
      }
      const renewal = await signInLink(erin.id);
      const asked = optionsOf(await ask("POST /auth/invite/passkey", { token: renewal.token }));
      const late = browser.create(asked).answer;
      const sites = [cms, other()];
      const done = await Promise.all(
        answers.map((answer, n) =>
          ask("POST /me/passkeys/new/finish", { answer }, erin.cookie, { on: sites[n % 2] as Cms }),
        ),
      );
      expect(done.map(({ status }) => status).sort()).toStrictEqual([201, 409, 409]);
      expect(await mine(erin.cookie)).toHaveLength(20);
      const full = said(409, TWENTY);
      expect(await ask("POST /me/passkeys", {}, erin.cookie)).toStrictEqual(full);
      const body = { token: renewal.token, answer: late };
      expect(await ask("POST /auth/invite/passkey", body)).toStrictEqual(full);
      expect(await ask("POST /auth/invite/finish", body)).toStrictEqual(full);
      expect((await all()).invites).toContainEqual(
        expect.objectContaining({ id: renewal.id, used_at: null }),
      );
    });

    it("O5 a name is trimmed, may be left out, and is refused before anything is spent", async () => {
      const { cookie } = await setUp();
      const asked = optionsOf(await ask("POST /me/passkeys", {}, cookie));
      const { answer } = browser.create(asked);
      for (const name of [
        "a\nb",
        "a\0b",
        "\u202eabc",
        "\u200b",
        "a".repeat(61),
        1,
        {},
        ["a"],
        false,
      ]) {
        const got = await ask("POST /me/passkeys/new/finish", { answer, name }, cookie);
        const nul = name === "a\0b";
        expect(got, JSON.stringify(name)).toStrictEqual(
          said(
            400,
            nul ? error("bad_text", "This text has a character that is none.", "name") : BAD_NAME,
          ),
        );
      }
      expect((await ask("POST /me/passkeys/new/finish", { answer, name: "😀".repeat(60) }, cookie)).status).toBe(201); // prettier-ignore
      for (const name of [null, "", "  ", undefined]) {
        expect((await add(cookie, name)).done.status).toBe(201);
      }
      expect(
        (await mine(cookie)).map((row) => (row as { name?: string }).name).sort(),
      ).toStrictEqual([...Array(5).fill(null), "😀".repeat(60)].sort());
    });

    it("O6 a passkey that is saved already is refused, whoever's it is", async () => {
      const erin = await join_("erin@b.co");
      const sam = await join_("sam@b.co");
      const before = await all("limits", "invites");
      const id = Buffer.from(erin.passkey.id, "base64url");
      for (const { cookie } of [erin, sam]) {
        expect((await add(cookie, null, { id })).done).toStrictEqual(said(409, KNOWN));
      }
      const { token: given } = await link({ email: "new@b.co" });
      expect((await follow(given, { id })).done).toStrictEqual(said(409, KNOWN));
      expect(await all("limits", "invites")).toStrictEqual(before);
      expect(await meOf(cookieIn(await comeIn(erin.passkey)))).toMatchObject({ id: erin.id });
    });

    it("O7 they need a person who is signed in, of any role; a token is refused everywhere", async () => {
      const lines = [
        "GET /me/passkeys",
        "POST /me/passkeys",
        "POST /me/passkeys/new/finish",
        `DELETE /me/passkeys/${randomUUID()}`,
      ];
      for (const line of lines) expect(await ask(line)).toStrictEqual(said(401, NOBODY));
      for (const role of ["viewer", "editor", "publisher", "admin"] as const) {
        const { cookie } = await join_(`${role}@b.co`, role);
        expect((await add(cookie)).done.status, role).toBe(201);
        const [first] = await mine(cookie);
        expect((await ask(`DELETE /me/passkeys/${first?.id}`, undefined, cookie)).status).toBe(200);
      }
      const { cookie, id } = await join_("held@b.co");
      const before = await all("limits");
      const Authorization = "Bearer some-token";
      for (const line of lines) {
        expect((await ask(line, undefined, cookie, { Authorization })).body).toStrictEqual(NOBODY);
      }
      for (const path of ["", "/passkey", "/finish"]) {
        for (const step of [`/auth/invite${path}`, `/auth/passkey${path}`]) {
          if (step === "/auth/passkey/passkey") continue;
          expect(await ask(`POST ${step}`, {}, undefined, { Authorization })).toStrictEqual(
            said(403, NO_TOKEN),
          );
        }
      }
      for (const step of ["/setup", "/setup/finish"]) {
        expect(await ask(`POST ${step}`, { code }, undefined, { Authorization })).toStrictEqual(
          said(403, NO_TOKEN),
        );
      }
      await hold(id);
      for (const line of lines) {
        expect(await ask(line, undefined, cookie)).toStrictEqual(said(401, NOBODY));
      }
      await two.kysely.updateTable("people").set({ held: 0 }).execute();
      expect(await all("limits")).toStrictEqual(before);
    });

    // ---- limits

    const NF = "x-nf-client-connection-ip";
    const from = (address: string) => ({ [NF]: address });

    it("M1 an address has 300 tries in 10 minutes, over all the routes; another is untouched", async () => {
      const { passkey } = await setUp();
      const here = from("203.0.113.9");
      const key = `sign-in:${sha("203.0.113.9")}`;
      const steps: [string, unknown][] = [
        ["/auth/invite", { token: token() }],
        ["/auth/invite/passkey", { token: token() }],
        ["/auth/passkey", {}],
      ];
      for (const [path, body] of steps) await ask(`POST ${path}`, body, undefined, here);
      const asked = optionsOf(await ask("POST /auth/passkey", {}, undefined, here));
      const answer = browser.get(passkey, asked);
      const { answer: made } = browser.create({ ...asked, user: { id: "" }, rp: { id: "" } });
      steps.push(["/auth/passkey/finish", { answer }]);
      steps.push(["/auth/invite/finish", { token: token(), answer: made }]);
      const limits = async () => (await all()).limits;
      expect(await limits()).toStrictEqual([{ key, count: 4, window_ends_at: iso(10 * MINUTE) }]);
      await db.kysely.updateTable("limits").set({ count: 299 }).execute();
      optionsOf(await ask("POST /auth/passkey", {}, undefined, here));
      const before = await all();
      for (const [path, body] of steps) {
        expect(await ask(`POST ${path}`, body, undefined, here), path).toStrictEqual(
          said(429, TOO_MANY, "600"),
        );
      }
      expect(await all()).toStrictEqual(before);
      const there = from("203.0.113.10");
      cookieIn(await ask("POST /auth/passkey/finish", { answer }, undefined, there));
      clock(10 * MINUTE);
      optionsOf(await ask("POST /auth/passkey", {}, undefined, here));
    });

    it("M2 adding a passkey counts too", async () => {
      const { cookie } = await setUp();
      const here = from("203.0.113.9");
      optionsOf(await ask("POST /me/passkeys", {}, cookie, here));
      await db.kysely.updateTable("limits").set({ count: 300 }).execute();
      expect(await ask("POST /me/passkeys", {}, cookie, here)).toStrictEqual(
        said(429, TOO_MANY, "600"),
      );
    });

    it("M3 ten wrong codes from an address, at once too; a right one is not counted", async () => {
      const here = from("203.0.113.9");
      const email = "admin@b.co";
      for (let n = 0; n < 12; n += 1) {
        optionsOf(await ask("POST /setup", { code, email }, undefined, here));
      }
      expect((await all()).limits).toMatchObject([{ count: 0 }]);
      const wrong = await Promise.all(
        Array.from(
          { length: 14 },
          (_, n) =>
          ask(`POST /setup${n % 2 === 0 ? "" : "/finish"}`, {
            ...{ code: token(), email },
            answer: browser.create({ challenge: token(), rp: {}, user: { id: "" } }).answer,
          }, undefined, here), // prettier-ignore
        ),
      );
      expect(wrong.map(({ status }) => status).sort()).toStrictEqual([
        ...Array(10).fill(403),
        ...Array(4).fill(429),
      ]);
      expect(await ask("POST /setup", { code, email }, undefined, here)).toStrictEqual(
        said(429, TOO_MANY, "600"),
      );
      // Nobody else is shut out, and signing in has a count of its own.
      optionsOf(await ask("POST /setup", { code, email }, undefined, from("203.0.113.10")));
      optionsOf(await ask("POST /auth/passkey", {}, undefined, here));
      clock(10 * MINUTE);
      optionsOf(await ask("POST /setup", { code, email }, undefined, here));
    });

    it("M4 with no address nothing is counted, so nobody can shut the others out", async () => {
      for (const headers of [{}, from("nonsense"), { "x-forwarded-for": "203.0.113.9" }]) {
        for (let n = 0; n < 12; n += 1) {
          const got = await ask("POST /setup", { code: "a", email: "a@b.co" }, undefined, headers);
          expect(got.status).toBe(403);
        }
        optionsOf(await ask("POST /auth/passkey", {}, undefined, headers));
      }
      expect(await count()).toMatchObject({ limits: 0 });
    });

    it("M5 one IPv6 network is one address", async () => {
      for (const address of ["2001:db8:1:2::1", "2001:DB8:1:2:ffff::9"]) {
        optionsOf(await ask("POST /auth/passkey", {}, undefined, from(address)));
      }
      optionsOf(await ask("POST /auth/passkey", {}, undefined, from("2001:db8:1:3::1")));
      expect((await all()).limits).toHaveLength(2);
    });

    it("M6 a passkey route reads at most 100,000 bytes, with or without Content-Length; an honest RS256 answer passes", async () => {
      // A body of exactly `size` bytes: its one key is a pad.
      const sized = (size: number) => {
        const [head, tail] = ['{"pad":"', '"}'];
        return `${head}${"x".repeat(size - head.length - tail.length)}${tail}`;
      };
      const send = (request: Request) =>
        cms.handle({
          event: { url: new URL(request.url), request },
          resolve: () => Promise.reject(new Error("resolve ran")),
        } as unknown as Parameters<Cms["handle"]>[0]);
      const sent = async (path: string, text: string, cookie?: string) => {
        const answer = await ask(`POST ${path}`, text, cookie);
        return [answer.status, answer.body];
      };
      const tooLarge = [413, error("too_large", "Send at most 100000 bytes.")];
      // Setup is open until the first admin: its two routes are checked before anybody is made.
      for (const path of ["/auth/passkey/finish", "/setup/finish"]) {
        expect(await sent(path, sized(100_001)), path).toStrictEqual(tooLarge);
        // The limit itself is read: what is left is the answer's to refuse.
        expect(await sent(path, sized(100_000)), path).toStrictEqual([400, BAD_ANSWER]);
      }
      // The same without a Content-Length: a stream, so the count is of bytes as they come.
      for (const path of ["/auth/passkey/finish", "/setup/finish"]) {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(sized(100_001)));
            controller.close();
          },
        });
        const request = new Request(`${EDITOR}${API}${path}`, {
          method: "POST",
          headers: { Origin: EDITOR, "Content-Type": "application/json" },
          body: stream,
          duplex: "half",
        } as RequestInit);
        expect(request.headers.has("content-length"), path).toBe(false);
        const answer = await send(request);
        expect([answer.status, await answer.json()], path).toStrictEqual(tooLarge);
      }
      // An RS256 passkey's answer is honest, and far below the limit.
      const asked = optionsOf(await ask("POST /setup", { code, email: "rs@b.co" }));
      const { passkey, answer } = browser.create(asked, { algorithm: "RS256" });
      const cookie = cookieIn(await ask("POST /setup/finish", { code, answer }));
      cookieIn(await comeIn(passkey));
      expect(await sent("/me/passkeys/new/finish", sized(100_001), cookie)).toStrictEqual(tooLarge);
    });

    // ---- what is left behind

    it("A1 no address, token, hash, code or credential's id is in the audit, an error or a report", async () => {
      const secrets: Record<string, string> = { code, "code's hash": sha(code) };
      const answers: string[] = [];
      const ask_ = async (...of: Parameters<typeof ask>) => {
        const got = await ask(...of);
        answers.push(JSON.stringify({ ...got.body as object, options: undefined, email: undefined })); // prettier-ignore
        const [cookie] = got.set;
        if (cookie !== undefined) {
          const value = SET.exec(cookie)?.[1] ?? "";
          secrets[`session ${answers.length}`] = value;
          secrets[`session's hash ${answers.length}`] = sha(value);
        }
        return got;
      };
      const plant = (options: Options, passkey?: TestPasskey) => {
        const n = Object.keys(secrets).length;
        secrets[`challenge ${n}`] = options.challenge;
        secrets[`challenge's hash ${n}`] = sha(options.challenge);
        if (passkey !== undefined) secrets[`credential ${n}`] = passkey.id;
      };
      const start = async (line: string, body: unknown, cookie?: string) => {
        const asked = optionsOf(await ask_(line, body, cookie));
        const made = browser.create(asked);
        plant(asked, made.passkey);
        return made;
      };
      secrets.address = "admin.secret@b.co";
      secrets["erin's address"] = "erin.secret@b.co";
      const first = await start("POST /setup", { code, email: secrets.address });
      const admin = cookieIn(await ask_("POST /setup/finish", { code, answer: first.answer }));
      const id = personOf(first.passkey.userHandle);
      const made = [await link({ email: "erin.secret@b.co", by: id }), await signInLink(id)];
      for (const { token: given } of made) {
        secrets[`token ${given}`] = given;
        secrets[`token's hash ${given}`] = sha(given);
        const next = await start("POST /auth/invite/passkey", { token: given });
        const body = { token: given, answer: next.answer };
        cookieIn(await ask_("POST /auth/invite/finish", body));
        await ask_("POST /auth/invite/finish", body);
      }
      const more = await start("POST /me/passkeys", {}, admin);
      const { body } = await ask_("POST /me/passkeys/new/finish", { answer: more.answer }, admin);
      await ask_(`DELETE /me/passkeys/${(body as { id: string }).id}`, undefined, admin);
      const signing = async (bend: Bend) => {
        const asked = optionsOf(await ask_("POST /auth/passkey", {}));
        plant(asked);
        const answer = browser.get(first.passkey, asked, bend);
        return ask_("POST /auth/passkey/finish", { answer });
      };
      cookieIn(await signing({}));
      expect((await signing({ uv: false })).status).toBe(401);
      expect((await signing({ origin: "https://evil.example" })).status).toBe(401);
      // And everything that fails for a reason of ours: each step, with its table refusing writes.
      const invite = await link({ email: "sam@b.co" });
      for (const table of ["passkeys", "audit", "sessions", "challenges", "people"]) {
        await two.client.execute(
          `create trigger planted before insert on ${table} begin select raise(abort, 'planted'); end`,
        );
        const asked = await ask_("POST /auth/invite/passkey", { token: invite.token });
        if (asked.status === 200) {
          const { options } = asked.body as { options: Options };
          const { answer, passkey } = browser.create(options);
          plant(options, passkey);
          const got = await ask_("POST /auth/invite/finish", { token: invite.token, answer });
          expect(got, table).toStrictEqual(said(500, FAILED));
        } else expect([table, asked.status]).toStrictEqual(["challenges", 500]);
        await two.client.execute("drop trigger planted");
      }
      expect(errors).toHaveLength(5);
      cookieIn((await follow(invite.token)).done);

      const { audit } = await all();
      expect((audit as { action: string }[]).map(({ action }) => action).sort()).toStrictEqual([
        ...["invite_used", "invite_used", "link_used", "passkey_added", "passkey_removed"],
        ...["setup_used", "signed_in"],
      ]);
      const reports = errors.map((thrown) => {
        const { message, stack, cause } = thrown as Error;
        return [String(thrown), message, stack, String(cause), JSON.stringify(thrown)].join("\n");
      });
      const places = {
        audit: JSON.stringify(audit),
        reports: reports.join("\n"),
        answers: answers.join("\n"),
      };
      for (const [place, held] of Object.entries(places)) {
        for (const [name, secret] of Object.entries(secrets)) {
          expect(secret.length, name).toBeGreaterThan(10);
          expect(held.includes(secret), `${name} in ${place}`).toBe(false);
        }
      }
      // What must never be stored as it is, in any table.
      const everything = JSON.stringify(await all());
      for (const [name, secret] of Object.entries(secrets)) {
        if (/^(code|token \S+|session \d+|challenge \d+)$/.test(name)) {
          expect(everything.includes(secret), `${name} in a table`).toBe(false);
        }
      }
      // The control: the look finds what is there.
      expect(everything.includes(sha(code)) && everything.includes(first.passkey.id)).toBe(true);
    });

    it("A2 a step that fails half way leaves nothing, sends no cookie, and can be done again", async () => {
      const start = await setUp();
      cms = createCms({ ...options, setupCode: (code = token()) });
      const invite = await link({ email: "new@b.co" });
      const renewal = await signInLink(start.id);
      const steps: [string, string, Record<string, unknown>, string?][] = [
        ["/setup", "/setup/finish", { code, email: "two@b.co" }],
        ["/auth/invite/passkey", "/auth/invite/finish", { token: invite.token }],
        ["/auth/invite/passkey", "/auth/invite/finish", { token: renewal.token }],
        ["/me/passkeys", "/me/passkeys/new/finish", {}, start.cookie],
      ];
      for (const [first, last, body, cookie] of steps) {
        for (const table of ["passkeys", "audit", "sessions"]) {
          if (table === "sessions" && cookie !== undefined) continue;
          const asked = optionsOf(await ask(`POST ${first}`, body, cookie));
          const { answer } = browser.create(asked);
          await two.client.execute(
            `create trigger planted before insert on ${table} begin select raise(abort, 'planted'); end`,
          );
          const before = await all("challenges");
          const got = await ask(`POST ${last}`, { ...body, answer }, cookie);
          expect(got, `${last} ${table}`).toStrictEqual(said(500, FAILED));
          expect(await all("challenges"), `${last} ${table}`).toStrictEqual(before);
          await two.client.execute("drop trigger planted");
        }
        const { answer } = browser.create(optionsOf(await ask(`POST ${first}`, body, cookie)));
        expect([200, 201]).toContain(
          (await ask(`POST ${last}`, { ...body, answer }, cookie)).status,
        );
      }
    });

    it("A3 over a database that can only be read, each route says so and writes nothing", async () => {
      const { cookie, passkey } = await setUp();
      const { token: given } = await link({});
      const before = await all();
      const { answer } = browser.create({ challenge: token(), rp: {}, user: { id: "" } });
      const signing = browser.get(passkey, { challenge: token() });
      const copy = createCms({ ...options, setupCode: token(), db: { ...db, readOnly: true } });
      const lines: [string, unknown, Said][] = [
        ["POST /setup", { code }, said(404, NOTHING)],
        ["POST /setup/finish", { code, answer }, said(404, NOTHING)],
        ["POST /auth/invite", { token: given }, said(503, READ_ONLY)],
        ["POST /auth/invite/passkey", { token: given }, said(503, READ_ONLY)],
        ["POST /auth/invite/finish", { token: given, answer }, said(503, READ_ONLY)],
        ["POST /auth/passkey", {}, said(503, READ_ONLY)],
        ["POST /auth/passkey/finish", { answer: signing }, said(503, READ_ONLY)],
        ["GET /me/passkeys", undefined, said(401, NOBODY)],
        ["POST /me/passkeys", {}, said(401, NOBODY)],
        ["POST /me/passkeys/new/finish", { answer }, said(401, NOBODY)],
        [`DELETE /me/passkeys/${randomUUID()}`, undefined, said(401, NOBODY)],
      ];
      for (const [line, body, answered] of lines) {
        expect(await ask(line, body, cookie, { on: copy }), line).toStrictEqual(answered);
      }
      expect(errors).toStrictEqual([]);
      expect(await all()).toStrictEqual(before);
      if (engine === "sqld") return;
      // One that was not opened as a copy, and refuses the write itself.
      await db.client.execute("pragma query_only = 1");
      expect(await ask("POST /auth/passkey", {}, cookie)).toStrictEqual(said(500, FAILED));
      expect((await ask("POST /auth/invite", { token: given }, cookie)).status).toBe(200);
      expect((await ask("GET /me/passkeys", undefined, cookie)).status).toBe(200);
      expect(String(errors)).toMatch(/readonly/i);
      await db.client.execute("pragma query_only = 0");
      expect(await all()).toStrictEqual(before);
    });

    it("A4 none of them answers a page of another site, or a form", async () => {
      const { cookie } = await setUp();
      const before = await all();
      for (const step of [
        ...["/setup", "/setup/finish", "/auth/invite", "/auth/invite/passkey"],
        ...["/auth/invite/finish", "/auth/passkey", "/auth/passkey/finish"],
        ...["/me/passkeys", "/me/passkeys/new/finish"],
      ]) {
        const Origin = "https://www.example.com";
        expect((await ask(`POST ${step}`, {}, cookie, { Origin })).status, step).toBe(403);
        const type = { "Content-Type": "text/plain" };
        expect((await ask(`POST ${step}`, "{}", cookie, type)).status, step).toBe(415);
      }
      expect(await all()).toStrictEqual(before);
    });

    // ---- rows the review of the tests asked for

    it("R1 a removal looks at its person again inside its transaction", async () => {
      for (const [n, change] of [hold, (id: string) => endSessionsOf(two.kysely, id)].entries()) {
        const erin = await join_(`r${n}@b.co`);
        await add(erin.cookie);
        const before = (await all()).passkeys;
        const [first] = await mine(erin.cookie);
        beforeCommit(() => change(erin.id));
        const got = await ask(`DELETE /me/passkeys/${first?.id}`, undefined, erin.cookie);
        expect(got, `${n}`).toStrictEqual(said(401, NOBODY));
        expect((await all()).passkeys).toStrictEqual(before);
      }
    });

    it("R2 what cannot be read is no try", async () => {
      const here = from("203.0.113.9");
      const { token: given } = await link({});
      for (const [path, body] of [
        ["/auth/passkey/finish", { answer: {} }],
        ["/auth/invite/finish", { token: given, answer: {} }],
        ["/setup/finish", { code: token(), answer: {} }],
      ] as const) {
        expect(await ask(`POST ${path}`, body, undefined, here), path).toStrictEqual(
          said(400, BAD_ANSWER),
        );
        expect((await all()).limits, path).toStrictEqual([]);
      }
    });

    it("R3 a right setup code is no try, whatever comes with it", async () => {
      const here = from("203.0.113.9");
      for (let n = 0; n < 11; n += 1) {
        const got = await ask("POST /setup", { code, email: "none" }, undefined, here);
        expect(got.status, `${n}`).toBe(400);
      }
    });

    it("R4 twenty is a person's, not the site's", async () => {
      const erin = await join_("erin@b.co");
      const sam = await join_("sam@b.co");
      const held = ((await all()).passkeys as Record<string, unknown>[]).find(
        (row) => row.person_id === erin.id,
      );
      for (let n = 0; n < 19; n += 1) {
        await db.kysely
          .insertInto("passkeys")
          .values({ ...held, id: randomUUID(), credential_id: token() } as never)
          .execute();
      }
      expect((await add(sam.cookie)).done.status).toBe(201);
    });

    it("R5 two sign-in links of one person: a challenge is good for its own link", async () => {
      const erin = await join_("erin@b.co");
      const [a, b] = [await signInLink(erin.id), await signInLink(erin.id)];
      const { answer } = browser.create(
        optionsOf(await ask("POST /auth/invite/passkey", { token: a.token })),
      );
      expect(await ask("POST /auth/invite/finish", { token: b.token, answer })).toStrictEqual(
        said(400, TOO_LONG),
      );
    });

    it("R6 the browser is told the person's name", async () => {
      const erin = await join_("erin@b.co");
      await db.kysely.updateTable("people").set({ name: "Erin" }).execute();
      const { token: given } = await signInLink(erin.id);
      const user = { name: "erin@b.co", displayName: "Erin" };
      expect(
        optionsOf(await ask("POST /auth/invite/passkey", { token: given })).user,
      ).toMatchObject(user);
      expect(optionsOf(await ask("POST /me/passkeys", {}, erin.cookie)).user).toMatchObject(user);
    });

    it("R7 a weak code stops createCms", () => {
      expect(() => createCms({ ...options, setupCode: "hunter2" })).toThrow(/128 random bits/);
    });

    it("R8 a synced passkey (BE and BS set) is made and signs in; BS without BE is refused", async () => {
      const rpHash = createHash("sha256").update("demo.example.app").digest();
      // The flags byte comes after the 32 bytes of the relying party's id in the authenticator data.
      const flagged = (more: number, answer: { response: { attestationObject: string } }) => {
        const bytes = Buffer.from(answer.response.attestationObject, "base64url");
        const at = bytes.indexOf(rpHash) + 32;
        bytes[at] = Number(bytes[at]) | more;
        answer.response.attestationObject = bytes.toString("base64url");
      };
      for (const [n, more, ok] of [
        [0, 0x18, true],
        [1, 0x08, true],
        [2, 0x10, false],
      ] as const) {
        const { token: given } = await link({ email: `s${n}@b.co` });
        const { passkey, answer } = browser.create(
          optionsOf(await ask("POST /auth/invite/passkey", { token: given })),
        );
        flagged(more, answer);
        const got = await ask("POST /auth/invite/finish", { token: given, answer });
        expect(got.status, `${n}`).toBe(ok ? 200 : 400);
        if (!ok) continue;
        const signing = browser.get(passkey, optionsOf(await ask("POST /auth/passkey", {})));
        const data = Buffer.from(signing.response.authenticatorData, "base64url");
        data[32] = Number(data[32]) | more;
        const client = createHash("sha256")
          .update(Buffer.from(signing.response.clientDataJSON, "base64url"))
          .digest();
        signing.response.authenticatorData = data.toString("base64url");
        signing.response.signature = createSign("sha256")
          .update(Buffer.concat([data, client]))
          .sign(passkey.key)
          .toString("base64url");
        cookieIn(await ask("POST /auth/passkey/finish", { answer: signing }));
      }
    });

    it("R9 tries to sign in do not use up the tries at setup", async () => {
      const here = from("203.0.113.9");
      for (let n = 0; n < 10; n += 1)
        optionsOf(await ask("POST /auth/passkey", {}, undefined, here));
      optionsOf(await ask("POST /setup", { code, email: "a@b.co" }, undefined, here));
    });

    it("R10 a sign-in or a removal whose audit row fails spends its challenge, and leaves the rest", async () => {
      const { cookie, passkey } = await setUp();
      await add(cookie);
      const other = cookieIn(await comeIn(passkey));
      const asked = optionsOf(await ask("POST /auth/passkey", {}));
      await two.client.execute(
        "create trigger planted before insert on audit begin select raise(abort, 'planted'); end",
      );
      const before = await all();
      expect(before.challenges).toHaveLength(1);
      const [first] = await mine(cookie);
      expect(await ask(`DELETE /me/passkeys/${first?.id}`, undefined, cookie)).toStrictEqual(
        said(500, FAILED),
      );
      const answer = browser.get(passkey, asked);
      expect(await ask("POST /auth/passkey/finish", { answer })).toStrictEqual(said(500, FAILED));
      // Rule 6: the challenge is used up before the answer is checked, so it is gone. Nothing else moved.
      expect(await all()).toStrictEqual({ ...before, challenges: [] });
      expect(await meOf(other)).toMatchObject({ email: "admin@b.co" });
    });
  });
});
