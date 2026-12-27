// @vitest-environment node
import { expect, it, vi } from "vitest";
import type { RequestEvent } from "@sveltejs/kit";

type Params = { fetchOptions: { signal: AbortSignal } };
type Reader = {
  getSingle: (type: string, params: Params) => Promise<unknown>;
  getByUID: (type: string, uid: string, params: Params) => Promise<unknown>;
};

const seen = vi.hoisted(() => ({ reader: undefined as unknown }));
vi.mock("@reddoorla/maintenance/forms/prismic", () => ({
  resolveReplyCopy: async (reader: unknown) => {
    seen.reader = reader;
  },
}));

import { replyCopyFor } from "./reply-copy";

// The package ends a hung read through this signal (reddoorla/hedloc#88). One
// that never reaches the request leaves it open, and later page loads wait on it.
it.each([
  ["getSingle", (r: Reader, p: Params) => r.getSingle("form_replies", p)],
  ["getByUID", (r: Reader, p: Params) => r.getByUID("rsvp", "opening", p)],
])("%s hands the read's signal to the request", async (_name, read) => {
  const signals: unknown[] = [];
  const fetch = async (_url: unknown, init?: RequestInit) => {
    signals.push(init?.signal);
    throw new Error("offline");
  };
  await replyCopyFor({ fetch } as unknown as RequestEvent, "contact");

  const { signal } = new AbortController();
  await expect(read(seen.reader as Reader, { fetchOptions: { signal } })).rejects.toThrow();
  expect(signals).toEqual([signal]);
});
