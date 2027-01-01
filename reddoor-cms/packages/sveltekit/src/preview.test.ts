// Tests H of docs/tasks/16-preview.md: the preview through the hook, with a SvelteKit made here.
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
} from "@reddoorla/cms-core";
import { strip } from "@reddoorla/cms-core/tags";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildCms, type Cms } from "./create-cms.ts";
import * as site from "./index.ts";

const EDITOR = "https://demo.example.app";
const PUBLIC = "https://www.example.com";
const AT = "2026-01-01T00:00:00.000Z";
const KITS = "AAAAAAAAAAAAAAAAAAAA/+=="; // a nonce as SvelteKit makes one, 16 bytes
const REPORTED = `script-src 'self' 'nonce-${KITS}'; report-to cms-preview`;
const FAILED = '{"error":{"code":"server_error","message":"Something went wrong. Try again."}}';

type Kit = Parameters<Cms["handle"]>[0];
type Resolve = (kit: { request: Request; options: Parameters<Kit["resolve"]>[1] }) => unknown;

let dir: string;
let db: Db;
let cms: Cms;
let errors: unknown[];

beforeEach(async () => {
  errors = [];
  dir = await mkdtemp(join(tmpdir(), "cms-16-"));
  db = openDb({ url: `file:${join(dir, "cms.db")}` });
  await migrate(db, migrations);
  cms = buildCms(
    {
      db,
      schema: loadSchema({
        customTypes: [
          {
            id: "page",
            label: "Page",
            repeatable: true,
            json: { Main: { title: { type: "Text" } } },
          },
        ],
        slices: [],
      }),
      originals: directoryStore(join(dir, "originals")),
      imageKey: "test-image-key-0123456789abcdefghij",
      publicOrigin: PUBLIC,
      editorOrigin: EDITOR,
      routes: [{ type: "page", path: "/:uid" }],
      onError: (error) => errors.push(error),
    },
    async (credential) =>
      credential.kind === "cookie" && credential.cookie === "s=viewer"
        ? { who: { kind: "person", id: "u-1", role: "viewer" } }
        : null,
  );
  // One page, live at /contact, whose draft says otherwise in a release of its own.
  for (const text of [
    `insert into releases (id, name, status, created_at) values ('fair', 'Fair', 'open', '${AT}')`,
    `insert into documents (id, type, uid, lang, locale_group, created_at, created_by)
      values ('p', 'page', 'contact', 'en-us', 'p', '${AT}', 'u')`,
    `insert into revisions (id, document_id, data, uid, reason, author, created_at)
      values (1, 'p', '{"title":"Live"}', 'contact', 'publish', 'u', '${AT}')`,
    "update documents set published_revision = 1",
    `insert into drafts (document_id, release_id, data, uid, version, updated_by, updated_at)
      values ('p', 'fair', '{"title":"Draft"}', 'contact', 1, 'u', '${AT}')`,
  ]) {
    await db.client.execute(text);
  }
});
afterEach(async () => {
  await db.close().catch(() => undefined);
  await rm(dir, { recursive: true, force: true });
});

async function ask(
  path: string,
  resolve: Resolve,
  {
    host = EDITOR,
    method = "GET",
    headers = { Cookie: "s=viewer" } as Record<string, string>,
  } = {},
) {
  const request = new Request(`${host}${path}`, { method, headers });
  const url = new URL(request.url);
  url.pathname = url.pathname.replace(/\/__data\.json$/, "");
  let resolved = 0;
  const kit = {
    event: { url, request },
    resolve: async (event: { request: Request }, options: never) => {
      resolved += 1;
      return resolve({ request: event.request, options });
    },
  };
  const answer = await cms.handle(kit as unknown as Kit);
  const policy = answer.headers.get("content-security-policy") ?? "";
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1] ?? "none";
  return { answer, status: answer.status, text: await answer.text(), nonce, resolved };
}
const page = (html: string, headers: Record<string, string> = {}, status = 200) =>
  new Response(html, {
    status,
    headers: {
      "content-type": "text/html",
      "x-sveltekit-page": "true",
      "content-security-policy-report-only": REPORTED,
      ...headers,
    },
  });
const HTML = `<!doctype html><html><head lang="a"><title>x</title></head><body class="b"><script>planted</script><script nonce="${KITS}">1</script></body></html>`;
const NO_EVENT =
  "Error: On a preview, make the client with the load's event: cms.createClient(event).";
const titleOf = async (client: ReturnType<Cms["createClient"]>) =>
  // Its tag aside (docs/tasks/22-tags.md).
  strip(String((await client.getByUID("page", "contact")).data.title));

describe("the page (H1 to H5)", () => {
  it("H1 gives SvelteKit's script the gate's nonce, and tells Vite and the links", async () => {
    const { status, text, nonce, answer } = await ask("/preview/contact", () => page(HTML));
    expect(status).toBe(200);
    expect(nonce).toMatch(/^[\w+/]{22}==$/);
    expect(nonce).not.toBe(KITS);
    expect(text).toBe(
      `<!doctype html><html><head lang="a"><meta property="csp-nonce" nonce="${nonce}"><title>x</title></head><body data-sveltekit-reload class="b"><script>planted</script><script nonce="${nonce}">1</script></body></html>`,
    );
    expect(Object.fromEntries(answer.headers)).toStrictEqual({
      "cache-control": "no-store",
      "content-security-policy": answer.headers.get("content-security-policy"),
      "content-type": "text/html",
      "cross-origin-opener-policy": "same-origin",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    });
  });

  it("H1b gives the nonce to a script of app.html's own, and to no <head> in the content", async () => {
    const own = `<html><head><script nonce="${KITS}">a</script></head><body><script a="<head><body>"></script><script nonce="${KITS}">1</script></body></html>`;
    const { text, nonce } = await ask("/preview/contact", () => page(own));
    expect(text).toBe(
      `<html><head><meta property="csp-nonce" nonce="${nonce}"><script nonce="${nonce}">a</script></head><body data-sveltekit-reload><script a="<head><body>"></script><script nonce="${nonce}">1</script></body></html>`,
    );
  });

  it("H2b takes no nonce that the site's own hook drew for SvelteKit's", async () => {
    const theirs = `script-src 'nonce-${"B".repeat(22)}=='`;
    const { text, nonce } = await ask("/preview/contact", () =>
      page(HTML, { "content-security-policy": theirs }),
    );
    expect(text).toContain(`<script nonce="${nonce}">1</script>`);
    expect(text).not.toContain(KITS);
  });

  it("H2 reads the nonce of a site that has a policy of its own", async () => {
    const own = {
      "content-security-policy": `default-src 'self'; script-src 'self' 'nonce-${KITS}'`,
      "content-security-policy-report-only": "",
    };
    const { status, text, nonce } = await ask("/preview", () => page(HTML, own));
    expect([status, text.split(nonce).length]).toStrictEqual([200, 3]);
  });

  it("H3 draws a page with no script as it is", async () => {
    const none = {
      "content-security-policy-report-only": "script-src 'self'; report-to cms-preview",
    };
    const html = "<head></head><body>still</body>";
    const { status, text } = await ask("/preview/contact", () => page(html, none));
    expect([status, text]).toStrictEqual([200, html]);
  });

  it.each([
    ["no policy at all", {}],
    [
      "a policy that lets every script run",
      { "content-security-policy": "script-src 'unsafe-inline'" },
    ],
    [
      "a policy of hashes",
      {
        "content-security-policy-report-only":
          "script-src 'self' 'sha256-x'; report-to cms-preview",
      },
    ],
  ])("H4 answers 500 and names the line when a site has %s", async (_, headers) => {
    const { status, text } = await ask("/preview/contact", () =>
      page(HTML, { "content-security-policy-report-only": "", ...headers }),
    );
    expect([status, text]).toStrictEqual([500, FAILED]);
    expect(errors).toStrictEqual([new Error("vite.config.ts needs csp: PREVIEW_CSP.")]);
  });

  it.each<[string, () => Response, number, string]>([
    [
      "data",
      () => new Response("{}", { headers: { "content-type": "application/json" } }),
      200,
      "{}",
    ],
    ["a redirect", () => new Response(null, { status: 308, headers: { location: "/" } }), 308, ""],
    ["a plain error", () => new Response(`${KITS}<body>`, { status: 500 }), 500, `${KITS}<body>`],
    [
      "HTML that is no page of SvelteKit's",
      () => new Response(HTML, { headers: { "content-type": "text/html" } }),
      200,
      HTML,
    ],
    ["nothing", () => new Response(null, { status: 204 }), 204, ""],
  ])("H5 leaves %s as it is", async (_, answer, status, text) => {
    const got = await ask("/preview/contact", answer);
    expect([got.status, got.text]).toStrictEqual([status, text]);
    expect(got.answer.headers.get("location")).toBe(status === 308 ? "/" : null);
  });

  it("H6 keeps the status of the site's error page, and asks for no script to be preloaded", async () => {
    const types: unknown[] = [];
    const { status, text } = await ask("/preview/nope", ({ options }) => {
      const files = [
        { type: "css", path: "x" },
        { type: "js", path: "x" },
        { type: "font", path: "x", filename: "x" },
        { type: "asset", path: "x" },
      ] as const;
      types.push(...files.filter((file) => options?.preload?.(file)).map(({ type }) => type));
      return page(HTML, {}, 404);
    });
    expect([status, text.includes("csp-nonce")]).toStrictEqual([404, true]);
    expect(types).toStrictEqual(["css"]);
  });

  it("H7 drops whatever a page or its load says of keeping it", async () => {
    const kept = {
      etag: '"draft"',
      "cache-control": "public, max-age=3600",
      "cdn-cache-control": "public, max-age=3600",
      "netlify-cdn-cache-control": "public, durable, s-maxage=3600",
      "netlify-cache-tag": "page",
      "last-modified": "Thu, 01 Jan 2026 00:00:00 GMT",
      age: "1",
      expires: "Fri, 01 Jan 2027 00:00:00 GMT",
      vary: "Accept",
      link: "<https://third.example/x.js>; rel=preload",
    };
    for (const path of ["/preview/contact", "/preview/contact/__data.json"]) {
      const { answer } = await ask(path, () => page(HTML, kept));
      expect(answer.headers.get("cache-control")).toBe("no-store");
      const others = Object.keys(kept).filter((name) => name !== "cache-control");
      expect(others.filter((name) => answer.headers.has(name))).toStrictEqual([]);
    }
  });

  it("H8 a load that fails outright, and a database that is gone, are a 500 told of once", async () => {
    const down = new Error("down");
    const one = await ask("/preview/contact", () => Promise.reject(down));
    expect([one.status, one.text, errors]).toStrictEqual([500, FAILED, [down]]);
    await db.client.execute("drop table drafts");
    const two = await ask("/preview/contact", () => page(HTML));
    expect([two.status, two.text, two.resolved, errors.length]).toStrictEqual([500, FAILED, 0, 2]);
  });
});

describe("who reads the drafts (H9 to H13)", () => {
  it("H9 a load on the preview, for its page and its data, when it gives its event", async () => {
    for (const path of ["/preview/contact", "/preview/contact/__data.json"]) {
      const titles: unknown[] = [];
      await ask(path, async ({ request }) => {
        titles.push(
          await titleOf(cms.createClient({ request })),
          await titleOf(cms.createClient()).catch(String),
          await titleOf(cms.createClient({ request: new Request(request) })).catch(String),
        );
        return page(HTML);
      });
      expect(titles).toStrictEqual(["Draft", NO_EVENT, NO_EVENT]);
    }
    // Anywhere else, a client needs no event.
    expect(await titleOf(cms.createClient())).toBe("Live");
  });

  it("H17 a page of the site's own that a preview's load fetches reads what is live", async () => {
    const seen: string[] = [];
    await ask("/preview/contact", async ({ request }) => {
      for (const give of [true, false]) {
        const inner = await ask("/api/title", async (event) => {
          const client = give ? cms.createClient({ request: event.request }) : cms.createClient();
          return new Response(String(await titleOf(client)));
        });
        seen.push(inner.text);
      }
      // And the preview goes on as one.
      seen.push(String(await titleOf(cms.createClient({ request }))));
      return page(HTML);
    });
    expect(seen).toStrictEqual(["Live", "Live", "Draft"]);
  });

  it("H10 nothing in a request for another page asks for them", async () => {
    const say = {
      "X-Sveltekit-Pathname": "/preview/contact",
      Preview: "1",
      Cookie: "s=viewer; preview=1",
    };
    for (const host of [PUBLIC, EDITOR, "https://deploy-preview-1--demo.example.app"]) {
      for (const path of [
        "/contact?preview=true&release=next-publish",
        "/previews",
        "//preview/contact",
        "/%70review/contact",
      ]) {
        for (const headers of [{}, { Cookie: "s=viewer" }, say]) {
          const { text, resolved } = await ask(
            path,
            async ({ request }) =>
              new Response(String(await titleOf(cms.createClient({ request })))),
            { host, headers: headers as Record<string, string> },
          );
          expect([text, resolved], `${host}${path}`).toStrictEqual(["Live", 1]);
        }
      }
    }
  });

  it("H11 a refused request never reaches the site's code", async () => {
    const cases = [
      [{ headers: {} }, 401],
      [{ headers: { Cookie: "s=other" } }, 401],
      [{ host: PUBLIC }, 404],
      [{ method: "POST" }, 405],
    ] as const;
    for (const [more, wanted] of cases) {
      for (const path of ["/preview", "/preview/contact", "/preview/contact/__data.json"]) {
        const { status, resolved } = await ask(path, () => page(HTML), more);
        expect([status, resolved]).toStrictEqual([wanted, 0]);
      }
    }
  });

  it("H12 a client kept from a preview reads what is live for anyone else, even meanwhile", async () => {
    let kept: ReturnType<Cms["createClient"]> | undefined;
    let first: Request | undefined;
    const publicly = async () => {
      const seen = await ask(
        "/contact",
        async () => new Response(String(await titleOf(kept as never))),
        {
          host: PUBLIC,
        },
      );
      return seen.text;
    };
    let open = () => {};
    let ready = () => {};
    const [held, started] = [
      new Promise<void>((go) => (open = go)),
      new Promise<void>((go) => (ready = go)),
    ];
    const preview = ask("/preview/contact", async ({ request }) => {
      first = request;
      kept = cms.createClient({ request });
      ready();
      await held;
      return new Response(String(await titleOf(kept)));
    });
    await started;
    // While the preview is being drawn, and after it.
    expect(await publicly()).toBe("Live");
    open();
    expect((await preview).text).toBe("Draft");
    expect(await publicly()).toBe("Live");
    expect(await titleOf(cms.createClient({ request: first as Request }))).toBe("Live");
    // Another preview cannot use the first one's either.
    const other = await ask(
      "/preview/contact",
      async () => new Response(String(await titleOf(kept as never).catch(String))),
    );
    expect(other.text).toBe(NO_EVENT);
  });

  it("H13 data that is still coming when the answer begins is the draft's too", async () => {
    const { text } = await ask("/preview/contact/__data.json", ({ request }) => {
      const client = cms.createClient({ request });
      return new Response(
        new ReadableStream({
          async start(controller) {
            await new Promise((go) => setTimeout(go, 20));
            controller.enqueue(new TextEncoder().encode(String(await titleOf(client))));
            controller.close();
          },
        }),
      );
    });
    expect(text).toBe("Draft");
  });

  it("H14 a site is handed nothing else that reads drafts", () => {
    expect(Object.keys(site).filter((name) => /preview|draft|reader/i.test(name))).toStrictEqual(
      [],
    );
  });
});

describe("the site's other pages (H15)", () => {
  it("are not told of PREVIEW_CSP, and are otherwise as they were", async () => {
    const at = { host: PUBLIC };
    const ours = await ask("/nope", () => page(HTML, { "x-own": "1", etag: '"e"' }, 404), at);
    expect([ours.status, ours.text]).toStrictEqual([404, HTML]);
    expect(Object.fromEntries(ours.answer.headers)).toStrictEqual({
      "content-type": "text/html",
      "x-sveltekit-page": "true",
      "x-own": "1",
      etag: '"e"',
    });
    // A policy of the site's own is the site's.
    const theirs = "script-src 'self'; report-to somewhere";
    const headers = {
      "content-security-policy-report-only": theirs,
      "content-security-policy": "a",
    };
    const kept = await ask("/nope", () => page(HTML, headers), at);
    expect(kept.answer.headers.get("content-security-policy-report-only")).toBe(theirs);
    expect(kept.answer.headers.get("content-security-policy")).toBe("a");
  });
});
