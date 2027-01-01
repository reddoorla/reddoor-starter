// Goes in packages/core/src/import/.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createClient, createPreviewClient } from "../client/index.ts";
import { migrate } from "../db/migrate.ts";
import { migrations } from "../db/migrations.ts";
import { openDb, type Db } from "../db/open.ts";
import { directoryStore } from "../media/store.ts";
import { caltexInput, readFixture } from "../schema/caltex-fixtures.ts";
import { loadSchema } from "../schema/load.ts";
import { encode, pathsIn } from "../tags.ts";
import { prepareDocuments } from "./prepare.ts";
import { importDocuments } from "./run.ts";

type Obj = Record<string, unknown>;
const text = { type: "Text" };
const SIGN = "\u034f";
const input = caltexInput() as { customTypes: unknown[]; slices: unknown[] };
const schema = loadSchema({
  ...input,
  customTypes: [
    ...input.customTypes,
    {
      id: "card",
      label: "card",
      repeatable: true,
      json: { Main: { title: text, link: { type: "Link" } } },
    },
  ],
});
const base = (readFixture("content/documents.json") as Obj[]).find(
  (d) => d.uid === "contact",
) as Obj;
const FORGED = encode("other-page/title");
let dir: string;
let db: Db;
const options = () => ({
  db,
  schema,
  publicOrigin: "https://www.example.com",
  imageKey: "test-image-key-0123456789abcdefghij",
});
const card = (id: string, link: Obj, tags: string[] = []): Obj => ({
  ...base,
  id,
  type: "card",
  uid: null,
  tags,
  alternate_languages: [],
  data: { title: "Two words", link },
});

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms-tags-sec-"));
  db = openDb({ url: `file:${join(dir, "test.db")}` });
  await migrate(db, migrations);
  const none = { link_type: "Any" };
  await importDocuments({
    db,
    schema,
    repository: "caltex-landing",
    store: directoryStore(join(dir, "store")),
    fetcher: { fetch: () => Promise.reject(new Error("none")) },
    documents: [
      card("card-tags", none, [`News${FORGED}`]),
      card("card-web", {
        link_type: "Web",
        url: "https://x.example/",
        id: "other-page",
        type: "card",
        data: { title: "Words here" },
      }),
    ],
  });
});
afterAll(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

it("H22 an import stores no tag in a page's own tags, and none is published", async () => {
  const live = await createClient(options()).getByID("card-tags");
  expect(live.tags).toStrictEqual(["News"]);
  expect(pathsIn(JSON.stringify(live))).toStrictEqual([]);
});

it("C16 a link that names another document, but is no link to one, gives no tag of that document", async () => {
  const shown = await createPreviewClient(options(), () => ({
    release: "next-publish",
    page: undefined,
  })).getByID("card-web");
  expect(pathsIn(JSON.stringify(shown.data))).toStrictEqual(["card-web/title"]);
});

// Rule 9 for each value an import stores: the sign is taken out where the value is cleaned, and where
// a pattern or the schema holds the value, the import refuses it.
it.each<[string, "cleaned" | "refused", (d: Obj) => void]>([
  [
    "tags",
    "cleaned",
    (d) => {
      d.tags = [`News${SIGN}`];
    },
  ],
  [
    "data",
    "cleaned",
    (d) => {
      d.data = { title: `Two${SIGN} words`, link: { link_type: "Any" } };
    },
  ],
  [
    "type",
    "refused",
    (d) => {
      d.type = `card${SIGN}`;
    },
  ],
  [
    "id",
    "refused",
    (d) => {
      d.id = `card${SIGN}`;
    },
  ],
  [
    "uid",
    "refused",
    (d) => {
      d.uid = `card${SIGN}`;
    },
  ],
  [
    "lang",
    "refused",
    (d) => {
      d.lang = `en${SIGN}`;
    },
  ],
  [
    "first_publication_date",
    "refused",
    (d) => {
      d.first_publication_date = `2026-01-02T03:04:05Z${SIGN}`;
    },
  ],
  [
    "alternate_languages",
    "refused",
    (d) => {
      d.alternate_languages = [{ id: `x${SIGN}`, lang: "fr-fr" }];
    },
  ],
  [
    "last_publication_date",
    "refused",
    (d) => {
      d.last_publication_date = `2026-01-02T03:04:05Z${SIGN}`;
    },
  ],
  [
    "a link's url",
    "refused",
    (d) => {
      d.data = {
        title: "Two words",
        link: { link_type: "Web", url: `https://x.example/a${SIGN}b` },
      };
    },
  ],
  [
    "a data key",
    "refused",
    (d) => {
      d.data = { [`title${SIGN}`]: "Two words", link: { link_type: "Any" } };
    },
  ],
])("H22b an import stores %s with no sign, or refuses it", (_, outcome, change) => {
  const document = card("card-sign", { link_type: "Any" });
  change(document);
  const out = prepareDocuments(schema, "caltex-landing", [document]);
  if (outcome === "cleaned") {
    expect(out.issues).toStrictEqual([]);
    expect(JSON.stringify(out.documents)).not.toMatch(/\u034f|[\u{e0120}-\u{e017e}]/u);
    expect(out.cleaned.length).toBeGreaterThan(0);
  } else {
    expect(out.issues.length).toBeGreaterThan(0);
    expect(out.documents).toStrictEqual([]);
  }
});
