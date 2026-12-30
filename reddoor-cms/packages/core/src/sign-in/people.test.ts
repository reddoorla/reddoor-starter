// Tests T and P of docs/tasks/09-sessions.md: the two tables, and the people in one of them.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findSqld, startSqld } from "../db/local-server.ts";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import type { Role } from "../db/schema.ts";
import { addPerson, normalEmail, normalName } from "./index.ts";
import type { NewPerson } from "./people.ts";

const binary = findSqld();
const T = "2026-12-01T00:00:00.000Z";
const LATER = "2026-12-02T00:00:00.000Z";
const NOW = new Date(T);
const NEVER = "people are never deleted";
const THERE = "this person is there already";

const GOOD: Record<string, string[]> = {
  "a@b.co": ["a@b.co", " A@B.CO ", "\ta@B.co\n", "\u00a0a@b.co\ufeff"],
  "erin.o'neil+cms@mail.example-site.com": ["Erin.O'Neil+CMS@Mail.Example-Site.com"],
  "x!#$%&'*+/=?^_`{|}~-y@1.2": ["x!#$%&'*+/=?^_`{|}~-Y@1.2"],
  "a@xn--bcher-kva.example": ["a@XN--bcher-kva.example"],
  [`${"l".repeat(64)}@b.co`]: [`${"L".repeat(64)}@b.co`],
  [`a@${"d".repeat(63)}.co`]: [`a@${"D".repeat(63)}.co`],
  // Two people, since only their mail server knows whether they are one.
  "first.last@gmail.com": ["First.Last@gmail.com"],
  "firstlast@gmail.com": ["firstlast@gmail.com"],
};
const domain = (length: number) => `${"d".repeat(60)}.`.repeat(5).slice(-length + 2) + "co";
const BAD = [
  ...["", " ", "a", "@", "a@", "@b.co", "a@b", "a@b.", "a@.co", "a@b..co", "a@-b.co", "a@b-.co"],
  ...["a@b@c.co", "a b@c.co", "a@b .co", "a@b.co,c@d.co", "a@b.co;c@d.co", "<a@b.co>", '"a"@b.co'],
  ...["a@b.co\nBcc: c@d.co", "a\0@b.co", "a@b.co\0", "a@[127.0.0.1]", "a@b_c.co", "a\\@b.co"],
  // Letters that look like others, that lower case makes others of, or that have two spellings.
  ...["\u0430@b.co", "a@b\u00fccher.example", "\u212a@b.co", "\u0130@b.co", "\u0131@b.co"],
  ...["\u00e9@b.co", "e\u0301@b.co", "\uff41@b.co", "a\u200b@b.co", "a@b\u3002co", "\ud800@b.co"],
  ...[`${"l".repeat(65)}@b.co`, `a@${"d".repeat(64)}.co`, `a@${domain(253)}`],
];

describe("an address", () => {
  it("P1 has one form, whatever its case and the space around it", () => {
    for (const [normal, spellings] of Object.entries(GOOD)) {
      for (const given of [normal, ...spellings]) expect(normalEmail(given), given).toBe(normal);
    }
    const longest = `a@${domain(252)}`;
    expect([longest.length, normalEmail(longest)]).toStrictEqual([254, longest]);
  });

  it("P2 is none in 39 other cases, and a long one is refused at once", () => {
    for (const given of BAD) expect(normalEmail(given), JSON.stringify(given)).toBeUndefined();
    expect(BAD).toHaveLength(39);
    const start = performance.now();
    for (const given of [
      "a".repeat(1_000_000),
      `a@${"a-".repeat(500_000)}`,
      `a@${"a.".repeat(120)}`,
      `a@${"a-".repeat(120)}`,
    ]) {
      expect(normalEmail(given)).toBeUndefined();
    }
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe.each(["file", "sqld"] as const)("people, over %s", (engine) => {
  describe.skipIf(engine === "sqld" && binary === undefined)("on a database", () => {
    let dir: string;
    let stop: (() => Promise<void>) | undefined;
    let db: Db;
    let two: Db;

    beforeAll(async () => {
      dir = await mkdtemp(join(tmpdir(), "cms-09-"));
      let url = `file:${join(dir, "cms.db")}`;
      if (engine === "sqld") ({ url, stop } = await startSqld(String(binary), join(dir, "sqld")));
      db = openDb({ url });
      two = openDb({ url });
      await migrate(db, migrations);
    });
    afterAll(async () => {
      await db.close();
      await two.close();
      await stop?.();
      await rm(dir, { recursive: true, force: true });
    });

    const run = (sql: string, ...args: (string | number | null)[]) =>
      db.client.execute({ sql, args });
    // What the statement is refused with, without what each engine puts before it.
    const refused = (sql: string, ...args: (string | number | null)[]) =>
      run(sql, ...args).then(
        () => "accepted",
        (error: unknown) => String(error).replace(/^.*(?:error|CONSTRAINT): /, ""),
      );
    type Row = Record<string, string | number | null>;
    const put = (table: string, row: Row, verb = "INSERT") =>
      refused(
        `${verb} INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`,
        ...Object.values(row),
      );
    const person = (id: string, more: Row = {}): Row => ({
      id,
      email: `${id}@b.co`,
      name: null,
      role: "editor",
      created_at: T,
      created_by: "system:setup",
      ...more,
    });
    const session = (hash: string, more: Row = {}): Row => ({
      hash: hash.repeat(64),
      person_id: "keeps",
      started_at: T,
      seen_at: T,
      ...more,
    });
    const all = async () => JSON.stringify((await run("SELECT * FROM people ORDER BY id")).rows);
    const add = (more: Partial<NewPerson> = {}, on = db) =>
      addPerson(
        on.kysely,
        { email: "x@b.co", name: null, role: "editor", by: "system:setup", ...more },
        NOW,
      );

    it("T1 the tables hold good rows, and refuse each bad one", async () => {
      expect(await put("people", person("keeps"))).toBe("accepted");
      for (const role of ["viewer", "editor", "publisher", "admin"]) {
        const row = person(`r-${role}`, { role, name: "N".repeat(200), held: 1, removed_at: T });
        expect(await put("people", row), role).toBe("accepted");
      }
      const bad: Row[] = [
        ...["", "a", "@b.co", "a@", "A@b.co", " a@b.co", "a@b.co ", "é@b.co", "a\n@b.co"].map(
          (email) => ({ email }),
        ),
        { email: `a@${"b".repeat(253)}` },
        ...["", " ", " a", "a ", "N".repeat(201)].map((name) => ({ name })),
        ...["", "owner", "Admin", " admin"].map((role) => ({ role })),
        ...[2, -1, "yes"].map((held) => ({ held })),
        ...["email", "role", "held", "created_at", "created_by", "id"].map((of) => ({
          [of]: null,
        })),
      ];
      for (const more of bad) {
        expect(await put("people", person("bad", more)), JSON.stringify(more)).toMatch(
          /people|constraint/i,
        );
      }
      expect(await put("sessions", session("a"))).toBe("accepted");
      expect(await put("sessions", session("b", { seen_at: LATER }))).toBe("accepted");
      for (const more of [
        { hash: "a".repeat(63) },
        { hash: "a".repeat(65) },
        { person_id: "nobody" },
        { started_at: "2026-12-01T00:00:00Z", seen_at: LATER },
        { seen_at: "2026-12-01T00:00:00.0001Z" },
        { started_at: LATER },
        { seen_at: "2026-12-02T00:00:00.0000Z" },
        { started_at: "2026-12-01T00:00:00.0000Z", seen_at: LATER },
        { hash: null },
        { person_id: null },
        { started_at: null },
        { seen_at: null },
      ] as Row[]) {
        expect(await put("sessions", session("c", more)), JSON.stringify(more)).toMatch(
          /constraint/i,
        );
      }
      expect(await put("sessions", session("a"))).toMatch(/constraint/i);
      expect((await run("SELECT count(*) AS n FROM people WHERE id = 'bad'")).rows[0]?.n).toBe(0);
      expect((await run("SELECT count(*) AS n FROM sessions")).rows[0]?.n).toBe(2);
    });

    it("T2 no statement takes a person away, or puts another in their place", async () => {
      await put("people", person("one"));
      await put("people", person("other"));
      await put("people", person("gone", { email: "one@b.co", removed_at: T }));
      const before = await all();
      const tries: [string, string][] = [
        ["DELETE FROM people WHERE id = 'one'", NEVER],
        ["DELETE FROM people", NEVER],
        ["UPDATE people SET id = 'two' WHERE id = 'one'", NEVER],
        ["UPDATE OR REPLACE people SET id = 'other' WHERE id = 'one'", NEVER],
        ["UPDATE OR REPLACE people SET email = 'other@b.co' WHERE id = 'one'", THERE],
        ["UPDATE people SET email = 'other@b.co' WHERE id = 'one'", THERE],
        ["UPDATE OR REPLACE people SET removed_at = NULL WHERE id = 'gone'", THERE],
      ];
      for (const [sql, message] of tries) expect(await refused(sql), sql).toBe(message);
      for (const verb of ["INSERT", "REPLACE", "INSERT OR REPLACE", "INSERT OR IGNORE"]) {
        const byId = person("one", { email: "new@b.co" });
        const byEmail = person("new", { email: "one@b.co" });
        expect(await put("people", byId, verb), verb).toBe(THERE);
        expect(await put("people", byEmail, verb), verb).toBe(THERE);
      }
      // With a hidden row number, this would take 'other' away.
      const push =
        "UPDATE OR REPLACE people SET rowid = (SELECT rowid FROM people WHERE id = 'other')";
      expect(await refused(`${push} WHERE id = 'one'`)).toMatch(/rowid/);
      expect(await refused("SELECT rowid FROM sessions")).toMatch(/rowid/);
      expect(await all()).toBe(before);
      // What may change, of one who is removed too, whose address is somebody else's now.
      expect(await refused("UPDATE people SET name = 'Gone' WHERE id = 'gone'")).toBe("accepted");
      for (const set of ["role = 'admin'", "name = 'One'", "held = 1", "email = 'uno@b.co'"]) {
        expect(await refused(`UPDATE people SET ${set} WHERE id = 'one'`), set).toBe("accepted");
      }
      expect(await refused("UPDATE people SET removed_at = NULL WHERE id = 'gone'")).toBe(
        "accepted",
      );
    });

    it("P3 is added whole, in the one form, and their id is given", async () => {
      const id = await add({ email: " Erin@Mail.Example ", name: "  Erin\n", by: "p-admin" });
      const plain = await add({ email: "plain@mail.example", name: " \t", role: "viewer" });
      expect(id).toMatch(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/);
      const { rows } = await run(
        "SELECT * FROM people WHERE id IN (?, ?) ORDER BY email",
        ...[String(id), String(plain)],
      );
      const rest = { held: 0, created_at: T, removed_at: null };
      expect(rows.map((row) => ({ ...row }))).toMatchObject([
        {
          id,
          email: "erin@mail.example",
          name: "Erin",
          role: "editor",
          created_by: "p-admin",
          ...rest,
        },
        {
          ...{ id: plain, email: "plain@mail.example", name: null, role: "viewer" },
          ...{ created_by: "system:setup", ...rest },
        },
      ]);
    });

    it("P4 has an address of their own: a second is nobody new, until the first is removed", async () => {
      const first = await add({ email: "same@b.co" });
      expect(typeof first).toBe("string");
      const before = await all();
      for (const email of ["same@b.co", "SAME@B.CO", " same@b.co"]) {
        expect(await add({ email, role: "admin" }), email).toBeUndefined();
      }
      expect(await all()).toBe(before);
      await run("UPDATE people SET held = 1 WHERE id = ?", String(first));
      expect(await add({ email: "same@b.co" })).toBeUndefined();
      await run("UPDATE people SET removed_at = ? WHERE id = ?", LATER, String(first));
      const second = await add({ email: "same@b.co" });
      expect(typeof second).toBe("string");
      expect(second).not.toBe(first);
      const { rows } = await run("SELECT id FROM people WHERE email = 'same@b.co'");
      expect(rows.map((row) => row.id).sort()).toStrictEqual([first, second].sort());
    });

    it("P5 of eight added at once with one address, on two connections, one is", async () => {
      const added = await Promise.all(
        Array.from({ length: 8 }, (_, n) =>
          add({ email: n % 2 ? "race@b.co" : "RACE@b.co" }, n % 3 ? db : two),
        ),
      );
      expect(added.filter((id) => id !== undefined)).toHaveLength(1);
      const { rows } = await run("SELECT id FROM people WHERE email = 'race@b.co'");
      expect(rows.map((row) => row.id)).toStrictEqual(added.filter((id) => id !== undefined));
    });

    it("P6 is refused with an address that is none, a name too long and a role that is none", async () => {
      const before = await all();
      await expect(add({ email: "secret address" })).rejects.toThrow(
        new Error("This is not an email address."),
      );
      await expect(add({ email: "n@b.co", name: "N".repeat(201) })).rejects.toThrow(
        new Error("This name can't be used."),
      );
      await expect(add({ email: "n@b.co", role: "owner" as Role })).rejects.toThrow(/constraint/i);
      expect(await all()).toBe(before);
    });

    it("P7 refuses a name with a control character, a lone surrogate or over 200 code points, with one error that repeats nothing", async () => {
      const before = await all();
      const refusal = new Error("This name can't be used.");
      const bad = [
        "a\0" + "x".repeat(5000),
        "\0abc",
        "\ud800x",
        "Erin\r\nBcc: x@y.z",
        "L".repeat(201),
      ];
      for (const name of bad) {
        await expect(
          add({ email: "n@b.co", name }),
          JSON.stringify(name.slice(0, 12)),
        ).rejects.toThrow(refusal);
      }
      for (const name of ["a\u007fb", "a\u0085b", "a\tb", "a\u001bb"]) {
        await expect(add({ email: "n@b.co", name })).rejects.toThrow(refusal);
      }
      expect(await all()).toBe(before);
      // A code point is one, though an emoji is two in UTF-16: 200 of them are taken, and 201 are not.
      expect(await add({ email: "emoji@b.co", name: "\u{1F600}".repeat(200) })).toMatch(
        /^[\w-]{36}$/,
      );
      await expect(add({ email: "emoji2@b.co", name: "\u{1F600}".repeat(201) })).rejects.toThrow(
        refusal,
      );
    });

    it("P7b takes 200 with space around them, and a name with a joiner in it", async () => {
      expect(await add({ email: "sp@b.co", name: ` ${"L".repeat(200)} ` })).toMatch(/^[\w-]{36}$/);
      expect(await add({ email: "zw@b.co", name: "\u0645\u06cc\u200c\u0646\u0627" })).toMatch(
        /^[\w-]{36}$/,
      );
      expect(await add({ email: "emo@b.co", name: "\u{1F469}\u200d\u{1F4BB}" })).toMatch(
        /^[\w-]{36}$/,
      );
    });

    it("P7c refuses a name that shows nothing, a line separator, or a bidi control, with the same error", async () => {
      const before = await all();
      const refusal = new Error("This name can't be used.");
      for (const name of [
        "\u200b",
        "\u2060",
        "\u3164",
        "\u2800",
        "\u202eadmin",
        "a\u2028b",
        "a\u2029b",
        "\u2066a",
      ]) {
        await expect(add({ email: "inv@b.co", name }), JSON.stringify(name)).rejects.toThrow(
          refusal,
        );
      }
      expect(await all()).toBe(before);
    });

    it("normalName gives the name as stored, null when blank, and undefined when it can't be used", () => {
      expect([normalName(null), normalName(" \t "), normalName(" Erin ")]).toStrictEqual([
        null,
        null,
        "Erin",
      ]);
      expect([normalName("\u200b"), normalName("a\nb"), normalName("L".repeat(201))]).toStrictEqual(
        [undefined, undefined, undefined],
      );
      expect(normalName("L".repeat(3), 2)).toBeUndefined();
    });

    // Direct SQL reaches the table without our check: a NUL ends a text for some readers of SQLite.
    it("E2 refuses a NUL in an address or a name, made in SQL where no binding cuts it", async () => {
      const before = await all();
      const insert = (id: string, email: string, name: string) =>
        refused(
          `INSERT INTO people (id, email, name, role, created_at, created_by)
           VALUES (?, ${email}, ${name}, 'editor', ?, 'system:setup')`,
          id,
          T,
        );
      // The GLOB reads a text up to its NUL, so only this check sees the address after it.
      expect(await insert("nul1", "'x@b.co' || char(0) || 'z'", "NULL")).toMatch(/constraint/i);
      expect(await insert("nul0", "'a' || char(0) || '@b.co'", "NULL")).toMatch(/constraint/i);
      expect(await insert("nul2", "'nul2@b.co'", "'a' || char(0) || 'b'")).toMatch(/constraint/i);
      expect(await insert("nul3", "'nul3@b.co'", "char(0) || 'abc'")).toMatch(/constraint/i);
      expect(
        await insert(
          "nul4",
          "'nul4@b.co'",
          "'a' || char(0) || 'x' || replace(hex(zeroblob(2500)), '00', 'xx')",
        ),
      ).toMatch(/constraint/i);
      expect(await all()).toBe(before);
    });
  });
});

it("T3 a database of tasks 01 to 08 gains the two tables, and keeps what it holds", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cms-09-"));
  const db = openDb({ url: `file:${join(dir, "cms.db")}` });
  try {
    await migrate(db, migrations.slice(0, 2));
    const objects = async () =>
      (
        await db.client.execute(
          "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
        )
      ).rows.map((row) => String(row.name));
    const before = await objects();
    await db.client.execute("INSERT INTO settings (key, value) VALUES ('k', 'v')");
    expect(await migrate(db, migrations.slice(0, 3))).toStrictEqual({
      applied: ["0003_people"],
      skipped: ["0001_settings", "0002_tables"],
    });
    expect((await objects()).filter((name) => !before.includes(name))).toStrictEqual([
      ...["people", "people_email", "people_id_stays", "people_no_delete", "people_no_replace"],
      ...["people_no_replace_by_update", "sessions", "sessions_by_person"],
    ]);
    const kept = await db.client.execute("SELECT value FROM settings");
    expect(kept.rows.map((row) => row.value)).toStrictEqual(["v"]);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
