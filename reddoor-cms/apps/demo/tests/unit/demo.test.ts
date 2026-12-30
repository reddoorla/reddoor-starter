// Tests U (docs/tasks/07-demo.md). The seeding runs as a process, as the script is run.
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { asText } from "@prismicio/client";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createClient, loadSchema, openDb, prepareDocuments, type Db } from "@reddoorla/cms-core";
import editorHost, { config } from "../../netlify/edge-functions/editor-host.ts";
import { variables } from "../../src/env.ts";
import { cappedWidths } from "../../src/lib/images.ts";
import { loadPage, pageHead } from "../../src/lib/page.ts";
import type { AllDocumentTypes, PageDocument } from "../../prismicio-types";

// What the edge function finds on Deno, and the stub gives it here.
declare global {
  var Netlify: { env: { get(name: string): string | undefined } };
}

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SEED = join(APP, "scripts/seed.ts");
const FIXTURES = resolve(APP, "../../fixtures/caltex/content");
const KEY = "test-image-key-0123456789abcdefghij";
const SITE = "site.db";
const SLICE_IDS = [
  "community_feature",
  "home_hero",
  "icon_grid",
  "image_and_text",
  "image_banner",
  "rich_text",
];

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function seed(folder: string, ...words: string[]) {
  return spawnSync(process.execPath, [SEED, folder, ...words], { encoding: "utf8" });
}

function sliceModels(): unknown[] {
  return SLICE_IDS.map((id) => {
    const folder = id
      .split("_")
      .map((part) => part[0]?.toUpperCase() + part.slice(1))
      .join("");
    return readJson(join(APP, "src/lib/slices", folder, "model.json"));
  });
}

function appSchema() {
  return loadSchema({
    customTypes: [
      readJson(join(APP, "customtypes/home/index.json")),
      readJson(join(APP, "customtypes/page/index.json")),
    ],
    slices: sliceModels(),
  });
}

// Files under apps/demo that a test may read: not the installed packages, the build or the content.
function appFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (["node_modules", "build", ".svelte-kit", ".netlify"].includes(entry.name)) return [];
    if (entry.name === "content" || entry.name.startsWith(".content-")) return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? appFiles(path) : [path];
  });
}

let work: string;
let folder: string;

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "demo-unit-"));
  folder = join(work, ".content-unit");
  const run = seed(folder, "made");
  expect(run.status).toBe(0);
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

describe("the seeding", () => {
  test("a made run gives 5 documents, 21 assets and 21 files, twice, and leaves no -wal", async () => {
    const again = seed(folder, "made");
    expect(again.status).toBe(0);
    expect(again.stdout.trim()).toBe("documents 5, assets 21");

    const db = openDb({ url: `file:${join(folder, SITE)}`, readOnly: true });
    try {
      const documents = await db.client.execute("SELECT COUNT(*) AS n FROM documents");
      expect(Number(documents.rows[0]?.n)).toBe(5);
      const assets = await db.client.execute("SELECT store_key FROM assets");
      expect(assets.rows).toHaveLength(21);
      const files = assets.rows.filter((row) =>
        existsSync(join(folder, "media", String(row.store_key))),
      );
      expect(files).toHaveLength(21);
    } finally {
      await db.close();
    }
    expect(existsSync(join(folder, `${SITE}-wal`))).toBe(false);
  });

  test("made into a folder named content exits 1 and keeps the file that was in it", () => {
    const plain = join(work, "content");
    mkdirSync(plain);
    writeFileSync(join(plain, "keep.txt"), "keep");
    const run = seed(plain, "made");
    expect(run.status).toBe(1);
    expect(run.stderr.trim()).toBe(
      "made refuses a folder whose name does not begin with .content-.",
    );
    expect(readFileSync(join(plain, "keep.txt"), "utf8")).toBe("keep");
  });

  test("prismic where site.db is already there exits 1 and changes no byte", () => {
    const before = readFileSync(join(folder, SITE));
    const run = seed(folder, "prismic");
    expect(run.status).toBe(1);
    expect(run.stderr.trim()).toBe("prismic refuses a folder that already holds site.db.");
    expect(readFileSync(join(folder, SITE)).equals(before)).toBe(true);
  });

  test("no second word, another word, or a third word prints the usage and exits 1", () => {
    for (const words of [[], ["other"], ["made", "prismic"]]) {
      const run = seed(folder, ...words);
      expect(run.status, words.join(" ")).toBe(1);
      expect(run.stderr.trim()).toBe("Usage: node scripts/seed.ts <folder> made|prismic");
    }
  });
});

describe("the models", () => {
  test("the app's two types and six slices load, and the five fixture documents validate", () => {
    const schema = appSchema();
    expect(Object.keys(schema.types).sort()).toEqual(["home", "page"]);
    expect(Object.keys(schema.slices).sort()).toEqual(SLICE_IDS);
    const documents = readJson(join(FIXTURES, "documents.json"));
    expect(prepareDocuments(schema, "caltex-landing", documents).issues).toEqual([]);
  });
});

describe("loadPage and pageHead", () => {
  let db: Db;
  beforeAll(() => {
    db = openDb({ url: `file:${join(folder, SITE)}`, readOnly: true });
  });
  afterAll(async () => {
    await db.close();
  });

  test("loadPage reads a page of the seeded database; a missing one is a 404 with its message", async () => {
    const client = createClient<AllDocumentTypes>({
      db,
      schema: appSchema(),
      publicOrigin: "https://www.example.com",
      imageKey: KEY,
    });
    const page = await loadPage(client, "our-story");
    expect(asText(page.data.title)).toBe("Our Story");
    expect(page.data.slices.map((slice) => slice.slice_type)).toEqual(["image_and_text"]);
    await expect(loadPage(client, "nope")).rejects.toMatchObject({
      status: 404,
      body: { message: "Page not found" },
    });
  });

  test("loadPage passes on any other error as it was thrown", async () => {
    const down = new Error("down");
    await expect(loadPage({ getByUID: () => Promise.reject(down) }, "our-story")).rejects.toBe(
      down,
    );
  });

  test("pageHead gives the titles, and each meta value is the page's own when filled, else home's", async () => {
    const client = createClient<AllDocumentTypes>({
      db,
      schema: appSchema(),
      publicOrigin: "https://www.example.com",
      imageKey: KEY,
    });
    const home = await client.getSingle("home");
    const community = await loadPage(client, "community");
    const homeImage = home.data.meta_image.url;

    expect(pageHead(home)).toEqual({
      title: "Caltex Medical",
      meta_title: null,
      meta_description: null,
      meta_image: homeImage,
    });
    expect(pageHead(home, community)).toEqual({
      title: "Grants & Community | Caltex Medical",
      meta_title: null,
      meta_description: null,
      meta_image: homeImage,
    });

    const own: PageDocument = {
      ...community,
      data: {
        ...community.data,
        meta_title: "Own title",
        meta_description: "Own description",
        meta_image: {
          ...community.data.meta_image,
          url: "https://www.example.com/own.jpg",
        } as PageDocument["data"]["meta_image"],
      },
    };
    expect(pageHead(home, own)).toEqual({
      title: "Grants & Community | Caltex Medical",
      meta_title: "Own title",
      meta_description: "Own description",
      meta_image: "https://www.example.com/own.jpg",
    });

    const filled = {
      ...home,
      data: { ...home.data, meta_title: "Home title", meta_description: "Home description" },
    };
    const homes = {
      meta_title: "Home title",
      meta_description: "Home description",
      meta_image: homeImage,
    };
    expect(pageHead(filled)).toEqual({ title: "Caltex Medical", ...homes });
    const emptied: PageDocument = {
      ...community,
      data: { ...community.data, meta_title: "", meta_description: "" },
    };
    for (const page of [community, emptied]) {
      expect(pageHead(filled, page)).toEqual({
        title: "Grants & Community | Caltex Medical",
        ...homes,
      });
    }
  });
});

describe("the edge function", () => {
  const origins = {
    CMS_EDITOR_ORIGIN: "https://editor.example.com",
    CMS_PUBLIC_ORIGIN: "https://www.example.com",
  };
  const stub = (variables: Record<string, string>) =>
    vi.stubGlobal("Netlify", { env: { get: (name: string) => variables[name] } });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  test("it runs on every path; a page on the editor's host is an uncached 302 to the public one", async () => {
    expect(config).toEqual({ path: "/*" });
    stub(origins);
    const answer = await editorHost(new Request("https://editor.example.com/contact?a=1"));
    expect(answer?.status).toBe(302);
    expect(answer?.headers.get("Location")).toBe("https://www.example.com/contact?a=1");
    expect(answer?.headers.get("Cache-Control")).toBe("no-store");
    expect(await editorHost(new Request("https://editor.example.com/cms"))).toBeUndefined();
    expect(await editorHost(new Request("https://www.example.com/contact"))).toBeUndefined();
  });

  test("with either origin missing the request fails", async () => {
    for (const name of Object.keys(origins)) {
      stub({ ...origins, [name]: "" });
      await expect(editorHost(new Request("https://editor.example.com/"))).rejects.toThrow(
        "CMS_EDITOR_ORIGIN and CMS_PUBLIC_ORIGIN must both be set.",
      );
    }
  });
});

describe("the environment", () => {
  test("src/env.ts declares exactly the four names of rule 13, the setup code and the mail three", () => {
    expect(Object.keys(variables).sort()).toEqual([
      "CMS_CONTENT_DIR",
      "CMS_EDITOR_ORIGIN",
      "CMS_IMAGE_KEY",
      "CMS_MAIL_FROM",
      "CMS_PUBLIC_ORIGIN",
      "CMS_SECRET",
      "CMS_SETUP_CODE",
      "RESEND_API_KEY",
    ]);
  });

  test("no file under apps/demo but this one names TURSO", () => {
    const self = resolve(APP, "tests/unit/demo.test.ts");
    const holders = appFiles(APP)
      .filter((file) => file !== self && statSync(file).isFile())
      .filter((file) => readFileSync(file, "utf8").includes("TURSO"))
      .map((file) => relative(APP, file));
    expect(holders).toEqual([]);
  });
});

describe("cappedWidths", () => {
  const field = (width: number | null) => ({ dimensions: width === null ? null : { width } });

  test("with the default widths", () => {
    expect(cappedWidths(field(5760))).toEqual([640, 828, 1200, 2048, 3840]);
    expect(cappedWidths(field(2752))).toEqual([640, 828, 1200, 2048, 3840]);
    expect(cappedWidths(field(2400))).toEqual([640, 828, 1200, 2048, 2560]);
    expect(cappedWidths(field(739))).toEqual([640, 768]);
    expect(cappedWidths(field(640))).toEqual([640]);
    expect(cappedWidths(field(494))).toEqual([640]);
  });

  test("with 128, 256 and 384", () => {
    expect(cappedWidths(field(110), [128, 256, 384])).toEqual([128]);
    expect(cappedWidths(field(640), [128, 256, 384])).toEqual([128, 320, 480]);
  });

  test("with 160, 320 and 480", () => {
    expect(cappedWidths(field(385), [160, 320, 480])).toEqual([160, 320, 480]);
    expect(cappedWidths(field(132), [160, 320, 480])).toEqual([160]);
  });

  test("a width above the largest step, asked for or held, is offered once", () => {
    expect(cappedWidths(field(4500), [5000, 640])).toEqual([640, 3840]);
    expect(cappedWidths(field(3000), [5000, 640])).toEqual([640, 3840]);
  });

  test("an empty field gives the list", () => {
    expect(cappedWidths({ dimensions: null })).toEqual([640, 828, 1200, 2048, 3840]);
    expect(cappedWidths(null)).toEqual([640, 828, 1200, 2048, 3840]);
  });
});

describe("what stays out of git", () => {
  test("git ignores the database, the originals and the font", () => {
    const paths = [
      "apps/demo/content/site.db",
      "apps/demo/content/media/originals/x",
      "content/media/originals/x",
      "apps/demo/static/fonts/PPMori-SemiBold.otf",
    ];
    const ignored = execFileSync("git", ["check-ignore", ...paths], { encoding: "utf8" });
    expect(ignored.trim().split("\n")).toEqual(paths);
  });

  test("no picture, font or database is tracked under apps/demo", () => {
    const tracked = execFileSync("git", ["ls-files", "apps/demo"], { encoding: "utf8" })
      .trim()
      .split("\n");
    const banned = /\.(db|jpg|jpeg|png|svg|ico|webp|avif|otf|ttf|woff2?)$/;
    expect(tracked.filter((name) => banned.test(name))).toEqual([]);
  });
});

describe("no Prismic and no analytics left in src", () => {
  test("no file under src holds a Prismic-only import, a tag script, the preview or a form", () => {
    const banned = [
      "@reddoorla/maintenance",
      "@prismicio/svelte/kit",
      "googletagmanager",
      "PrismicPreview",
      "<form",
    ];
    const holders = appFiles(join(APP, "src"))
      .filter((file) => {
        const text = readFileSync(file, "utf8");
        return banned.some((word) => text.includes(word));
      })
      .map((file) => relative(APP, file));
    expect(holders).toEqual([]);
  });
});
