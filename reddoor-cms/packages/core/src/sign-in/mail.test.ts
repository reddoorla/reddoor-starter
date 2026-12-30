// Tests of docs/tasks/11-mail.md that need no route: the table, the secret, what can be a code and a
// page, the words, and Resend's one request. The rest is packages/sveltekit/src/mail.test.ts.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { findSqld, startSqld } from "../db/local-server.ts";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import type { Role } from "../db/schema.ts";
import { readMail } from "./captured-mail.ts";
import { mailSignIn, readCode, readTo } from "./emailed.ts";
import { inviteMail, isSender, MailFailed, resend, signInMail, type MailMessage } from "./mail.ts";
import { addPerson } from "./people.ts";
import { keyedHash, readSecret } from "./secret.ts";

const binary = findSqld();
const NOW = "2026-12-01T00:00:00.000Z";
// The editor's own list is @reddoorla/cms-editor's `landings`; U6 there reads both the same way.
const LANDINGS = ["/cms", "/cms/pages/:id", "/cms/help"];
const SECRET = "0123456789abcdef0123456789abcdef";

describe.each(["file", "sqld"] as const)("the table of 0005, over %s", (engine) => {
  describe.skipIf(engine === "sqld" && binary === undefined)("on a database", () => {
    let dir: string;
    let stop: (() => Promise<void>) | undefined;
    let db: Db;
    let person: string;
    beforeAll(async () => {
      dir = await mkdtemp(join(tmpdir(), "cms-11-"));
      let url = `file:${join(dir, "cms.db")}`;
      if (engine === "sqld") ({ url, stop } = await startSqld(String(binary), join(dir, "sqld")));
      db = openDb({ url });
      await migrate(db, migrations.slice(0, 4));
      const erin = { email: "erin@b.co", name: null, role: "editor", by: "system:test" } as const;
      person = String(await addPerson(db.kysely, erin));
      // The migration runs over a database that has people, and rows in `limits`.
      await db.client.execute(`insert into limits values ('a:b', 1, '${NOW}')`);
      expect(await migrate(db, migrations.slice(0, 5))).toMatchObject({
        applied: ["0005_emailed_links"],
      });
    });
    afterAll(async () => {
      await db.close();
      await stop?.();
      await rm(dir, { recursive: true, force: true });
    });

    const add = (row: Record<string, unknown>) =>
      db.client.execute({
        sql: `insert into emailed_links (${Object.keys(row)}) values (${Object.keys(row).map(() => "?")})`,
        args: Object.values(row) as (string | number | null)[],
      });

    it("T1 a good row is taken, and each bad one refused", async () => {
      const good = {
        ...{ id: "1", hash: "a".repeat(64), code_hash: "b".repeat(64), person_id: person },
        ...{ ends_at: NOW, tries: 5, used_at: null },
      };
      await add(good);
      const next = { ...good, id: "2", hash: "c".repeat(64) };
      const bad: Record<string, unknown>[] = [
        ...[{ id: null }, { id: "1" }, { hash: good.hash }, { hash: null }, { hash: "a" }],
        ...[{ code_hash: null }, { code_hash: "K7QM2XRP" }, { person_id: null }],
        ...[{ person_id: "nobody" }, { ends_at: null }, { ends_at: "2026-12-01T00:00:00Z" }],
        ...[{ tries: -1 }, { tries: 6 }, { tries: 0.5 }, { tries: "x" }, { tries: null }],
        ...[{ used_at: "" }, { used_at: "2026-12-01" }],
      ];
      for (const more of bad) {
        await expect(add({ ...next, ...more }), JSON.stringify(more)).rejects.toThrow(
          /constraint/i,
        );
      }
      await add({
        ...{ id: "2", hash: next.hash, code_hash: next.code_hash, person_id: person },
        ...{ ends_at: NOW, used_at: NOW },
      });
      const { rows } = await db.client.execute("select id, tries from emailed_links order by id");
      expect(rows.map(({ id, tries }) => [id, tries])).toStrictEqual([
        ["1", 5],
        ["2", 0],
      ]);
      await db.client.execute("delete from emailed_links");
    });

    // Rule 21 of docs/tasks/12-people.md.
    it("T2 an invite made before 0006 has no mail to tell of, and a wrong word is refused", async () => {
      const columns = "(id, hash, email, emailed, role, expires_at, created_by";
      const values = `'a', 'x@b.co', 1, 'viewer', '${NOW}', 'u'`;
      await db.client.execute(`insert into invites ${columns}) values ('old', ${values})`);
      expect(await migrate(db, migrations)).toMatchObject({ applied: ["0006_link_mails"] });
      const { rows } = await db.client.execute("select id, emailed, mail from invites");
      expect(rows.map((row) => ({ ...row }))).toStrictEqual([
        { id: "old", emailed: 1, mail: null },
      ]);
      for (const [mail, ok] of Object.entries({ sending: 1, sent: 1, failed: 1, "": 0, Sent: 0 })) {
        const go = db.client.execute(
          `insert into invites ${columns}, mail) values ('${mail}', '${mail}-${values.slice(1)}, '${mail}')`,
        );
        if (ok) await go;
        else await expect(go, mail).rejects.toThrow(/constraint/i);
      }
    });

    it.skipIf(engine === "sqld")(
      "W1 every letter of the 32 comes about as often, and no other",
      async () => {
        const sent: MailMessage[] = [];
        const mail = { from: "a@b.co", send: async (one: MailMessage) => sent.push(one) };
        const mailing = {
          ...{ db, mail, codeHash: keyedHash(SECRET, "x"), editorOrigin: "https://e.co" },
          ...{ site: "b.co", report: (error: unknown) => expect.fail(String(error)) },
        };
        for (let n = 0; n < 800; n += 1) await mailSignIn(mailing, "erin@b.co", undefined);
        const codes = sent.map((one) => readMail(one).code.replace("-", ""));
        expect(new Set(codes).size).toBe(800);
        const seen = new Map<string, number>();
        for (const letter of codes.join("")) seen.set(letter, (seen.get(letter) ?? 0) + 1);
        expect([...seen.keys()].sort().join("")).toBe("0123456789ABCDEFGHJKMNPQRSTVWXYZ");
        // 200 each on average; 14 is one standard deviation.
        for (const [letter, times] of seen) {
          expect(times, letter).toBeGreaterThan(110);
          expect(times, letter).toBeLessThan(290);
        }
        await db.client.execute("delete from emailed_links");
      },
    );
  });
});

describe("what was typed", () => {
  it.each([
    ["K7QM2XRP", "K7QM2XRP"],
    ["K7QM-2XRP", "K7QM2XRP"],
    [" k7qm 2xrp\n", "K7QM2XRP"],
    ["k-7-q-m-2-x-r-p", "K7QM2XRP"],
    ["K7QM\u20112XRP", "K7QM2XRP"],
    ["K7QM\u20132XRP", "K7QM2XRP"],
    ["K7QM\u00a02XRP", "K7QM2XRP"],
    // A zero-width space, a soft hyphen and a minus sign.
    ["K7QM\u200b2XRP", "K7QM2XRP"],
    ["K7QM\u00ad2XRP", "K7QM2XRP"],
    ["K7QM\u22122XRP", "K7QM2XRP"],
    ["OoIiLlUu", "001111VV"],
    ["00000000", "00000000"],
  ])("Y1 %j is the code %s", (given, code) => {
    expect(readCode(given)).toBe(code);
  });

  it.each([
    ...["", "-", "K7QM2XR", "K7QM2XRPA", "K7QM_2XRP", "K7QM2XR.", "K7QM2XR\0", "K7QM2XRé"],
    // Each becomes a plain letter, or two, in capitals or by compatibility.
    ...["K7QM2XR\u0131", "K7QM2XR\u017f", "K7QM2X\u00df", "K7QM2XR\uff30", "K7QM2XR\u0660"],
    ...["K7QM2XRP K7QM2XRP", "x".repeat(100_000), "-".repeat(100_000)],
  ])("Y2 %j can be no code", (given) => {
    expect(readCode(given)).toBeUndefined();
  });

  it.each([...["/cms", "/cms/help", "/cms/pages/aB_-9", `/cms/pages/${"a".repeat(64)}`]])(
    "Y3 %s is a page of the editor's",
    (to) => {
      expect(readTo(to, LANDINGS)).toBe(to);
      // And it stays there, as a browser reads it.
      expect(new URL(to, "https://e.co").href).toBe(`https://e.co${to}`);
    },
  );

  it.each([
    ...["", "/", "cms", "/cmsx", "/CMS", "/cms/", "/cms//a", "/cms/a/", "//evil.co/cms"],
    ...[
      "https://evil.co/cms",
      "javascript:alert(1)",
      "/preview",
      "/cms/../x",
      "/cms/a/..",
      "/cms/.",
    ],
    ...["/cms\\evil", "/cms/%2e%2e/x", "/cms/a b", "/cms/a\n", "/cms/a?b=c", "/cms/a#b", "/cms/é"],
    ...["/cms/a&token=b", "/cms/<b>", "/cms/a\0", "/cms/@evil.co", "/cms:80"],
    // No screen of the app is there, whatever it says.
    ...[
      "/cms/call-this-number",
      "/cms/a.b/~c",
      "/cms/...",
      "/cms/pages",
      "/cms/pages/..",
      "/cms/help/x",
    ],
    ...["/cms/pages/:id", "/cms/sign-in", `/cms/pages/${"a".repeat(65)}`],
    ...[null, undefined, 1, {}, ["/cms"], true],
  ])("Y4 %j is none", (to) => {
    expect(readTo(to, LANDINGS)).toBeUndefined();
  });

  it("Y5 an address no page has is told in no time, however it is made", () => {
    const start = performance.now();
    for (const piece of ["/", "/a", "/.", "/..", "."]) readTo(`/cms${piece.repeat(90)}!`, LANDINGS);
    readCode(`${" -".repeat(50_000)}!`);
    expect(performance.now() - start).toBeLessThan(200);
  });
});

describe("the secret", () => {
  it("K1 none is none, and one that cannot hold 128 bits is refused and not repeated", () => {
    for (const none of [undefined, "", "  \n"]) expect(readSecret("secret", none)).toBeUndefined();
    expect(readSecret("secret", ` ${SECRET}\n`)).toBe(SECRET);
    for (const weak of ["hunter2", SECRET.slice(1), "a".repeat(24), `${SECRET.slice(1)}é`]) {
      const read = () => readSecret("secret", weak);
      expect(read).toThrow(
        "secret must be at least 128 random bits in plain characters, such as `openssl rand -hex 32` gives.",
      );
    }
  });

  it("K2 each purpose has a key of its own, and so has each secret", () => {
    const hashes = [
      keyedHash(SECRET, "a")("x"),
      keyedHash(SECRET, "b")("x"),
      keyedHash(`${SECRET}0`, "a")("x"),
      keyedHash(SECRET, "a")("y"),
    ];
    expect(new Set(hashes).size).toBe(4);
    for (const hash of hashes) expect(hash).toMatch(/^[\da-f]{64}$/);
    expect(keyedHash(SECRET, "a")("x")).toBe(hashes[0]);
  });
});

describe("the mail", () => {
  it.each([...["cms@example.com", "Reddoor CMS <cms@example.com>", "Café Ünï & Co. <A@B.co>"]])(
    "V1 mail can be from %j",
    (from) => {
      expect(isSender(from)).toBe(true);
    },
  );
  it.each([
    ...["", " ", "cms", "cms@example", "a@b.co, c@d.co", "a@b.co ", "a@b.co\nBcc: c@d.co"],
    ...["<a@b.co>", " <a@b.co>", "A <a@b.co> ", "A  <a@b.co>", "A\n<a@b.co>", "A\nB <a@b.co>"],
    ...["A <a>", "A <a@b.co\n>", "A <a@b.co>, B <c@d.co>", 'A" <a@b.co>', "a@b.co <c@d.co>"],
  ])("V2 and not from %j", (from) => {
    expect(isSender(from)).toBe(false);
  });

  it("V3 says this, and nothing else", () => {
    expect(signInMail("www.example.com", "https://e.co/cms/sign-in#token=t", "K7QM-2XRP"))
      .toMatchInlineSnapshot(`
      {
        "subject": "Sign in to www.example.com",
        "text": "Open this link to sign in to the editor of www.example.com. It shows a button to press.

      https://e.co/cms/sign-in#token=t

      Or type this code where you asked for this mail:

      K7QM-2XRP

      Each works for 10 minutes, and using one uses up both.

      If you did not ask for this mail, ignore it. It signs nobody in unless you give them the link or the code. Nobody from Reddoor will ever ask you for the code or the link.
      ",
      }
    `);
  });
});

describe("the mail of an invite", () => {
  it("V4 says each role in plain words", () => {
    const first = (role: Role) =>
      inviteMail("www.example.com", "ann@b.co", role, "https://e.co/x").text.split("\n")[0];
    const start = "ann@b.co invites you to the editor of www.example.com, as";
    expect((["viewer", "editor", "publisher", "admin"] as const).map(first)).toStrictEqual([
      `${start} a viewer: you can see pages before they are published, and comment on them.`,
      `${start} an editor: you can change pages, and ask for them to be published.`,
      `${start} a publisher: you can change pages and publish them.`,
      `${start} an admin: you can do everything, and decide who else may.`,
    ]);
  });
});

describe("Resend", () => {
  afterEach(() => vi.unstubAllGlobals());
  const KEY = "re_planted_key_0123456789";
  const message = { to: "erin@b.co", subject: "S", text: "T", key: "k-1" };
  const answering = (answer: () => Promise<Response>) => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(answer);
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };

  it("N1 is none without a key, whatever the sender is", () => {
    for (const key of [undefined, "", " \n"]) {
      expect(resend(key, "a@b.co")).toBeUndefined();
      expect(resend(key, undefined)).toBeUndefined();
    }
    expect(resend(KEY, undefined)?.from).toBe("");
  });

  it("N2 sends one request, whole", async () => {
    const fetch = answering(async () => Response.json({ id: "x" }));
    await resend(` ${KEY}\n`, " CMS <a@b.co>\n")?.send(message);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, { signal, body, ...init }] = fetch.mock.calls[0] ?? ["", {}];
    expect([url, init]).toStrictEqual([
      "https://api.resend.com/emails",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": "k-1",
          "User-Agent": "reddoor-cms",
        },
        redirect: "manual",
      },
    ]);
    expect(JSON.parse(String(body))).toStrictEqual({
      ...{ from: "CMS <a@b.co>", to: ["erin@b.co"], subject: "S", text: "T" },
    });
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it("N3 waits 10 seconds and no more", async () => {
    const limit = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    answering(async () => Response.json({}));
    await resend(KEY, "a@b.co")?.send(message);
    expect(limit.mock.calls).toStrictEqual([[10_000]]);
    limit.mockRestore();
  });

  it("N4 anything but a 2xx fails once, with the number alone", async () => {
    for (const status of [301, 302, 307, 400, 401, 403, 409, 422, 500, 503]) {
      const fetch = answering(
        async () =>
          new Response(`{"message":"${message.to} ${KEY}"}`, {
            status,
            headers: { Location: "https://evil.co/" },
          }),
      );
      const failed: unknown = await resend(KEY, "a@b.co")
        ?.send(message)
        .catch((e: unknown) => e);
      expect(failed).toBeInstanceOf(MailFailed);
      expect(failed).toStrictEqual(new MailFailed(`Resend refused a mail: ${status}.`));
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });

  it("N7 a 429 says that its limit on mails is reached, and no more", async () => {
    answering(async () => new Response(`{"message":"${KEY}"}`, { status: 429 }));
    const failed: unknown = await resend(KEY, "a@b.co")
      ?.send(message)
      .catch((e: unknown) => e);
    expect(failed).toStrictEqual(
      new MailFailed("Resend refused a mail: 429. Its limit on mails is reached."),
    );
  });

  it("N5 no answer fails with words of ours", async () => {
    const down = new TypeError(`fetch failed for ${message.to} ${KEY}`);
    const late = new DOMException(message.to, "TimeoutError");
    for (const [thrown, words] of [
      [down, "Resend could not be reached."],
      [late, "Resend took over 10 seconds."],
    ] as const) {
      answering(() => Promise.reject(thrown));
      const failed = await resend(KEY, "a@b.co")
        ?.send(message)
        .catch((e: unknown) => e as Error);
      expect(failed).toStrictEqual(new MailFailed(words));
      expect((failed as Error).cause).toBeUndefined();
    }
  });

  it("N6 a key no header can hold stops the start, and is not repeated", () => {
    for (const key of [`${KEY}\nX: y`, `${KEY} b`, `${KEY}é`]) {
      expect(() => resend(key, "a@b.co")).toThrow(
        "The Resend key holds a character that no key has, such as a space or a line break.",
      );
    }
  });
});
