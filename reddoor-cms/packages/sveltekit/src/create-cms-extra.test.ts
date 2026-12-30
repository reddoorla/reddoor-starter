import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createMediaHandler,
  directoryStore,
  loadSchema,
  migrate,
  migrations,
  openDb,
  type Db,
  type OriginalsStore,
} from "@reddoorla/cms-core";
import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createCms, type Cms, type CmsOptions } from "./create-cms.ts";
import { editorHostRedirect } from "./editor-host.ts";

const KEY = "test-image-key-0123456789abcdefghij";
const PUBLIC = "https://www.example.com";
const EDITOR = "https://demo.example.app";
const HEALTH = `${EDITOR}/cms/api/v1/health`;
const PICTURE = `${PUBLIC}/cms/media/a_-1/x.png`;
const NETLIFY_VARY = "query=rect|fp-x|fp-y|sig|width|height|w|h|q|dpr|fit|auto|fm,header=Accept";
const NOT_FOUND = JSON.stringify({
  error: { code: "not_found", message: "There is nothing at this address." },
});
const RULE_8 = {
  "cache-control": "no-store",
  "content-security-policy":
    "default-src 'none'; script-src 'nonce-N'; style-src 'self' 'nonce-N'; img-src 'self' https://www.example.com; font-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "content-type": "application/json",
  "cross-origin-opener-policy": "same-origin",
  "referrer-policy": "same-origin",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
};
const SCHEMA = loadSchema({
  customTypes: [
    {
      id: "home",
      label: "Home",
      repeatable: false,
      status: true,
      format: "custom",
      json: { Main: { hero: { type: "Image", config: { label: "Hero" } } } },
    },
  ],
  slices: [],
});

let picture: Uint8Array;
let dir: string;
let db: Db;
let originals: OriginalsStore;
let errors: unknown[];

beforeAll(async () => {
  picture = new Uint8Array(
    await sharp({ create: { width: 1000, height: 500, channels: 3, background: "#ff0000" } })
      .png()
      .toBuffer(),
  );
});

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-07a-extra-"));
  db = openDb({ url: `file:${join(dir, "cms.db")}` });
  await migrate(db, migrations);
  originals = directoryStore(join(dir, "originals"));
  errors = [];
  await originals.put("originals/a-1", picture);
  await db.client.execute({
    sql: "insert into assets (id, filename, mime, size, width, height, sha256, store_key, created_by, created_at) values ('a_-1', 'x.png', 'image/png', ?, 1000, 500, ?, 'originals/a-1', 'tester', '2026-12-24T00:00:00.000Z')",
    args: [picture.byteLength, "0".repeat(64)],
  });
  await addHome("home", "en-us");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.close().catch(() => undefined);
  await rm(dir, { recursive: true, force: true });
});

// A published home document whose picture is cropped to its left 100 by 100.
async function addHome(id: string, lang: string): Promise<void> {
  const data = JSON.stringify({
    hero: {
      url: "/cms/media/a_-1/x.png?rect=0,0,100,100",
      alt: null,
      copyright: null,
      dimensions: { width: 100, height: 100 },
    },
  });
  await db.client.execute({
    sql: "insert into documents (id, type, uid, lang, locale_group, published_revision, first_published_at, last_published_at, created_at, created_by) values (?, 'home', 'home', ?, 'home', null, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 'system:import')",
    args: [id, lang],
  });
  const result = await db.client.execute({
    sql: "insert into revisions (document_id, data, uid, tags, reason, author, created_at) values (?, ?, 'home', '[]', 'import', 'system:import', '2026-01-01T00:00:00.000Z')",
    args: [id, data],
  });
  await db.client.execute({
    sql: "update documents set published_revision = ? where id = ?",
    args: [Number(result.lastInsertRowid), id],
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

// The event's address and the request's are the same unless requestAddress is given.
async function ask(
  cms: Cms,
  address: string,
  init?: RequestInit,
  requestAddress = address,
): Promise<Response> {
  const event = { url: new URL(address), request: new Request(requestAddress, init) };
  const resolve = async (): Promise<Response> => new Response("page");
  return cms.handle({ event, resolve } as unknown as HandleInput);
}

async function whole(response: Response) {
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers),
    body: Buffer.from(await response.arrayBuffer()).toString("base64"),
  };
}

function messageOf(action: () => unknown): string | undefined {
  try {
    action();
  } catch (error) {
    return error instanceof Error ? error.message : undefined;
  }
  return undefined;
}

describe("createCms: a media answer is task 06's, whole", () => {
  const cases: [string, string, RequestInit, boolean][] = [
    ["the original", "", {}, true],
    ["a WebP", "?width=640", { headers: { Accept: "image/webp" } }, true],
    ["HEAD of a WebP", "?width=640", { method: "HEAD", headers: { Accept: "image/webp" } }, true],
    ["a 302", "?w=700", {}, true],
    ["a 405", "", { method: "POST" }, false],
  ];
  it.each(cases)("%s: status, every header and the bytes", async (_name, query, init, varies) => {
    const media = createMediaHandler({ db, originals, imageKey: KEY });
    const expected = await whole(await media(new Request(`${PICTURE}${query}`, init)));
    if (varies) expected.headers["netlify-vary"] = NETLIFY_VARY;
    const response = await ask(createCms(options()), `${PICTURE}${query}`, init);
    expect(await whole(response)).toStrictEqual(expected);
  });

  it("sends the original's own bytes", async () => {
    const response = await ask(createCms(options()), PICTURE);
    expect(Buffer.from(await response.arrayBuffer()).equals(Buffer.from(picture))).toBe(true);
  });

  it("does not read the body into memory", async () => {
    const taken = (["getReader", "values", "tee", "pipeTo", Symbol.asyncIterator] as const).map(
      (name) => vi.spyOn(ReadableStream.prototype, name),
    );
    const response = await ask(createCms(options()), PICTURE);
    const odd = await ask(createCms(options()), `${PICTURE}?Width=768`);
    const calls = taken.map((spy) => spy.mock.calls.length);
    expect([response.status, response.bodyUsed, odd.bodyUsed]).toStrictEqual([200, false, false]);
    expect(calls).toStrictEqual([0, 0, 0, 0, 0]);
  });

  it("leaves an unknown id's 404 as it came", async () => {
    const media = createMediaHandler({ db, originals, imageKey: KEY });
    const address = `${PUBLIC}/cms/media/zz/x.png`;
    const expected = await whole(await media(new Request(address)));
    expect(await whole(await ask(createCms(options()), address))).toStrictEqual(expected);
  });

  it("serves the crop the client signed: one key goes to both", async () => {
    const cms = createCms(options());
    const home = await cms.createClient().getSingle("home");
    const { url } = home.data["hero"] as { url: string };
    let response = await ask(cms, url);
    const location = response.headers.get("Location");
    if (location !== null) response = await ask(cms, `${PUBLIC}${location}`);
    const { width, height } = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    expect([response.status, width, height]).toStrictEqual([200, 100, 100]);
  });
});

describe("createCms: a query the edge cache may read another way (rule 6)", () => {
  // The media handler's own answer with the one header changed, on both hosts, GET and HEAD.
  const compare = async (query: string, status: number, name: string, value: string) => {
    const media = createMediaHandler({ db, originals, imageKey: KEY });
    const cms = createCms(options());
    for (const origin of [PUBLIC, EDITOR]) {
      for (const method of ["GET", "HEAD"]) {
        const address = `${origin}/cms/media/a_-1/x.png${query}`;
        const init = { method, headers: { Accept: "image/webp" } };
        const expected = await whole(await media(new Request(address, init)));
        expect(expected.status).toBe(status);
        expected.headers[name] = value;
        expect(await whole(await ask(cms, address, init))).toStrictEqual(expected);
      }
    }
  };

  it.each([
    ["an encoded name", "?%77idth=768", 200],
    ["an encoded name, not the last", "?wid%74h=768&q=75", 302],
    ["a plus in a name", "?width=768&+h=3", 200],
    ["a name twice", "?width=768&width=768", 302],
    ["a name twice, apart", "?width=768&q=75&width=64", 302],
    ["a name twice, once with no value", "?width&width=768", 302],
    ["another name twice", "?note=1&note=2", 200],
    ["a semicolon", "?width=768;h=3", 302],
    ["a semicolon in another value", "?width=768&note=a;b", 200],
    ["an empty value", "?width=", 302],
    ["an empty value after a full one", "?width=768&h=", 302],
    ["a name with no value", "?width", 302],
    ["a value that is not well encoded", "?width=%zz", 302],
    ["a value cut short in its code", "?width=%2", 302],
    ["a value that is not UTF-8", "?width=%FF", 302],
    ["an encoded ampersand after a value", "?width=768%26", 302],
    ["an encoded equals sign after a value", "?width=768%3D", 302],
    ["an encoded semicolon after a value", "?width=768%3B", 302],
    ["an encoded NUL after a value", "?width=768%00", 302],
    ["a semicolon in a name", "?a;width=768", 200],
    ["a semicolon in a middle pair", "?a=1&width=768;&b=1", 302],
    ["a space for a value", "?width=+", 302],
    ["an encoded name and value in a value", "?note=%26width%3D768", 200],
    ["an encoded space in a value", "?width=768&note=a%20c", 200],
    ["a second equals sign", "?width=768=1", 302],
    ["a capital in a name", "?Width=768", 200],
    ["brackets in a name", "?width[]=768", 200],
    ["a dot in a name", "?width.x=768", 200],
    ["an empty pair", "?width=768&", 200],
    ["a value with no name", "?width=768&=1", 200],
  ])("%s: kept nowhere, with no cache key", async (_name, query, status) => {
    await compare(query, status, "cache-control", "no-store");
  });

  it.each([
    ["no query", "", 200],
    ["two names", "?width=768&height=384", 302],
    ["a tag of someone else's", "?width=768&utm_source=x2", 200],
    ["a focal point", "?width=768&fp-x=0.5&fp-y=0.5", 302],
    ["a digit in a name, and small hex", "?width=768&a1=%2c", 200],
    [
      "a signed crop",
      "?rect=0,109,100,100&fp-x=0.5&fp-y=0.5&sig=-P1UIGwfsxvQcJAbSy8G_8&width=640&height=640&q=60",
      200,
    ],
    ["an encoded value", "?width=768&rect=0%2C0%2C5%2C5", 302],
  ])("%s: kept, under the cache key", async (_name, query, status) => {
    await compare(query, status, "netlify-vary", NETLIFY_VARY);
  });
});

describe("createCms: which paths and hosts", () => {
  it("gives /cms/media itself to the media handler, and /cms/mediax to rule 7", async () => {
    const cms = createCms(options());
    const bare = await ask(cms, `${PUBLIC}/cms/media`);
    const longer = await ask(cms, `${PUBLIC}/cms/mediax`);
    expect([bare.status, await bare.json(), longer.status, await longer.text()]).toStrictEqual([
      404,
      { error: { code: "not_found", message: "There is no file at this address." } },
      404,
      NOT_FOUND,
    ]);
  });

  it("answers the media path 404 on the public host with another port", async () => {
    const response = await ask(createCms(options()), `${PUBLIC}:8443/cms/media/a_-1/x.png`);
    expect([response.status, await response.text()]).toStrictEqual([404, NOT_FOUND]);
  });

  it("compares the raw path: /CMS and /Preview are the site's", async () => {
    const cms = createCms(options());
    const bodies = [];
    for (const path of ["/CMS", "/Preview/x"]) {
      bodies.push(await (await ask(cms, `${EDITOR}${path}`)).text());
    }
    expect(bodies).toStrictEqual(["page", "page"]);
  });

  it("takes the host from event.url, and gives the media handler event.request", async () => {
    const cms = createCms(options());
    const health = await ask(cms, `${PUBLIC}/cms/api/v1/health`, {}, HEALTH);
    const media = await ask(cms, `${PUBLIC}/cms/media/zz/x.png`, {}, PICTURE);
    expect([health.status, media.status]).toStrictEqual([404, 200]);
  });
});

describe("createCms: rule 8 on every health and not-found answer", () => {
  it("sends the same four headers, and Allow only with a 405", async () => {
    const cms = createCms(options());
    const got: unknown[] = [];
    const add = async (address: string, method: string) => {
      const response = await ask(cms, address, { method });
      const text = await response.text();
      const headers = Object.fromEntries(response.headers);
      const policy = headers["content-security-policy"] ?? "";
      headers["content-security-policy"] = policy.replaceAll(
        /nonce-[A-Za-z0-9+/]{22}==/g,
        "nonce-N",
      );
      got.push([response.status, headers, text === ""]);
    };
    await add(HEALTH, "GET");
    await add(HEALTH, "HEAD");
    await add(HEALTH, "POST");
    await add(`${EDITOR}/cms/nothing`, "GET");
    await add(`${EDITOR}/cms/nothing`, "HEAD");
    await add(`${EDITOR}/cms/nothing`, "POST");
    await add(`${PUBLIC}/cms/api/v1/health`, "POST");
    await db.close();
    await add(HEALTH, "GET");
    await add(HEALTH, "HEAD");
    expect(got).toStrictEqual([
      [200, RULE_8, false],
      [200, RULE_8, true],
      [405, { ...RULE_8, allow: "GET, HEAD" }, false],
      [404, RULE_8, false],
      [404, RULE_8, true],
      [404, RULE_8, false],
      [404, RULE_8, false],
      [503, RULE_8, false],
      [503, RULE_8, true],
    ]);
  });
});

describe("createCms: health reads one row of documents", () => {
  it("asks for one row when there are two", async () => {
    await addHome("other", "fr-fr");
    const counts: number[] = [];
    const kysely = db.kysely.withPlugin({
      transformQuery: ({ node }) => node,
      transformResult: async ({ result }) => {
        counts.push(result.rows.length);
        return result;
      },
    });
    const response = await ask(createCms(options({ db: { ...db, kysely } })), HEALTH);
    expect([response.status, counts]).toStrictEqual([200, [1]]);
  });

  it("answers 503 when only documents is missing, and gives onError the database's error", async () => {
    const bare = openDb({ url: `file:${join(dir, "bare.db")}` });
    await bare.client.execute("create table assets (id text)");
    const response = await ask(createCms(options({ db: bare })), HEALTH);
    await bare.close();
    expect([response.status, errors.map(String)]).toStrictEqual([
      503,
      [expect.stringContaining("no such table: documents")],
    ]);
  });
});

describe("createCms: each option reaches the part that uses it", () => {
  it("keeps a made picture in variants", async () => {
    const kept: string[] = [];
    const variants: OriginalsStore = {
      get: async () => undefined,
      put: async (key) => {
        kept.push(key);
      },
    };
    await ask(createCms(options({ variants })), `${PICTURE}?width=640`);
    expect(kept).toStrictEqual([expect.stringMatching(/^variants\/[0-9a-f]{64}$/)]);
  });

  it("gives onError the media handler's error", async () => {
    const error = new Error("store down");
    const broken: OriginalsStore = {
      ...originals,
      get: async () => {
        throw error;
      },
    };
    const response = await ask(createCms(options({ originals: broken })), PICTURE);
    expect([response.status, errors]).toStrictEqual([503, [error]]);
  });

  it("gives the client routes, linkResolver and locales", async () => {
    const urlWith = async (overrides: Partial<CmsOptions>) =>
      (await createCms(options(overrides)).createClient().getSingle("home")).url;
    const languages = async (overrides: Partial<CmsOptions>) =>
      (await createCms(options(overrides)).createClient().getRepository()).languages;
    expect([
      await urlWith({}),
      await urlWith({ routes: [{ type: "home", path: "/start" }] }),
      await urlWith({ linkResolver: (link) => `/by-resolver/${link.id}` }),
      await languages({ locales: [{ id: "fr-fr", name: "French" }] }),
    ]).toStrictEqual([
      null,
      "/start",
      "/by-resolver/home",
      [{ id: "fr-fr", name: "French", is_master: true }],
    ]);
  });

  it("makes one client", () => {
    const cms = createCms(options());
    expect(cms.createClient()).toBe(cms.createClient());
  });
});

describe("createCms: options a caller inherits", () => {
  it("reads them, as it reads own ones", async () => {
    const given = options();
    const cms = createCms(Object.create(given) as CmsOptions);
    expect((await ask(cms, PICTURE)).status).toBe(200);
  });
});

describe("createCms: refusals, in rule 1's order", () => {
  it("names the first thing wrong", () => {
    const editorOrigin = "http://demo.example.app";
    const messages = [{ imageKey: "short" }, { publicOrigin: "" }].map((bad) =>
      messageOf(() => createCms(options({ editorOrigin, ...bad }))),
    );
    expect(messages).toStrictEqual([
      "imageKey must be a string of at least 32 characters.",
      "publicOrigin must be an https origin with nothing after the host, such as https://www.example.com.",
    ]);
  });

  it("refuses one host under two schemes", () => {
    const message = messageOf(() =>
      createCms(
        options({ publicOrigin: "http://localhost:4173", editorOrigin: "https://localhost:4173" }),
      ),
    );
    expect(message).toBe("editorOrigin and publicOrigin must be on different hosts.");
  });
});

describe("createCms: resolve's own answer", () => {
  it("is given the same event, and its Response is returned as it is", async () => {
    const event = { url: new URL(`${EDITOR}/old`), request: new Request(`${EDITOR}/old`) };
    const answer = new Response(null, { status: 301, headers: { Location: "/new" } });
    const seen: unknown[] = [];
    const resolve = async (given: unknown): Promise<Response> => {
      seen.push(given);
      return answer;
    };
    const response = await createCms(options()).handle({
      event,
      resolve,
    } as unknown as HandleInput);
    expect([response === answer, seen.length, seen[0] === event]).toStrictEqual([true, 1, true]);
  });

  it("is not reported to onError when it throws", async () => {
    const error = new Error("from resolve");
    const event = { url: new URL(PUBLIC), request: new Request(PUBLIC) };
    const resolve = async () => {
      throw error;
    };
    const input = { event, resolve } as unknown as HandleInput;
    await expect(createCms(options()).handle(input)).rejects.toBe(error);
    expect(errors).toStrictEqual([]);
  });
});

describe("editorHostRedirect: the edges", () => {
  const sent = (address: string) => editorHostRedirect(new URL(address), EDITOR, PUBLIC);

  it("lets through each of the four paths itself, and with a slash", () => {
    const paths = ["/cms", "/preview", "/_app", "/.netlify"].flatMap((path) => [path, `${path}/`]);
    expect(paths.map((path) => sent(`${EDITOR}${path}`))).toStrictEqual(paths.map(() => undefined));
  });

  it("sends on the paths that only begin like them, or differ in case", () => {
    const paths = ["/previews", "/.netlifyx", "/CMS", "/Preview/x"];
    expect(paths.map((path) => sent(`${EDITOR}${path}`))).toStrictEqual(
      paths.map((path) => `${PUBLIC}${path}`),
    );
  });

  it("compares the host alone, and leaves the fragment out", () => {
    expect([sent("http://demo.example.app/contact"), sent(`${EDITOR}/contact#x`)]).toStrictEqual([
      `${PUBLIC}/contact`,
      `${PUBLIC}/contact`,
    ]);
  });
});
