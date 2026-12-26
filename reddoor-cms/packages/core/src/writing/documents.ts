// A new page, and a saved draft. Rules 5 to 24 of docs/tasks/14-writing.md.
import { randomUUID } from "node:crypto";
import { sql, type Transaction } from "kysely";
import { DEFAULT_LOCALES, type ClientOptions } from "../client/client.ts";
import { ReadOnlyError } from "../db/migrate.ts";
import type { Database, ReleaseStatus, RevisionReason } from "../db/schema.ts";
import type { Who } from "../gate/roles.ts";
import { createReader, type DocumentDetail } from "../reading/documents.ts";
import { emptyValue } from "../schema/empty.ts";
import { isRecord, isString, type Dict } from "../schema/guards.ts";
import type { TypeDef } from "../schema/types.ts";
import { bad, checkData, checkMeta, checkPictures, Refused, type Refusal } from "./check.ts";

/** The page as `GET /documents/:id` gives it, and the fields it keeps that no model names. */
export type WrittenDocument = DocumentDetail & { unknown: string[] };
export type WriteAnswer = { document: WrittenDocument } | { refused: Refusal };

export interface Writer {
  /** `input` is a request's body, not yet looked at. */
  create(input: Dict, who: Who): Promise<WriteAnswer>;
  save(id: string, input: Dict, who: Who): Promise<WriteAnswer>;
}

type Tx = Transaction<Database>;

interface Row {
  type: string;
  lang: string;
  archived_at: string | null;
  published_revision: number | null;
  last_draft_version: number;
  version: number | null;
  release_id: string | null;
  release_name: string | null;
  uid: string | null;
  saved_data: ArrayBuffer | null;
  saved_meta: ArrayBuffer | null;
  draft_data: ArrayBuffer | null;
  newest_reason: RevisionReason | null;
}

const ADDRESS = /^[a-z\d](?:[a-z\d_-]{0,98}[a-z\d])?$/;
// The gate answers the first two, and a page built at /index would take the place of the home page.
const RESERVED = new Set(["cms", "preview", "index"]);

const conflict = (
  code: string,
  message: string,
  more: Pick<Refusal, "field" | "document" | "release"> = {},
): Refused => new Refused({ status: 409, code, message, ...more });

function only(input: Dict, names: readonly string[]): void {
  const odd = Object.keys(input).find((key) => !names.includes(key));
  if (odd !== undefined) throw bad(odd, `Use ${names.join(", ")}.`);
}

const hasAddress = (type: TypeDef): boolean =>
  Object.values(type.fields).some((field) => field.type === "UID");

// An address that stays as it is is not looked at: an imported one may have other letters.
function checkAddress(type: TypeDef, uid: unknown, present?: string | null): string | null {
  if (uid === present && present !== undefined) return present;
  if (!hasAddress(type)) {
    if (uid === null) return null;
    throw bad("uid", "This kind of page has no address of its own.");
  }
  if (!isString(uid) || !ADDRESS.test(uid)) {
    throw bad(
      "uid",
      "An address is 1 to 100 small letters, digits, hyphens and underscores, with a letter or digit at each end.",
    );
  }
  if (RESERVED.has(uid)) throw bad("uid", "The site uses this address itself. Choose another.");
  return uid;
}

function dataOf(input: Dict): Dict {
  if (!isRecord(input.data)) throw bad("data", "Send the page's data as an object.");
  return input.data;
}

const strict = new TextDecoder("utf-8", { fatal: true });
const textOf = (bytes: ArrayBuffer | null): string => strict.decode(bytes ?? new ArrayBuffer(0));

export function createWriter(options: ClientOptions): Writer {
  const { db, schema, imageKey } = options;
  const locales = options.locales ?? DEFAULT_LOCALES;

  // One write transaction, which takes the database's one write lock before it reads. Everything a
  // write is checked against, and its own answer, is read inside it.
  async function write(run: (tx: Tx) => Promise<WrittenDocument>): Promise<WriteAnswer> {
    if (db.readOnly) throw new ReadOnlyError();
    try {
      return { document: await db.kysely.transaction().execute(run) };
    } catch (error) {
      if (error instanceof Refused) return { refused: error.refusal };
      throw error;
    }
  }

  // On `tx`: a second query on db.kysely would wait for this transaction without end.
  async function read(tx: Tx, id: string): Promise<DocumentDetail> {
    const found = await createReader({ ...options, db: { ...db, kysely: tx } }).get(id);
    if (found === undefined) throw new Error(`Document "${id}" is gone.`);
    return found;
  }

  // The release a draft is written in. A write to an approved one takes the approval back.
  async function enter(tx: Tx, id: string): Promise<void> {
    const found = await tx
      .selectFrom("releases")
      .select(["id", "name", "status"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (found === undefined) {
      const message = "There is no release with this id.";
      throw new Refused({ status: 404, code: "not_found", message, field: "release" });
    }
    const release = { id, name: found.name };
    const is = (...statuses: ReleaseStatus[]) => statuses.includes(found.status);
    if (is("scheduled", "publishing")) {
      const message = "This release is set to publish. A publisher can cancel the schedule.";
      throw conflict("release_scheduled", message, { release });
    }
    if (is("published", "closed")) {
      throw conflict("release_closed", "This release is finished. Choose another.", { release });
    }
    if (is("approved")) {
      await tx
        .updateTable("releases")
        .set({
          status: "open",
          review_outcome: null,
          reviewed_by: null,
          reviewed_at: null,
          recorded_versions: null,
        })
        .where("id", "=", id)
        .execute();
    }
  }

  // An address is held by the page that is live there and by any draft that will be.
  async function checkFree(tx: Tx, id: string, type: string, lang: string, uid: string | null) {
    if (uid === null) return;
    const { rows } = await sql<{ id: string }>`select d.id from documents as d
      left join drafts as w on w.document_id = d.id
      where d.type = ${type} and d.lang = ${lang} and d.id <> ${id}
        and (d.uid = ${uid} or w.uid = ${uid}) limit 1`.execute(tx);
    if (rows[0] === undefined) return;
    const { id: by, title } = await read(tx, rows[0].id);
    const document = { id: by, title };
    throw conflict("address_taken", `That address is used by ${title}.`, {
      field: "uid",
      document,
    });
  }

  return {
    create: (input, who) =>
      write(async (tx) => {
        only(input, ["type", "lang", "uid", "release", "data", "meta"]);
        const type =
          isString(input.type) && Object.hasOwn(schema.types, input.type)
            ? schema.types[input.type]
            : undefined;
        if (type === undefined) throw bad("type", "There is no type with this id.");
        const { lang = locales[0]?.id } = input;
        if (!isString(lang) || !locales.some((locale) => locale.id === lang)) {
          throw bad("lang", "There is no language with this id.");
        }
        const { release } = input;
        if (release === undefined && who.kind === "token") throw noRelease();
        if (!isString(release)) throw bad("release", "Name the release this goes into.");
        const uid = checkAddress(type, input.uid ?? null);
        const empty = Object.entries(type.fields).flatMap(([id, field]) =>
          field.type === "UID" ? [] : [[id, emptyValue(field)]],
        );
        const given = input.data === undefined ? {} : dataOf(input);
        const data = { ...(Object.fromEntries(empty) as Dict), ...given };
        const checked = checkData(schema, type.id, data, () => []);
        const meta = checkMeta(input.meta === undefined ? {} : input.meta);

        await enter(tx, release);
        if (!type.repeatable) {
          const other = await tx
            .selectFrom("documents")
            .select("id")
            .where("type", "=", type.id)
            .where("lang", "=", lang)
            .executeTakeFirst();
          if (other !== undefined) {
            const { id, title } = await read(tx, other.id);
            const message = `There can be only one ${type.label}.`;
            throw conflict("only_one", message, { field: "type", document: { id, title } });
          }
        }
        const id = randomUUID();
        await checkFree(tx, id, type.id, lang, uid);
        await checkPictures(tx, imageKey, checked.pictures);
        const now = new Date().toISOString();
        await tx
          .insertInto("documents")
          .values({
            id,
            type: type.id,
            uid: null, // the live address: there is none yet
            lang,
            locale_group: id,
            published_revision: null,
            last_draft_version: 1,
            first_published_at: null,
            last_published_at: null,
            archived_at: null,
            created_at: now,
            created_by: who.id,
          })
          .execute();
        await tx
          .insertInto("drafts")
          .values({
            document_id: id,
            release_id: release,
            base_revision: null,
            data: checked.json,
            uid,
            version: 1,
            meta,
            updated_by: who.id,
            updated_at: now,
          })
          .execute();
        return { ...(await read(tx, id)), unknown: checked.unknown };
      }),

    save: (id, input, who) =>
      write(async (tx) => {
        only(input, ["version", "base_revision", "release", "uid", "data", "meta"]);
        const { version, base_revision: base, release } = input;
        const isCount = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
        if ((version === undefined) === (base === undefined)) {
          throw bad("version", "Give the draft's version or, to start a draft, base_revision.");
        }
        if (version !== undefined && !isCount(version)) {
          throw bad("version", "A version is a whole number from 1.");
        }
        if (base !== undefined && base !== null && !isCount(base)) {
          throw bad("base_revision", "Give the live revision's number, or null when none is live.");
        }
        if (release !== undefined && !isString(release)) {
          throw bad("release", "Name a release by its id.");
        }
        const sent = dataOf(input);

        // `s` is what the draft began from: what is live, else the newest revision that is not a
        // refused save. JSON comes out as bytes, as in reading/documents.ts.
        const { rows } = await sql<Row>`select d.type, d.lang, d.archived_at,
            d.published_revision, d.last_draft_version, w.version, w.release_id,
            l.name as release_name,
            case when w.document_id is null then s.uid else w.uid end as uid,
            cast(s.data as blob) as saved_data, cast(s.meta as blob) as saved_meta,
            cast(w.data as blob) as draft_data,
            (select reason from revisions where document_id = d.id and reason <> 'conflict'
              order by id desc limit 1) as newest_reason
          from documents as d
          left join drafts as w on w.document_id = d.id
          left join releases as l on l.id = w.release_id
          left join revisions as s on s.document_id = d.id and s.id = coalesce(w.base_revision,
            d.published_revision, (select max(id) from revisions
              where document_id = d.id and reason <> 'conflict'))
          where d.id = ${id}`.execute(tx);
        const [row] = rows;
        if (row === undefined) {
          const message = "There is no document with this id.";
          throw new Refused({ status: 404, code: "not_found", message });
        }
        if (row.archived_at !== null) {
          throw conflict("archived", "This page is archived. Bring it back to change it.");
        }
        const type = Object.hasOwn(schema.types, row.type) ? schema.types[row.type] : undefined;
        if (type === undefined) {
          throw conflict("unknown_type", "This site no longer has this kind of page.");
        }

        // Where the draft is, and what the save began from.
        const held =
          row.release_id === null ? null : { id: row.release_id, name: String(row.release_name) };
        if (who.kind === "token" && (held === null ? release === undefined : release !== held.id)) {
          throw noRelease(held);
        }
        const moved = async (code: string, message: string) =>
          conflict(code, message, { document: await read(tx, id) });
        if (held !== null) {
          if (version !== row.version) {
            throw await moved("stale", "This page was changed while you were away.");
          }
          if (release !== undefined && release !== held.id) throw noRelease(held);
        } else if (version === undefined ? base !== row.published_revision : true) {
          // Publishing writes a revision that says so; a discard keeps the draft as another kind.
          const published =
            version === undefined ||
            row.newest_reason === "publish" ||
            row.newest_reason === "unpublish";
          throw published
            ? await moved("published", "This page was published while you were away.")
            : await moved("discarded", "The changes to this page were discarded.");
        }
        const into = held?.id ?? release;
        if (into === undefined) throw bad("release", "Name the release this goes into.");
        await enter(tx, into);

        const uid = input.uid === undefined ? row.uid : checkAddress(type, input.uid, row.uid);
        const checked = checkData(schema, type.id, sent, () =>
          [row.saved_data, row.draft_data]
            .filter((bytes) => bytes !== null)
            .map((bytes) => JSON.parse(textOf(bytes)) as unknown),
        );
        const meta = input.meta === undefined ? undefined : checkMeta(input.meta);
        await checkFree(tx, id, type.id, row.lang, uid);
        await checkPictures(tx, imageKey, checked.pictures);

        const next = row.last_draft_version + 1;
        const saved = {
          data: checked.json,
          uid,
          version: next,
          updated_by: who.id,
          updated_at: new Date().toISOString(),
        };
        await tx
          .updateTable("documents")
          .set({ last_draft_version: next })
          .where("id", "=", id)
          .execute();
        if (held === null) {
          await tx
            .insertInto("drafts")
            .values({
              ...saved,
              document_id: id,
              release_id: into,
              base_revision: row.published_revision,
              meta: meta ?? (row.saved_meta === null ? "{}" : textOf(row.saved_meta)),
            })
            .execute();
        } else {
          await tx
            .updateTable("drafts")
            .set(meta === undefined ? saved : { ...saved, meta })
            .where("document_id", "=", id)
            .execute();
        }
        return { ...(await read(tx, id)), unknown: checked.unknown };
      }),
  };
}

function noRelease(release: { id: string; name: string } | null = null): Refused {
  const message =
    release === null
      ? "Name the release this goes into."
      : `This page's draft is in ${release.name}. Name that release.`;
  return conflict("in_other_release", message, { field: "release", release });
}
