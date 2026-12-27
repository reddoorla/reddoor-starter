// What an address of the preview shows. Rules 3 and 4 of docs/tasks/16-preview.md.
import { sql } from "kysely";
import { DEFAULT_LOCALES, linkOf, urlOf, type ClientOptions, type Preview } from "./client.ts";

interface Row {
  id: string;
  type: string;
  lang: string;
  first: string | null;
  last: string | null;
  live_uid: string | null;
  uid: string | null;
  release_id: string;
  tags: ArrayBuffer | null;
}

const NEXT_PUBLISH = "next-publish";
const loose = new TextDecoder();

// A path or a whole address, as the text it stands for, so that %C3%A9, é and /é/ are one place.
function placeOf(address: string): string | undefined {
  try {
    const { pathname } = new URL(address.startsWith("/") ? `http://site${address}` : address);
    // Each part by itself, so that an encoded slash is no slash.
    const parts = pathname.split("/").map((part) => encodeURIComponent(decodeURIComponent(part)));
    return parts.join("/").replace(/(?<=.)\/$/, "");
  } catch {
    return undefined;
  }
}

/**
 * The release whose drafts a site's page at `path` is shown with: the one that holds the page's
 * own draft, or "Next publish" when it has none.
 */
export async function findPreview(options: ClientOptions, path: string): Promise<Preview> {
  const wanted = placeOf(path);
  // One draft is a page's own. A page to be taken off comes last: another may take its address.
  const { rows } = await sql<Row>`select d.id, d.type, d.lang, d.first_published_at as first,
      d.last_published_at as last, d.uid as live_uid,
      w.uid, w.release_id, cast(r.tags as blob) as tags
    from drafts as w join documents as d on d.id = w.document_id
    left join revisions as r on r.document_id = d.id and r.id = coalesce(d.published_revision,
      (select max(id) from revisions where document_id = d.id and reason <> 'conflict'))
    order by w.unpublish, w.updated_at desc, d.id`.execute(options.db.kysely);
  const place = {
    routes: options.routes ?? [],
    resolver: options.linkResolver,
    mainLang: (options.locales ?? DEFAULT_LOCALES)[0]?.id ?? "",
  };
  const isAt = (row: Row, uid: string | null, part: boolean): boolean => {
    const tags = row.tags === null ? [] : (JSON.parse(loose.decode(row.tags)) as string[]);
    try {
      const url = urlOf(linkOf({ ...row, uid, tags }), place);
      if (url === null || wanted === undefined || /[?#]/.test(url) !== part) return false;
      return placeOf(url) === wanted;
    } catch {
      // A site's resolver that cannot do with a page never published gives that page no address.
      return false;
    }
  };
  // The address a draft leaves is in its release too, where nothing is there any more.
  // A page comes before what a site shows on it, at an anchor or a query.
  const at = (part: boolean) =>
    rows.find((row) => isAt(row, row.uid, part)) ??
    rows.find((row) => isAt(row, row.live_uid, part));
  const own = at(false) ?? at(true);
  return { release: own?.release_id ?? NEXT_PUBLISH, page: own?.id };
}
