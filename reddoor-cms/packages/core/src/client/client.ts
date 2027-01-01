import { type RawBuilder, sql } from "kysely";
import type { Db } from "../db/open.ts";
import type { Schema } from "../schema/types.ts";
import { NotFoundError, StoredDataError } from "./errors.ts";
import { completeAddress } from "./images.ts";
import {
  readOptions,
  requireString,
  type ListParams,
  type QueryParams,
  type ReadOptions,
  type SortSpec,
} from "./params.ts";
import { checkRoutes, routeUrl, type Route } from "./routes.ts";
import { tagDocument } from "./tagging.ts";

export interface AlternateLanguage {
  id: string;
  type: string;
  lang: string;
  uid?: string;
}
export interface CmsDocument {
  id: string;
  uid: string | null;
  url: string | null;
  type: string;
  href: string;
  tags: string[];
  first_publication_date: string | null;
  last_publication_date: string | null;
  slugs: string[];
  linked_documents: unknown[];
  lang: string;
  alternate_languages: AlternateLanguage[];
  data: Record<string, unknown>;
}
export interface DocumentLink {
  link_type: "Document";
  id: string;
  uid?: string;
  type: string;
  tags: string[];
  lang: string;
  first_publication_date: string | null;
  last_publication_date: string | null;
  isBroken: false;
}
export type LinkResolver = (link: DocumentLink) => string | null | undefined;
export interface Locale {
  id: string;
  name: string;
}
export interface ClientOptions {
  db: Db;
  schema: Schema;
  publicOrigin: string;
  imageKey: string;
  routes?: readonly Route[];
  linkResolver?: LinkResolver;
  locales?: readonly Locale[];
}
export interface RepositoryInfo {
  languages: { id: string; name: string; is_master: boolean }[];
  types: Record<string, string>;
}
// OfType is the documents of one type when TDocuments is a union of generated types.
type OfType<D extends CmsDocument, T extends string> =
  Extract<D, { type: T }> extends never ? D : Extract<D, { type: T }>;

export interface ContentClient<TDocuments extends CmsDocument = CmsDocument> {
  getSingle<T extends TDocuments["type"]>(
    type: T,
    params?: QueryParams,
  ): Promise<OfType<TDocuments, T>>;
  getByUID<T extends TDocuments["type"]>(
    type: T,
    uid: string,
    params?: QueryParams,
  ): Promise<OfType<TDocuments, T>>;
  getByID(id: string, params?: QueryParams): Promise<TDocuments>;
  getAllByType<T extends TDocuments["type"]>(
    type: T,
    params?: ListParams,
  ): Promise<OfType<TDocuments, T>[]>;
  dangerouslyGetAll(params?: ListParams): Promise<TDocuments[]>;
  getRepository(): Promise<RepositoryInfo>;
}

type Rec = Record<string, unknown>;
export const DEFAULT_LOCALES: readonly Locale[] = [
  { id: "en-us", name: "English - United States" },
];
const LOCALE_ID = /^[A-Za-z0-9-]{1,64}$/;
const MUST_BE_HTTPS =
  "publicOrigin must be an https origin with nothing after the host, such as https://www.example.com.";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const collator = new Intl.Collator("en");
const utf8 = new TextDecoder("utf-8", { fatal: true });
// Half of a surrogate pair. UTF-8 cannot hold one, so no stored text has it.
const LONE_SURROGATE = /\p{Surrogate}/u;
// A date, a time and a zone, as ISO 8601 writes them.
const ISO_INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$/;

function isRecord(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// One stored published document, its JSON parsed once for this call.
interface Published {
  id: string;
  type: string;
  uid: string | null;
  lang: string;
  group: string;
  first: string | null;
  last: string | null;
  drafted: boolean;
  // Undefined for a link target whose type fetchLinks does not name.
  data: unknown;
  tags: string[];
}

interface Row {
  id: string;
  type: string;
  uid: string | null;
  lang: string;
  locale_group: string;
  first_published_at: string | null;
  last_published_at: string | null;
  data: ArrayBuffer | null;
  tags: ArrayBuffer;
  // In a preview alone: whether this is a draft.
  drafted?: 0 | 1;
}

interface AltRow {
  id: string;
  type: string;
  uid: string | null;
  lang: string;
  locale_group: string;
}

interface Context {
  schema: Schema;
  routes: readonly Route[];
  resolver: LinkResolver | undefined;
  origin: string;
  imageKey: string;
  mainLang: string;
  targets: Map<string, Published>;
  // Each document link named by fetchLinks, to the data it gains.
  picks: Map<object, Rec>;
}

// Rule 19: stored 2025-01-09T01:58:59.000Z is 2025-01-09T01:58:59+0000. Text that is no date stays.
export function prismicDate(value: string | null): string | null {
  if (value === null || !ISO_INSTANT.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  // Date reads 30 February as 2 March. A day the calendar lacks is no date.
  const day = value.slice(0, 10);
  if (!new Date(`${day}T00:00:00Z`).toISOString().startsWith(day)) return value;
  return `${date.toISOString().slice(0, -5)}+0000`;
}

// The tables take any bytes SQLite reads as JSON, and SQLite does not check that they are UTF-8.
function parseStored(row: Row, column: "data" | "tags", bytes: ArrayBuffer): unknown {
  try {
    return JSON.parse(utf8.decode(bytes)) as unknown;
  } catch {
    const from = row.drafted === 1 && column === "data" ? "draft" : "published";
    throw new StoredDataError(row.id, column, from);
  }
}

function parsePublished(row: Row): Published {
  return {
    id: row.id,
    type: row.type,
    uid: row.uid,
    lang: row.lang,
    group: row.locale_group,
    first: row.first_published_at,
    last: row.last_published_at,
    drafted: row.drafted === 1,
    data: row.data === null ? undefined : parseStored(row, "data", row.data),
    tags: parseStored(row, "tags", row.tags) as string[],
  };
}

/** What a preview shows: the drafts of one release, over what is published. */
export interface Preview {
  release: string;
  /** The document whose own address is being looked at, if there is one. */
  page: string | undefined;
}

// The documents one call can see, and which of their values it reads.
interface View {
  from: RawBuilder<unknown>;
  uid: RawBuilder<unknown>;
  data: RawBuilder<unknown>;
  tags: RawBuilder<unknown>;
  more: RawBuilder<unknown>;
  shown: RawBuilder<unknown>[];
  page?: string | undefined;
}

// Every statement starts with select and binds each value. Only published revisions are read.
const PUBLISHED: View = {
  from: sql`from documents as d join revisions as r on r.id = d.published_revision and r.document_id = d.id`,
  uid: sql`d.uid`,
  data: sql`r.data`,
  tags: sql`r.tags`,
  more: sql``,
  shown: [],
};

// Rules 5 to 7 of docs/tasks/16-preview.md. `r` is what is live, else the newest revision, whose
// tags a publish would carry. A page marked to be unpublished is gone, but from its own preview.
function draftsOf({ release, page }: Preview): View {
  return {
    from: sql`from documents as d
      left join drafts as w on w.document_id = d.id and w.release_id = ${release}
      left join revisions as r on r.document_id = d.id and r.id = coalesce(d.published_revision,
        (select max(id) from revisions where document_id = d.id and reason <> 'conflict'))`,
    uid: sql`case when w.document_id is null then d.uid else w.uid end`,
    data: sql`coalesce(w.data, r.data)`,
    tags: sql`coalesce(r.tags, '[]')`,
    page,
    more: sql`, w.document_id is not null as drafted`,
    shown: [
      sql`case when w.document_id is null then r.id = d.published_revision
        else w.unpublish = 0 or d.id = ${page ?? ""} end`,
    ],
  };
}

// The JSON columns come back as bytes. As text, one byte that is not UTF-8 ends the process: the
// file: driver panics on it, and a server answers 500. With `dataOf`, only those types' data is read.
async function selectRows(
  db: Db,
  view: View,
  conditions: RawBuilder<unknown>[],
  dataOf?: Iterable<string>,
): Promise<Row[]> {
  const bytes = sql`cast(${view.data} as blob)`;
  const data =
    dataOf === undefined ? bytes : sql`case when ${idsIn("d.type", dataOf)} then ${bytes} end`;
  const all = [...view.shown, ...conditions];
  const where = all.length === 0 ? sql`` : sql` where ${sql.join(all, sql` and `)}`;
  const result =
    await sql<Row>`select d.id, d.type, ${view.uid} as uid, d.lang, d.locale_group, d.first_published_at, d.last_published_at, ${data} as data, cast(${view.tags} as blob) as tags${view.more} ${view.from}${where}`.execute(
      db.kysely,
    );
  return result.rows;
}

// Rule 6: the ids go in as one parameter, read by json_each.
export function idsIn(column: string, ids: Iterable<string>): RawBuilder<unknown> {
  return sql`${sql.ref(column)} in (select value from json_each(${JSON.stringify([...ids])}))`;
}

async function loadTargets(
  db: Db,
  view: View,
  ids: Set<string>,
  dataOf: Iterable<string>,
): Promise<Published[]> {
  return (await selectRows(db, view, [idsIn("d.id", ids)], dataOf)).map(parsePublished);
}

// Rule 19: the other published documents of each group, ordered by lang then id.
async function loadAlternates(
  db: Db,
  view: View,
  groups: string[],
): Promise<Map<string, AltRow[]>> {
  const where = sql.join([...view.shown, idsIn("d.locale_group", groups)], sql` and `);
  const result =
    await sql<AltRow>`select d.id, d.type, ${view.uid} as uid, d.lang, d.locale_group ${view.from} where ${where} order by d.lang, d.id`.execute(
      db.kysely,
    );
  const byGroup = new Map<string, AltRow[]>();
  for (const row of result.rows) {
    const list = byGroup.get(row.locale_group) ?? [];
    list.push(row);
    byGroup.set(row.locale_group, list);
  }
  return byGroup;
}

// Every document link in a value, at any depth. A link's own contents are not searched.
function collectLinks(value: unknown, out: Rec[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectLinks(item, out);
    return;
  }
  if (!isRecord(value)) return;
  if (isDocumentLink(value)) {
    out.push(value);
    return;
  }
  for (const key of Object.keys(value)) collectLinks(value[key], out);
}

function isDocumentLink(value: Rec): boolean {
  return value.link_type === "Document" && typeof value.id === "string";
}

function isFile(value: Rec): boolean {
  return (
    typeof value.url === "string" &&
    value.url.startsWith("/cms/media/") &&
    (value.link_type === "Media" || isRecord(value.dimensions))
  );
}

export function linkOf(target: Omit<Published, "group" | "data" | "drafted">): DocumentLink {
  const link: DocumentLink = {
    link_type: "Document",
    id: target.id,
    type: target.type,
    tags: [...target.tags],
    lang: target.lang,
    first_publication_date: prismicDate(target.first),
    last_publication_date: prismicDate(target.last),
    isBroken: false,
  };
  if (target.uid !== null) link.uid = target.uid;
  return link;
}

// Rule 18: the resolver first; a string it gives is used, even empty. Otherwise the routes decide.
export function urlOf(
  link: DocumentLink,
  ctx: Pick<Context, "routes" | "resolver" | "mainLang">,
): string | null {
  const answer = ctx.resolver?.(link);
  if (typeof answer === "string") return answer;
  return routeUrl(
    ctx.routes,
    { type: link.type, uid: link.uid ?? null, lang: link.lang },
    ctx.mainLang,
  );
}

// Rules 22 to 24: a link becomes the target's filled link, or a broken one. Its own stale keys go.
function fillLink(link: Rec, ctx: Context): void {
  delete link.uid;
  delete link.url;
  delete link.slug;
  delete link.data;
  const target = ctx.targets.get(String(link.id));
  if (target === undefined) {
    link.type = "broken_type";
    link.tags = [];
    link.lang = null;
    link.isBroken = true;
    delete link.first_publication_date;
    delete link.last_publication_date;
    return;
  }
  const filled = linkOf(target);
  link.type = filled.type;
  link.tags = filled.tags;
  link.lang = filled.lang;
  link.first_publication_date = filled.first_publication_date;
  link.last_publication_date = filled.last_publication_date;
  link.isBroken = false;
  if (filled.uid !== undefined) link.uid = filled.uid;
  const url = urlOf(filled, ctx);
  if (url !== null) link.url = url;
  const pick = ctx.picks.get(link);
  if (pick !== undefined) {
    visit(pick, ctx);
    link.data = pick;
  }
}

// Completes the files and fills the links of a value, in place. Nothing it does reaches the rows.
function visit(value: unknown, ctx: Context): void {
  if (Array.isArray(value)) {
    for (const item of value) visit(item, ctx);
    return;
  }
  if (!isRecord(value)) return;
  if (isDocumentLink(value)) {
    fillLink(value, ctx);
    return;
  }
  if (isFile(value)) {
    value.url = completeAddress(ctx.origin, ctx.imageKey, String(value.url));
  }
  for (const key of Object.keys(value)) visit(value[key], ctx);
}

// Rule 24: the fields a fetchLinks entry names that the target has, each a copy of its own.
function makePick(target: Published, fields: string[]): Rec | undefined {
  const entries: [string, unknown][] = [];
  const data = isRecord(target.data) ? target.data : {};
  for (const field of fields) {
    const value =
      field === "uid" ? target.uid : Object.hasOwn(data, field) ? data[field] : undefined;
    if (value === undefined || value === null) continue;
    if (isRecord(value) && Object.keys(value).length === 0) continue;
    entries.push([field, structuredClone(value)]);
  }
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

// Rule 16 and 17 live in routes.ts. This wraps the envelope: links, files and dates.
function envelope(row: Published, alternates: Map<string, AltRow[]>, ctx: Context): CmsDocument {
  const own = linkOf(row);
  const url = urlOf(own, ctx);
  visit(row.data, ctx);
  const alternate_languages: CmsDocument["alternate_languages"] = [];
  for (const other of alternates.get(row.group) ?? []) {
    if (other.id === row.id) continue;
    const entry: CmsDocument["alternate_languages"][number] = {
      id: other.id,
      type: other.type,
      lang: other.lang,
    };
    if (other.uid !== null) entry.uid = other.uid;
    alternate_languages.push(entry);
  }
  return {
    id: row.id,
    uid: row.uid,
    url,
    type: row.type,
    href: "",
    tags: row.tags,
    first_publication_date: prismicDate(row.first),
    last_publication_date: prismicDate(row.last),
    slugs: [],
    linked_documents: [],
    lang: row.lang,
    alternate_languages,
    data: row.data as Rec,
  };
}

// The sort key of a document under one ordering. Null counts as lowest.
type Key = string | number | null;
// A draft is listed where it would be if it were published now: after all that is live.
const LATER = "9999";
function dateToSort(drafted: boolean, which: "first" | "last", date: string | null): Key {
  return drafted && (which === "last" || date === null) ? LATER : date;
}

function keyOf(doc: Published, spec: SortSpec): Key {
  const source = spec.source;
  if (source.kind === "published") {
    return dateToSort(doc.drafted, source.which, doc[source.which]);
  }
  if (doc.type !== source.type) return null;
  if (source.fieldType === "UID" && source.field === "uid") return doc.uid;
  const data = isRecord(doc.data) ? doc.data : {};
  const value = Object.hasOwn(data, source.field) ? data[source.field] : undefined;
  switch (source.fieldType) {
    case "Boolean":
      return typeof value === "boolean" ? (value ? 1 : 0) : null;
    case "Number":
      return typeof value === "number" ? value : null;
    case "StructuredText": {
      if (!Array.isArray(value)) return null;
      const text = value
        .map((block) => (isRecord(block) && typeof block.text === "string" ? block.text : ""))
        .join("\n");
      return text === "" ? null : text;
    }
    default:
      return typeof value === "string" ? value : null;
  }
}

function compareKeys(a: Key, b: Key): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? -1 : 1;
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : a > b ? 1 : 0;
  return collator.compare(String(a), String(b));
}

// Equal entries keep the order they came in, which is rule 20's.
function sortDocs(docs: Published[], specs: SortSpec[]): void {
  if (specs.length === 0) return;
  const keys = new Map(docs.map((doc) => [doc, specs.map((spec) => keyOf(doc, spec))]));
  docs.sort((a, b) => {
    const ka = keys.get(a) ?? [];
    const kb = keys.get(b) ?? [];
    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      if (spec === undefined) continue;
      const order = compareKeys(ka[i] ?? null, kb[i] ?? null);
      const c = spec.direction === "desc" ? -order : order;
      if (c !== 0) return c;
    }
    return 0;
  });
}

interface Filter {
  type?: string;
  uid?: string;
  id?: string;
  // null: any language.
  lang: string | null;
}

function conditionsOf(filter: Filter, view: View): RawBuilder<unknown>[] {
  const out: RawBuilder<unknown>[] = [];
  if (filter.type !== undefined) out.push(sql`d.type = ${filter.type}`);
  if (filter.uid !== undefined) out.push(sql`${view.uid} = ${filter.uid}`);
  if (filter.id !== undefined) out.push(sql`d.id = ${filter.id}`);
  if (filter.lang !== null) out.push(sql`d.lang = ${filter.lang}`);
  return out;
}

// Rule 20: by first publication, then id, both ascending. Null first.
function byPublication(a: Row, b: Row): number {
  const x = dateToSort(a.drafted === 1, "first", a.first_published_at);
  const y = dateToSort(b.drafted === 1, "first", b.first_published_at);
  if (x !== y) {
    if (x === null) return -1;
    if (y === null) return 1;
    return x < y ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// Rule 7: who has an address that several could. A draft may take that of a live page in its
// language, which another release moves or takes off. The page being looked at comes first.
function holders(rows: Row[], page: string | undefined): Row[] {
  const taken = new Set(rows.filter((row) => row.drafted === 1).map((row) => row.lang));
  const left = rows.filter((row) => row.drafted === 1 || !taken.has(row.lang));
  return left.sort((a, b) => Number(b.id === page) - Number(a.id === page));
}

// The statements of one call: the documents, their alternates, their link targets, and the
// targets of links inside fetched data. None when nothing matches.
async function findDocuments(
  db: Db,
  view: View,
  base: Omit<Context, "targets" | "picks">,
  filter: Filter,
  read: ReadOptions,
): Promise<CmsDocument[]> {
  let rows = await selectRows(db, view, conditionsOf(filter, view));
  if (rows.length === 0) return [];
  rows.sort(byPublication);
  if (filter.uid !== undefined) rows = holders(rows, view.page);
  const published = rows.map(parsePublished);
  sortDocs(published, read.orderings);
  const alternates = await loadAlternates(db, view, [...new Set(published.map((p) => p.group))]);

  const primaryLinks = published.map((doc) => {
    const links: Rec[] = [];
    collectLinks(doc.data, links);
    return links;
  });
  const linkIds = new Set<string>();
  for (const links of primaryLinks) for (const link of links) linkIds.add(String(link.id));
  const targets = new Map<string, Published>();
  if (linkIds.size > 0) {
    for (const target of await loadTargets(db, view, linkIds, read.fetch.keys()))
      targets.set(target.id, target);
  }

  const picks = new Map<object, Rec>();
  if (read.fetch.size > 0) {
    for (const links of primaryLinks) {
      for (const link of links) {
        const target = targets.get(String(link.id));
        const fields = target === undefined ? undefined : read.fetch.get(target.type);
        if (target === undefined || fields === undefined) continue;
        const pick = makePick(target, fields);
        if (pick !== undefined) picks.set(link, pick);
      }
    }
    const nested = new Set<string>();
    for (const pick of picks.values()) {
      const found: Rec[] = [];
      collectLinks(pick, found);
      for (const link of found) {
        if (!targets.has(String(link.id))) nested.add(String(link.id));
      }
    }
    if (nested.size > 0) {
      for (const target of await loadTargets(db, view, nested, [])) targets.set(target.id, target);
    }
  }

  const ctx: Context = { ...base, targets, picks };
  return published.map((doc) => envelope(doc, alternates, ctx));
}

// Single-document calls: lang defaults to the main language, or to any language for getByID.
function langOf(lang: string | undefined, fallback: string | null): string | null {
  if (lang === undefined) return fallback;
  return lang === "*" ? null : lang;
}

function checkOrigin(value: unknown): string {
  if (typeof value !== "string") throw new Error(MUST_BE_HTTPS);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(MUST_BE_HTTPS);
  }
  if (url.origin !== value) throw new Error(MUST_BE_HTTPS);
  const ok = url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
  if (!ok) throw new Error(MUST_BE_HTTPS);
  return value;
}

function checkLocales(value: unknown): readonly Locale[] {
  if (value === undefined) return DEFAULT_LOCALES;
  const message = "locales must list one language or more, each with an id of its own and a name.";
  if (!Array.isArray(value) || value.length === 0) throw new Error(message);
  const seen = new Set<string>();
  const out: Locale[] = [];
  for (const item of value as unknown[]) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string") {
      throw new Error(message);
    }
    if (!LOCALE_ID.test(item.id) || seen.has(item.id)) throw new Error(message);
    seen.add(item.id);
    out.push({ id: item.id, name: item.name });
  }
  return out;
}

/** Checks the options and returns the client. Refusals here throw; calls reject instead. */
export function createClient<TDocuments extends CmsDocument = CmsDocument>(
  options: ClientOptions,
): ContentClient<TDocuments> {
  return createPreviewClient(options, () => undefined);
}

/**
 * A client that asks `preview` at each call what to show, and reads what is published when that
 * is undefined. It can read drafts, and tags each text for the editor, so @reddoorla/cms-sveltekit
 * does not hand it to a site.
 */
export function createPreviewClient<TDocuments extends CmsDocument = CmsDocument>(
  options: ClientOptions,
  preview: () => Preview | undefined,
): ContentClient<TDocuments> {
  const origin = checkOrigin(options.publicOrigin);
  if (typeof options.imageKey !== "string" || options.imageKey.length < 32) {
    throw new Error("imageKey must be a string of at least 32 characters.");
  }
  const routes = options.routes ?? [];
  checkRoutes(routes, options.schema);
  const locales = checkLocales(options.locales);
  const { db, schema } = options;
  const mainLang = locales[0]?.id ?? "en-us";
  const base = {
    schema,
    routes,
    resolver: options.linkResolver,
    origin,
    imageKey: options.imageKey,
    mainLang,
  };

  const findMany = async (
    type: string | undefined,
    uid: string | undefined,
    id: string | undefined,
    lang: string | null,
    params: unknown,
    listing: boolean,
  ): Promise<CmsDocument[]> => {
    const read = readOptions(params, schema, listing);
    const now = preview();
    const filter: Filter = { lang: langOf(read.lang, lang) };
    if (type !== undefined) filter.type = type;
    if (uid !== undefined) filter.uid = uid;
    if (id !== undefined) filter.id = id;
    // Rule 13: a server refuses such a parameter, and a file: database changes it.
    if (Object.values(filter).some((text) => LONE_SURROGATE.test(String(text)))) return [];
    // Rule 6: a list has no page that is to be taken off, not even on that page's own preview.
    const view =
      now === undefined ? PUBLISHED : draftsOf(listing ? { ...now, page: undefined } : now);
    const found = await findDocuments(db, view, base, filter, read);
    // docs/tasks/22-tags.md: here alone, so what is published is never tagged.
    if (now !== undefined) for (const document of found) tagDocument(schema, document);
    return found;
  };
  const first = (docs: CmsDocument[]): CmsDocument => {
    const doc = docs[0];
    if (doc === undefined) throw new NotFoundError();
    return doc;
  };

  const client = {
    async getSingle(type: string, params?: unknown): Promise<CmsDocument> {
      requireString("type", type);
      return first(await findMany(type, undefined, undefined, mainLang, params, false));
    },
    async getByUID(type: string, uid: string, params?: unknown): Promise<CmsDocument> {
      requireString("type", type);
      requireString("uid", uid);
      return first(await findMany(type, uid, undefined, mainLang, params, false));
    },
    async getByID(id: string, params?: unknown): Promise<CmsDocument> {
      requireString("id", id);
      return first(await findMany(undefined, undefined, id, null, params, false));
    },
    async getAllByType(type: string, params?: unknown): Promise<CmsDocument[]> {
      requireString("type", type);
      return findMany(type, undefined, undefined, mainLang, params, true);
    },
    async dangerouslyGetAll(params?: unknown): Promise<CmsDocument[]> {
      return findMany(undefined, undefined, undefined, mainLang, params, true);
    },
    // One row of documents, so a dead database rejects; then the languages and the types.
    async getRepository(): Promise<RepositoryInfo> {
      await sql`select d.id from documents as d limit 1`.execute(db.kysely);
      return {
        languages: locales.map((locale, index) => ({
          id: locale.id,
          name: locale.name,
          is_master: index === 0,
        })),
        types: Object.fromEntries(Object.values(schema.types).map((type) => [type.id, type.label])),
      };
    },
  };
  return client as unknown as ContentClient<TDocuments>;
}
