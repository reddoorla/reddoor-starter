// The documents as the editor and agents read them, drafts included. A site's own pages are read
// by client/. Rules 5 to 18 of docs/tasks/13-reading.md.
import { sql, type RawBuilder } from "kysely";
import { DEFAULT_LOCALES, idsIn, linkOf, urlOf, type ClientOptions } from "../client/client.ts";
import { completeAddress } from "../client/images.ts";
import type { FieldDef, Schema, TypeDef } from "../schema/types.ts";

/** Later tasks add words. `on_site` and `release` keep their meaning whatever the word is. */
export type DocumentStatus = "live" | "changed" | "draft" | "unpublished";

/** One row of the list. All but `on_site` tells of the draft, when there is one. */
export interface DocumentSummary {
  id: string;
  type: string;
  lang: string;
  title: string;
  uid: string | null;
  url: string | null;
  status: DocumentStatus;
  on_site: boolean;
  archived: boolean;
  release: { id: string; name: string } | null;
  /** `name` is the person's, or their email when they have none. Null when `by` is no person. */
  changed: { by: string; name: string | null; at: string };
}

export interface DocumentDetail extends DocumentSummary {
  live: {
    revision: number;
    uid: string | null;
    url: string | null;
    published_at: string | null;
    data: unknown;
    meta: unknown;
  } | null;
  draft: {
    version: number;
    base_revision: number | null;
    uid: string | null;
    url: string | null;
    unpublish: boolean;
    data: unknown;
    meta: unknown;
  } | null;
  /** The address to show for each stored picture address that has a crop or a focal point. */
  pictures: Record<string, string>;
}

export interface ListFilter {
  type?: string;
  q?: string;
  release?: string;
  archived?: boolean;
}

export interface Reader {
  /** Undefined when there is no release with the id that was given. */
  list(filter: ListFilter): Promise<{ documents: DocumentSummary[]; more: boolean } | undefined>;
  get(id: string): Promise<DocumentDetail | undefined>;
}

const LIST_MAX = 1000;
const TITLE_MAX = 200;

interface Row {
  id: string;
  type: string;
  lang: string;
  archived_at: string | null;
  first_published_at: string | null;
  last_published_at: string | null;
  on_site: 0 | 1;
  saved_uid: string | null;
  tags: ArrayBuffer | null;
  title: ArrayBuffer | null;
  version: number | null;
  draft_uid: string | null;
  release_id: string | null;
  release_name: string | null;
  changed_by: string;
  changed_name: string | null;
  changed_at: string;
}

interface FullRow extends Row {
  revision: number;
  live_data: ArrayBuffer | null;
  live_meta: ArrayBuffer | null;
  base_revision: number | null;
  unpublish: 0 | 1;
  draft_data: ArrayBuffer | null;
  draft_meta: ArrayBuffer | null;
}

const CHANGED_BY = sql`coalesce(w.updated_by, s.author, d.created_by)`;
// `s` is the document as last saved: what is live, else its newest revision that is not a refused
// save. `w` is its draft. JSON goes out as bytes: as text, one byte that is not UTF-8 ends the
// process on a file: database.
const FROM = sql`from documents as d
  left join revisions as s on s.document_id = d.id and s.id = coalesce(d.published_revision,
    (select max(id) from revisions where document_id = d.id and reason <> 'conflict'))
  left join drafts as w on w.document_id = d.id
  left join releases as l on l.id = w.release_id
  left join people as p on p.id = ${CHANGED_BY}`;
const SHOWN = sql`cast(coalesce(w.data, s.data) as text)`;
const CHANGED_AT = sql`coalesce(w.updated_at, s.created_at, d.created_at)`;
const FULL = sql`, s.id as revision, w.base_revision, w.unpublish,
  cast(s.data as blob) as live_data, cast(s.meta as blob) as live_meta,
  cast(w.data as blob) as draft_data, cast(w.meta as blob) as draft_meta`;

// A title that is not UTF-8 is shown with marks in it. One bad document must not hide the list.
const loose = new TextDecoder();
const strict = new TextDecoder("utf-8", { fatal: true });

// A stored picture address with a query: a crop, a focal point or both.
const SIGNED = /^\/cms\/media\/[^?]+\?/;

const isText = (field: FieldDef) => field.type === "Text" || field.type === "StructuredText";

// Rule 7: where the title of a type's documents is in their data.
function titlePath(type: TypeDef): string | undefined {
  const texts = Object.entries(type.fields).filter(
    ([id, field]) => isText(field) && /^[\w-]+$/.test(id),
  );
  const [id, field] = texts.find(([name]) => name === "title") ?? texts[0] ?? [];
  if (field === undefined) return undefined;
  return field.type === "Text" ? `$."${id}"` : `$."${id}"[0].text`;
}

// Rule 13: the keys whose text a person can read: a rich text's `text`, and every Text field.
function readableKeys(schema: Schema): string[] {
  const keys = new Set(["text"]);
  const add = (fields: Readonly<Record<string, FieldDef>>): void => {
    for (const [id, field] of Object.entries(fields)) {
      if (field.type === "Text") keys.add(id);
      if (field.type === "Group") add(field.config.fields);
    }
  };
  for (const type of Object.values(schema.types)) add(type.fields);
  for (const slice of Object.values(schema.slices)) {
    for (const variation of Object.values(slice.variations)) {
      add(variation.primary);
      add(variation.items);
    }
  }
  return [...keys];
}

export function createReader(options: ClientOptions): Reader {
  const { db, schema, imageKey } = options;
  const { types } = schema;
  const place = {
    routes: options.routes ?? [],
    resolver: options.linkResolver,
    mainLang: (options.locales ?? DEFAULT_LOCALES)[0]?.id ?? "",
  };
  const paths = JSON.stringify(
    Object.fromEntries(Object.values(types).map((type) => [type.id, titlePath(type)])),
  );
  const keys = readableKeys(schema);
  const title = sql`substr(json_extract(${SHOWN},
    (select value from json_each(${paths}) where key = d.type)), 1, ${TITLE_MAX})`;

  async function select<T extends Row>(
    conditions: RawBuilder<unknown>[],
    more = sql``,
  ): Promise<T[]> {
    const result = await sql<T>`select d.id, d.type, d.lang, d.archived_at,
      d.first_published_at, d.last_published_at,
      d.published_revision is not null as on_site, s.uid as saved_uid, cast(s.tags as blob) as tags,
      cast(${title} as blob) as title, w.version, w.uid as draft_uid,
      l.id as release_id, l.name as release_name,
      ${CHANGED_BY} as changed_by, coalesce(p.name, p.email) as changed_name, ${CHANGED_AT} as changed_at
      ${more} ${FROM} where ${sql.join(conditions, sql` and `)}
      order by ${CHANGED_AT} desc, d.uid, d.id limit ${LIST_MAX + 1}`.execute(db.kysely);
    return result.rows;
  }

  function addressOf(row: Row, uid: string | null): string | null {
    const tags = row.tags === null ? [] : (JSON.parse(loose.decode(row.tags)) as string[]);
    const { id, type, lang, first_published_at: first, last_published_at: last } = row;
    return urlOf(linkOf({ id, type, uid, lang, first, last, tags }), place);
  }

  function titleOf(row: Row, uid: string | null): string {
    const type = types[row.type];
    if (type?.repeatable === false) return type.label;
    const text = row.title === null ? "" : loose.decode(row.title).trim();
    return text || uid || "Untitled";
  }

  function summary(row: Row): DocumentSummary {
    const drafted = row.version !== null;
    const uid = drafted ? row.draft_uid : row.saved_uid;
    const live = row.on_site === 1;
    return {
      id: row.id,
      type: row.type,
      lang: row.lang,
      title: titleOf(row, uid),
      uid,
      url: addressOf(row, uid),
      status: drafted ? (live ? "changed" : "draft") : live ? "live" : "unpublished",
      on_site: live,
      archived: row.archived_at !== null,
      release: drafted ? { id: String(row.release_id), name: String(row.release_name) } : null,
      changed: { by: row.changed_by, name: row.changed_name, at: row.changed_at },
    };
  }

  return {
    async list({ type, q, release, archived = false }) {
      const where = [archived ? sql`true` : sql`d.archived_at is null`];
      if (type !== undefined) where.push(sql`d.type = ${type}`);
      if (release !== undefined) where.push(sql`w.release_id = ${release}`);
      if (q !== undefined) {
        // SQLite's lower() folds A to Z alone.
        const wanted = sql`lower(${q})`;
        const named = Object.values(types).filter(
          ({ repeatable, label }) => !repeatable && label.toLowerCase().includes(q.toLowerCase()),
        );
        where.push(sql`(${idsIn(
          "d.type",
          named.map(({ id }) => id),
        )} or instr(lower(case when w.document_id is null then s.uid else w.uid end), ${wanted})
          or exists (select 1 from json_tree(${SHOWN}) as t where t.type = 'text'
            and ${idsIn("t.key", keys)} and instr(lower(t.atom), ${wanted})))`);
      }
      const rows = await select(where);
      if (rows.length === 0 && release !== undefined) {
        const known = await sql`select 1 from releases where id = ${release}`.execute(db.kysely);
        if (known.rows.length === 0) return undefined;
      }
      return { documents: rows.slice(0, LIST_MAX).map(summary), more: rows.length > LIST_MAX };
    },

    async get(id) {
      const [row] = await select<FullRow>([sql`d.id = ${id}`], FULL);
      if (row === undefined) return undefined;
      const pictures: Record<string, string> = {};
      // As it is stored: the editor saves it back. A signature is made for a picture that needs one.
      const read = (bytes: ArrayBuffer | null): unknown => {
        try {
          return JSON.parse(strict.decode(bytes ?? new ArrayBuffer(0)), (key, value: unknown) => {
            if (key === "url" && typeof value === "string" && SIGNED.test(value)) {
              pictures[value] = completeAddress("", imageKey, value);
            }
            return value;
          });
        } catch (cause) {
          throw new Error(`The stored JSON of document "${id}" cannot be read.`, { cause });
        }
      };
      const { version } = row;
      return {
        ...summary(row),
        live:
          row.on_site === 0
            ? null
            : {
                revision: row.revision,
                uid: row.saved_uid,
                url: addressOf(row, row.saved_uid),
                published_at: row.last_published_at,
                data: read(row.live_data),
                meta: read(row.live_meta),
              },
        draft:
          version === null
            ? null
            : {
                version,
                base_revision: row.base_revision,
                uid: row.draft_uid,
                url: addressOf(row, row.draft_uid),
                unpublish: row.unpublish === 1,
                data: read(row.draft_data),
                meta: read(row.draft_meta),
              },
        pictures,
      };
    },
  };
}
