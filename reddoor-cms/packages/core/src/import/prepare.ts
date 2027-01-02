import { messageOf } from "../schema/messages.ts";
import type { Schema } from "../schema/types.ts";
import { HIDDEN_CHARACTER, validateDocument, type Issue } from "../schema/validate.ts";
import { withoutHidden } from "./clean.ts";
import { isRepository, parseAssetUrl, safeFileName } from "./urls.ts";

export type Rect = readonly [x: number, y: number, width: number, height: number];

export interface PreparedDocument {
  id: string;
  type: string;
  uid: string | null;
  lang: string;
  localeGroup: string;
  alternates: string[]; // the ids of its translations
  firstPublishedAt: string;
  lastPublishedAt: string;
  tags: string; // JSON
  data: string; // JSON, as stored
  assets: string[]; // ids used, in the order met, each once
  pictures: PreparedAsset[]; // the same, with what this document alone says of each
}

export interface PreparedAsset {
  id: string;
  url: string;
  filename: string;
  alt: string | null;
  credit: string | null;
  uses: { path: string; rect: Rect | null }[];
}

export interface Prepared {
  issues: Issue[]; // the validator's type: { path, code, message }
  documents: PreparedDocument[];
  assets: PreparedAsset[];
  unknown: string[];
  leftovers: string[];
  cleaned: string[]; // the path of each string that lost a hidden character
}

export const MAX_DOCUMENTS = 2_000;
export const MAX_ASSETS = 5_000;

type Obj = Record<string, unknown>;

// What a file's address may carry: the size parameters, and no other.
const PARAMETERS = new Set(["rect", "auto", "w", "h"]);
const RECT = /^(\d{1,5}),(\d{1,5}),(\d{1,5}),(\d{1,5})$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const UID = /^[\p{L}\p{N}._~-]{1,256}$/u;
const LANG = /^[A-Za-z0-9-]{1,64}$/;
const ZONED = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})$/;
const YEAR = /^\d{4}-/;
const LEFTOVER = /prismic(\.|-)io/i;
const DOCUMENT_LINK_KEYS = ["link_type", "id", "key", "text", "variant", "target"];
const STAND_IN_HOST = "cms.invalid";
const STAND_IN_ORIGIN = `https://${STAND_IN_HOST}`;
// What an address with no host of its own is read against.
const SITE = "https://site.invalid";
const OTHER_SITE = "https://other.invalid";
// Prismic serves a handful of alternates; each one costs a query in the import.
export const MAX_ALTERNATES = 200;

const isObject = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Rule 9, after the cleaning: a tag the cleaning made empty goes, and of two it made equal one stays.
// A tag that came in equal, or empty, is left as it came: two equal ones are both kept.
function tidyTags(before: readonly string[], after: readonly string[]): string[] {
  // What the cleaning made, each value once: a list of 200,000 is read in one pass.
  const made = new Set<string>();
  after.forEach((tag, n) => {
    if (tag !== before[n] && tag !== "") made.add(tag);
  });
  const kept = new Set<string>();
  const out: string[] = [];
  after.forEach((tag, n) => {
    if (tag === before[n]) {
      // Unchanged, but the cleaning made another one of it: that one stays, not this.
      if (!made.has(tag)) out.push(tag);
    } else if (tag !== "" && !kept.has(tag)) {
      kept.add(tag);
      out.push(tag);
    }
  });
  return out;
}

// A time with a zone, as Prismic writes it (+0000), stored in UTC. Undefined when it has none,
// when its day is not in the calendar (Date.parse shifts 02-30 to 03-02), or when its year in UTC
// is outside 0000 to 9999.
function utcTime(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = ZONED.exec(value);
  if (!match) return undefined;
  const zone = match[2] === "Z" ? "Z" : (match[2] ?? "").replace(/^([+-]\d{2})(\d{2})$/, "$1:$2");
  const local = match[1] ?? "";
  const time = Date.parse(`${local}${zone}`);
  if (Number.isNaN(time)) return undefined;
  const day = new Date(`${local.slice(0, 10)}T00:00Z`).getUTCDate();
  if (day !== Number(local.slice(8, 10))) return undefined;
  const utc = new Date(time).toISOString();
  return YEAR.test(utc) ? utc : undefined;
}

interface Outer {
  index: number;
  doc: Obj;
  id: string;
  type: string;
  uid: string | null;
  lang: string;
  tags: string[];
  first: string;
  last: string;
  alternates: string[];
}

// Rule 13: the outer keys of one document. A failure is one issue, and the document is skipped.
function outerKeys(raw: unknown, index: number): Outer | Issue {
  const bad = (key: string): Issue => ({
    path: key === "" ? `documents/${index}` : `documents/${index}/${key}`,
    code: "bad_document",
    message: "A document has a field that is missing or not of its type.",
  });
  if (!isObject(raw)) return bad("");
  const { id, type, uid, lang, tags, first_publication_date, last_publication_date } = raw;
  if (typeof id !== "string" || !ID.test(id)) return bad("id");
  if (typeof type !== "string") return bad("type");
  if (!(uid === undefined || uid === null || (typeof uid === "string" && UID.test(uid)))) {
    return bad("uid");
  }
  if (typeof lang !== "string" || !LANG.test(lang)) return bad("lang");
  if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === "string")) return bad("tags");
  const first = utcTime(first_publication_date);
  if (first === undefined) return bad("first_publication_date");
  const last = utcTime(last_publication_date);
  if (last === undefined) return bad("last_publication_date");
  const alternates = raw.alternate_languages;
  if (
    !Array.isArray(alternates) ||
    alternates.length > MAX_ALTERNATES ||
    !alternates.every(
      (alternate) =>
        isObject(alternate) && typeof alternate.id === "string" && ID.test(alternate.id),
    )
  ) {
    return bad("alternate_languages");
  }
  return {
    index,
    doc: raw,
    id,
    type,
    uid: typeof uid === "string" ? uid : null,
    lang,
    tags: tags as string[],
    first,
    last,
    alternates: alternates.map((alternate) => String((alternate as Obj).id)),
  };
}

// Rule 15: the smallest, by plain string sort, of the document's id and its alternates' ids.
function localeGroupOf(own: Outer): string {
  let smallest = own.id;
  for (const id of own.alternates) if (id < smallest) smallest = id;
  return smallest;
}

// Stops the rewrite at the first refusal of a document.
class Refused {
  readonly issue: Issue;

  constructor(issue: Issue) {
    this.issue = issue;
  }
}

interface Run {
  repository: string;
  assets: Map<string, { path: string; filename: string }>; // every document's
  pictures: Map<string, PreparedAsset>; // this document's
  foreign: Issue[]; // this document's addresses inside a file that leave the site: each is listed
}

const refusal = (code: string, path: string, message: string): Refused =>
  new Refused({ path, code, message });

// An alt text or a credit as it is stored. SQLite's text ends at a NUL for some readers, and a
// lone surrogate is refused by one driver and replaced by the other. Null when nothing is left.
function storedText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\p{Cs}/gu, "\uFFFD").replaceAll("\u0000", "");
  return text.trim() === "" ? null : text;
}

function isFile(value: Obj): boolean {
  return (
    typeof value.url === "string" &&
    value.url !== "" &&
    (value.link_type === "Media" || isObject(value.dimensions))
  );
}

// Rule 19 to 22: a file, by its address. Each refusal is the first that applies, in order.
function fileObject(value: Obj, path: string, run: Run): Obj {
  const urlPath = `${path}/url`;
  const address = parseAssetUrl(run.repository, String(value.url));
  if (!address)
    throw refusal("asset_host", urlPath, "This address is not one of the site's assets.");
  const id = value.id;
  if (typeof id !== "string" || !ID.test(id)) {
    throw refusal(
      "bad_asset_id",
      urlPath,
      "A picture needs an id made of letters, digits, '_' and '-'.",
    );
  }
  for (const key of address.params.keys()) {
    if (!PARAMETERS.has(key))
      throw refusal(
        "bad_param",
        urlPath,
        "This address has a parameter that could change the picture.",
      );
  }
  const rects = address.params.getAll("rect");
  let rect: Rect | null = null;
  if (rects.length > 1) throw refusal("bad_rect", urlPath, "A crop is given more than once.");
  if (rects.length === 1) {
    const match = RECT.exec(rects[0] ?? "");
    if (!match) throw refusal("bad_rect", urlPath, "A crop is four whole numbers.");
    const [x = 0, y = 0, width = 0, height = 0] = (match ?? []).slice(1).map(Number);
    if (width === 0 || height === 0)
      throw refusal("bad_rect", urlPath, "A crop has no width or height.");
    rect = [x, y, width, height];
  }
  let asset = run.assets.get(id);
  if (asset && asset.path !== address.path) {
    throw refusal("asset_conflict", urlPath, "This picture id is used with another file.");
  }
  if (!asset) {
    if (run.assets.size >= MAX_ASSETS)
      throw refusal("too_many_assets", "documents", `At most ${MAX_ASSETS} pictures.`);
    asset = { path: address.path, filename: safeFileName(address.segment, id) };
    run.assets.set(id, asset);
  }
  let picture = run.pictures.get(id);
  if (!picture) {
    const { filename } = asset;
    picture = { id, url: address.url, filename, alt: null, credit: null, uses: [] };
    run.pictures.set(id, picture);
  }
  if (value.link_type !== "Media") {
    picture.alt ??= storedText(value.alt);
    picture.credit ??= storedText(value.copyright);
  }
  picture.uses.push({ path: urlPath, rect });

  const newUrl = `/cms/media/${id}/${asset.filename}${rect ? `?rect=${rect.join(",")}` : ""}`;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) =>
      key === "url"
        ? [key, newUrl]
        : // An image block's linkTo is a link, and may go anywhere a link may.
          [key, rewrite(child, `${path}/${key}`, run, key !== "linkTo")],
    ),
  );
}

// Rules 17 to 19: the rewrite goes by shape. It returns new values and never changes its input.
// Inside a file, a file's own address is rewritten. Any other url there must stay on the site:
// Prismic serves none, and stored it could load from anywhere.
function rewrite(value: unknown, path: string, run: Run, inFile = false): unknown {
  if (Array.isArray(value))
    return value.map((item, index) => rewrite(item, `${path}/${index}`, run, inFile));
  if (!isObject(value)) return value;
  if (value.link_type === "Document") {
    return Object.fromEntries(
      // Walked like any other value: a link's keys are words, but the input may put anything there.
      DOCUMENT_LINK_KEYS.filter((key) => key in value).map((key) => [
        key,
        rewrite(value[key], `${path}/${key}`, run, inFile),
      ]),
    );
  }
  if (isFile(value)) return fileObject(value, path, run);
  if (inFile && typeof value.url === "string" && !staysOnSite(value.url)) {
    const message = "This address is not one a site can have.";
    run.foreign.push({ path: `${path}/url`, code: "foreign_asset", message });
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      rewrite(child, `${path}/${key}`, run, inFile),
    ]),
  );
}

// An address as a browser and the validator read it: alone when it parses alone, and against the
// site only when it does not. One parse, so that no spelling is judged twice.
function parsed(url: string): URL | undefined {
  if (URL.canParse(url)) return new URL(url);
  return URL.canParse(url, SITE) ? new URL(url, SITE) : undefined;
}

// A host without its trailing dots. A loop, since /\.+$/ takes quadratic time.
function hostOf(url: URL): string {
  let end = url.hostname.length;
  while (url.hostname[end - 1] === ".") end--;
  return url.hostname.slice(0, end);
}

// Whether an address, however it is spelled, is on the stand-in host.
function isStandIn(url: string): boolean {
  const address = parsed(url);
  return address !== undefined && hostOf(address) === STAND_IN_HOST;
}

// Whether an address has no scheme and no host of its own: read against two sites, it is on each.
function staysOnSite(url: string): boolean {
  if (URL.canParse(url)) return false;
  return [SITE, OTHER_SITE].every(
    (site) => URL.canParse(url, site) && new URL(url, site).host === new URL(site).host,
  );
}

// Rule 16 step 3: a copy in which each url of our own starts with the stand-in origin. A string
// that is an address on that host already came from the input, and is refused (rule 33).
function withOrigin(value: unknown, path: string): unknown {
  if (typeof value === "string" && isStandIn(value))
    throw refusal("foreign_asset", path, "This address is not one a site can have.");
  if (Array.isArray(value)) return value.map((item, index) => withOrigin(item, `${path}/${index}`));
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) =>
      key === "url" && typeof child === "string" && child.startsWith("/cms/media/")
        ? [key, `${STAND_IN_ORIGIN}${child}`]
        : [key, withOrigin(child, `${path}/${key}`)],
    ),
  );
}

function leftoversIn(value: unknown, path: string, found: string[]): void {
  if (typeof value === "string") {
    if (LEFTOVER.test(value)) found.push(path);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => leftoversIn(item, `${path}/${index}`, found));
    return;
  }
  if (isObject(value)) {
    for (const [key, child] of Object.entries(value)) leftoversIn(child, `${path}/${key}`, found);
  }
}

// The pictures these documents use, in the order met, each with every use. Its alt text and
// credit are the first that these documents give it.
export function picturesOf(documents: readonly PreparedDocument[]): PreparedAsset[] {
  const pictures = new Map<string, PreparedAsset>();
  for (const own of documents.flatMap((doc) => doc.pictures)) {
    const met = pictures.get(own.id);
    if (!met) {
      pictures.set(own.id, { ...own, uses: [...own.uses] });
      continue;
    }
    met.alt ??= own.alt;
    met.credit ??= own.credit;
    for (const use of own.uses) met.uses.push(use);
  }
  return [...pictures.values()];
}

export function prepareDocuments(schema: Schema, repository: string, input: unknown): Prepared {
  const refusedAll = (issues: Issue[]): Prepared => ({
    issues,
    documents: [],
    assets: [],
    unknown: [],
    leftovers: [],
    cleaned: [],
  });
  if (!isRepository(repository)) {
    return refusedAll([
      { path: "repository", code: "bad_repository", message: "The repository name is not valid." },
    ]);
  }
  if (!Array.isArray(input)) {
    return refusedAll([
      { path: "documents", code: "bad_document", message: "The documents must be a list." },
    ]);
  }
  if (input.length > MAX_DOCUMENTS) {
    return refusedAll([
      {
        path: "documents",
        code: "too_many_documents",
        message: `At most ${MAX_DOCUMENTS} documents.`,
      },
    ]);
  }

  const issues: Issue[] = [];
  const outers: Outer[] = [];
  input.forEach((raw, index) => {
    const outer = outerKeys(raw, index);
    if ("code" in outer) issues.push(outer);
    else outers.push(outer);
  });

  // Rule 14: the three checks in their order, the first that applies to a document.
  const ids = new Set<string>();
  const addresses = new Set<string>();
  const groups = new Set<string>();
  const accepted: { outer: Outer; group: string }[] = [];
  for (const outer of outers) {
    const group = localeGroupOf(outer);
    const address = `${outer.type}\u0000${outer.uid ?? ""}\u0000${outer.lang}`;
    const clash = (key: string): Issue => ({
      path: `documents/${outer.index}/${key}`,
      code:
        key === "id" ? "duplicate_document" : key === "uid" ? "address_taken" : "locale_conflict",
      message: "Two documents in this import clash.",
    });
    if (ids.has(outer.id)) {
      issues.push(clash("id"));
      continue;
    }
    if (outer.uid !== null && addresses.has(address)) {
      issues.push(clash("uid"));
      continue;
    }
    if (groups.has(`${group}\u0000${outer.lang}`)) {
      issues.push(clash("lang"));
      continue;
    }
    ids.add(outer.id);
    if (outer.uid !== null) addresses.add(address);
    groups.add(`${group}\u0000${outer.lang}`);
    accepted.push({ outer, group });
  }

  const run: Run = { repository, assets: new Map(), pictures: new Map(), foreign: [] };
  const documents: PreparedDocument[] = [];
  const leftovers: string[] = [];
  const cleaned: string[] = [];
  const unknown: string[] = [];

  for (const { outer, group } of accepted) {
    const at = (path: string) =>
      path === "" ? `documents/${outer.index}` : `documents/${outer.index}/${path}`;
    const report = (errors: readonly Issue[]) => {
      for (const issue of errors)
        issues.push({ path: at(issue.path), code: issue.code, message: messageOf(issue) });
    };
    // Before step 1: the hidden characters go, so the validator, the rewrite and the alt texts see the clean words.
    const data = withoutHidden(outer.doc.data, at(""), cleaned) as Obj;
    // The page's own tags are stored, and published, so they lose their hidden characters too (rule 9).
    // The cleaning does not always reach them (a list past the limits is given back as it is), so a
    // sign left in one refuses the page, as the validator would refuse it in the data.
    const tags = tidyTags(outer.tags, withoutHidden(outer.tags, at("tags"), cleaned) as string[]);
    if (tags.some((tag) => HIDDEN_CHARACTER.test(tag))) {
      issues.push({
        path: at("tags"),
        code: "hidden_character",
        message: "a zero-width or invisible character is in this text",
      });
      continue;
    }
    // Step 1: the validator on the cleaned data.
    const first = validateDocument(schema, { type: outer.type, data: data as Obj });
    if (!first.ok) {
      report(first.errors);
      continue;
    }
    for (const path of first.unknown) unknown.push(at(path));

    // Step 2: the rewrite, and the copy with the stand-in origin.
    run.pictures = new Map();
    run.foreign = [];
    let stored: unknown;
    let checked: unknown;
    try {
      stored = rewrite(data, at(""), run);
      if (run.foreign.length > 0) {
        for (const issue of run.foreign) issues.push(issue);
        continue;
      }
      checked = withOrigin(stored, at(""));
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      for (const issue of run.foreign) issues.push(issue);
      issues.push(error.issue);
      if (error.issue.code === "too_many_assets") break;
      continue;
    }

    // Step 3: the validator on that copy.
    const ownAsset = (url: string): boolean => {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return false;
      }
      if (parsed.origin !== STAND_IN_ORIGIN) return false;
      const match = /^\/cms\/media\/([^/]+)\/([^/]+)$/.exec(parsed.pathname);
      const asset = match ? run.assets.get(match[1] ?? "") : undefined;
      return asset !== undefined && asset.filename === match?.[2];
    };
    const second = validateDocument(
      schema,
      { type: outer.type, data: checked as Obj },
      { isOwnAsset: ownAsset },
    );
    if (!second.ok) {
      report(second.errors);
      continue;
    }

    leftoversIn(stored, at(""), leftovers);

    documents.push({
      id: outer.id,
      type: outer.type,
      uid: outer.uid,
      lang: outer.lang,
      localeGroup: group,
      alternates: outer.alternates,
      firstPublishedAt: outer.first,
      lastPublishedAt: outer.last,
      tags: JSON.stringify(tags),
      data: JSON.stringify(stored),
      assets: [...run.pictures.keys()],
      pictures: [...run.pictures.values()],
    });
  }

  if (issues.length > 0) return refusedAll(issues);
  return { issues, documents, assets: picturesOf(documents), unknown, leftovers, cleaned };
}
