// Counts in the `limits` table. Rules 23 to 27 of docs/tasks/08-gate.md.
import { createHash } from "node:crypto";
import { sql } from "kysely";
import type { Db } from "../db/open.ts";

export interface Limit {
  /** What is counted, such as "mail-address". */
  name: string;
  /** How many are allowed in one window. */
  max: number;
  windowMs: number;
}

/** One counted try, to hand to giveBack. */
export interface Taken {
  key: string;
  windowEndsAt: string;
}

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * Counts one try of `value` against `limit`: a Taken when it is allowed, undefined when the window
 * is full. One statement, so two at once are never both the last one. It throws when the database
 * does, and a caller must then refuse. Inside a transaction give it `{ kysely: tx }`, never the site's
 * own `db`, which would wait for ever: a write that is refused then takes its count back with it.
 */
export async function takeLimit(
  db: Pick<Db, "kysely">,
  limit: Limit,
  value: string,
  now: Date = new Date(),
): Promise<Taken | undefined> {
  const { name, max, windowMs } = limit;
  if (!Number.isSafeInteger(max) || max < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
    throw new RangeError("A limit needs a max and a windowMs that are whole numbers from 1.");
  }
  const key = `${name}:${createHash("sha256").update(value).digest("hex")}`;
  const at = iso(now.getTime());
  const end = iso(now.getTime() + windowMs);
  // Outside these years a time is written longer, with a sign, and no longer sorts as text.
  if (at.length !== 24 || end.length !== 24) {
    throw new RangeError("A limit counts only in the years 0 to 9999.");
  }
  const { rows } = await sql<{ window_ends_at: string }>`
    INSERT INTO limits (key, count, window_ends_at) VALUES (${key}, 1, ${end})
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN window_ends_at <= ${at} THEN 1 ELSE count + 1 END,
      window_ends_at = CASE WHEN window_ends_at <= ${at} THEN excluded.window_ends_at ELSE window_ends_at END
    WHERE window_ends_at <= ${at} OR count < ${max}
    RETURNING window_ends_at`.execute(db.kysely);
  const row = rows[0];
  return row === undefined ? undefined : { key, windowEndsAt: row.window_ends_at };
}

/**
 * Takes back one try that turned out right. Does nothing once a new window has opened. Call it once
 * for each Taken, and never inside a transaction.
 */
export async function giveBack(db: Db, taken: Taken): Promise<void> {
  await db.kysely
    .updateTable("limits")
    .set(({ eb }) => ({ count: eb("count", "-", 1) }))
    .where("key", "=", taken.key)
    .where("window_ends_at", "=", taken.windowEndsAt)
    .where("count", ">", 0)
    .execute();
}
