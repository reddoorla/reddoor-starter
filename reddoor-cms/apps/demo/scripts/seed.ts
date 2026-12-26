// Seeds a folder with the demo's site.db and its pictures (rule 20 of docs/tasks/07-demo.md).
//
//   node scripts/seed.ts <folder> made       flat pictures; never touches the network
//   node scripts/seed.ts <folder> prismic    the client's real pictures, from Prismic's public
//                                            addresses. The lead runs this, never a test.
//
// Runs with plain node (Node 24 reads the TypeScript, the workspace packages included).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, mkdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  createAssetFetcher,
  directoryStore,
  importDocuments,
  loadSchema,
  migrate,
  migrations,
  openDb,
  type AssetFetcher,
  type FetchedAsset,
} from "@reddoorla/cms-core";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = resolve(APP, "../..");
const FIXTURES = join(ROOT, "fixtures/caltex/content");
const REPOSITORY = "caltex-landing";
const SITE_FILE = "site.db";
const MADE_PREFIX = ".content-";

// The picture made in the size of the client's, except this one: its 2400 by 1260 original is
// the meta picture, whose whole picture the tests check is 1200 by 728.
const SIZE_OVERRIDES: Record<string, { width: number; height: number }> = {
  Z4W9e5bqstJ99Z7B: { width: 1200, height: 728 },
};

interface FixtureAsset {
  url: string;
  id: string;
  dimensions: { width: number; height: number };
  original: { content_type: string };
}

function usage(): never {
  console.error("Usage: node scripts/seed.ts <folder> made|prismic");
  process.exit(1);
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function schemaFromModels() {
  const customTypesDir = join(APP, "customtypes");
  const customTypes = readdirSync(customTypesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => readJson(join(customTypesDir, entry.name, "index.json")));
  const slicesDir = join(APP, "src/lib/slices");
  const slices = readdirSync(slicesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(slicesDir, entry.name, "model.json"))
    .filter((file) => existsSync(file))
    .map((file) => readJson(file));
  return loadSchema({ customTypes, slices });
}

// The flat picture of one fixture asset: a colour from a hash of its address, in its size.
async function madeFile(asset: FixtureAsset): Promise<FetchedAsset> {
  const size = SIZE_OVERRIDES[asset.id] ?? asset.dimensions;
  const hash = createHash("sha256").update(asset.url).digest();
  const hex = hash.subarray(0, 3).toString("hex");
  const type = asset.original.content_type;
  if (type === "image/svg+xml") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}"><!-- ${asset.id} --><rect width="${size.width}" height="${size.height}" fill="#${hex}"/></svg>\n`;
    return { bytes: new TextEncoder().encode(svg), contentType: type };
  }
  const create = {
    width: size.width,
    height: size.height,
    channels: 3 as const,
    background: { r: hash[0] ?? 0, g: hash[1] ?? 0, b: hash[2] ?? 0 },
  };
  const image = sharp({ create });
  const bytes =
    type === "image/png"
      ? await image.png().toBuffer()
      : await image.jpeg({ quality: 80 }).toBuffer();
  return { bytes: new Uint8Array(bytes), contentType: type };
}

function pathOf(url: string): string {
  return new URL(url).pathname;
}

async function main(): Promise<void> {
  const [folderArg, mode, ...rest] = process.argv.slice(2);
  if (folderArg === undefined || rest.length > 0 || (mode !== "made" && mode !== "prismic")) {
    usage();
  }
  const folder = resolve(folderArg);

  // Refused before anything is changed.
  if (mode === "made" && !basename(folder).startsWith(MADE_PREFIX)) {
    console.error(`made refuses a folder whose name does not begin with ${MADE_PREFIX}.`);
    process.exit(1);
  }
  if (mode === "prismic" && existsSync(join(folder, SITE_FILE))) {
    console.error(`prismic refuses a folder that already holds ${SITE_FILE}.`);
    process.exit(1);
  }

  let fetcher: AssetFetcher;
  if (mode === "made") {
    // Emptied first: this folder is made here, and a second run starts from nothing.
    rmSync(folder, { recursive: true, force: true });
    const assets = readJson(join(FIXTURES, "assets.json")) as FixtureAsset[];
    const byPath = new Map(assets.map((asset) => [pathOf(asset.url), asset]));
    fetcher = {
      async fetch(url: string): Promise<FetchedAsset> {
        const asset = byPath.get(pathOf(url));
        if (asset === undefined) throw new Error("No fixture asset has this address.");
        return madeFile(asset);
      },
    };
  } else {
    fetcher = createAssetFetcher({ repository: REPOSITORY });
  }
  mkdirSync(folder, { recursive: true });

  const db = openDb({ url: `file:${join(folder, SITE_FILE)}` });
  try {
    await migrate(db, migrations);
    await importDocuments({
      db,
      schema: schemaFromModels(),
      repository: REPOSITORY,
      documents: readJson(join(FIXTURES, "documents.json")),
      fetcher,
      store: directoryStore(join(folder, "media")),
    });
    const docs = await db.client.execute("SELECT COUNT(*) AS n FROM documents");
    const assets = await db.client.execute("SELECT COUNT(*) AS n FROM assets");
    console.log(`documents ${String(docs.rows[0]?.n)}, assets ${String(assets.rows[0]?.n)}`);
  } finally {
    await db.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
