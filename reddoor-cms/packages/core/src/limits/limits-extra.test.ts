// Rows from review round 1 of task 08b: each kills a mutant that the other tests let live.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { clientAddress } from "./address.ts";
import { giveBack, takeLimit, type Limit } from "./limits.ts";

const T0 = new Date("2026-12-26T10:00:00.000Z");
const mail = (max: number): Limit => ({ name: "mail-address", max, windowMs: 600_000 });

describe("limits, more rows", () => {
  let dir: string;
  let db: Db;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "cms-08-"));
    db = openDb({ url: `file:${join(dir, "test.db")}` });
    await migrate(db, migrations);
  });
  afterEach(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  const count = async (key: string | undefined) =>
    (
      await db.kysely
        .selectFrom("limits")
        .select("count")
        .where("key", "=", String(key))
        .executeTakeFirst()
    )?.count;

  it("gives back to its own key only, when other windows end at the same moment", async () => {
    const mine = await takeLimit(db, mail(3), "a@example.com", T0);
    const value = await takeLimit(db, mail(3), "b@example.com", T0);
    const name = await takeLimit(db, { ...mail(3), name: "mail-source" }, "a@example.com", T0);
    if (mine === undefined) throw new Error("the first try was refused");
    expect([value?.windowEndsAt, name?.windowEndsAt]).toStrictEqual([
      mine.windowEndsAt,
      mine.windowEndsAt,
    ]);
    await giveBack(db, mine);
    expect([await count(mine.key), await count(value?.key), await count(name?.key)]).toStrictEqual([
      0, 1, 1,
    ]);
  });

  it("refuses when the count is already above a maximum that was made lower", async () => {
    const taken = await takeLimit(db, mail(3), "x", T0);
    await takeLimit(db, mail(3), "x", T0);
    await takeLimit(db, mail(3), "x", T0);
    expect(await takeLimit(db, mail(2), "x", T0)).toBeUndefined();
    expect(await count(taken?.key)).toBe(3);
  });

  it("counts values and names apart that are only nearly the same", async () => {
    const long = "a".repeat(100_000);
    const values = ["a", "A", " a", "\u0101", "\u0001", "\ufb01", "fi", long, `${long}b`];
    const keys = new Set<string | undefined>();
    for (const value of values) keys.add((await takeLimit(db, mail(1), value, T0))?.key);
    keys.add((await takeLimit(db, { ...mail(1), name: "Mail-Address" }, "a", T0))?.key);
    expect(keys.has(undefined)).toBe(false);
    expect(keys.size).toBe(values.length + 1);
  });

  it.each([
    [1, 1],
    [1000, 86_400_000],
  ])("takes a max of %s in %s ms", async (max, windowMs) => {
    const taken = await takeLimit(db, { name: "x", max, windowMs }, "a", T0);
    expect(taken?.windowEndsAt).toBe(new Date(T0.getTime() + windowMs).toISOString());
  });

  it("takes a window that ends in the year 9999, and refuses any time that does not sort", async () => {
    const last = Date.parse("9999-12-31T23:59:59.999Z") - T0.getTime();
    const taken = await takeLimit(db, { name: "x", max: 1, windowMs: last }, "a", T0);
    expect(taken?.windowEndsAt).toBe("9999-12-31T23:59:59.999Z");
    const beforeYear0 = new Date("-000001-12-31T23:59:59.999Z");
    for (const [windowMs, now] of [
      [last + 1, T0],
      [6e14, T0],
      [1, beforeYear0],
      [600_000, beforeYear0],
      [1000, new Date("+010000-01-01T00:00:00.000Z")],
    ] as const) {
      await expect(takeLimit(db, { name: "x", max: 1, windowMs }, "b", now)).rejects.toStrictEqual(
        new RangeError("A limit counts only in the years 0 to 9999."),
      );
    }
    expect(await db.kysely.selectFrom("limits").select("key").execute()).toHaveLength(1);
  });

  it("rejects a giveBack when the database does", async () => {
    const taken = await takeLimit(db, mail(3), "x", T0);
    if (taken === undefined) throw new Error("the first try was refused");
    await db.client.execute("DROP TABLE limits");
    await expect(giveBack(db, taken)).rejects.toThrow(/no such table: limits/);
  });

  it("refuses a windowMs of 1.5 with a RangeError", async () => {
    await expect(takeLimit(db, { name: "x", max: 1, windowMs: 1.5 }, "a")).rejects.toStrictEqual(
      new RangeError("A limit needs a max and a windowMs that are whole numbers from 1."),
    );
  });
});

it.each([
  ["2001:DB8:1:2:3:4:5:6", "2001:db8:1:2:3:4:5:6"],
  ["fe80::1%eth0", "fe80::1%eth0"],
])("keeps the whole of %s", (value, address) => {
  const headers = { "x-nf-client-connection-ip": value };
  expect(clientAddress(new Request("https://demo.example.app/cms", { headers }))).toBe(address);
});
