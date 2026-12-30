// Tests of docs/tasks/12-people.md through createCms, as a site makes it. The mail is captured: none
// leaves this file.
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addPerson,
  directoryStore,
  loadSchema,
  MailFailed,
  migrate,
  migrations,
  openDb,
  startSession,
  type Db,
  type MailMessage,
  type Role,
  type Who,
} from "@reddoorla/cms-core";
import {
  capturedMail,
  findSqld,
  readMail,
  startSqld,
  TestBrowser,
} from "@reddoorla/cms-core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCms, createCms, type Cms, type CmsOptions } from "./create-cms.ts";

const binary = findSqld();
const EDITOR = "https://demo.example.app";
const API = "/cms/api/v1";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse("2026-12-01T00:00:00.000Z");
const iso = (ms: number) => new Date(T0 + ms).toISOString();
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const ROLES = ["viewer", "editor", "publisher", "admin"] as const;

const error = (code: string, message: string, field?: string) => ({
  error: { code, message, ...(field === undefined ? {} : { field }) },
});
const FAILED = error("server_error", "Something went wrong. Try again.");
const NOT_SIGNED_IN = error("not_signed_in", "Sign in to do this.");
const NEED_PUBLISHER = error("not_allowed", "You need to be a publisher to do this.");
const NEED_ADMIN = error("not_allowed", "You need to be an admin to do this.");
const YOURSELF = error("yourself", "This is your own account. Another admin can change it.");
const NOBODY = error("not_found", "There is nobody with this id.");
const NO_INVITE = error("not_found", "There is no pending invite with this id.");
const AGAIN = error("sign_in_again", "Sign in again to do this.");
const TAKEN = error("address_taken", "Somebody has an account with this address.", "email");
const BY_ADMIN = error("invited_by_admin", "An admin has invited this address already.", "email");
const HELD = error("held", "Confirm this person first.");
const BAD_EMAIL = error("bad_email", "Give an email address, such as erin@example.com.", "email");
const BAD_ROLE = error("bad_role", "Choose viewer, editor, publisher or admin.", "role");
const BAD_NAME = error("bad_name", "This name can't be used.", "name");
const SEND_NAME = error("bad_body", "Send a name.");
const OVER = error("link_over", "Ask the person who invited you for a new link.");
const NO_TOKEN = error("not_allowed", "A token can't do this.");
const MANY = error(
  "too_many",
  "You have made 30 invites and links in the last hour. Try again in an hour.",
);

type Row = Record<string, unknown>;
interface Said {
  status: number;
  body: unknown;
  retry: string | null;
}
const said = (status: number, body: unknown, retry: string | null = null): Said => ({
  ...{ status, body, retry },
});
const OK = said(200, {});
type Options = Parameters<TestBrowser["create"]>[0];

describe.each(["file", "sqld"] as const)("people, over %s", (engine) => {
  describe.skipIf(engine === "sqld" && binary === undefined)("on a database", () => {
    let dir: string;
    let stop: (() => Promise<void>) | undefined;
    let db: Db;
    let two: Db;
    let options: CmsOptions;
    /** A site with no mail, the same on another server, and one that has mail. */
    let cms: Cms;
    let other: Cms;
    let mailing: Cms;
    let mail: ReturnType<typeof capturedMail>;
    let errors: unknown[];
    let waits: Promise<unknown>[];
    const browser = new TestBrowser(EDITOR);

    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), "cms-12-"));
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
        secret: "planted0secret0planted0secret0planted0",
        onError: (thrown) => errors.push(thrown),
      };
      cms = createCms(options);
      other = createCms({ ...options, db: two });
      mailing = createCms({ ...options, mail });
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
    const settle = async () => {
      while (waits.length > 0) await Promise.all(waits.splice(0));
    };

    async function ask(
      line: string,
      body?: unknown,
      cookie?: string,
      on: Cms = cms,
      headers: Record<string, string> = {},
      platform: unknown = {
        context: { waitUntil: (work: Promise<unknown>) => void waits.push(work) },
      },
    ): Promise<Said> {
      const [method = "", path = ""] = line.split(" ");
      const request = new Request(`${EDITOR}${API}${path}`, {
        method,
        headers: {
          ...(method === "GET" ? {} : { Origin: EDITOR, "Content-Type": "application/json" }),
          ...(cookie === undefined ? {} : { Cookie: cookie }),
          ...headers,
        },
        ...(body === undefined
          ? {}
          : { body: typeof body === "string" ? body : JSON.stringify(body) }),
      });
      const answer = await on.handle({
        event: { url: new URL(request.url), request, platform },
        resolve: () => Promise.reject(new Error("resolve ran")),
      } as unknown as Parameters<Cms["handle"]>[0]);
      return {
        status: answer.status,
        body: await answer.json(),
        retry: answer.headers.get("retry-after"),
      };
    }

    const TABLES = "people sessions passkeys invites audit limits emailed_links".split(" ");
    async function all(...but: string[]): Promise<Record<string, Row[]>> {
      const found: Record<string, Row[]> = {};
      for (const name of TABLES.filter((one) => !but.includes(one))) {
        const { rows } = await two.client.execute(`select * from ${name}`);
        found[name] = rows.map((row) => ({ ...row }));
      }
      return found;
    }
    const rows = async (name: string) => (await all())[name] ?? [];

    const person = async (email: string, role: Role = "editor", by = "system:test") =>
      String(await addPerson(db.kysely, { email, name: null, role, by }));
    const set = (id: string, values: { held?: 0 | 1; removed_at?: string; role?: Role }) =>
      two.kysely.updateTable("people").set(values).where("id", "=", id).execute();
    /** Signs somebody in `ago` before now. */
    const cookieOf = async (id: string, ago = 0) => {
      const cookie = await db.kysely
        .transaction()
        .execute((tx) => startSession(tx, id, null, new Date(Date.now() - ago)));
      return cookie?.split(";")[0] ?? "";
    };
    async function signedIn(role: Role, email = `${role}@b.co`) {
      const id = await person(email, role);
      return { id, email, cookie: await cookieOf(id) };
    }
    const meOf = async (cookie: string) => {
      const { status, body } = await ask("GET /me", undefined, cookie);
      return status === 200 ? (body as { person: Row }).person : status;
    };
    /** What was logged since the last look, without what is new each time. */
    const logged = new Set<unknown>();
    async function log() {
      const news = (await rows("audit")).filter(({ id }) => !logged.has(id));
      return news.map(({ id, actor, action, object, detail, result }) => {
        logged.add(id);
        return { actor, action, object, detail, result };
      });
    }
    const line = (actor: string, action: string, object: unknown, detail: object = {}) => ({
      ...{ actor, action, object, detail: JSON.stringify(detail), result: "ok" },
    });

    interface Made {
      id: string;
      expires_at: string;
      link: string;
      token: string;
    }
    const madeIn = ({ status, body }: Said): Made => {
      expect(status, JSON.stringify(body)).toBe(201);
      const made = body as Omit<Made, "token">;
      return { ...made, token: made.link.replace(`${EDITOR}/cms/invite#token=`, "") };
    };
    const invite = async (cookie: string, email: string, role: Role = "editor") =>
      madeIn(await ask("POST /invites", { email, role }, cookie));
    const linkFor = async (cookie: string, id: string) =>
      madeIn(await ask(`POST /users/${id}/sign-in-link`, undefined, cookie));
    /** What the link's page is told: 200, or the refusal's code. */
    const look = async (token: string) => {
      const { status, body } = await ask("POST /auth/invite", { token });
      return status === 200 ? 200 : (body as { error: { code: string } }).error.code;
    };
    async function answerTo(token: string) {
      const { status, body } = await ask("POST /auth/invite/passkey", { token });
      expect(status, JSON.stringify(body)).toBe(200);
      return browser.create((body as { options: Options }).options);
    }
    const finish = (token: string, answer: unknown, on = cms) =>
      ask("POST /auth/invite/finish", { token, answer }, undefined, on);
    const follow = async (token: string) => finish(token, (await answerTo(token)).answer);
    const idOf = async (email: string) =>
      (await rows("people")).filter((row) => row.email === email && row.removed_at === null)[0]
        ?.id as string | undefined;

    // Inside a hook of `db` itself, it would wait for ever.
    const person2 = (email: string) =>
      addPerson(two.kysely, { email, name: null, role: "viewer", by: "system:test" });

    /** Runs `change` on another connection right before the site's next transaction opens. */
    function beforeCommit(change: () => Promise<unknown>) {
      const { client } = db;
      const open = client.transaction.bind(client);
      vi.spyOn(client, "transaction").mockImplementationOnce((async (mode: "write") => {
        await change();
        return open(mode);
      }) as typeof client.transaction);
    }
    const plant = (table: string, when = "insert") =>
      two.client.execute(
        `create trigger planted before ${when} on ${table} begin select raise(abort, 'planted'); end`,
      );
    const unplant = () => two.client.execute("drop trigger planted");

    // ---- the lists

    it("U1 everybody who is not removed, by address, and the same for a publisher", async () => {
      const [admin, publisher] = [await signedIn("admin"), await signedIn("publisher")];
      const erin = await person("erin@b.co", "viewer", admin.id);
      await ask(`PATCH /users/${erin}`, { name: " Erin  B " }, admin.cookie);
      const sam = await person("sam@b.co", "editor", erin);
      const ann = await person("ann@b.co", "editor", "gone-id");
      await set(ann, { held: 1 });
      await set(await person("gone@b.co"), { removed_at: iso(0) });
      const signs = "setup_used invite_used link_used signed_in".split(" ");
      const others = "invite_continued passkey_added passkey_removed removed".split(" ");
      const sign = (actor: string, action: string, ms: number) =>
        db.kysely
          .insertInto("audit")
          .values({ id: randomUUID(), at: iso(ms), actor, action, object: null, result: "ok" })
          .execute();
      // Each of the four counts, the last of them, and none of the others though they are later.
      for (const [n, action] of signs.entries()) await sign(sam, action, n);
      for (const action of others) await sign(sam, action, 100);
      for (const [n, who] of [admin.id, publisher.id, erin].entries()) {
        await sign(who, signs[n] ?? "", 10 + n);
      }
      await follow((await invite(admin.cookie, "new@b.co")).token);
      const fresh = await idOf("new@b.co");
      clock(MINUTE);
      const link = await linkFor(admin.cookie, erin);

      const got = await ask("GET /users", undefined, admin.cookie);
      const made = (by: string, name: string | null) => ({ by, name, at: expect.any(String) });
      const plain = { name: null, held: false, has_passkey: false, sign_in_link: null };
      const system = made("system:test", null);
      expect(got).toStrictEqual(
        said(200, {
          users: [
            { ...plain, id: admin.id, email: "admin@b.co", role: "admin", created: system, last_sign_in: iso(10) }, // prettier-ignore
            { ...plain, id: ann, email: "ann@b.co", role: "editor", held: true, created: made("gone-id", null), last_sign_in: null }, // prettier-ignore
            {
              ...{ id: erin, email: "erin@b.co", name: "Erin  B", role: "viewer", held: false },
              ...{ created: made(admin.id, "admin@b.co"), last_sign_in: iso(12) },
              ...{ has_passkey: false, sign_in_link: { expires_at: link.expires_at, mail: null } },
            },
            { ...plain, id: fresh, email: "new@b.co", role: "editor", created: { ...made(admin.id, "admin@b.co"), at: iso(0) }, last_sign_in: iso(0), has_passkey: true }, // prettier-ignore
            { ...plain, id: publisher.id, email: "publisher@b.co", role: "publisher", created: system, last_sign_in: iso(11) }, // prettier-ignore
            { ...plain, id: sam, email: "sam@b.co", role: "editor", created: made(erin, "Erin  B"), last_sign_in: iso(3) }, // prettier-ignore
          ],
        }),
      );
      expect(await ask("GET /users", undefined, publisher.cookie)).toStrictEqual(got);
      // A link that is over is none.
      clock(MINUTE + 7 * DAY);
      const { body } = await ask("GET /users", undefined, await cookieOf(admin.id));
      expect((body as { users: Row[] }).users.map((row) => row.sign_in_link)).toStrictEqual(
        Array(6).fill(null),
      );
    });

    it("V1 the pending invites, the oldest first, with what each reader may cancel", async () => {
      const [admin, publisher] = [await signedIn("admin"), await signedIn("publisher")];
      const erin = await person("erin@b.co");
      const [used, late] = [await invite(admin.cookie, "used@b.co"), await invite(admin.cookie, "late@b.co")]; // prettier-ignore
      await follow(used.token);
      const has = await invite(admin.cookie, "has@b.co");
      await person("has@b.co");
      await linkFor(admin.cookie, erin);
      clock(5 * MINUTE);
      const one = await invite(publisher.cookie, "one@b.co", "viewer");
      clock(6 * MINUTE);
      const two_ = await invite(admin.cookie, "two@b.co", "publisher");
      const three = await invite(admin.cookie, "three@b.co", "editor");
      const now = 7 * DAY + MINUTE;
      clock(now);
      await ask("PATCH /me", { name: "Pat" }, await cookieOf(publisher.id));
      for (const [role, by] of [
        ["admin", admin.id],
        ["publisher", publisher.id],
      ] as const) {
        const { status, body } = await ask("GET /invites", undefined, await cookieOf(by));
        expect(status).toBe(200);
        const row = (made: Made, email: string, invited: Role, sent: object, can: boolean) => ({
          ...{ id: made.id, email, role: invited, sent, expires_at: made.expires_at },
          ...{ mail: null, can_cancel: can },
        });
        const boss = { by: admin.id, name: "admin@b.co" };
        const last = [
          row(two_, "two@b.co", "publisher", boss, role === "admin"),
          row(three, "three@b.co", "editor", boss, role === "admin"),
        ].sort((a, b) => (a.id < b.id ? -1 : 1));
        expect(body).toStrictEqual({
          invites: [
            row(one, "one@b.co", "viewer", { by: publisher.id, name: "Pat" }, true),
            ...last,
          ],
        });
        const text = JSON.stringify(body);
        for (const { token } of [one, two_, three]) {
          expect(text.includes(token) || text.includes(sha(token))).toBe(false);
        }
      }
      // One ends to the millisecond, and one for somebody with an account is over already.
      expect([await look(late.token), await look(has.token)]).toStrictEqual(["link_over", "link_over"]); // prettier-ignore
      clock(5 * MINUTE + 7 * DAY);
      const { body } = await ask("GET /invites", undefined, await cookieOf(admin.id));
      expect((body as { invites: Row[] }).invites).toHaveLength(2);
    });

    it("V2 invites that end at the same moment are listed by id", async () => {
      const { cookie, id } = await signedIn("admin");
      for (const n of ["b", "a", "c"]) {
        await db.client.execute(
          `insert into invites (id, hash, email, emailed, role, expires_at, created_by) values ('${n}', 'h${n}', '${n}@b.co', 0, 'viewer', '${iso(DAY)}', '${id}')`,
        );
      }
      const { body } = await ask("GET /invites", undefined, cookie);
      expect((body as { invites: Row[] }).invites.map((row) => row.id)).toStrictEqual(["a", "b", "c"]); // prettier-ignore
    });

    it("U2 500 people and 500 invites are all in one answer, in order", async () => {
      const { cookie, id } = await signedIn("admin", "a@a.co");
      const names = Array.from({ length: 500 }, (_, n) => `p${String(n).padStart(3, "0")}@b.co`);
      const at = iso(0);
      await db.client.batch(
        names.flatMap((email, n) => [
          `insert into people (id, email, role, created_at, created_by) values ('i${(n * 7) % 500}', '${email}', 'viewer', '${at}', '${id}')`,
          `insert into invites (id, hash, email, emailed, role, expires_at, created_by) values ('i${n}', '${n}', 'x${n}@b.co', 0, 'viewer', '${iso(DAY + 500 - n)}', '${id}')`,
        ]),
        "write",
      );
      const users = (await ask("GET /users", undefined, cookie)).body as { users: Row[] };
      expect(users.users.map(({ email }) => email)).toStrictEqual(["a@a.co", ...names]);
      const list = (await ask("GET /invites", undefined, cookie)).body as { invites: Row[] };
      expect(list.invites.map((row) => row.id)).toStrictEqual(names.map((_, n) => `i${499 - n}`));
    });

    it("U3 a removed maker is still named where people are listed", async () => {
      const { cookie } = await signedIn("admin");
      const gone = await person("gone@b.co", "admin");
      await person("erin@b.co", "editor", gone);
      await set(gone, { removed_at: iso(0) });
      const { body } = await ask("GET /users", undefined, cookie);
      expect((body as { users: Row[] }).users[1]).toMatchObject({
        created: { by: gone, name: "gone@b.co" },
      });
    });

    // ---- who may do what: written by hand from spec section 7 and the rulings

    /** The body's place kept, so that what comes after it is not taken for one. */
    const of = ([what, body]: [string, unknown?]): [string, unknown] => [what, body];
    const ACTS: [string, (id: string) => [string, unknown?]][] = [
      ["name", (id) => [`PATCH /users/${id}`, { name: "New" }]],
      ...ROLES.map((role): [string, (id: string) => [string, unknown]] => [
        `to ${role}`,
        (id) => [`PATCH /users/${id}`, { role }],
      ]),
      ["remove", (id) => [`DELETE /users/${id}`]],
      ["confirm", (id) => [`POST /users/${id}/confirm`]],
      ["link", (id) => [`POST /users/${id}/sign-in-link`]],
      ["passkeys", (id) => [`DELETE /users/${id}/passkeys`]],
    ];
    // P and A: the gate or the rule wants a publisher, an admin. S: yourself. The columns are ACTS.
    const CELLS: Record<Role, Record<Role | "self", string>> = {
      viewer: {
        ...{ viewer: "PPPPPPAAA", editor: "PPPPPPAAA", publisher: "PPPPPPAAA", admin: "PPPPPPAAA" },
        self: "PPPPPPAAA",
      },
      editor: {
        ...{ viewer: "PPPPPPAAA", editor: "PPPPPPAAA", publisher: "PPPPPPAAA", admin: "PPPPPPAAA" },
        self: "PPPPPPAAA",
      },
      publisher: {
        ...{ viewer: "+++AA+AAA", editor: "+++AA+AAA", publisher: "AAAAAAAAA", admin: "AAAAAAAAA" },
        self: "SSSSSSAAA",
      },
      admin: {
        ...{ viewer: "+++++++++", editor: "+++++++++", publisher: "+++++++++", admin: "+++++++++" },
        self: "SSSSSSSSS",
      },
    };
    const REFUSED: Record<string, object> = { P: NEED_PUBLISHER, A: NEED_ADMIN, S: YOURSELF };

    it.each(ROLES)(
      "X1 a %s, with everybody, in every way: 45 answers",
      async (role) => {
        const actor = await signedIn(role);
        let n = 0;
        for (const [whom, marks] of Object.entries(CELLS[role])) {
          expect(marks).toHaveLength(ACTS.length);
          for (const [at, [name, make]] of ACTS.entries()) {
            const id = whom === "self" ? actor.id : await person(`p${(n += 1)}@b.co`, whom as Role);
            const before = await all();
            const got = await ask(...of(make(id)), actor.cookie);
            const refused = REFUSED[marks[at] ?? ""];
            const cell = `${role}, ${whom}: ${name}`;
            if (refused !== undefined) {
              expect(got, cell).toStrictEqual(said(403, refused));
              expect(await all(), cell).toStrictEqual(before);
            } else if (name === "link") {
              expect(madeIn(got).token, cell).toMatch(/^[\w-]{43}$/);
            } else {
              expect(got, cell).toStrictEqual(OK);
            }
            // What it did to the person, if anything.
            const now = (await rows("people")).find((row) => row.id === id);
            const was = before.people?.find((row) => row.id === id);
            const change =
              refused !== undefined || !/^(?:name|to|remove)/.test(name)
                ? {}
                : name === "name"
                  ? { name: "New" }
                  : name === "remove"
                    ? { removed_at: iso(0) }
                    : { role: name.slice(3) };
            expect(now, cell).toStrictEqual({ ...was, ...change });
          }
        }
        expect(await meOf(actor.cookie)).toMatchObject({ id: actor.id, role });
        expect(errors).toStrictEqual([]);
      },
      20_000,
    );

    it("X2 who may invite whom, and see the invites: 20 answers", async () => {
      const cells = { viewer: "PPPPP", editor: "PPPPP", publisher: "+++AA", admin: "+++++" };
      let n = 0;
      for (const role of ROLES) {
        const { cookie } = await signedIn(role);
        const marks = cells[role];
        const got = [await ask("GET /invites", undefined, cookie)];
        for (const invited of ROLES) {
          const before = await all();
          const one = await ask("POST /invites", { email: `i${(n += 1)}@b.co`, role: invited }, cookie); // prettier-ignore
          if (one.status !== 201) expect(await all()).toStrictEqual(before);
          else expect((await rows("invites")).at(-1)).toMatchObject({ role: invited });
          got.push(one);
        }
        for (const [at, one] of got.entries()) {
          const refused = REFUSED[marks[at] ?? ""];
          const cell = `${role} ${at}`;
          if (refused === undefined) expect(one.status, cell).toBe(at === 0 ? 200 : 201);
          else expect(one, cell).toStrictEqual(said(403, refused));
        }
      }
    });

    it("X3 who may cancel or replace whose invite, and which the list says so of", async () => {
      const actors = Object.fromEntries(
        await Promise.all(ROLES.map(async (role) => [role, await signedIn(role)] as const)),
      ) as unknown as Record<Role, { id: string; cookie: string }>;
      let n = 0;
      // The maker, the invite's role, and then what a viewer, an editor, a publisher and an admin get.
      const cells: ["publisher" | "admin" | "system:test", Role, string][] = [
        ["publisher", "viewer", "PP++"],
        ["publisher", "editor", "PP++"],
        // None is made any more once they are a publisher, but nothing in the table forbids it.
        ["publisher", "publisher", "PPA+"],
        ["admin", "viewer", "PPA+"],
        ["admin", "editor", "PPA+"],
        ["admin", "publisher", "PPA+"],
        ["admin", "admin", "PPA+"],
        ["system:test", "viewer", "PPA+"],
      ];
      for (const [maker, invited, marks] of cells) {
        for (const [at, role] of ROLES.entries()) {
          const cell = `${maker}'s ${invited}, by ${role}`;
          const [id, email] = [randomUUID(), `i${(n += 1)}@b.co`];
          await db.kysely
            .insertInto("invites")
            .values({
              ...{ id, hash: sha(id), email, emailed: 0, role: invited, user_id: null },
              ...{ expires_at: iso(DAY), used_at: null },
              created_by: maker === "system:test" ? maker : actors[maker].id,
            })
            .execute();
          const before = await all();
          const { cookie } = actors[role];
          const refused = REFUSED[marks[at] ?? ""];
          if (role === "publisher" || role === "admin") {
            const { body } = await ask("GET /invites", undefined, cookie);
            const seen = (body as { invites: Row[] }).invites.find((one) => one.id === id);
            expect(seen?.can_cancel, cell).toBe(refused === undefined);
            if (refused !== undefined) {
              const again = await ask("POST /invites", { email, role: "viewer" }, cookie);
              expect(again, cell).toStrictEqual(said(409, BY_ADMIN));
            }
          }
          const got = await ask(`DELETE /invites/${id}`, undefined, cookie);
          expect(got, cell).toStrictEqual(refused === undefined ? OK : said(403, refused));
          if (refused !== undefined) expect(await all(), cell).toStrictEqual(before);
          else
            expect(
              (await rows("invites")).some((row) => row.id === id),
              cell,
            ).toBe(false);
        }
      }
    });

    it("X4 what needs a sign-in from the last 15 minutes, to the millisecond", async () => {
      const [admin, publisher] = [await person("admin@b.co", "admin"), await person("pub@b.co", "publisher")]; // prettier-ignore
      clock(DAY);
      const old = await cookieOf(admin, 15 * MINUTE);
      const oldPublisher = await cookieOf(publisher, 15 * MINUTE);
      const recent = await cookieOf(admin, 15 * MINUTE - 1);
      let n = 0;
      const someone = (role: Role = "editor") => person(`p${(n += 1)}@b.co`, role);
      const cases: [string, unknown, boolean, string?][] = [
        [`PATCH /users/${await someone()}`, { role: "publisher" }, true],
        [`PATCH /users/${await someone()}`, { role: "admin" }, true],
        [`PATCH /users/${await someone("admin")}`, { role: "publisher" }, true],
        [`PATCH /users/${await someone()}`, { role: "viewer" }, false],
        [`PATCH /users/${await someone("admin")}`, { role: "editor" }, true],
        [`PATCH /users/${await someone("publisher")}`, { role: "viewer" }, true],
        [`PATCH /users/${await someone("admin")}`, { role: "admin" }, false],
        [`PATCH /users/${await someone("admin")}`, { name: "New" }, false],
        [`DELETE /users/${await someone("viewer")}`, undefined, true],
        [`DELETE /users/${await someone("viewer")}`, undefined, true, oldPublisher],
        [`POST /users/${await someone()}/sign-in-link`, undefined, true],
        [`DELETE /users/${await someone()}/passkeys`, undefined, true],
        [`POST /users/${await someone()}/confirm`, undefined, false],
        ["POST /invites", { email: "i1@b.co", role: "publisher" }, true],
        ["POST /invites", { email: "i2@b.co", role: "admin" }, true],
        ["POST /invites", { email: "i3@b.co", role: "editor" }, false],
        ["PATCH /me", { name: "Ann" }, false],
      ];
      for (const [what, body, needs, cookie = old] of cases) {
        const cell = `${what} ${JSON.stringify(body)}`;
        const before = await all("sessions");
        const got = await ask(what, body, cookie);
        if (!needs) {
          expect(got.status, cell).toBeLessThan(202);
          continue;
        }
        expect(got, cell).toStrictEqual(said(403, AGAIN));
        expect(await all("sessions"), cell).toStrictEqual(before);
        expect((await ask(what, body, recent)).status, cell).toBeLessThan(202);
      }
    });

    it("X5 a token is refused on every one, whatever its role, and a stranger is nobody", async () => {
      const id = await person("erin@b.co");
      const lines: [string, unknown?][] = [
        ...ACTS.map(([, make]) => make(id)),
        ["GET /users"],
        ["GET /invites"],
        ["POST /invites", { email: "new@b.co", role: "viewer" }],
        [`DELETE /invites/${id}`],
        ["PATCH /me", { name: "New" }],
      ];
      const before = await all();
      for (const scope of ["full", "export"] as const) {
        for (const role of ROLES) {
          const who: Who = { kind: "token", id: "t", role, scope };
          const on = buildCms(options, async () => ({ who }));
          for (const [what, body] of lines) {
            const got = await ask(what, body, undefined, on, { Authorization: "Bearer t" });
            expect(got, what).toStrictEqual(said(403, NO_TOKEN));
          }
        }
      }
      for (const [what, body] of lines) {
        expect(await ask(what, body, "a=b"), what).toStrictEqual(said(401, NOT_SIGNED_IN));
      }
      expect(await all()).toStrictEqual(before);
    });

    // ---- changing somebody

    it("R1 a lower role ends their sessions and what they can no longer grant", async () => {
      const [boss, ann] = [await signedIn("admin"), await signedIn("admin", "ann@b.co")];
      const more = await cookieOf(ann.id);
      const [bo, erin] = [await person("bo@b.co", "admin"), await person("erin@b.co")];
      const kept = await linkFor(boss.cookie, ann.id);
      const theirs = await invite(boss.cookie, "theirs@b.co", "admin");
      const links = {
        publisher: await invite(ann.cookie, "p@b.co", "publisher"),
        admin: await invite(ann.cookie, "a@b.co", "admin"),
        editor: await invite(ann.cookie, "e@b.co", "editor"),
        viewer: await invite(ann.cookie, "v@b.co", "viewer"),
        bo: await linkFor(ann.cookie, bo),
      };
      const used = await linkFor(ann.cookie, erin);
      await follow(used.token);
      await log();
      expect(await ask(`PATCH /users/${ann.id}`, { role: "publisher" }, boss.cookie)).toStrictEqual(OK); // prettier-ignore
      expect(await log()).toStrictEqual([
        line(boss.id, "role_changed", ann.id, { from: "admin", to: "publisher" }),
      ]);
      expect([await meOf(ann.cookie), await meOf(more)]).toStrictEqual([401, 401]);
      const seen = async () => {
        const got = [];
        for (const [name, { token }] of Object.entries(links)) got.push([name, await look(token)]);
        return Object.fromEntries(got) as object;
      };
      const dead = { publisher: "link_over", admin: "link_over", bo: "link_over" };
      expect(await seen()).toStrictEqual({ ...dead, editor: 200, viewer: 200 });
      // Another's invite and the link for them stand, and so does what is used.
      expect(await look(theirs.token)).toBe(200);
      expect(await look(used.token)).toBe("link_used");
      // Raised again, nothing more goes, and nothing comes back.
      await ask(`PATCH /users/${ann.id}`, { role: "admin" }, boss.cookie);
      expect(await seen()).toStrictEqual({ ...dead, editor: 200, viewer: 200 });
      await ask(`PATCH /users/${ann.id}`, { role: "editor" }, boss.cookie);
      expect(await seen()).toStrictEqual({ ...dead, editor: "link_over", viewer: "link_over" });
      // The link that was made for them signs them in as what they are now.
      expect((await follow(kept.token)).status).toBe(200);
      expect((await rows("people")).find((row) => row.id === ann.id)).toMatchObject({ role: "editor" }); // prettier-ignore
    });

    it("R2 the role they have already is a 200 that does nothing, and names are kept as they are", async () => {
      const { cookie } = await signedIn("admin");
      const erin = await signedIn("editor", "erin@b.co");
      const before = await all();
      const same = await ask(`PATCH /users/${erin.id}`, { role: "editor" }, cookie);
      expect(same).toStrictEqual(OK);
      expect(await all()).toStrictEqual(before);
      // Both at once, and nothing of either when one is refused.
      await ask(`PATCH /users/${erin.id}`, { name: "Erin", role: "viewer" }, cookie);
      expect(await rows("people")).toContainEqual(
        expect.objectContaining({ id: erin.id, name: "Erin", role: "viewer" }),
      );
      const { cookie: publisher } = await signedIn("publisher");
      const got = await ask(`PATCH /users/${erin.id}`, { name: "No", role: "admin" }, publisher);
      expect(got).toStrictEqual(said(403, NEED_ADMIN));
      expect((await rows("people")).some(({ name }) => name === "No")).toBe(false);
      await ask(`PATCH /users/${erin.id}`, { name: null }, publisher);
      expect(await rows("people")).toContainEqual(
        expect.objectContaining({ id: erin.id, name: null, role: "viewer" }),
      );
    });

    it("R3 what cannot be a change is a 400 that touches nobody", async () => {
      const { id, cookie } = await signedIn("admin");
      const erin = await person("erin@b.co");
      const before = await all();
      const nothing = error("bad_body", "Send a name, a role, or both.");
      const cases: [unknown, object | number][] = [
        [{}, nothing],
        [{ held: 1, email: "x@b.co", removed_at: "x", id }, nothing],
        [[], 400],
        ["", 400],
        ["{", 400],
        [{ name: "x".repeat(1_000_001) }, 413],
        [{ name: "a\0" }, 400],
        ...["Admin", "", "owner", null, 1, ["admin"], { a: 1 }, "constructor", "admin "].map(
          (role): [unknown, object] => [{ role }, BAD_ROLE],
        ),
        ...["a\nb", "\u202eb", "\u200b", "x".repeat(201), 1, ["a"], { a: 1 }, true].map(
          (name): [unknown, object] => [{ name }, BAD_NAME],
        ),
        [{ name: "Erin", role: "owner" }, BAD_ROLE],
        [{ name: "a\nb", role: "admin" }, BAD_NAME],
      ];
      for (const [body, what] of cases) {
        const got = await ask(`PATCH /users/${erin}`, body, cookie);
        const cell = JSON.stringify(body).slice(0, 80);
        if (typeof what === "number") expect(got.status, cell).toBe(what);
        else expect(got, cell).toStrictEqual(said(400, what));
      }
      for (const name of ["a\nb", 1]) {
        expect(await ask("PATCH /me", { name }, cookie)).toStrictEqual(said(400, BAD_NAME));
      }
      // No name at all is not a name that is bad: it is a body with nothing to change.
      expect(await ask("PATCH /me", {}, cookie)).toStrictEqual(said(400, SEND_NAME));
      expect(await all()).toStrictEqual(before);
      // What else is sent beside a name goes nowhere.
      await ask("PATCH /me", { name: "Ann", role: "viewer", id: erin, held: 1 }, cookie);
      const after = await all();
      expect(after).toStrictEqual({
        ...before,
        people: before.people?.map((row) => (row.id === id ? { ...row, name: "Ann" } : row)),
      });
    });

    it("R4 one's own name, in every role", async () => {
      for (const role of ROLES) {
        const { cookie } = await signedIn(role);
        expect(await ask("PATCH /me", { name: ` ${role} ` }, cookie)).toStrictEqual(OK);
        expect(await meOf(cookie)).toMatchObject({ name: role, role });
        expect(await ask("PATCH /me", { name: " " }, cookie)).toStrictEqual(OK);
        expect(await meOf(cookie)).toMatchObject({ name: null });
        await ask("PATCH /me", { name: role }, cookie);
        expect(await ask("PATCH /me", { name: null }, cookie)).toStrictEqual(OK);
        expect(await meOf(cookie)).toMatchObject({ name: null });
      }
    });

    it("R5 nobody of that id, or removed, is one 404", async () => {
      const { cookie } = await signedIn("admin");
      const gone = await person("gone@b.co");
      await set(gone, { removed_at: iso(0) });
      const before = await all();
      for (const id of [gone, randomUUID(), "a", "x".repeat(64)]) {
        for (const [name, make] of ACTS) {
          expect(await ask(...of(make(id)), cookie), name).toStrictEqual(said(404, NOBODY));
        }
        expect(await ask(`DELETE /invites/${id}`, undefined, cookie)).toStrictEqual(
          said(404, NO_INVITE),
        );
      }
      expect(await all()).toStrictEqual(before);
    });

    it("R6 a removal takes every way in, and all that they made for others", async () => {
      const [boss, erin] = [await signedIn("admin"), await signedIn("admin", "erin@b.co")];
      const sam = await signedIn("editor", "sam@b.co");
      // A second session, a passkey, two mails, a link for them and an invite for their address.
      const link = await linkFor(boss.cookie, erin.id);
      const { passkey, answer } = await answerTo(link.token);
      expect((await finish(link.token, answer)).status).toBe(200);
      await ask("PATCH /me", { name: "Erin" }, erin.cookie);
      for (const email of ["erin@b.co", "sam@b.co"]) {
        for (let n = 0; n < 2; n += 1) await ask("POST /auth/email", { email }, undefined, mailing);
      }
      await settle();
      const [mailed] = mail.sent;
      const more = await linkFor(boss.cookie, erin.id);
      const spare = await invite(erin.cookie, "erins-spare@b.co", "viewer");
      const forSam = await linkFor(erin.cookie, sam.id);
      const bosss = await invite(boss.cookie, "other@b.co");
      await db.kysely.insertInto("invites").values({
        ...{ id: "planted", hash: sha("planted"), email: "erin@b.co", emailed: 0, role: "admin" },
        ...{ user_id: null, expires_at: iso(DAY), used_at: null, created_by: boss.id },
      }).execute(); // prettier-ignore
      await ask("POST /auth/email", { email: "erin@b.co" }, undefined, mailing);
      await settle();
      await log();
      const before = await all("limits");

      expect(await ask(`DELETE /users/${erin.id}`, undefined, boss.cookie)).toStrictEqual(OK);
      expect(await log()).toStrictEqual([line(boss.id, "removed", erin.id)]);
      const after = await all("limits");
      expect(after).toStrictEqual({
        ...before,
        people: before.people?.map((row) =>
          row.id === erin.id ? { ...row, removed_at: iso(0) } : row,
        ),
        sessions: before.sessions?.filter((row) => row.person_id !== erin.id),
        passkeys: [],
        invites: before.invites?.filter(({ id }) => id === link.id || id === bosss.id),
        emailed_links: before.emailed_links?.filter((row) => row.person_id === sam.id),
        audit: after.audit,
      });
      expect(before.passkeys).toHaveLength(1);
      expect(after.emailed_links).toHaveLength(2);
      expect(await ask("GET /me", undefined, erin.cookie)).toStrictEqual(said(401, NOT_SIGNED_IN));
      for (const { token } of [more, spare, forSam]) expect(await look(token)).toBe("link_over");
      const { token } = readMail(mailed as MailMessage);
      expect((await ask("POST /auth/link/finish", { token }, undefined, mailing)).status).toBe(410);
      const { body } = await ask("POST /auth/passkey", {});
      const signed = browser.get(passkey, (body as { options: never }).options);
      expect((await ask("POST /auth/passkey/finish", { answer: signed })).status).toBe(401);

      // The address can be invited again, as somebody new.
      expect((await follow((await invite(boss.cookie, "erin@b.co", "viewer")).token)).status).toBe(200); // prettier-ignore
      const again = (await rows("people")).filter(({ email }) => email === "erin@b.co");
      expect(again).toHaveLength(2);
      expect(new Set(again.map(({ id }) => id)).size).toBe(2);
      expect(again).toContainEqual(expect.objectContaining({ id: erin.id, name: "Erin" }));
      expect(again).toContainEqual(expect.objectContaining({ name: null, role: "viewer" }));
    });

    it("R7 taking passkeys away ends all of theirs, sessions, links and mails, and nobody else's", async () => {
      const boss = await signedIn("admin");
      const [erin, sam] = [await signedIn("publisher", "erin@b.co"), await signedIn("editor", "sam@b.co")]; // prettier-ignore
      for (const { id } of [erin, sam]) {
        for (let n = 0; n < 2; n += 1) await follow((await linkFor(boss.cookie, id)).token);
      }
      const made = await invite(erin.cookie, "new@b.co");
      const links = [await linkFor(boss.cookie, erin.id), await linkFor(boss.cookie, sam.id)];
      for (const email of ["erin@b.co", "sam@b.co"]) {
        await ask("POST /auth/email", { email }, undefined, mailing);
      }
      await settle();
      await log();
      const before = await all("limits");
      expect(before.passkeys).toHaveLength(4);
      const got = await ask(`DELETE /users/${erin.id}/passkeys`, undefined, boss.cookie);
      expect(got).toStrictEqual(OK);
      expect(await log()).toStrictEqual([line(boss.id, "passkeys_removed", erin.id)]);
      const after = await all("limits");
      expect(after).toStrictEqual({
        ...before,
        passkeys: before.passkeys?.filter((row) => row.person_id === sam.id),
        sessions: before.sessions?.filter((row) => row.person_id !== erin.id),
        invites: before.invites?.filter(({ id }) => id !== links[0]?.id && id !== made.id),
        emailed_links: before.emailed_links?.map((row) =>
          row.person_id === erin.id ? { ...row, used_at: iso(0) } : row,
        ),
        audit: after.audit,
      });
      expect(await meOf(erin.cookie)).toBe(401);
      // The invite erin made is over too: it was made with a copy of the passkey that was taken away.
      expect([await look(String(links[0]?.token)), await look(made.token)]).toStrictEqual(["link_over", "link_over"]); // prettier-ignore
      for (const [n, message] of mail.sent.entries()) {
        const { token } = readMail(message);
        const { status } = await ask("POST /auth/link/finish", { token }, undefined, mailing);
        expect(status).toBe(n === 0 ? 410 : 200);
      }
      // A new link brings them back, as they are.
      expect((await follow((await linkFor(boss.cookie, erin.id)).token)).status).toBe(200);
      expect(await rows("passkeys")).toHaveLength(3);
    });

    it("R8 confirming lifts a hold, once", async () => {
      const boss = await signedIn("admin");
      const erin = await signedIn("editor", "erin@b.co");
      await set(erin.id, { held: 1 });
      expect(await meOf(erin.cookie)).toBe(401);
      const go = () => ask(`POST /users/${erin.id}/confirm`, undefined, boss.cookie);
      expect(await go()).toStrictEqual(OK);
      expect(await go()).toStrictEqual(OK);
      expect(await log()).toStrictEqual([line(boss.id, "confirmed", erin.id)]);
      expect(await meOf(erin.cookie)).toMatchObject({ id: erin.id, role: "editor" });
      // Somebody held can be changed, lose their passkeys and be removed: the restore's list needs it.
      await set(erin.id, { held: 1 });
      for (const [what, body] of [
        [`PATCH /users/${erin.id}`, { role: "viewer" }],
        [`DELETE /users/${erin.id}/passkeys`, undefined],
        [`DELETE /users/${erin.id}`, undefined],
      ] as const) {
        expect(await ask(what, body, boss.cookie), what).toStrictEqual(OK);
      }
    });

    it("R9 taking passkeys away ends the unused links that person made, and nobody else's", async () => {
      const [boss, victim, keeper] = [await signedIn("admin"), await signedIn("admin", "victim@b.co"), await signedIn("admin", "keeper@b.co")]; // prettier-ignore
      // Made by a copy of the victim's passkey: a sign-in link for another admin, and invites of three roles.
      const sign = await linkFor(victim.cookie, keeper.id);
      const [editor, admin] = [await invite(victim.cookie, "ed@b.co", "editor"), await invite(victim.cookie, "ad@b.co", "admin")]; // prettier-ignore
      const used = await invite(victim.cookie, "used@b.co", "viewer");
      await follow(used.token);
      const [others, theirs] = [await linkFor(boss.cookie, await person("sam@b.co")), await invite(boss.cookie, "theirs@b.co", "editor")]; // prettier-ignore
      await log();
      expect(
        await ask(`DELETE /users/${victim.id}/passkeys`, undefined, boss.cookie),
      ).toStrictEqual(OK);
      expect(await log()).toStrictEqual([line(boss.id, "passkeys_removed", victim.id)]);
      expect([await look(sign.token), await look(editor.token), await look(admin.token)]).toStrictEqual(["link_over", "link_over", "link_over"]); // prettier-ignore
      expect(await look(used.token)).toBe("link_used");
      expect(await rows("invites")).toContainEqual(expect.objectContaining({ id: used.id }));
      expect([await look(others.token), await look(theirs.token)]).toStrictEqual([200, 200]);
    });

    it("R10 confirming one lifts that one's hold alone, and a mail's word lands on its own invite", async () => {
      const { cookie } = await signedIn("admin");
      const [erin, sam] = [await person("erin@b.co"), await person("sam@b.co")];
      for (const id of [erin, sam]) await set(id, { held: 1 });
      expect(await ask(`POST /users/${erin}/confirm`, undefined, cookie)).toStrictEqual(OK);
      expect((await rows("people")).filter(({ held }) => held === 1)).toMatchObject([{ id: sam }]);
      await ask("POST /invites", { email: "one@b.co", role: "viewer" }, cookie, mailing);
      await settle();
      mail.send = () => Promise.reject(new Error("x"));
      await ask("POST /invites", { email: "two@b.co", role: "viewer" }, cookie, mailing);
      await settle();
      const words = (await rows("invites")).map((row) => [row.email, row.mail]);
      expect(words.sort()).toStrictEqual([["one@b.co", "sent"], ["two@b.co", "failed"]]); // prettier-ignore
    });

    it("R11 a name of 200 characters is kept whole", async () => {
      const { cookie } = await signedIn("viewer");
      const name = "x".repeat(200);
      expect(await ask("PATCH /me", { name }, cookie)).toStrictEqual(OK);
      expect(await meOf(cookie)).toMatchObject({ name });
    });

    it("R12 a role taken, or a removal, ends the links that its person made, and giving the role back wakes none", async () => {
      const boss = await signedIn("admin");
      const steps: [string, unknown?][] = [["DELETE"], ["PATCH", { role: "editor" }], ["PATCH", { role: "publisher" }]]; // prettier-ignore
      for (const [n, [method, body]] of steps.entries()) {
        const a = await signedIn("admin", `a${n}@b.co`);
        const erin = await person(`e${n}@b.co`);
        const made = [await invite(a.cookie, `x${n}@b.co`, "admin"), await invite(a.cookie, `y${n}@b.co`, "editor"), await linkFor(a.cookie, erin)]; // prettier-ignore
        const answers: unknown[] = [];
        for (const { token } of made) answers.push((await answerTo(token)).answer);
        expect((await ask(`${method} /users/${a.id}`, body, boss.cookie)).status).toBe(200);
        const got: number[] = [];
        for (const [k, { token }] of made.entries())
          got.push((await finish(token, answers[k])).status);
        expect(got).toStrictEqual(n === 2 ? [410, 200, 410] : [410, 410, 410]);
        // Given the role back, nothing wakes: the admin's invite is over, and their session is not back.
        if (n > 0) {
          await ask(`PATCH /users/${a.id}`, { role: "admin" }, boss.cookie);
          expect(await look(String(made[0]?.token))).toBe("link_over");
          expect(await meOf(a.cookie)).toBe(401);
        }
      }
    });

    // ---- a copy of a passkey, and the links it made

    /** A person with one passkey, from an admin's invite; `boss` is that admin's cookie. */
    async function keyed(boss: string, email: string) {
      const made = await invite(boss, email, "admin");
      const { answer, passkey } = await answerTo(made.token);
      expect((await finish(made.token, answer)).status).toBe(200);
      const id = String(await idOf(email));
      return { id, passkey, cookie: await cookieOf(id) };
    }
    /** Adds a passkey for the person of `cookie`, and gives it. */
    async function addKey(cookie: string) {
      const options = ((await ask("POST /me/passkeys", {}, cookie)).body as { options: Options }).options; // prettier-ignore
      const { answer, passkey } = browser.create(options);
      expect((await ask("POST /me/passkeys/new/finish", { answer }, cookie)).status).toBe(201);
      return passkey;
    }

    it("P1 removing one's own passkey ends the unused links and invites the person made, and no others'", async () => {
      const boss = await signedIn("admin", "boss@b.co");
      const [free, free2] = [await signedIn("admin", "free@b.co"), await signedIn("admin", "free2@b.co")]; // prettier-ignore
      const victim = await keyed(boss.cookie, "victim@b.co");
      const [first] = await rows("passkeys");
      await addKey(victim.cookie);
      // A session of the first passkey makes them: a sign-in link for another admin, an invite, and one that is used.
      const thief = await cookieOf(victim.id);
      const [link, inv, usedLink] = [await linkFor(thief, boss.id), await invite(thief, "thief@evil.co", "admin"), await linkFor(thief, free2.id)]; // prettier-ignore
      expect((await follow(usedLink.token)).status).toBe(200);
      const others = await linkFor(boss.cookie, free.id);
      const own = await cookieOf(victim.id);
      expect(await ask(`DELETE /me/passkeys/${String(first?.id)}`, undefined, own)).toStrictEqual(
        OK,
      );
      expect(await meOf(thief)).toBe(401);
      expect([await look(link.token), await look(inv.token), await look(usedLink.token), await look(others.token)]).toStrictEqual(["link_over", "link_over", "link_used", 200]); // prettier-ignore
    });

    it("P1b the only admin's passkey, removed under Account, ends the same links", async () => {
      const root = await signedIn("admin", "root@b.co");
      const victim = await keyed(root.cookie, "victim@b.co");
      await set(root.id, { removed_at: iso(0) });
      const [first] = await rows("passkeys");
      await addKey(victim.cookie);
      const thief = await cookieOf(victim.id);
      const [link, inv] = [await linkFor(thief, await person("ed@b.co")), await invite(thief, "thief@evil.co", "admin")]; // prettier-ignore
      const own = await cookieOf(victim.id);
      expect(await ask(`DELETE /me/passkeys/${String(first?.id)}`, undefined, own)).toStrictEqual(
        OK,
      );
      expect([await look(link.token), await look(inv.token)]).toStrictEqual(["link_over", "link_over"]); // prettier-ignore
    });

    it("P1c using a handed link ends none of the invites its person made", async () => {
      const boss = await signedIn("admin", "boss@b.co");
      const keeper = await signedIn("admin", "keeper@b.co");
      const early = await invite(keeper.cookie, "early@e.co", "editor");
      expect((await follow((await linkFor(boss.cookie, keeper.id)).token)).status).toBe(200);
      expect(await look(early.token)).toBe(200);
    });

    // ---- invites and links

    it("L1 with no mail the link is in the answer, once, and makes the account it says", async () => {
      const { id, cookie } = await signedIn("publisher");
      clock(MINUTE);
      const answer = await ask("POST /invites", { email: " New@B.co ", role: "editor" }, cookie);
      const made = madeIn(answer);
      expect(answer.body).toStrictEqual({
        ...{ id: made.id, expires_at: iso(MINUTE + 7 * DAY) },
        link: `${EDITOR}/cms/invite#token=${made.token}`,
      });
      expect(made.token).toMatch(/^[\w-]{43}$/);
      expect(await rows("invites")).toStrictEqual([
        {
          ...{ id: made.id, hash: sha(made.token), email: "new@b.co", emailed: 0, role: "editor" },
          ...{ user_id: null, expires_at: iso(MINUTE + 7 * DAY), used_at: null, created_by: id },
          mail: null,
        },
      ]);
      expect(await log()).toStrictEqual([line(id, "invited", made.id, { role: "editor" })]);
      expect(await rows("limits")).toStrictEqual([
        { key: `links-made:${sha(id)}`, count: 1, window_ends_at: iso(MINUTE + HOUR) },
      ]);
      expect(waits).toHaveLength(0);
      expect(await ask("POST /auth/invite", { token: made.token })).toStrictEqual(
        said(200, { kind: "invite", email: "new@b.co", without_passkey: false }),
      );
      expect((await follow(made.token)).status).toBe(200);
      expect(await rows("people")).toContainEqual(
        expect.objectContaining({ email: "new@b.co", role: "editor", created_by: id }),
      );
    });

    it("L2 with mail nobody is shown the link, and the mail has nothing its maker typed", async () => {
      const { id, cookie } = await signedIn("admin");
      await ask("PATCH /me", { name: "planted https://evil.co" }, cookie);
      const hosts = { Host: "evil.co", "X-Forwarded-Host": "evil.co", Referer: "https://evil.co/" };
      const body = { email: "NEW@b.co", role: "publisher", message: "planted", site: "planted" };
      // The mail is held up, so the list says what it is doing.
      let go = () => {};
      const capture = mail.send;
      mail.send = async (message) => {
        await new Promise<void>((resolve) => (go = resolve));
        return capture(message);
      };
      const got = await ask("POST /invites", body, cookie, mailing, hosts);
      const [row] = await rows("invites");
      expect(got).toStrictEqual(said(201, { id: row?.id, expires_at: iso(7 * DAY) }));
      expect(row).toMatchObject({ emailed: 1, mail: "sending", created_by: id });
      const state = async () =>
        ((await ask("GET /invites", undefined, cookie)).body as { invites: Row[] }).invites[0]
          ?.mail;
      expect(await state()).toBe("sending");
      // A function that was stopped says nothing: after a minute it counts as failed.
      clock(MINUTE);
      expect(await state()).toBe("sending");
      clock(MINUTE + 1);
      expect(await state()).toBe("failed");
      go();
      await settle();
      expect(await state()).toBe("sent");
      const [message] = mail.sent as [MailMessage];
      const { address, token } = readMail(message);
      expect(address.href).toBe(`${EDITOR}/cms/invite#token=${token}`);
      expect(row?.hash).toBe(sha(token));
      expect(message).toStrictEqual({
        ...{ to: "new@b.co", subject: "Your invite to the editor of www.example.com" },
        ...{ key: row?.id, text: expect.any(String) as string },
      });
      expect(message.text)
        .toBe(`admin@b.co invites you to the editor of www.example.com, as a publisher: you can change pages and publish them.

Open this link to make your account. It shows a button to press.

${address.href}

It works for seven days, and once. Whoever has it can use it, so do not pass it on. Nobody from Reddoor will ever ask you for it.

If you did not expect this mail, ignore it.
`);
      expect(await ask("POST /auth/invite/continue", { token }, undefined, mailing)).toStrictEqual(
        OK,
      );
      expect(await rows("people")).toContainEqual(
        expect.objectContaining({ email: "new@b.co", role: "publisher" }),
      );
    });

    it("L3 a mail that fails is listed so, keeps the invite, and sending again is a new one", async () => {
      const { cookie } = await signedIn("admin");
      let lost: MailMessage | undefined;
      const failing = (thrown: Error, sync = false) =>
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
        [failing(new Error("550 <new@b.co> unknown")), told],
        [failing(new Error("new@b.co"), true), told],
        [failing(new MailFailed("Resend refused a mail: 422.")), new MailFailed("Resend refused a mail: 422.")], // prettier-ignore
      ];
      for (const [on, report] of cases) {
        errors.length = 0;
        const got = await ask("POST /invites", { email: "new@b.co", role: "editor" }, cookie, on);
        expect([got.status, Object.keys(got.body as object)]).toStrictEqual([201, ["id", "expires_at"]]); // prettier-ignore
        await settle();
        expect(errors).toStrictEqual([report]);
        const { body } = await ask("GET /invites", undefined, cookie);
        expect((body as { invites: Row[] }).invites).toMatchObject([
          { ...(got.body as object), mail: "failed" },
        ]);
        // It was shown to nobody, so if the mail did arrive it is as good as any.
        expect(await look(readMail(lost as MailMessage).token)).toBe(200);
      }
      const first = readMail(lost as MailMessage).token;
      await ask("POST /invites", { email: "new@b.co", role: "editor" }, cookie, mailing);
      await settle();
      expect(await rows("invites")).toMatchObject([{ mail: "sent", emailed: 1 }]);
      expect(await look(first)).toBe("link_over");
      // The same for a sign-in link, told where the person is listed.
      const erin = await person("erin@b.co");
      await ask(`POST /users/${erin}/sign-in-link`, undefined, cookie, failing(new Error("x")));
      await settle();
      const { body } = await ask("GET /users", undefined, cookie);
      expect((body as { users: Row[] }).users.find((row) => row.id === erin)).toMatchObject({
        sign_in_link: { expires_at: iso(7 * DAY), mail: "failed" },
      });
    });

    it("L4 a platform that refuses the work, or has no waitUntil: 201, and the mail goes", async () => {
      const { cookie } = await signedIn("admin");
      const refusing = {
        context: {
          waitUntil: () => {
            throw new Error("The platform refused the work.");
          },
        },
      };
      for (const [n, platform] of [refusing, {}, undefined].entries()) {
        const body = { email: `n${n}@b.co`, role: "viewer" };
        const got = await ask("POST /invites", body, cookie, mailing, {}, platform ?? null);
        expect(got.status).toBe(201);
        await vi.waitFor(() => expect(mail.sent).toHaveLength(n + 1), 5_000);
      }
      expect(errors).toStrictEqual([new Error("The platform refused the work.")]);
      // Nobody hands this to `settle`, so the last write is waited for here.
      await vi.waitFor(
        async () =>
          expect((await rows("invites")).map((row) => row.mail)).toStrictEqual(Array(3).fill("sent")), // prettier-ignore
        5_000,
      );
    });

    it("L5 the invite attack: an address with an account gets none, however it is written", async () => {
      const { cookie } = await signedIn("publisher");
      const boss = await person("boss@b.co", "admin");
      const held = await person("held@b.co");
      await set(held, { held: 1 });
      const before = await all();
      for (const email of ["boss@b.co", " BOSS@b.co\n", "held@b.co"]) {
        const got = await ask("POST /invites", { email, role: "viewer" }, cookie);
        expect(got, email).toStrictEqual(said(409, TAKEN));
      }
      for (const email of [
        "",
        "erin",
        "é@b.co",
        "a@b.co\nBcc: c@d.co",
        null,
        1,
        ["a@b.co"],
        undefined,
      ]) {
        // prettier-ignore
        const got = await ask("POST /invites", { email, role: "viewer" }, cookie);
        expect(got.status, String(email)).toBe(400);
        if (email !== "a@b.co\nBcc: c@d.co") expect(got.body).toStrictEqual(BAD_EMAIL);
      }
      for (const role of ["Admin", "", null, undefined, 1, ["viewer"], "toString"]) {
        const got = await ask("POST /invites", { email: "new@b.co", role }, cookie);
        expect(got, String(role)).toStrictEqual(said(400, BAD_ROLE));
      }
      expect(await ask(`POST /users/${boss}/sign-in-link`, undefined, cookie)).toStrictEqual(
        said(403, NEED_ADMIN),
      );
      expect(await all()).toStrictEqual(before);
      // One left unused stops once its address has an account.
      const { token } = await invite(cookie, "late@b.co");
      await person("late@b.co", "admin");
      expect(await look(token)).toBe("link_over");
    });

    it("L6 a second invite for an address ends the first, but a publisher's never an admin's", async () => {
      const [admin, publisher] = [await signedIn("admin"), await signedIn("publisher")];
      const pat = await signedIn("publisher", "pat@b.co");
      const first = await invite(pat.cookie, "new@b.co", "viewer");
      const beside = await invite(pat.cookie, "beside@b.co", "viewer");
      await log();
      const second = await invite(publisher.cookie, "NEW@b.co", "editor");
      expect(await log()).toHaveLength(2);
      const actions = (await rows("audit")).filter(({ object }) => object === first.id);
      expect(actions).toContainEqual(
        expect.objectContaining({ actor: publisher.id, action: "invite_cancelled", detail: '{"role":"viewer"}' }), // prettier-ignore
      );
      const third = await invite(admin.cookie, "new@b.co", "viewer");
      expect([await look(first.token), await look(second.token), await look(third.token)]).toStrictEqual(["link_over", "link_over", 200]); // prettier-ignore
      expect(await look(beside.token)).toBe(200);
      const before = await all();
      const got = await ask("POST /invites", { email: "new@b.co", role: "viewer" }, publisher.cookie); // prettier-ignore
      expect(got).toStrictEqual(said(409, BY_ADMIN));
      expect(await all()).toStrictEqual(before);
      // An admin's that is over stands in nobody's way, and nor does the invite of one who is a publisher now.
      clock(7 * DAY);
      const [boss, now] = [await cookieOf(admin.id), await cookieOf(publisher.id)];
      await invite(now, "new@b.co", "viewer");
      await invite(boss, "new@b.co", "viewer");
      await set(admin.id, { role: "publisher" });
      await invite(now, "new@b.co", "viewer");
      const { body } = await ask("GET /invites", undefined, now);
      expect((body as { invites: Row[] }).invites).toMatchObject([
        { email: "new@b.co", sent: { by: publisher.id }, can_cancel: true },
      ]);
    });

    it("L7 a cancelled invite is gone, and one that is used, over or no invite is a 404", async () => {
      const { id, cookie } = await signedIn("admin");
      const [one, used, late, has] = [
        ...[await invite(cookie, "one@b.co"), await invite(cookie, "used@b.co")],
        ...[await invite(cookie, "late@b.co"), await invite(cookie, "has@b.co")],
      ] as [Made, Made, Made, Made];
      const { answer } = await answerTo(one.token);
      await follow(used.token);
      await person("has@b.co");
      const link = await linkFor(cookie, await person("erin@b.co"));
      await log();
      expect(await ask(`DELETE /invites/${one.id}`, undefined, cookie)).toStrictEqual(OK);
      expect(await log()).toStrictEqual([line(id, "invite_cancelled", one.id, { role: "editor" })]);
      expect(await ask("POST /auth/invite", { token: one.token })).toStrictEqual(said(410, OVER));
      expect(await finish(one.token, answer)).toStrictEqual(said(410, OVER));
      await two.kysely.updateTable("invites").set({ expires_at: iso(0) }).where("id", "=", late.id).execute(); // prettier-ignore
      const before = await all();
      for (const gone of [one.id, used.id, late.id, has.id, link.id]) {
        const got = await ask(`DELETE /invites/${gone}`, undefined, cookie);
        expect(got).toStrictEqual(said(404, NO_INVITE));
      }
      expect(await all()).toStrictEqual(before);
      expect(await look(used.token)).toBe("link_used");
      // A used one stays used when its person is gone, and a link is no invite, whatever its address.
      await ask(`DELETE /users/${await idOf("used@b.co")}`, undefined, cookie);
      await two.kysely.updateTable("invites").set({ email: "x@b.co" }).where("id", "=", link.id).execute(); // prettier-ignore
      for (const gone of [used.id, link.id]) {
        const got = await ask(`DELETE /invites/${gone}`, undefined, cookie);
        expect(got).toStrictEqual(said(404, NO_INVITE));
      }
      expect((await ask("GET /invites", undefined, cookie)).body).toStrictEqual({ invites: [] });
    });

    it("L8 a sign-in link: one at a time, for somebody who may come in, and it gives no role", async () => {
      const { id, cookie } = await signedIn("admin");
      const erin = await signedIn("viewer", "erin@b.co");
      const sam = await person("sam@b.co");
      await ask("POST /auth/email", { email: "erin@b.co" }, undefined, mailing);
      await settle();
      const old = readMail(mail.sent[0] as MailMessage).token;
      const [first, sams] = [await linkFor(cookie, erin.id), await linkFor(cookie, sam)];
      expect((await ask("POST /auth/link", { token: old }, undefined, mailing)).status).toBe(410);
      await log();
      const second = await linkFor(cookie, erin.id);
      expect(await log()).toStrictEqual([line(id, "link_made", erin.id, { link: second.id })]);
      expect(second.link).toBe(`${EDITOR}/cms/invite#token=${second.token}`);
      expect((await rows("invites")).find((row) => row.id === second.id)).toStrictEqual({
        ...{ id: second.id, hash: sha(second.token), email: "erin@b.co", emailed: 0, role: null },
        ...{ user_id: erin.id, expires_at: iso(7 * DAY), used_at: null, created_by: id },
        mail: null,
      });
      expect([await look(first.token), await look(second.token), await look(sams.token)]).toStrictEqual(["link_over", 200, 200]); // prettier-ignore
      expect((await follow(second.token)).status).toBe(200);
      // Once used, it is listed no more, and they are listed once.
      const { body } = await ask("GET /users", undefined, cookie);
      expect((body as { users: Row[] }).users.map((row) => [row.email, row.sign_in_link !== null])).toStrictEqual([["admin@b.co", false], ["erin@b.co", false], ["sam@b.co", true]]); // prettier-ignore
      // What was signed in stays: only the link is theirs to end.
      expect(await meOf(erin.cookie)).toMatchObject({ role: "viewer" });

      const got = await ask(`POST /users/${erin.id}/sign-in-link`, undefined, cookie, mailing);
      await settle();
      const message = mail.sent.at(-1) as MailMessage;
      const { address, token } = readMail(message);
      const row = (await rows("invites")).find(({ hash }) => hash === sha(token));
      expect(got).toStrictEqual(said(201, { id: row?.id, expires_at: iso(7 * DAY) }));
      expect(row).toMatchObject({ emailed: 1, mail: "sent", user_id: erin.id });
      expect(message).toStrictEqual({
        ...{ to: "erin@b.co", subject: "A new link to sign in to www.example.com", key: row?.id },
        text: `admin@b.co made you a new link to sign in to the editor of www.example.com. It saves a new passkey on the device you open it on.

${address.href}

It works for seven days, and once. Whoever has it can use it, so do not pass it on. Nobody from Reddoor will ever ask you for it.

If you did not expect this mail, do not open the link, and tell your site's admin.
`,
      });
      expect(address.href).toBe(`${EDITOR}/cms/invite#token=${token}`);

      await set(erin.id, { held: 1 });
      const before = await all();
      expect(await ask(`POST /users/${erin.id}/sign-in-link`, undefined, cookie)).toStrictEqual(
        said(409, HELD),
      );
      expect(await all()).toStrictEqual(before);
    });

    it("L9 thirty in an hour, of both kinds together, and a refused one does not count", async () => {
      const [admin, publisher] = [await signedIn("admin"), await signedIn("publisher")];
      const erin = await person("erin@b.co");
      const kept = await linkFor(admin.cookie, erin);
      const first = await invite(admin.cookie, "i0@b.co");
      for (let n = 1; n < 27; n += 1) await invite(admin.cookie, `i${n}@b.co`);
      for (let n = 0; n < 4; n += 1) {
        expect((await ask("POST /invites", { email: "erin@b.co", role: "viewer" }, admin.cookie)).status).toBe(409); // prettier-ignore
      }
      // The last two, asked for six at once on two servers.
      const got = await Promise.all(
        Array.from(
          { length: 6 },
          (_, n) =>
          ask("POST /invites", { email: `n${n}@b.co`, role: "viewer" }, admin.cookie, n % 2 ? other : cms), // prettier-ignore
        ),
      );
      expect(got.map(({ status }) => status).sort()).toStrictEqual([201, 201, 429, 429, 429, 429]);
      expect(got.find(({ status }) => status === 429)).toStrictEqual(said(429, MANY, "3600"));
      expect(await rows("invites")).toHaveLength(30);
      // Over it nothing is made and nothing that is out is ended.
      const before = await all();
      expect((await ask("POST /invites", { email: "i0@b.co", role: "admin" }, admin.cookie)).status).toBe(429); // prettier-ignore
      expect((await ask(`POST /users/${erin}/sign-in-link`, undefined, admin.cookie)).status).toBe(429); // prettier-ignore
      expect(await all()).toStrictEqual(before);
      expect([await look(first.token), await look(kept.token)]).toStrictEqual([200, 200]);
      // It is each person's own, a new session does not help, and it ends.
      await invite(publisher.cookie, "mine@b.co");
      expect((await ask("POST /invites", { email: "z@b.co", role: "viewer" }, await cookieOf(admin.id))).status).toBe(429); // prettier-ignore
      clock(HOUR);
      await invite(await cookieOf(admin.id), "z@b.co");
    }, 20_000);

    it("L10 an invite for a removed person's address is listed, and a second one ends it", async () => {
      const { cookie } = await signedIn("admin");
      await set(await person("again@b.co"), { removed_at: iso(0) });
      const first = await invite(cookie, "again@b.co");
      const { body } = await ask("GET /invites", undefined, cookie);
      expect(body).toMatchObject({ invites: [{ id: first.id }] });
      await invite(cookie, "again@b.co");
      expect(await look(first.token)).toBe("link_over");
    });

    // ---- at once

    it("Z1 two admins remove or lower each other at once: one is left", async () => {
      const boss = await signedIn("admin", "boss@b.co");
      for (let round = 0; round < 8; round += 1) {
        const [a, b] = [await signedIn("admin", `a${round}@b.co`), await signedIn("admin", `b${round}@b.co`)]; // prettier-ignore
        await set(boss.id, { removed_at: iso(0) });
        const go = (from: typeof a, to: typeof a, how: number, on: Cms) =>
          how === 0
            ? ask(`DELETE /users/${to.id}`, undefined, from.cookie, on)
            : ask(`PATCH /users/${to.id}`, { role: how === 1 ? "viewer" : "publisher" }, from.cookie, on); // prettier-ignore
        const got = await Promise.all([go(a, b, round % 3, cms), go(b, a, round >> 1 && (round >> 1) % 3, other)]); // prettier-ignore
        const admins = (await rows("people")).filter(
          (row) => row.role === "admin" && row.removed_at === null && row.held === 0,
        );
        expect(got.map(({ status }) => status).sort(), `round ${round}`).toStrictEqual([200, 401]);
        expect(admins).toHaveLength(1);
        for (const { id } of [a, b]) await set(id, { removed_at: iso(0) });
      }
    }, 20_000);

    it("Z2 whoever may no longer do it at the write's own moment is refused, whatever it is", async () => {
      let n = 0;
      const writes = async (cookie: string): Promise<[string, unknown?][]> => {
        const id = () => person(`p${(n += 1)}@b.co`);
        const lines: [string, unknown?][] = [];
        for (const [, make] of ACTS) lines.push(make(await id()));
        const made = await invite(cookie, `i${(n += 1)}@b.co`);
        return [
          ...lines,
          ["POST /invites", { email: `i${(n += 1)}@b.co`, role: "viewer" }],
          [`DELETE /invites/${made.id}`],
        ];
      };
      const boss = await signedIn("admin", "boss@b.co");
      const lines = await writes(boss.cookie);
      const changes: [string, (id: string) => Promise<unknown>, (what: string) => Said][] = [
        ["removed", (id) => set(id, { removed_at: iso(0) }), () => said(401, NOT_SIGNED_IN)],
        ["held", (id) => set(id, { held: 1 }), () => said(401, NOT_SIGNED_IN)],
        [
          "signed out",
          (id) => two.kysely.deleteFrom("sessions").where("person_id", "=", id).execute(),
          () => said(401, NOT_SIGNED_IN),
        ],
        [
          "lowered",
          (id) => set(id, { role: "viewer" }),
          (what) => said(403, /confirm|link|passkeys/.test(what) ? NEED_ADMIN : NEED_PUBLISHER),
        ],
      ];
      for (const [name, change, refused] of changes) {
        for (const [what, body] of lines) {
          const { id, cookie } = await signedIn("admin", `a${(n += 1)}@b.co`);
          let before = {};
          beforeCommit(async () => {
            await change(id);
            before = await all();
          });
          const got = await ask(what, body, cookie);
          expect(got, `${name}: ${what}`).toStrictEqual(refused(what));
          expect(await all(), `${name}: ${what}`).toStrictEqual(before);
        }
      }
      // One's own name too.
      const { id, cookie } = await signedIn("viewer", "v@b.co");
      beforeCommit(() => set(id, { held: 1 }));
      expect(await ask("PATCH /me", { name: "x" }, cookie)).toStrictEqual(said(401, NOT_SIGNED_IN));
    }, 20_000);

    it("Z3 whom it is about is looked at then too", async () => {
      const [admin, publisher] = [await signedIn("admin"), await signedIn("publisher")];
      const cases: [string, (id: string) => [string, unknown?], object, string, Said][] = [
        ["made an admin", ACTS[5]?.[1] as never, { role: "admin" }, publisher.cookie, said(403, NEED_ADMIN)],
        ["made a publisher", ACTS[1]?.[1] as never, { role: "publisher" }, publisher.cookie, said(403, NEED_ADMIN)],
        ["removed", ACTS[4]?.[1] as never, { removed_at: iso(0) }, admin.cookie, said(404, NOBODY)],
        ["removed", ACTS[7]?.[1] as never, { removed_at: iso(0) }, admin.cookie, said(404, NOBODY)],
        ["held", ACTS[7]?.[1] as never, { held: 1 }, admin.cookie, said(409, HELD)],
      ]; // prettier-ignore
      for (const [n, [name, make, change, cookie, refused]] of cases.entries()) {
        const id = await person(`p${n}@b.co`);
        beforeCommit(() => set(id, change));
        expect(await ask(...of(make(id)), cookie), name).toStrictEqual(refused);
      }
      beforeCommit(() => person2("new@b.co"));
      const got = await ask("POST /invites", { email: "new@b.co", role: "viewer" }, admin.cookie);
      expect(got).toStrictEqual(said(409, TAKEN));
      expect(await rows("invites")).toStrictEqual([]);
      const body = { email: "both@b.co", role: "viewer" };
      beforeCommit(() => ask("POST /invites", body, admin.cookie, other));
      expect(await ask("POST /invites", body, publisher.cookie)).toStrictEqual(said(409, BY_ADMIN));
      expect(await rows("invites")).toMatchObject([{ email: "both@b.co", created_by: admin.id }]);
    });

    it("Z4 an invite that ends in the moment its passkey arrives makes no account", async () => {
      const boss = await signedIn("admin", "boss@b.co");
      const ways: [string, (made: Made, maker: string, email: string) => Promise<unknown>][] = [
        ["cancelled", ({ id }) => ask(`DELETE /invites/${id}`, undefined, boss.cookie, other)],
        ["its maker removed", (_, maker) => ask(`DELETE /users/${maker}`, undefined, boss.cookie, other)],
        ["its maker lowered", (_, maker) => ask(`PATCH /users/${maker}`, { role: "publisher" }, boss.cookie, other)],
        ["replaced", (_, __, email) => ask("POST /invites", { email, role: "viewer" }, boss.cookie, other)],
        ["its address gains an account", (_, __, email) => person2(email)],
      ]; // prettier-ignore
      for (const [n, [name, change]] of ways.entries()) {
        const [maker, email] = [await signedIn("admin", `m${n}@b.co`), `i${n}@b.co`];
        const made = await invite(maker.cookie, email, "publisher");
        const { answer } = await answerTo(made.token);
        let changed: unknown;
        beforeCommit(async () => (changed = await change(made, maker.id, email)));
        expect(await finish(made.token, answer), name).toStrictEqual(said(410, OVER));
        if (n < 4) expect((changed as Said).status, name).toBeLessThan(202);
        const { people, passkeys } = await all();
        expect(people?.filter((row) => row.email === email).map((row) => row.role)).toStrictEqual(n === 4 ? ["viewer"] : []); // prettier-ignore
        expect(passkeys).toStrictEqual([]);
      }
      // A sign-in link whose person goes or loses their passkeys, or whose maker is an admin no more.
      for (const n of [0, 1, 2]) {
        const [maker, erin] = [await signedIn("admin", `x${n}@b.co`), await person(`e${n}@b.co`)];
        const made = await linkFor(maker.cookie, erin);
        const { answer } = await answerTo(made.token);
        const what = [
          [`DELETE /users/${erin}`],
          [`DELETE /users/${erin}/passkeys`],
          [`PATCH /users/${maker.id}`, { role: "editor" }],
        ][n] as [string, unknown?];
        beforeCommit(async () =>
          expect(await ask(what[0], what[1], boss.cookie, other)).toStrictEqual(OK),
        );
        expect(await finish(made.token, answer)).toStrictEqual(said(410, OVER));
      }
      expect(await rows("passkeys")).toStrictEqual([]);
    }, 20_000);

    it("Z5 at once on two servers: finished or cancelled, and one invite for an address", async () => {
      const [a, b] = [await signedIn("admin", "a@b.co"), await signedIn("admin", "b@b.co")];
      for (let round = 0; round < 6; round += 1) {
        const made = await invite(a.cookie, `i${round}@b.co`);
        const { answer } = await answerTo(made.token);
        const got = await Promise.all([
          finish(made.token, answer),
          ask(`DELETE /invites/${made.id}`, undefined, a.cookie, other),
        ]);
        const joined = (await idOf(`i${round}@b.co`)) !== undefined;
        expect(got.map(({ status }) => status)).toStrictEqual(joined ? [200, 404] : [410, 200]);
        // Two admins invite one address.
        const email = `n${round}@b.co`;
        const both = await Promise.all([
          ask("POST /invites", { email, role: "viewer" }, a.cookie),
          ask("POST /invites", { email, role: "editor" }, b.cookie, other),
        ]);
        const links = both.map((one) => madeIn(one).token);
        const seen = [await look(links[0] ?? ""), await look(links[1] ?? "")];
        expect(seen.sort()).toStrictEqual([200, "link_over"]);
      }
    }, 20_000);

    it("Z6 a link that goes while its mail is on the way: the mail's word brings nothing back", async () => {
      const { cookie } = await signedIn("admin");
      const capture = mail.send;
      mail.send = async (message) => {
        await ask(`DELETE /invites/${message.key}`, undefined, cookie, other);
        return capture(message);
      };
      await ask("POST /invites", { email: "new@b.co", role: "viewer" }, cookie, mailing);
      await settle();
      expect(await rows("invites")).toStrictEqual([]);
      expect(await look(readMail(mail.sent[0] as MailMessage).token)).toBe("link_over");
      expect(errors).toStrictEqual([]);
    });

    it("Z7 a cancel looks at the invite at its own moment: one finished meanwhile stays used", async () => {
      const { cookie } = await signedIn("admin");
      const made = await invite(cookie, "new@b.co");
      const { answer } = await answerTo(made.token);
      beforeCommit(async () => expect((await finish(made.token, answer, other)).status).toBe(200));
      const got = await ask(`DELETE /invites/${made.id}`, undefined, cookie);
      expect(got).toStrictEqual(said(404, NO_INVITE));
      expect(await look(made.token)).toBe("link_used");
    });

    it("Z8 a passkey sign-in, or a new passkey, finished as its person is removed or loses its passkeys, leaves no way in", async () => {
      const boss = await signedIn("admin");
      const keyed = async (email: string) => {
        const made = await invite(boss.cookie, email, "publisher");
        const { answer, passkey } = await answerTo(made.token);
        expect((await finish(made.token, answer)).status).toBe(200);
        const id = String(await idOf(email));
        return { id, passkey, cookie: await cookieOf(id) };
      };
      // A sign-in that was checked; then the removal, on the other server; then the sign-in's own write.
      const v = await keyed("v@b.co");
      const signIn = browser.get(v.passkey, ((await ask("POST /auth/passkey", {})).body as { options: never }).options); // prettier-ignore
      beforeCommit(async () => expect((await ask(`DELETE /users/${v.id}`, undefined, boss.cookie, other)).status).toBe(200)); // prettier-ignore
      expect((await ask("POST /auth/passkey/finish", { answer: signIn })).status).toBe(401);
      expect((await rows("sessions")).filter(({ person_id }) => person_id === v.id)).toStrictEqual(
        [],
      );
      expect((await rows("passkeys")).filter(({ person_id }) => person_id === v.id)).toStrictEqual(
        [],
      );
      // A new passkey that was checked; then the passkeys taken away on the other server; then its write.
      const w = await keyed("w@b.co");
      const adding = browser.create(((await ask("POST /me/passkeys", {}, w.cookie)).body as { options: never }).options).answer; // prettier-ignore
      beforeCommit(async () => expect((await ask(`DELETE /users/${w.id}/passkeys`, undefined, boss.cookie, other)).status).toBe(200)); // prettier-ignore
      expect((await ask("POST /me/passkeys/new/finish", { answer: adding }, w.cookie)).status).toBe(
        401,
      );
      expect((await rows("passkeys")).filter(({ person_id }) => person_id === w.id)).toStrictEqual(
        [],
      );
    });

    // ---- what goes wrong

    it("F1 a write that fails at its last step leaves nothing of itself, and says nothing", async () => {
      const { cookie } = await signedIn("admin");
      const erin = await signedIn("publisher", "erin@b.co");
      const kept = await invite(cookie, "new@b.co");
      await invite(erin.cookie, "theirs@b.co");
      await linkFor(cookie, erin.id);
      const held = await person("held@b.co");
      await set(held, { held: 1 });
      const lines: [string, unknown?][] = [
        [`PATCH /users/${erin.id}`, { role: "viewer", name: "New" }],
        [`DELETE /users/${erin.id}`],
        [`POST /users/${held}/confirm`],
        [`POST /users/${erin.id}/sign-in-link`],
        [`DELETE /users/${erin.id}/passkeys`],
        ["POST /invites", { email: "new@b.co", role: "admin" }],
        [`DELETE /invites/${kept.id}`],
      ];
      await plant("audit");
      const before = await all();
      for (const [what, body] of lines) {
        errors.length = 0;
        expect(await ask(what, body, cookie), what).toStrictEqual(said(500, FAILED));
        expect(errors.map(String), what).toStrictEqual([expect.stringContaining("planted")]);
        expect(await all(), what).toStrictEqual(before);
      }
      await unplant();
      const statuses: number[] = [];
      for (const [what, body] of lines.slice(2))
        statuses.push((await ask(what, body, cookie)).status);
      // Confirmed; a sign-in link made; passkeys taken away; the admin's invite made, which replaces
      // `kept`; and `kept`, now replaced, is a 404.
      expect(statuses).toStrictEqual([200, 201, 200, 201, 404]);
    });

    it("F2 the word of a mail that cannot be kept is told of, and the answer stands", async () => {
      const { cookie } = await signedIn("admin");
      await plant("invites", "update");
      const got = await ask("POST /invites", { email: "new@b.co", role: "viewer" }, cookie, mailing); // prettier-ignore
      expect(got.status).toBe(201);
      await settle();
      expect(errors.map(String)).toStrictEqual([expect.stringContaining("planted")]);
      expect(mail.sent).toHaveLength(1);
      clock(MINUTE + 1);
      const { body } = await ask("GET /invites", undefined, cookie);
      expect((body as { invites: Row[] }).invites).toMatchObject([{ mail: "failed" }]);
    });

    it("O1 over a copy to read nobody is signed in; one that refuses writes still lists", async () => {
      const { cookie } = await signedIn("admin");
      const made = await invite(cookie, "new@b.co");
      const erin = await person("erin@b.co");
      const held = await person("held@b.co");
      await set(held, { held: 1 });
      const before = await all();
      const copy = createCms({ ...options, db: { ...db, readOnly: true } });
      const reads: [string, unknown?][] = [["GET /users"], ["GET /invites"]];
      const writes: [string, unknown?][] = [
        ...ACTS.filter(([name]) => !/confirm|to editor/.test(name)).map(([, make]) => make(erin)),
        [`POST /users/${held}/confirm`],
        ["POST /invites", { email: "x@b.co", role: "viewer" }],
        [`DELETE /invites/${made.id}`],
        ["PATCH /me", { name: "x" }],
      ];
      for (const [what, body] of [...reads, ...writes]) {
        expect(await ask(what, body, cookie, copy), what).toStrictEqual(said(401, NOT_SIGNED_IN));
      }
      expect(errors).toStrictEqual([]);
      if (engine === "sqld") return;
      await db.client.execute("pragma query_only = 1");
      for (const [what] of reads) expect((await ask(what, undefined, cookie)).status).toBe(200);
      for (const [what, body] of writes) {
        errors.length = 0;
        expect(await ask(what, body, cookie, mailing), what).toStrictEqual(said(500, FAILED));
        expect(errors.map(String).join(), what).toMatch(/readonly/i);
      }
      await db.client.execute("pragma query_only = 0");
      expect(waits).toHaveLength(0);
      expect(await all()).toStrictEqual(before);
    });

    it("S1 no address, token or hash is in the log, a report, or a list", async () => {
      const boss = await signedIn("admin", "boss.secret@b.co");
      const erin = await signedIn("publisher", "erin.secret@b.co");
      const secrets = ["boss.secret", "erin.secret", "new.secret"];
      const lists: string[] = [];
      const note = (token: string) => secrets.push(token, sha(token));
      for (const { cookie } of [boss, erin]) note(cookie.split("=")[1] ?? "");
      note((await invite(boss.cookie, "new.secret@b.co")).token);
      note((await invite(boss.cookie, "new.secret@b.co")).token);
      note((await linkFor(boss.cookie, erin.id)).token);
      const failing = createCms({
        ...options,
        mail: {
          from: "a@b.co",
          send: async (message) => {
            note(readMail(message).token);
            throw new Error(JSON.stringify(message));
          },
        },
      });
      const lines: [string, unknown?][] = [
        ["POST /invites", { email: "new.secret@b.co", role: "admin" }],
        [`POST /users/${erin.id}/sign-in-link`],
        [`DELETE /users/${erin.id}/passkeys`],
        [`PATCH /users/${erin.id}`, { role: "editor", name: "erin.secret" }],
        [`DELETE /users/${erin.id}`],
      ];
      for (const table of ["audit", "invites", "limits"]) {
        await plant(table);
        for (const [what, body] of lines.slice(0, 2)) await ask(what, body, boss.cookie, failing);
        await unplant();
      }
      for (const [what, body] of lines) {
        expect((await ask(what, body, boss.cookie, failing)).status).toBeLessThan(202);
        await settle();
        for (const list of ["GET /users", "GET /invites"]) {
          lists.push(JSON.stringify((await ask(list, undefined, boss.cookie)).body));
        }
      }
      await ask(`DELETE /invites/${String((await rows("invites"))[0]?.id)}`, undefined, boss.cookie); // prettier-ignore
      expect(errors.length).toBeGreaterThan(6);
      const reports = errors.map((thrown) => {
        const { message, stack, cause } = thrown as Error;
        return [String(thrown), message, stack, String(cause), JSON.stringify(thrown)].join("\n");
      });
      const audit = JSON.stringify(await rows("audit"));
      expect((await log()).length).toBeGreaterThan(8);
      for (const [n, secret] of secrets.entries()) {
        expect(secret.length).toBeGreaterThan(9);
        expect(audit.includes(secret), `${n} in the log`).toBe(false);
        expect(reports.join("\n").includes(secret), `${n} in a report`).toBe(false);
        // An address is what a list is for.
        if (n > 2) expect(lists.join("\n").includes(secret), `${n} in a list`).toBe(false);
      }
      // The control: the look finds what is there.
      expect(lists.join("\n")).toContain("new.secret");
      expect(JSON.stringify(await rows("sessions"))).toContain(secrets[4]);
    });
  });
});
