// Tests B of docs/tasks/14-writing.md: the two routes through the hook, and what they are sent.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  directoryStore,
  loadSchema,
  migrate,
  migrations,
  openDb,
  ROLES,
  type Db,
  type Identify,
  type Role,
} from "@reddoorla/cms-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildCms, type Cms } from "./create-cms.ts";

const EDITOR = "https://demo.example.app";
const DOCUMENTS = "/cms/api/v1/documents";
const MAX = 1_000_000;

let dir: string;
let db: Db;
let cms: Cms;
let errors: unknown[];

const identify: Identify = async (credential) => {
  if (credential.kind === "cookie") {
    const role = ROLES.find((name) => credential.cookie === `s=${name}`);
    return role === undefined ? null : { who: { kind: "person", id: `u-${role}`, role } };
  }
  const [scope, role] = credential.token.split(".") as ["full" | "export", Role];
  return { who: { kind: "token", id: `t-${role}`, role, scope } };
};

beforeEach(async () => {
  errors = [];
  dir = await mkdtemp(join(tmpdir(), "cms-14-"));
  db = openDb({ url: `file:${join(dir, "cms.db")}` });
  await migrate(db, migrations);
  const json = { Main: { uid: { type: "UID" }, title: { type: "Text" }, link: { type: "Link" } } };
  cms = buildCms(
    {
      db,
      schema: loadSchema({
        customTypes: [{ id: "page", label: "Page", repeatable: true, json }],
        slices: [],
      }),
      originals: directoryStore(join(dir, "originals")),
      imageKey: "test-image-key-0123456789abcdefghij",
      publicOrigin: "https://www.example.com",
      editorOrigin: EDITOR,
      routes: [{ type: "page", path: "/:uid" }],
      onError: (error) => errors.push(error),
    },
    identify,
  );
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

const AS = { Cookie: "s=editor", Origin: EDITOR, "Content-Type": "application/json" };

async function ask(
  method: string,
  path: string,
  body: BodyInit | null,
  headers: Record<string, string> = AS,
): Promise<[number, unknown]> {
  const streams = body instanceof ReadableStream ? { duplex: "half" } : {};
  const request = new Request(`${EDITOR}${path}`, { method, headers, body, ...streams });
  const input = {
    event: { url: new URL(request.url), request },
    resolve: () => Promise.reject(new Error("resolve ran")),
  } as unknown as Parameters<Cms["handle"]>[0];
  const answer = await cms.handle(input);
  expect(answer.headers.get("content-type")).toBe("application/json");
  expect(answer.headers.get("cache-control")).toBe("no-store");
  return [answer.status, await answer.json()];
}
const post = (body: BodyInit | null, headers?: Record<string, string>) =>
  ask("POST", DOCUMENTS, body, headers);

const page = (uid: string, data: object = {}) => ({
  type: "page",
  uid,
  release: "next-publish",
  data,
});
const count = async () =>
  Number((await db.client.execute("select count(*) n from documents")).rows[0]?.n);

describe("the writing routes", () => {
  it("B1 make a page and save it, and answer as reading does", async () => {
    const [status, made] = await post(JSON.stringify(page("contact", { title: "Contact" })));
    const { id, unknown, ...rest } = made as { id: string; unknown: unknown };
    expect([status, unknown]).toStrictEqual([201, []]);
    expect(rest).toMatchObject({ url: "/contact", changed: { by: "u-editor" }, live: null });
    const path = `${DOCUMENTS}/${id}`;
    expect(await ask("GET", path, null)).toStrictEqual([200, { id, ...rest }]);
    const save = JSON.stringify({ version: 1, data: { title: "Two" } });
    const [saved, now] = await ask("PUT", `${path}/draft`, save);
    expect([saved, now]).toMatchObject([200, { title: "Two", draft: { version: 2 }, unknown: [] }]);
    const [stale, answer] = await ask("PUT", `${path}/draft`, save);
    const document: Record<string, unknown> = { ...(now as object) };
    delete document.unknown;
    expect([stale, answer]).toStrictEqual([
      409,
      {
        error: { code: "stale", message: "This page was changed while you were away." },
        document,
      },
    ]);
    expect(await ask("PUT", `${DOCUMENTS}/nope/draft`, save)).toStrictEqual([
      404,
      { error: { code: "not_found", message: "There is no document with this id." } },
    ]);
    expect(await post(JSON.stringify(page("contact")))).toStrictEqual([
      409,
      {
        error: {
          code: "address_taken",
          message: "That address is used by Two.",
          field: "uid",
        },
        document: { id, title: "Two" },
      },
    ]);
    const token = { "Content-Type": "application/json", Authorization: "Bearer full.editor" };
    expect(await ask("PUT", `${path}/draft`, save, token)).toStrictEqual([
      409,
      {
        error: {
          code: "in_other_release",
          message: "This page's draft is in Next publish. Name that release.",
          field: "release",
        },
        release: { id: "next-publish", name: "Next publish" },
      },
    ]);
    expect(errors).toStrictEqual([]);
  });

  it("B2 are for an editor and above, a token with that role included", async () => {
    const bare = { Origin: EDITOR, "Content-Type": "application/json" };
    const rows: [Record<string, string>, number][] = [
      [bare, 401],
      ...ROLES.flatMap((role): [Record<string, string>, number][] => [
        [{ ...AS, Cookie: `s=${role}` }, role === "viewer" ? 403 : 201],
        [{ ...bare, Authorization: `Bearer full.${role}` }, role === "viewer" ? 403 : 201],
        [{ ...bare, Authorization: `Bearer export.${role}` }, 403],
      ]),
      [{ ...AS, Origin: "https://www.example.com" }, 403],
      [{ ...AS, "Content-Type": "text/plain" }, 415],
    ];
    for (const [index, [headers, status]] of rows.entries()) {
      const name = JSON.stringify(headers);
      expect((await post(JSON.stringify(page(`p${index}`)), headers))[0], name).toBe(status);
      const save = JSON.stringify({ version: 1, data: {}, release: "next-publish" });
      const [saved] = await ask("PUT", `${DOCUMENTS}/nope/draft`, save, headers);
      expect(saved, name).toBe(status === 201 ? 404 : status);
    }
    expect(await count()).toBe(6);
  });

  it("B6 refuse a save for somebody else before its body is read, and write nothing", async () => {
    const [, made] = await post(JSON.stringify(page("contact", { title: "Contact" })));
    const { id } = made as { id: string };
    const path = `${DOCUMENTS}/${id}/draft`;
    const save = JSON.stringify({ version: 1, data: { title: "Two" } });
    const someoneElse = [
      409,
      { error: { code: "someone_else", message: "Somebody else is signed in here now." } },
    ];
    // Not one JSON object: a body that is never read gives the same answer.
    for (const body of [save, "not json", ""]) {
      expect(await ask("PUT", path, body, { ...AS, "CMS-Person": "u-bob" })).toStrictEqual(
        someoneElse,
      );
      expect(await ask("PUT", path, body, { ...AS, "CMS-Person": "" })).toStrictEqual(someoneElse);
    }
    expect((await ask("GET", `${DOCUMENTS}/${id}`, null))[1]).toMatchObject({
      draft: { data: { title: "Contact" } },
    });
    // The same person, and no header at all (an agent's save), are let through as before.
    expect((await ask("PUT", path, save, { ...AS, "CMS-Person": "u-editor" }))[0]).toBe(200);
    expect(
      (await ask("PUT", path, JSON.stringify({ version: 2, data: { title: "Three" } })))[0],
    ).toBe(200);
  });

  it("B6b the header against every kind of caller", async () => {
    const [, made] = await post(JSON.stringify(page("contact", { title: "Contact" })));
    const path = `${DOCUMENTS}/${(made as { id: string }).id}/draft`;
    const save = (version: number) =>
      JSON.stringify({ version, data: { title: `V${version}` }, release: "next-publish" });
    for (const claimed of [
      "u-editor, u-editor",
      "u-editor,u-bob",
      "U-EDITOR",
      "x".repeat(100_000),
      "undefined",
      "null",
      "u-editor\u00e9",
    ]) {
      expect(
        (await ask("PUT", path, save(1), { ...AS, "CMS-Person": claimed }))[0],
        claimed.slice(0, 30),
      ).toBe(409);
    }
    // Nobody, a viewer and another origin are refused as before, whatever the header says.
    for (const claimed of ["u-editor", "u-viewer", "u-bob"]) {
      expect(
        (
          await ask("PUT", path, save(1), {
            Origin: EDITOR,
            "Content-Type": "application/json",
            "CMS-Person": claimed,
          })
        )[0],
      ).toBe(401);
      expect(
        (await ask("PUT", path, save(1), { ...AS, Cookie: "s=viewer", "CMS-Person": claimed }))[0],
      ).toBe(403);
      expect(
        (
          await ask("PUT", path, save(1), {
            ...AS,
            Origin: "https://evil.example",
            "CMS-Person": claimed,
          })
        )[0],
      ).toBe(403);
    }
    const token = { Authorization: "Bearer full.editor", "Content-Type": "application/json" };
    expect((await ask("PUT", path, save(1), { ...token, "CMS-Person": "u-editor" }))[0]).toBe(409);
    // A token beside a cookie is the token.
    expect(
      (await ask("PUT", path, save(1), { ...AS, ...token, "CMS-Person": "u-editor" }))[0],
    ).toBe(409);
    expect((await ask("PUT", path, save(1), { ...token, "CMS-Person": "t-editor" }))[0]).toBe(200);
    expect((await ask("PUT", path, save(2), { ...AS, "CMS-Person": " u-editor " }))[0]).toBe(200);
    expect(
      (await ask("PUT", `${DOCUMENTS}/nope/draft`, save(1), { ...AS, "CMS-Person": "u-bob" }))[0],
    ).toBe(409);
    expect((await ask("GET", path.replace("/draft", ""), null))[1]).toMatchObject({
      changed: { by: "u-editor" },
    });
  });

  it("B3 count the bytes of a body, whatever its Content-Length says, and stop at the limit", async () => {
    const tooLarge = [
      413,
      { error: { code: "too_large", message: "Send at most 1000000 bytes." } },
    ];
    const sized = (uid: string, size: number) =>
      JSON.stringify(page(uid, { title: "x" })).padEnd(size);
    expect((await post(sized("a", MAX)))[0]).toBe(201);
    expect(await post(sized("b", MAX + 1))).toStrictEqual(tooLarge);
    // Two bytes a letter: it is bytes that are counted.
    expect(await post(JSON.stringify(page("b", { title: "é".repeat(MAX / 2) })))).toStrictEqual(
      tooLarge,
    );
    const stream = (chunk: string, times: number) => {
      const state = { sent: 0, cancelled: false };
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (state.sent === times) return controller.close();
          state.sent += 1;
          controller.enqueue(new TextEncoder().encode(chunk));
        },
        cancel() {
          state.cancelled = true;
          return Promise.reject(new Error("cannot be cancelled"));
        },
      });
      return { state, body };
    };
    for (const length of [undefined, "10", "0", "-1", "x", "99999999999"]) {
      const headers = length === undefined ? AS : { ...AS, "Content-Length": length };
      const endless = stream("x".repeat(100_000), Infinity);
      expect(await post(endless.body, headers), length).toStrictEqual(tooLarge);
      expect(endless.state.cancelled).toBe(true);
      expect(endless.state.sent).toBeLessThan(105);
      // One that ends is read to its end, so that its sender hears the answer.
      const long = stream("x".repeat(100_000), 90);
      expect(await post(long.body, headers), length).toStrictEqual(tooLarge);
      expect(long.state).toStrictEqual({ sent: 90, cancelled: false });
      const whole = stream(JSON.stringify(page(`ok${length?.replace("-", "m") ?? ""}`)), 1);
      expect((await post(whole.body, headers))[0], length).toBe(201);
    }
    expect(errors).toStrictEqual([]);
  });

  it("B4 refuse a body that is not one JSON object of plain text, and never throw", async () => {
    const error = (code: string, message: string, field?: string) => [
      400,
      { error: field === undefined ? { code, message } : { code, message, field } },
    ];
    const notJson = error("bad_json", "This did not arrive as JSON.");
    const notObject = error("bad_body", "Send one JSON object.");
    const text = (field: string) =>
      error("bad_text", "This text has a character that is none.", field);
    const key = (field?: string) => error("bad_key", "A key in here can't be used.", field);
    const body = (data: string, more = "") =>
      `{"type":"page","uid":"x","release":"next-publish","data":${data}${more}}`;
    const cut = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("the line went down"));
      },
    });
    const deep = (size: number) => `${"[".repeat(size)}${"]".repeat(size)}`;
    const rows: [BodyInit | null, unknown][] = [
      [null, notJson],
      ["", notJson],
      ["{", notJson],
      ["{'type':'page'}", notJson],
      [`${body("{}")}{}`, notJson],
      [new Uint8Array([0x22, 0xff, 0x22]), notJson],
      [new Uint8Array(gzipSync(body("{}"))), notJson],
      [cut, notJson],
      ["null", notObject],
      ["7", notObject],
      ['"x"', notObject],
      ["[]", notObject],
      [`[${body("{}")}]`, notObject],
      [body('{"title":"a\\u0000b"}'), text("data/title")],
      [body('{"title":"a\\ud800b"}'), text("data/title")],
      [body('{"title":["x","\\udc00"]}'), text("data/title/1")],
      [body("{}", ',"meta":{"a/b":{"sample":"\\u0000"}}'), text("meta/a/b/sample")],
      [body('{"a\\u0000":1}'), key("data")],
      [body('{"a":{"\\udfff":1}}'), key("data/a")],
      [body('{"__proto__":{"title":"x"}}'), key("data")],
      [body('{"link":{"link_type":"Web","__proto__":null}}'), key("data/link")],
      [body("{}", ',"__proto__":{"role":"admin"}'), key()],
      [body('{"title":1e999}'), error("bad_number", "This number is too big.", "data/title")],
      [
        body(`{"${"k".repeat(250)}":{"a":1e999}}`),
        error("bad_number", "This number is too big.", `data/${"k".repeat(195)}`),
      ],
      [body('{"title":-1e999}'), error("bad_number", "This number is too big.", "data/title")],
    ];
    for (const [sent, answer] of rows) {
      const name = typeof sent === "string" ? sent : Object.prototype.toString.call(sent);
      expect(await post(sent), name).toStrictEqual(answer);
    }
    for (const [size, code] of [
      [499_000, "too_deep"],
      [101, "too_deep"],
      [70, "too_deep"],
      [3, "unknown_field"],
    ] as const) {
      const [status, answer] = await post(body(`{"x":${deep(size)}}`));
      expect([status, answer], String(size)).toMatchObject([400, { error: { code } }]);
    }
    expect(await count()).toBe(0);
    // Of a key given twice the last counts, for the check and for what is stored.
    const link = (address: string) => `{"link_type":"Web","url":${JSON.stringify(address)}}`;
    const twice = (one: string, two: string) => body(`{"link":${link(one)},"link":${link(two)}}`);
    expect(await post(twice("/x", "javascript:x"))).toMatchObject([
      400,
      { error: { code: "bad_link_scheme", field: "data/link" } },
    ]);
    const [status, made] = await post(twice("javascript:x", "/x"));
    expect([status, JSON.stringify(made).includes("javascript")]).toStrictEqual([201, false]);
    // A BMP pair, a tab and a line break are text.
    const title = "😀\t\n\u2028";
    const [fine, kept] = await post(JSON.stringify(page("fine", { title })));
    expect([fine, kept]).toMatchObject([201, { draft: { data: { title } } }]);
    expect(errors).toStrictEqual([]);
  });

  it("B5 say nothing of what went wrong inside, and tell onError", async () => {
    await db.client.execute("ALTER TABLE drafts RENAME TO secret_place");
    const answer = [
      500,
      { error: { code: "server_error", message: "Something went wrong. Try again." } },
    ];
    expect(await post(JSON.stringify(page("x")))).toStrictEqual(answer);
    const save = JSON.stringify({ version: 1, data: {} });
    expect(await ask("PUT", `${DOCUMENTS}/x/draft`, save)).toStrictEqual(answer);
    expect(errors.map(String)).toStrictEqual([
      expect.stringContaining("drafts"),
      expect.stringContaining("drafts"),
    ]);
    expect(await count()).toBe(0);
  });
  it("Y61 Y62 Y64 depth and a BOM", async () => {
    const x = (n: number) =>
      `{"type":"page","uid":"x","release":"next-publish","data":{"x":${"[".repeat(n)}${"]".repeat(n)}}}`;
    const said = async (n: number) =>
      ((await post(x(n)))[1] as { error: { code: string; message: string } }).error;
    expect((await said(60)).code).toBe("unknown_field");
    expect((await said(99)).message).toContain("not read past");
    expect((await said(100)).message).toBe("Nest no deeper than 100.");
    expect((await post(`\ufeff${JSON.stringify(page("bom"))}`))[0]).toBe(201);
  });
});
