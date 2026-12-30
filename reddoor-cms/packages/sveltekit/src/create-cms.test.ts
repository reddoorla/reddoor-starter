import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  directoryStore,
  loadSchema,
  migrate,
  migrations,
  openDb,
  type Db,
  type OriginalsStore,
} from "@reddoorla/cms-core";
import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCms, type Cms, type CmsOptions } from "./create-cms.ts";

const KEY = "test-image-key-0123456789abcdefghij";
const PUBLIC = "https://www.example.com";
const EDITOR = "https://demo.example.app";
const PREVIEW = "https://deploy-preview-1--demo.example.app";
const NETLIFY_VARY = "query=rect|fp-x|fp-y|sig|width|height|w|h|q|dpr|fit|auto|fm,header=Accept";
const PICTURE_CACHE = "public, max-age=31536000, immutable";
const NO_STORE = "no-store";
const NOT_FOUND = JSON.stringify({
  error: { code: "not_found", message: "There is nothing at this address." },
});
const METHOD = JSON.stringify({
  error: { code: "method_not_allowed", message: "Only GET and HEAD are answered here." },
});

const SCHEMA = loadSchema({
  customTypes: [
    {
      id: "home",
      label: "Home",
      repeatable: false,
      status: true,
      format: "custom",
      json: {
        Main: {
          title: { type: "Text", config: { label: "Title" } },
          hero: { type: "Image", config: { label: "Hero" } },
        },
      },
    },
  ],
  slices: [],
});

let picture: Uint8Array;

beforeAll(async () => {
  picture = new Uint8Array(
    await sharp({ create: { width: 1000, height: 500, channels: 3, background: "#ff0000" } })
      .png()
      .toBuffer(),
  );
});

let dir: string;
let db: Db;
let originals: OriginalsStore;
let errors: unknown[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-07a-"));
  db = await openMigrated(join(dir, "cms.db"));
  originals = directoryStore(join(dir, "originals"));
  errors = [];
  await addAsset(db);
  await addHome(db);
});

afterEach(async () => {
  await db.close().catch(() => undefined);
  await rm(dir, { recursive: true, force: true });
});

async function openMigrated(file: string): Promise<Db> {
  const opened = openDb({ url: `file:${file}` });
  await migrate(opened, migrations);
  return opened;
}

async function addAsset(target: Db): Promise<void> {
  await originals.put("originals/a-1", picture);
  await target.kysely
    .insertInto("assets")
    .values({
      id: "a_-1",
      filename: "x.png",
      mime: "image/png",
      size: picture.byteLength,
      width: 1000,
      height: 500,
      sha256: "0".repeat(64),
      alt: null,
      credit: null,
      store_key: "originals/a-1",
      replaced_by: null,
      created_by: "tester",
      created_at: "2026-12-24T00:00:00.000Z",
      hidden_at: null,
    })
    .execute();
}

// One published home document, with a title and a picture.
async function addHome(target: Db): Promise<void> {
  const data = JSON.stringify({
    title: "Hello",
    hero: {
      url: "/cms/media/a_-1/x.png",
      alt: "A red picture",
      copyright: null,
      dimensions: { width: 1000, height: 500 },
    },
  });
  await target.client.execute({
    sql: "insert into documents (id, type, uid, lang, locale_group, published_revision, first_published_at, last_published_at, created_at, created_by) values ('home', 'home', 'home', 'en-us', 'home', null, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 'system:import')",
    args: [],
  });
  const result = await target.client.execute({
    sql: "insert into revisions (document_id, data, uid, tags, reason, author, created_at) values ('home', ?, 'home', '[]', 'import', 'system:import', '2026-01-01T00:00:00.000Z')",
    args: [data],
  });
  await target.client.execute({
    sql: "update documents set published_revision = ? where id = 'home'",
    args: [Number(result.lastInsertRowid)],
  });
}

function options(overrides: Partial<CmsOptions> = {}): CmsOptions {
  return {
    db,
    schema: SCHEMA,
    originals,
    imageKey: KEY,
    publicOrigin: PUBLIC,
    editorOrigin: EDITOR,
    onError: (error: unknown) => {
      errors.push(error);
    },
    ...overrides,
  };
}

type HandleInput = Parameters<Cms["handle"]>[0];

// Calls handle for one address, with a resolve that counts its calls and answers 200 "page".
async function ask(
  cms: Cms,
  address: string,
  init?: RequestInit,
): Promise<{ response: Response; resolved: number }> {
  const url = new URL(address);
  const request = new Request(url, init);
  let resolved = 0;
  const resolve = async (): Promise<Response> => {
    resolved += 1;
    return new Response("page", { status: 200 });
  };
  const input = { event: { url, request }, resolve } as unknown as HandleInput;
  const response = await cms.handle(input);
  return { response, resolved };
}

function messageOf(action: () => unknown): string | undefined {
  try {
    action();
  } catch (error) {
    return error instanceof Error ? error.message : undefined;
  }
  return undefined;
}

describe("createCms: the matrix (K1)", () => {
  it("answers the media path on the public and editor hosts, and 404 on a deploy preview", async () => {
    const cms = createCms(options());
    const row = [PUBLIC, EDITOR, PREVIEW];
    const results = [];
    for (const host of row) {
      const { response, resolved } = await ask(cms, `${host}/cms/media/a_-1/x.png`);
      results.push([response.status, resolved]);
    }
    expect(results).toStrictEqual([
      [200, 0],
      [200, 0],
      [404, 0],
    ]);
  });

  it.each(["/cms/api/v1/health", "/cms"])("answers %s on the editor's host only", async (path) => {
    const cms = createCms(options());
    const results = [];
    for (const host of [PUBLIC, EDITOR, PREVIEW]) {
      const { response, resolved } = await ask(cms, `${host}${path}`);
      results.push([response.status, resolved]);
    }
    expect(results).toStrictEqual([
      [404, 0],
      [200, 0],
      [404, 0],
    ]);
  });

  it("answers the other /cms paths 404 on every host, and /preview on the editor's alone, without resolve", async () => {
    const cms = createCms(options());
    const paths = ["/cms/nothing", "/cms/", "/cms/api/v1/health/", "/cms/api/v1/nothing"];
    const previews = ["/preview", "/preview/contact"];
    const results = [];
    for (const path of [...paths, ...previews]) {
      for (const host of [PUBLIC, EDITOR, PREVIEW]) {
        const { response, resolved } = await ask(cms, `${host}${path}`);
        results.push([response.status, resolved]);
      }
    }
    const refused = (onEditor: number) => [
      [404, 0],
      [onEditor, 0],
      [404, 0],
    ];
    expect(results).toStrictEqual([
      ...paths.flatMap(() => refused(404)),
      ...previews.flatMap(() => refused(401)),
    ]);
  });

  it("lets the other paths through to resolve on every host, once each", async () => {
    const cms = createCms(options());
    const paths = ["/", "/contact", "/cmsx", "/previews", "/%63ms"];
    const results = [];
    for (const path of paths) {
      for (const host of [PUBLIC, EDITOR, PREVIEW]) {
        const { response, resolved } = await ask(cms, `${host}${path}`);
        results.push([response.status, resolved]);
      }
    }
    expect(results).toStrictEqual(
      paths.flatMap(() => [
        [200, 1],
        [200, 1],
        [200, 1],
      ]),
    );
  });

  it("does not answer health on an editor's host with another port", async () => {
    const cms = createCms(options());
    const { response, resolved } = await ask(
      cms,
      "https://demo.example.app:8443/cms/api/v1/health",
    );
    expect([response.status, resolved]).toStrictEqual([404, 0]);
  });
});

describe("createCms: forged headers (K2)", () => {
  it("ignores Host, X-Forwarded-Host and Forwarded naming the editor's host", async () => {
    const cms = createCms(options());
    const { response, resolved } = await ask(cms, `${PUBLIC}/cms/api/v1/health`, {
      headers: {
        Host: "demo.example.app",
        "X-Forwarded-Host": "demo.example.app",
        Forwarded: "host=demo.example.app",
      },
    });
    expect([response.status, resolved]).toStrictEqual([404, 0]);
  });
});

describe("createCms: health (K3)", () => {
  it("answers GET with exactly the body and the headers of rule 8", async () => {
    const cms = createCms(options());
    const { response } = await ask(cms, `${EDITOR}/cms/api/v1/health`);
    expect({
      status: response.status,
      body: await response.text(),
      cache: response.headers.get("Cache-Control"),
      nosniff: response.headers.get("X-Content-Type-Options"),
      robots: response.headers.get("X-Robots-Tag"),
    }).toStrictEqual({
      status: 200,
      body: '{"database":true,"mail_set_up":false}',
      cache: NO_STORE,
      nosniff: "nosniff",
      robots: "noindex",
    });
  });

  it("answers HEAD with 200 and no body", async () => {
    const cms = createCms(options());
    const { response } = await ask(cms, `${EDITOR}/cms/api/v1/health`, { method: "HEAD" });
    expect([response.status, await response.text()]).toStrictEqual([200, ""]);
  });

  it("answers POST with 405, Allow GET, HEAD and task 06's body", async () => {
    const cms = createCms(options());
    const { response } = await ask(cms, `${EDITOR}/cms/api/v1/health`, { method: "POST" });
    expect({
      status: response.status,
      allow: response.headers.get("Allow"),
      body: await response.text(),
    }).toStrictEqual({ status: 405, allow: "GET, HEAD", body: METHOD });
  });

  it("answers 200 with no document at all", async () => {
    const empty = await openMigrated(join(dir, "empty.db"));
    const cms = createCms(options({ db: empty }));
    const { response } = await ask(cms, `${EDITOR}/cms/api/v1/health`);
    await empty.close();
    expect([response.status, await response.text()]).toStrictEqual([
      200,
      '{"database":true,"mail_set_up":false}',
    ]);
  });

  it('answers 503 with {"database":false,"mail_set_up":false} once the database is closed, and calls onError once', async () => {
    const cms = createCms(options());
    await db.close();
    const { response } = await ask(cms, `${EDITOR}/cms/api/v1/health`);
    expect([response.status, await response.text(), errors.length]).toStrictEqual([
      503,
      '{"database":false,"mail_set_up":false}',
      1,
    ]);
  });

  it("still answers 503 when onError throws, and when its promise rejects, with no unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", listener);
    try {
      const thrower = createCms(
        options({
          onError: () => {
            throw new Error("onError threw");
          },
        }),
      );
      const rejecter = createCms(
        options({
          onError: async () => {
            throw new Error("onError rejected");
          },
        }),
      );
      await db.close();
      const first = await ask(thrower, `${EDITOR}/cms/api/v1/health`);
      const second = await ask(rejecter, `${EDITOR}/cms/api/v1/health`);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect([first.response.status, second.response.status, unhandled]).toStrictEqual([
        503,
        503,
        [],
      ]);
    } finally {
      process.off("unhandledRejection", listener);
    }
  });
});

describe("createCms: a 404's body (K4)", () => {
  it("is exactly rule 7's body, with rule 8's headers", async () => {
    const cms = createCms(options());
    const { response } = await ask(cms, `${EDITOR}/cms/nothing`);
    expect({
      status: response.status,
      body: await response.text(),
      cache: response.headers.get("Cache-Control"),
      nosniff: response.headers.get("X-Content-Type-Options"),
      robots: response.headers.get("X-Robots-Tag"),
    }).toStrictEqual({
      status: 404,
      body: NOT_FOUND,
      cache: NO_STORE,
      nosniff: "nosniff",
      robots: "noindex",
    });
  });
});

describe("createCms: the media answers (K5)", () => {
  it("answers a WebP picture with the Netlify-Vary of rule 6 and task 06's headers", async () => {
    const cms = createCms(options());
    const { response } = await ask(cms, `${PUBLIC}/cms/media/a_-1/x.png?width=640`, {
      headers: { Accept: "image/webp" },
    });
    expect({
      status: response.status,
      type: response.headers.get("Content-Type"),
      vary: response.headers.get("Vary"),
      netlifyVary: response.headers.get("Netlify-Vary"),
      cache: response.headers.get("Cache-Control"),
      nosniff: response.headers.get("X-Content-Type-Options"),
    }).toStrictEqual({
      status: 200,
      type: "image/webp",
      vary: "Accept",
      netlifyVary: NETLIFY_VARY,
      cache: PICTURE_CACHE,
      nosniff: "nosniff",
    });
  });

  it("redirects w=700 to width=768 with the Netlify-Vary of rule 6", async () => {
    const cms = createCms(options());
    const { response } = await ask(cms, `${PUBLIC}/cms/media/a_-1/x.png?w=700`);
    expect({
      status: response.status,
      location: response.headers.get("Location"),
      netlifyVary: response.headers.get("Netlify-Vary"),
      cache: response.headers.get("Cache-Control"),
    }).toStrictEqual({
      status: 302,
      location: "/cms/media/a_-1/x.png?width=768",
      netlifyVary: NETLIFY_VARY,
      cache: "public, max-age=3600",
    });
  });

  it("answers an unknown id 404 with no Netlify-Vary and no-store", async () => {
    const cms = createCms(options());
    const { response } = await ask(cms, `${PUBLIC}/cms/media/zz/x.png`);
    expect({
      status: response.status,
      netlifyVary: response.headers.get("Netlify-Vary"),
      cache: response.headers.get("Cache-Control"),
    }).toStrictEqual({ status: 404, netlifyVary: null, cache: NO_STORE });
  });
});

describe("createCms: the client (K6)", () => {
  it("gives the row, and the picture's address begins with the public origin", async () => {
    const cms = createCms(options());
    const home = await cms.createClient().getSingle("home");
    expect(home.data).toStrictEqual({
      title: "Hello",
      hero: {
        url: `${PUBLIC}/cms/media/a_-1/x.png`,
        alt: "A red picture",
        copyright: null,
        dimensions: { width: 1000, height: 500 },
      },
    });
  });
});

describe("createCms: refusals (K7)", () => {
  const EDITOR_MESSAGE =
    "editorOrigin must be an https origin with nothing after the host, such as https://example.netlify.app.";
  const PUBLIC_MESSAGE =
    "publicOrigin must be an https origin with nothing after the host, such as https://www.example.com.";
  const KEY_MESSAGE = "imageKey must be a string of at least 32 characters.";
  const HOSTS_MESSAGE = "editorOrigin and publicOrigin must be on different hosts.";

  it("refuses an editorOrigin that is not a bare https origin, with the editor's message", () => {
    const refused = [
      "",
      "http://demo.example.app",
      "https://demo.example.app/",
      "https://demo.example.app/x",
    ].map((editorOrigin) => messageOf(() => createCms(options({ editorOrigin }))));
    expect(refused).toStrictEqual([EDITOR_MESSAGE, EDITOR_MESSAGE, EDITOR_MESSAGE, EDITOR_MESSAGE]);
  });

  it("refuses an editorOrigin equal to publicOrigin", () => {
    expect(messageOf(() => createCms(options({ editorOrigin: PUBLIC })))).toBe(HOSTS_MESSAGE);
  });

  it("refuses a short imageKey with task 06's message", () => {
    expect(messageOf(() => createCms(options({ imageKey: "short" })))).toBe(KEY_MESSAGE);
  });

  it("refuses a bad publicOrigin with task 05's message", () => {
    expect(messageOf(() => createCms(options({ publicOrigin: "http://www.example.com" })))).toBe(
      PUBLIC_MESSAGE,
    );
  });
});

describe("createCms: a resolve that throws (K8)", () => {
  it("passes the same error out of handle", async () => {
    const cms = createCms(options());
    const error = new Error("from resolve");
    const input = {
      event: { url: new URL(`${PUBLIC}/`), request: new Request(`${PUBLIC}/`) },
      resolve: async () => {
        throw error;
      },
    } as unknown as HandleInput;
    await expect(cms.handle(input)).rejects.toBe(error);
  });
});
