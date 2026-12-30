// Tests of docs/tasks/10-setup-and-passkeys.md that need no route: the tables, what a code must
// be, when the library is loaded, and that it would take what we refuse. The rest is
// packages/sveltekit/src/passkeys.test.ts.
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { verifyRegistrationResponse } from "@simplewebauthn/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findSqld, startSqld } from "../db/local-server.ts";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { certified, TestBrowser } from "./authenticator.ts";
import { addPerson } from "./people.ts";
import { isSetupCode, setupCodeHash } from "./setup.ts";

const binary = findSqld();
const NOW = "2026-12-01T00:00:00.000Z";

describe.each(["file", "sqld"] as const)("the tables of 0004, over %s", (engine) => {
  describe.skipIf(engine === "sqld" && binary === undefined)("on a database", () => {
    let dir: string;
    let stop: (() => Promise<void>) | undefined;
    let db: Db;
    let person: string;
    beforeAll(async () => {
      dir = await mkdtemp(join(tmpdir(), "cms-10-"));
      let url = `file:${join(dir, "cms.db")}`;
      if (engine === "sqld") ({ url, stop } = await startSqld(String(binary), join(dir, "sqld")));
      db = openDb({ url });
      await migrate(db, migrations.slice(0, 3));
      const erin = { email: "erin@b.co", name: null, role: "editor", by: "system:test" } as const;
      person = String(await addPerson(db.kysely, erin));
      expect(await migrate(db, migrations.slice(0, 4))).toMatchObject({
        applied: ["0004_passkeys"],
      });
    });
    afterAll(async () => {
      await db.close();
      await stop?.();
      await rm(dir, { recursive: true, force: true });
    });

    const add = (table: string, row: Record<string, unknown>) =>
      db.client.execute({
        sql: `insert into ${table} (${Object.keys(row)}) values (${Object.keys(row).map(() => "?")})`,
        args: Object.values(row) as (string | number | null)[],
      });

    it("T1 passkeys: a good row is taken, and each bad one refused", async () => {
      const good = {
        ...{ id: "p1", credential_id: "Ab-_9", person_id: person, public_key: "AAAA", counter: 0 },
        ...{ transports: "[]", name: null, created_at: NOW, last_used_at: null },
      };
      await add("passkeys", good);
      const next = { ...good, id: "p2", credential_id: "b" };
      const bad: Record<string, unknown>[] = [
        ...[{ id: null }, { id: "p1" }, { credential_id: "Ab-_9" }, { credential_id: null }],
        ...["", "a b", "a=", "a+b", "é", "a\n", "a".repeat(1365)].map((credential_id) => ({
          credential_id,
        })),
        ...[{ person_id: "nobody" }, { person_id: null }, { public_key: "" }],
        ...[-1, "a", 1.5, null].map((counter) => ({ counter })),
        ...["", "usb", "{}", "1", null].map((transports) => ({ transports })),
        ...["", " a", "a ", "a".repeat(61), "a\0b"].map((name) => ({ name })),
        ...[{ created_at: "2026-12-01" }, { created_at: null }, { last_used_at: "now" }],
      ];
      for (const change of bad) {
        await expect(add("passkeys", { ...next, ...change }), JSON.stringify(change))
          .rejects // prettier-ignore
          .toThrow(/constraint/i);
      }
      await add("passkeys", {
        ...{ ...next, credential_id: "a".repeat(1364), name: "a".repeat(60), last_used_at: NOW },
      });
    });

    it("T2 challenges: each purpose has what it needs, and no more", async () => {
      const hash = (n: number) => String(n).padStart(64, "0");
      const base = { purpose: "add", subject: "s", person_id: "p", email: null, ends_at: NOW };
      const good = [
        base,
        { ...base, purpose: "link" },
        { ...base, purpose: "setup", email: "a@b.co" },
        { ...base, purpose: "sign_in", subject: "", person_id: null },
      ];
      for (const [n, row] of good.entries()) await add("challenges", { ...row, hash: hash(n) });
      const bad: Record<string, unknown>[] = [
        ...[{ hash: hash(1) }, { hash: "a" }, { hash: null }, { purpose: "other" }],
        ...[{ purpose: null }, { subject: "" }, { subject: null }, { person_id: null }],
        ...[{ email: "a@b.co" }, { purpose: "setup" }, { ends_at: "soon" }, { ends_at: null }],
        ...[{ purpose: "sign_in" }, { purpose: "sign_in", subject: "" }],
        ...[{ purpose: "sign_in", person_id: null }],
      ];
      for (const change of bad) {
        await expect(
          add("challenges", { ...base, hash: hash(9), ...change }),
          JSON.stringify(change),
        ).rejects.toThrow(/constraint/i);
      }
    });
  });
});

describe("the setup code", () => {
  const WEAK =
    "setupCode must be at least 128 random bits in plain characters, such as `openssl rand -hex 32` gives.";

  it("K1 is closed when unset, and stops the start when 128 bits do not fit in it", () => {
    for (const none of [undefined, "", " ", "\n"]) expect(setupCodeHash(none)).toBeUndefined();
    // On each side of the edge, for each alphabet.
    const edge: [string, number][] = [
      ["7", 39],
      ["a7", 32],
      ["A7", 32],
      ["z7", 25],
      ["Z7", 25],
      ["zA7_", 22],
      ["zA7+", 20],
    ];
    const made = (from: string, size: number) => from.repeat(size).slice(0, size);
    for (const [from, size] of edge) {
      const code = made(from, size);
      expect(setupCodeHash(code), code).toMatch(/^[\da-f]{64}$/);
      expect(setupCodeHash(` ${code}\n`)).toBe(setupCodeHash(code));
      expect(() => setupCodeHash(code.slice(1)), code.slice(1)).toThrow(new Error(WEAK));
    }
    // A dash holds nothing: a UUID's 32 digits are 128 bits, and one digit fewer is not.
    const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect(setupCodeHash(uuid)).toBeDefined();
    const odd = [
      "-".repeat(64),
      uuid.slice(1),
      `${"a7".repeat(16)} b`,
      "é7".repeat(32),
      "a\0".repeat(40),
    ];
    for (const code of [...odd, "hunter2", "correct horse battery staple correct horse"]) {
      expect(() => setupCodeHash(code), code).toThrow(new Error(WEAK));
    }
  });

  it("K2 is compared whole, but for the space around it", () => {
    const code = "0123456789abcdef0123456789abcdef";
    const hash = String(setupCodeHash(code));
    expect([code, ` ${code}\r\n`].map((given) => isSetupCode(hash, given))).toEqual([true, true]);
    for (const given of ["", hash, code.toUpperCase(), code.slice(1), `${code}0`, `${code}\0`]) {
      expect(isSetupCode(hash, given), given).toBe(false);
    }
  });
});

it("X2b the library would take the certificate that our own look refuses", async () => {
  const browser = new TestBrowser("https://demo.example.app");
  const asked = { challenge: "AAAA", rp: { id: "demo.example.app" }, user: { id: "AAAA" } };
  const { answer } = browser.create(asked, { attestation: certified("https://crl.invalid/") });
  const { clientDataJSON, attestationObject } = answer.response;
  const checked = await verifyRegistrationResponse({
    response: { ...answer, type: "public-key", response: { clientDataJSON, attestationObject } },
    ...{ expectedChallenge: "AAAA", expectedOrigin: browser.origin },
    expectedRPID: "demo.example.app",
  });
  expect(checked.verified).toBe(true);
});

it("Z1 the passkey library is loaded by the first passkey, and by nothing before", async () => {
  // A program of its own: this one has the library already.
  const program = `
    import { registerHooks } from "node:module";
    const loaded = new Set();
    registerHooks({
      load(url, context, next) {
        const name = /node_modules\\/(@simplewebauthn|@peculiar|@levischuck|reflect-metadata)/.exec(url);
        if (name) loaded.add(name[1]);
        return next(url, context);
      },
    });
    const core = await import(${JSON.stringify(new URL("../index.ts", import.meta.url).href)});
    const db = core.openDb({ url: "file:" + process.argv[1] });
    await core.migrate(db, core.migrations);
    core.setupCodeHash("0123456789abcdef0123456789abcdef");
    await core.identifyBySession(db, () => {})({ kind: "cookie", cookie: "a=b" }, false);
    const before = [...loaded];
    await core.signInOptions(db, core.editorOf("https://demo.example.app"));
    await db.close();
    console.log(JSON.stringify([before, [...loaded].sort()]));`;
  const dir = await mkdtemp(join(tmpdir(), "cms-10-"));
  try {
    const args = ["--input-type=module", "-e", program, join(dir, "cms.db")];
    const { stdout } = await promisify(execFile)(process.execPath, args);
    expect(JSON.parse(stdout)).toStrictEqual([
      [],
      ["@levischuck", "@peculiar", "@simplewebauthn", "reflect-metadata"],
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);
