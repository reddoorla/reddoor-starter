// Tests H of docs/tasks/13-reading.md: the three routes, through the hook and as someone signed in.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildCms, type Cms, type CmsOptions } from "./create-cms.ts";

const EDITOR = "https://demo.example.app";
const API = "/cms/api/v1";
const AT = "2026-01-01T00:00:00.000Z";
const CUT = "/cms/media/a_-1/x.png?rect=0,0,200,100";

const SCHEMA = loadSchema({
  customTypes: [
    {
      id: "page",
      label: "Page",
      repeatable: true,
      json: {
        Main: {
          uid: { type: "UID", config: { label: "Address" } },
          title: { type: "Text" },
          size: { type: "Select", config: { label: "Size", options: ["S", "L"] } },
          body: { type: "Slices", config: { choices: { quote: { type: "SharedSlice" } } } },
        },
        SEO: { image: { type: "Image" } },
      },
    },
  ],
  slices: [
    {
      id: "quote",
      name: "Quote",
      variations: [{ id: "default", name: "Default", primary: { said: { type: "Text" } } }],
    },
  ],
});

let dir: string;
let db: Db;
let cms: Cms;
let options: CmsOptions;
let errors: unknown[];

// `s=editor` is an editor; `Bearer full.editor` an editor's token, `Bearer export.admin` one that
// can only export.
const identify: Identify = async (credential) => {
  if (credential.kind === "cookie") {
    const role = ROLES.find((name) => credential.cookie === `s=${name}`);
    return role === undefined ? null : { who: { kind: "person", id: "u-1", role } };
  }
  const [scope, role] = credential.token.split(".") as ["full" | "export", Role];
  return { who: { kind: "token", id: "t-1", role, scope } };
};

async function get(path: string, headers: Record<string, string> = { Cookie: "s=viewer" }) {
  const request = new Request(`${EDITOR}${path}`, { headers });
  const input = {
    event: { url: new URL(request.url), request },
    resolve: () => Promise.reject(new Error("resolve ran")),
  } as unknown as Parameters<Cms["handle"]>[0];
  const answer = await cms.handle(input);
  return {
    status: answer.status,
    type: answer.headers.get("content-type"),
    location: answer.headers.get("location"),
    body: new Uint8Array(await answer.arrayBuffer()),
  };
}
async function json(path: string, headers?: Record<string, string>) {
  const { status, type, body } = await get(path, headers);
  expect(type).toBe("application/json");
  return [status, JSON.parse(new TextDecoder().decode(body)) as unknown];
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-13-"));
  db = openDb({ url: `file:${join(dir, "cms.db")}` });
  await migrate(db, migrations);
  const originals = directoryStore(join(dir, "originals"));
  options = {
    db,
    schema: SCHEMA,
    originals,
    imageKey: "test-image-key-0123456789abcdefghij",
    publicOrigin: "https://www.example.com",
    editorOrigin: EDITOR,
    routes: [{ type: "page", path: "/:uid" }],
    onError: (error) => errors.push(error),
  };
  const create = { width: 1000, height: 500, channels: 3 as const, background: "#ff0000" };
  const picture = new Uint8Array(await sharp({ create }).png().toBuffer());
  await originals.put("originals/a-1", picture);
  await db.kysely
    .insertInto("assets")
    .values({
      id: "a_-1",
      filename: "x.png",
      mime: "image/png",
      size: picture.byteLength,
      width: 1000,
      height: 500,
      sha256: "0".repeat(64),
      store_key: "originals/a-1",
      created_by: "u-1",
      created_at: AT,
    })
    .execute();
  const dimensions = { width: 200, height: 100 };
  const data = { title: "Contact", image: { url: CUT, alt: null, dimensions } };
  // The type of p2 has left the schema.
  for (const [id, type, archived] of [
    ["p1", "page", null],
    ["p2", "gone", AT],
  ] as const) {
    await db.kysely
      .insertInto("documents")
      .values({
        id,
        type,
        uid: null,
        lang: "en-us",
        locale_group: id,
        published_revision: null,
        first_published_at: null,
        last_published_at: null,
        archived_at: archived,
        created_at: AT,
        created_by: "u-1",
      })
      .execute();
  }
  await db.kysely
    .insertInto("drafts")
    .values({
      document_id: "p1",
      release_id: "next-publish",
      data: JSON.stringify(data),
      uid: "contact",
      version: 1,
      updated_by: "u-1",
      updated_at: AT,
    })
    .execute();
});
beforeEach(() => {
  errors = [];
  cms = buildCms(options, identify);
});
afterAll(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

const ROW = {
  id: "p1",
  type: "page",
  lang: "en-us",
  title: "Contact",
  uid: "contact",
  url: "/contact",
  status: "draft",
  on_site: false,
  archived: false,
  release: { id: "next-publish", name: "Next publish" },
  changed: { by: "u-1", name: null, at: AT },
};

describe("reading over REST", () => {
  it("H1 gives the schema as it was loaded, each field in the model's order", async () => {
    const [status, body] = await json(`${API}/schema`);
    expect(status).toBe(200);
    expect(body).toStrictEqual({
      types: {
        page: {
          id: "page",
          label: "Page",
          repeatable: true,
          tabs: ["Main", "SEO"],
          fields: {
            uid: { type: "UID", label: "Address", tab: "Main" },
            title: { type: "Text", tab: "Main" },
            size: { type: "Select", config: { options: ["S", "L"] }, label: "Size", tab: "Main" },
            body: { type: "Slices", config: { choices: ["quote"] }, tab: "Main" },
            image: { type: "Image", tab: "SEO" },
          },
        },
      },
      slices: {
        quote: {
          id: "quote",
          name: "Quote",
          variations: {
            default: {
              id: "default",
              name: "Default",
              primary: { said: { type: "Text" } },
              items: {},
            },
          },
        },
      },
    });
    const { fields } = (body as typeof SCHEMA).types.page ?? { fields: {} };
    expect(Object.keys(fields)).toStrictEqual(["uid", "title", "size", "body", "image"]);
  });

  it("H2 answers each role, a person and a full token, and not an export token", async () => {
    for (const path of ["schema", "documents", "documents/p1"]) {
      for (const role of ROLES) {
        expect((await get(`${API}/${path}`, { Cookie: `s=${role}` })).status).toBe(200);
        expect((await get(`${API}/${path}`, { Authorization: `Bearer full.${role}` })).status).toBe(
          200,
        );
        expect(
          await json(`${API}/${path}`, { Authorization: `Bearer export.${role}` }),
        ).toStrictEqual([
          403,
          { error: { code: "not_allowed", message: "This token can only export." } },
        ]);
      }
    }
  });

  it("H3 reads the query of the list, and says what is wrong with a bad one", async () => {
    const p2 = expect.objectContaining({ id: "p2", archived: true }) as unknown;
    const bad = (field: string, message: string) => [
      400,
      { error: { code: "bad_query", message, field } },
    ];
    const list = (...documents: unknown[]) => [200, { documents, more: false }];
    const rows: [string, unknown][] = [
      ["", list(ROW)],
      ["?", list(ROW)],
      ["?type=page&q=contact&release=next-publish&archived=false", list(ROW)],
      ["?q=CONT", list(ROW)],
      ["?q=%20cont%20", list(ROW)],
      ["?q=", list(ROW)],
      ["?q=%20", list(ROW)],
      ["?q=nothing", list()],
      [`?q=${"%F0%9F%98%80".repeat(100)}`, list()],
      ["?archived=true", list(ROW, p2)],
      ["?type=page&archived=true", list(ROW)],
      ["?type=page%20", bad("type", "There is no type with this id.")],
      ["?q=contacts", list()],
      // Nothing to look for is no search: a page with no text and no address stays.
      ["?q=&archived=true", list(ROW, p2)],
      [`?q=%20${"x".repeat(200)}%20`, list()],
      [`?q=${"%F0%9F%98%80".repeat(101)}`, bad("q", "Search for 200 characters or fewer.")],
      // The names first, in the order they came; then type, q and archived.
      ["?type=no&nope=1", bad("nope", "Use type, q, release or archived.")],
      ["?b=1&b=2&a=1", bad("b", "Use type, q, release or archived.")],
      ["?q=1&q=2&a=1", bad("q", "Give this once.")],
      [`?archived=1&q=${"x".repeat(201)}&type=no`, bad("type", "There is no type with this id.")],
      [`?archived=1&q=${"x".repeat(201)}`, bad("q", "Search for 200 characters or fewer.")],
      ["?archived=", bad("archived", "Give true or false.")],
      ["?archived=1", bad("archived", "Give true or false.")],
      ["?archived=TRUE", bad("archived", "Give true or false.")],
      ["?archived=true&archived=true", bad("archived", "Give this once.")],
      ["?type=page&type=home", bad("type", "Give this once.")],
      ["?type=", bad("type", "There is no type with this id.")],
      ["?type=pages", bad("type", "There is no type with this id.")],
      ["?type=constructor", bad("type", "There is no type with this id.")],
      [`?q=${"x".repeat(201)}`, bad("q", "Search for 200 characters or fewer.")],
      ["?relase=next-publish", bad("relase", "Use type, q, release or archived.")],
      ["?Type=page", bad("Type", "Use type, q, release or archived.")],
      ...["", "nope", "NEXT-PUBLISH", "next-publish%00", "%20next-publish"].map(
        (id): [string, unknown] => [
          `?release=${id}`,
          [
            404,
            {
              error: {
                code: "not_found",
                message: "There is no release with this id.",
                field: "release",
              },
            },
          ],
        ],
      ),
    ];
    for (const [query, answer] of rows) {
      expect(await json(`${API}/documents${query}`), query).toStrictEqual(answer);
    }
    expect(errors).toStrictEqual([]);
  });

  it("H4 gives one document, and each picture can be shown from the editor's own host", async () => {
    const [status, body] = await json(`${API}/documents/p1`);
    const shown = (body as { pictures: Record<string, string> }).pictures[CUT] ?? "";
    const dimensions = { width: 200, height: 100 };
    expect([status, body]).toStrictEqual([
      200,
      {
        ...ROW,
        live: null,
        draft: {
          version: 1,
          base_revision: null,
          uid: "contact",
          url: "/contact",
          unpublish: false,
          data: { title: "Contact", image: { url: CUT, alt: null, dimensions } },
          meta: {},
        },
        pictures: { [CUT]: expect.stringMatching(/^\/cms\/media\/a_-1\/x\.png\?rect=.*&sig=/) },
      },
    ]);
    const size = async (path: string) => {
      const { status: found, body: bytes } = await get(path);
      const { width, height } = await sharp(bytes).metadata();
      return [found, width, height];
    };
    expect(await size(shown)).toStrictEqual([200, 200, 100]);
    // The address as it is stored has no signature, and is sent on to the whole picture.
    const { status: sent, location } = await get(CUT);
    expect([sent, location]).toStrictEqual([302, "/cms/media/a_-1/x.png"]);
    expect(await size(location ?? "")).toStrictEqual([200, 1000, 500]);
  });

  it("H5 answers 404 for an id nobody has, and 500 when the database fails", async () => {
    for (const id of ["p3", "P1"]) {
      expect(await json(`${API}/documents/${id}`), id).toStrictEqual([
        404,
        { error: { code: "not_found", message: "There is no document with this id." } },
      ]);
    }
    expect(errors).toStrictEqual([]);
    await db.client.execute("ALTER TABLE drafts RENAME TO away");
    for (const path of ["documents", "documents/p1"]) {
      expect((await get(`${API}/${path}`)).status).toBe(500);
    }
    expect(errors).toHaveLength(2);
    await db.client.execute("ALTER TABLE away RENAME TO drafts");
  });

  it("H6 makes addresses with the site's own languages and linkResolver", async () => {
    const routes = [{ type: "page", path: "/:lang?/:uid" }];
    const locales = [
      { id: "es-us", name: "Spanish" },
      { id: "en-us", name: "English" },
    ];
    cms = buildCms({ ...options, routes, locales }, identify);
    expect(await json(`${API}/documents`)).toMatchObject([
      200,
      { documents: [{ url: "/en-us/contact" }] },
    ]);
    cms = buildCms({ ...options, linkResolver: ({ uid }) => `/its/${uid}` }, identify);
    expect(await json(`${API}/documents`)).toMatchObject([
      200,
      { documents: [{ url: "/its/contact" }] },
    ]);
  });
});
