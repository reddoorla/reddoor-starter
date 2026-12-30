import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { ReadOnlyError } from "../db/migrate.ts";
import type { Db } from "../db/open.ts";
import { cleanOriginal } from "../media/clean.ts";
import type { OriginalsStore } from "../media/store.ts";
import type { Schema } from "../schema/types.ts";
import type { Issue } from "../schema/validate.ts";
import { AssetFetchError, type AssetFetcher } from "./fetch.ts";
import {
  picturesOf,
  prepareDocuments,
  type PreparedAsset,
  type PreparedDocument,
} from "./prepare.ts";

export class ImportError extends Error {
  readonly issues: readonly Issue[];

  constructor(issues: readonly Issue[]) {
    super("The import was refused.");
    this.name = "ImportError";
    this.issues = issues;
  }
}

export interface ImportOptions {
  db: Db;
  schema: Schema;
  repository: string;
  documents: unknown;
  fetcher: AssetFetcher;
  store: OriginalsStore;
  now?: () => Date;
}

export interface ImportResult {
  documents: { imported: string[]; unchanged: string[]; changed: string[] };
  assets: { imported: string[]; present: string[] };
  unknown: string[];
  leftovers: string[];
  cleaned: string[];
}

// Rows per statement. Hosted Turso ends a transaction after 5 seconds, so the
// import keeps its statements few.
const CHUNK = 50;

const refusal = (code: string, path: string, message: string): ImportError =>
  new ImportError([{ path, code, message }]);

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < items.length; start += size)
    out.push(items.slice(start, start + size));
  return out;
}

// Rule 25.3: what is there already. A document that is there is never written again.
async function sortDocuments(
  db: Db,
  documents: readonly PreparedDocument[],
): Promise<{ fresh: PreparedDocument[]; unchanged: string[]; changed: string[] }> {
  const fresh: PreparedDocument[] = [];
  const unchanged: string[] = [];
  const changed: string[] = [];
  for (const group of chunks(documents, CHUNK)) {
    const ids = group.map((doc) => doc.id);
    const held = new Set(
      (await db.kysely.selectFrom("documents").select("id").where("id", "in", ids).execute()).map(
        (row) => row.id,
      ),
    );
    const newest = new Map<
      string,
      { id: number; data: string; uid: string | null; tags: string }
    >();
    if (held.size > 0) {
      const revisions = await db.kysely
        .selectFrom("revisions")
        .select(["id", "document_id", "data", "uid", "tags"])
        .where("document_id", "in", [...held])
        .where("reason", "=", "import")
        .execute();
      for (const revision of revisions) {
        const before = newest.get(revision.document_id);
        if (!before || revision.id > before.id) newest.set(revision.document_id, revision);
      }
    }
    for (const doc of group) {
      if (!held.has(doc.id)) {
        fresh.push(doc);
        continue;
      }
      const last = newest.get(doc.id);
      const same =
        last !== undefined &&
        last.data === doc.data &&
        last.uid === doc.uid &&
        last.tags === doc.tags;
      (same ? unchanged : changed).push(doc.id);
    }
  }
  return { fresh, unchanged, changed };
}

// Rule 26: every crop of a picture lies inside it. A file with no size takes none.
function checkCrops(asset: PreparedAsset, size: { width: number | null; height: number | null }) {
  for (const use of asset.uses) {
    if (!use.rect) continue;
    const [x, y, width, height] = use.rect;
    const fits =
      size.width !== null &&
      size.height !== null &&
      x + width <= size.width &&
      y + height <= size.height;
    if (!fits) throw refusal("bad_rect", use.path, "The crop does not lie inside the picture.");
  }
}

// The documents, each with the locale group it is stored under. Documents that share one in the
// import keep sharing one; when a translation of any of them is held, it is the held one's group.
// Two held groups cannot be joined, and a group has one document in each language, so both are
// refused.
async function withHeldGroups(
  db: Db,
  documents: readonly PreparedDocument[],
  indexOf: ReadonlyMap<string, number>,
): Promise<PreparedDocument[]> {
  const at = (doc: PreparedDocument, key: string) => `documents/${indexOf.get(doc.id) ?? 0}/${key}`;
  const heldGroup = new Map<string, string>();
  for (const ids of chunks([...new Set(documents.flatMap((doc) => doc.alternates))], CHUNK)) {
    const rows = await db.kysely
      .selectFrom("documents")
      .select(["id", "locale_group"])
      .where("id", "in", ids)
      .execute();
    for (const row of rows) heldGroup.set(row.id, row.locale_group);
  }
  const adopted = new Map<string, string>();
  for (const doc of documents) {
    for (const id of doc.alternates) {
      const group = heldGroup.get(id);
      if (group === undefined) continue;
      if ((adopted.get(doc.localeGroup) ?? group) !== group) {
        throw refusal(
          "locale_split",
          at(doc, "alternate_languages"),
          "This document's translations are held in two locale groups.",
        );
      }
      adopted.set(doc.localeGroup, group);
    }
  }
  const grouped = documents.map((doc) => ({
    ...doc,
    localeGroup: adopted.get(doc.localeGroup) ?? doc.localeGroup,
  }));
  const taken = new Set<string>();
  for (const names of chunks([...new Set(grouped.map((doc) => doc.localeGroup))], CHUNK)) {
    const rows = await db.kysely
      .selectFrom("documents")
      .select(["locale_group", "lang"])
      .where("locale_group", "in", names)
      .execute();
    for (const row of rows) taken.add(`${row.locale_group}\u0000${row.lang}`);
  }
  for (const doc of grouped) {
    const place = `${doc.localeGroup}\u0000${doc.lang}`;
    if (taken.has(place)) {
      throw refusal(
        "locale_conflict",
        at(doc, "lang"),
        "This document's locale group has a document in this language.",
      );
    }
    taken.add(place);
  }
  return grouped;
}

export async function importDocuments(options: ImportOptions): Promise<ImportResult> {
  const { db, schema, repository, fetcher, store } = options;
  if (db.readOnly) throw new ReadOnlyError();
  const prepared = prepareDocuments(schema, repository, options.documents);
  if (prepared.issues.length > 0) throw new ImportError(prepared.issues);
  const now = (options.now ?? (() => new Date()))().toISOString();

  const sorted = await sortDocuments(db, prepared.documents);

  // The index of each document in the input: no issue means every document is
  // in prepared.documents, in order.
  const indexOf = new Map(prepared.documents.map((doc, index) => [doc.id, index]));

  // Address already held by another row.
  for (const doc of sorted.fresh) {
    if (doc.uid === null) continue;
    const taken = await db.kysely
      .selectFrom("documents")
      .select("id")
      .where("type", "=", doc.type)
      .where("uid", "=", doc.uid)
      .where("lang", "=", doc.lang)
      .executeTakeFirst();
    if (taken)
      throw refusal(
        "address_taken",
        `documents/${indexOf.get(doc.id) ?? 0}/uid`,
        "This address is held by another document.",
      );
  }

  const toImport = await withHeldGroups(db, sorted.fresh, indexOf);

  // Rule 25.5: the pictures the documents to import use, as those documents use them.
  const wanted = picturesOf(toImport);
  const heldRows = new Map<
    string,
    { filename: string; width: number | null; height: number | null }
  >();
  for (const group of chunks(wanted, CHUNK)) {
    const rows = await db.kysely
      .selectFrom("assets")
      .select(["id", "filename", "width", "height"])
      .where(
        "id",
        "in",
        group.map((asset) => asset.id),
      )
      .execute();
    for (const row of rows) heldRows.set(row.id, row);
  }
  const present: string[] = [];
  const fetchList: PreparedAsset[] = [];
  for (const asset of wanted) {
    const held = heldRows.get(asset.id);
    if (held === undefined) {
      fetchList.push(asset);
      continue;
    }
    if (held.filename !== asset.filename) {
      throw refusal(
        "asset_conflict",
        asset.uses[0]?.path ?? "documents",
        "This picture id is held with another file name.",
      );
    }
    checkCrops(asset, held);
    present.push(asset.id);
  }

  // Rule 25.6: each file alone, fetched, cleaned, checked and put.
  const rows: {
    id: string;
    filename: string;
    mime: string;
    size: number;
    width: number | null;
    height: number | null;
    sha256: string;
    alt: string | null;
    credit: string | null;
    store_key: string;
  }[] = [];
  for (const asset of fetchList) {
    const path = asset.uses[0]?.path ?? "documents";
    let fetched: { bytes: Uint8Array; contentType: string };
    try {
      fetched = await fetcher.fetch(asset.url);
    } catch (error) {
      if (error instanceof AssetFetchError) throw refusal(error.code, path, error.message);
      throw refusal("asset_fetch", path, "The file could not be fetched.");
    }
    const cleaned = await cleanOriginal(fetched.bytes);
    if (!cleaned.ok) throw refusal(cleaned.code, path, cleaned.message);
    const original = cleaned.original;
    if (fetched.contentType !== original.mime) {
      throw refusal("asset_type", path, "The file's content type is not its type.");
    }
    checkCrops(asset, original);
    const storeKey = `originals/${original.sha256}`;
    await store.put(storeKey, original.bytes);
    rows.push({
      id: asset.id,
      filename: asset.filename,
      mime: original.mime,
      size: original.bytes.byteLength,
      width: original.width,
      height: original.height,
      sha256: original.sha256,
      alt: asset.alt,
      credit: asset.credit,
      store_key: storeKey,
    });
  }

  const result: ImportResult = {
    documents: {
      imported: toImport.map((doc) => doc.id),
      unchanged: sorted.unchanged,
      changed: sorted.changed,
    },
    assets: { imported: rows.map((row) => row.id), present },
    unknown: prepared.unknown,
    leftovers: prepared.leftovers,
    cleaned: prepared.cleaned,
  };
  if (toImport.length === 0) return result;

  // Rule 25.7 and 31: one write transaction, at most 50 rows a statement.
  await db.kysely.transaction().execute(async (tx) => {
    for (const group of chunks(rows, CHUNK)) {
      await tx
        .insertInto("assets")
        .values(
          group.map((row) => ({
            ...row,
            created_by: "system:import",
            created_at: now,
            decorative: 0,
            tags: "[]",
            replaced_by: null,
            hidden_at: null,
          })),
        )
        .execute();
    }
    for (const group of chunks(toImport, CHUNK)) {
      await tx
        .insertInto("documents")
        .values(
          group.map((doc) => ({
            id: doc.id,
            type: doc.type,
            uid: doc.uid,
            lang: doc.lang,
            locale_group: doc.localeGroup,
            published_revision: null,
            last_draft_version: 0,
            first_published_at: doc.firstPublishedAt,
            last_published_at: doc.lastPublishedAt,
            archived_at: null,
            created_at: now,
            created_by: "system:import",
          })),
        )
        .execute();
      await tx
        .insertInto("revisions")
        .values(
          group.map((doc) => ({
            document_id: doc.id,
            data: doc.data,
            uid: doc.uid,
            tags: doc.tags,
            reason: "import" as const,
            release_id: null,
            meta: "{}",
            author: "system:import",
            created_at: now,
          })),
        )
        .execute();
      await tx
        .updateTable("documents")
        .set({
          published_revision: sql<number>`(SELECT max(id) FROM revisions WHERE document_id = documents.id)`,
        })
        .where(
          "id",
          "in",
          group.map((doc) => doc.id),
        )
        .execute();
    }
    await tx
      .insertInto("audit")
      .values({
        id: randomUUID(),
        at: now,
        actor: "system:import",
        action: "import",
        object: null,
        detail: JSON.stringify({ repository, documents: toImport.length, assets: rows.length }),
        result: "ok",
      })
      .execute();
  });
  return result;
}
