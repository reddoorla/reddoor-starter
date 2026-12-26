import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { giveBack, takeLimit, type Limit, type Taken } from "./limits.ts";

// A local sqld, found as in db/remote.test.ts: SQLD_BIN, or one on PATH.
function findSqld(): string | undefined {
  if (process.env.SQLD_BIN) return process.env.SQLD_BIN;
  for (const place of (process.env.PATH ?? "").split(delimiter)) {
    if (!place) continue;
    try {
      accessSync(join(place, "sqld"), constants.X_OK);
      return join(place, "sqld");
    } catch {
      // not in this directory
    }
  }
  return undefined;
}
const binary = findSqld();

let dir: string;
let server: ChildProcess | undefined;
let one: Db;
let two: Db;

async function startServer(): Promise<string> {
  const port = await new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  // Only PATH is passed on, so no variable of the test process reaches sqld.
  server = spawn(
    String(binary),
    ["--db-path", join(dir, "sqld"), "--http-listen-addr", `127.0.0.1:${port}`],
    { env: { PATH: process.env.PATH ?? "" }, stdio: "ignore" },
  );
  const deadline = Date.now() + 15_000;
  for (;;) {
    const ready = await fetch(`${url}/health`).then(
      (answer) => answer.ok,
      () => false,
    );
    if (ready) return url;
    if (Date.now() > deadline) throw new Error("sqld did not answer GET /health");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const T0 = Date.parse("2026-12-26T10:00:00.000Z");
const at = (ms: number) => new Date(T0 + ms);
const THREE: Limit = { name: "mail-address", max: 3, windowMs: 600_000 };
const KEY_A = "mail-address:8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92"; // sha256 of "123456"

describe.each(["file", "sqld"] as const)("limits over %s", (kind) => {
  describe.skipIf(kind === "sqld" && binary === undefined)("with two connections", () => {
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), "cms-08-"));
      const url = kind === "file" ? `file:${join(dir, "test.db")}` : await startServer();
      one = openDb({ url });
      two = openDb({ url });
      await migrate(one, migrations);
    }, 30_000);
    afterEach(async () => {
      // First, so that a set-up that failed half way leaves no server running.
      if (server !== undefined) {
        const ended = new Promise((resolve) => server?.once("exit", resolve));
        server.kill("SIGTERM");
        await ended;
        server = undefined;
      }
      await one.close();
      await two.close();
      await rm(dir, { recursive: true, force: true });
    });

    const rows = () => two.kysely.selectFrom("limits").selectAll().orderBy("key").execute();
    const row = (count: number, ends: number) => ({
      key: KEY_A,
      count,
      window_ends_at: at(ends).toISOString(),
    });

    it("counts to the maximum, refuses, and starts again when the window ends", async () => {
      const got: (string | undefined)[] = [];
      const steps: [number, number][] = [];
      for (const ms of [0, 1, 2, 3, 599_999, 600_000, 600_001]) {
        got.push((await takeLimit(one, THREE, "123456", at(ms)))?.windowEndsAt);
        const [stored] = await rows();
        steps.push([Number(stored?.count), Date.parse(String(stored?.window_ends_at)) - T0]);
      }
      const [first, second] = [at(600_000).toISOString(), at(1_200_000).toISOString()];
      expect(got).toStrictEqual([first, first, first, undefined, undefined, second, second]);
      expect(steps).toStrictEqual([
        [1, 600_000],
        [2, 600_000],
        [3, 600_000],
        [3, 600_000],
        [3, 600_000],
        [1, 1_200_000],
        [2, 1_200_000],
      ]);
      expect(await rows()).toStrictEqual([row(2, 1_200_000)]);
    });

    it("counts each value and each name apart, and stores no value", async () => {
      const one1: Limit = { name: "one", max: 1, windowMs: 1000 };
      const other: Limit = { name: "other", max: 1, windowMs: 1000 };
      const long = `${"a".repeat(100_000)}@example.com`;
      const got = [];
      for (const [limit, value] of [
        [one1, "a@example.com"],
        [one1, "a@example.com"],
        [one1, "b@example.com"],
        [other, "a@example.com"],
        [one1, long],
        [one1, ""],
      ] as const) {
        got.push((await takeLimit(one, limit, value, at(0))) !== undefined);
      }
      expect(got).toStrictEqual([true, false, true, true, true, true]);
      const keys = (await rows()).map((stored) => stored.key);
      expect(keys).toHaveLength(5);
      for (const key of keys) expect(key).toMatch(/^(one|other):[0-9a-f]{64}$/);
    });

    it("allows exactly the maximum when 60 arrive at once over two connections", async () => {
      const limit: Limit = { name: "burst", max: 20, windowMs: 600_000 };
      const tries = Array.from({ length: 60 }, (_, index) =>
        takeLimit(index % 2 === 0 ? one : two, limit, "x", at(0)),
      );
      const allowed = (await Promise.all(tries)).filter((taken) => taken !== undefined);
      expect(allowed).toHaveLength(20);
      expect((await rows()).map((stored) => stored.count)).toStrictEqual([20]);
      // And again as the window ends: one new window, not two.
      const again = Array.from({ length: 60 }, (_, index) =>
        takeLimit(index % 2 === 0 ? one : two, limit, "x", at(600_000)),
      );
      expect((await Promise.all(again)).filter((taken) => taken !== undefined)).toHaveLength(20);
    });

    it("gives back one try, in its own window only, and never below nothing", async () => {
      const taken: (Taken | undefined)[] = [];
      for (const ms of [0, 1, 2]) taken.push(await takeLimit(one, THREE, "123456", at(ms)));
      const [first] = taken as [Taken];
      expect(await takeLimit(one, THREE, "123456", at(3))).toBeUndefined();
      await giveBack(two, first);
      expect(await rows()).toStrictEqual([row(2, 600_000)]);
      expect(await takeLimit(one, THREE, "123456", at(4))).toStrictEqual(first);
      expect(await takeLimit(one, THREE, "123456", at(5))).toBeUndefined();
      for (let count = 0; count < 5; count += 1) await giveBack(one, first);
      expect(await rows()).toStrictEqual([row(0, 600_000)]);
      await takeLimit(one, THREE, "123456", at(600_000));
      await giveBack(one, first);
      expect(await rows()).toStrictEqual([row(1, 1_200_000)]);
    });

    it("rejects when the database does", async () => {
      await one.client.execute("DROP TABLE limits");
      await expect(takeLimit(one, THREE, "x", at(0))).rejects.toThrow(/no such table: limits/);
    });
  });
});

it.each([
  [0, 1],
  [-1, 1],
  [1.5, 1],
  [Number.NaN, 1],
  [Infinity, 1],
  [1, 0],
  [1, 0.5],
  [1, Number.NaN],
])("a max of %s in %s ms is refused before the database is asked", async (max, windowMs) => {
  const none = undefined as unknown as Db;
  await expect(takeLimit(none, { name: "x", max, windowMs }, "a")).rejects.toThrow(
    "A limit needs a max and a windowMs that are whole numbers from 1.",
  );
});

it("uses the present time when none is given", async () => {
  const folder = await mkdtemp(join(tmpdir(), "cms-08-"));
  const db = openDb({ url: `file:${join(folder, "test.db")}` });
  try {
    await migrate(db, migrations);
    const before = Date.now();
    const taken = await takeLimit(db, THREE, "x");
    const ends = Date.parse(taken?.windowEndsAt ?? "");
    expect(ends).toBeGreaterThanOrEqual(before + 600_000);
    expect(ends).toBeLessThanOrEqual(Date.now() + 600_000);
  } finally {
    await db.close();
    await rm(folder, { recursive: true, force: true });
  }
});
