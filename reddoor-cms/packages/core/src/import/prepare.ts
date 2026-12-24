import type { Schema } from "../schema/types.ts";
import { validateDocument, type Issue } from "../schema/validate.ts";
import { isRepository, parseAssetUrl, safeFileName } from "./urls.ts";

export type Rect = readonly [x: number, y: number, width: number, height: number];

export interface PreparedDocument {
  id: string;
  type: string;
  uid: string | null;
  lang: string;
  localeGroup: string;
  firstPublishedAt: string;
  lastPublishedAt: string;
  tags: string; // JSON
  data: string; // JSON, as stored
  assets: string[]; // ids used, in the order met, each once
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
const LEFTOVER = /prismic(\.|-)io/i;
const DOCUMENT_LINK_KEYS = ["link_type", "id", "key", "text", "variant", "target"];
const STAND_IN_ORIGIN = "https://cms.invalid";

const isObject = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// A time with a zone, as Prismic writes it (+0000), stored in UTC. Undefined when it has none.
function utcTime(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = ZONED.exec(value);
  if (!match) return undefined;
  const zone = match[2] === "Z" ? "Z" : (match[2] ?? "").replace(/^([+-]\d{2})(\d{2})$/, "$1:$2");
  const time = Date.parse(`${match[1] ?? ""}${zone}`);
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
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

interface AssetState {
  id: string;
  url: string;
  path: string;
  filename: string;
  alt: string | null;
  credit: string | null;
  uses: { path: string; rect: Rect | null }[];
}

interface Run {
  repository: string;
  assets: Map<string, AssetState>;
  docAssets: string[];
}

const refusal = (code: string, path: string, message: string): Refused =>
  new Refused({ path, code, message });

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
    asset = {
      id,
      url: address.url,
      path: address.path,
      filename: safeFileName(address.segment, id),
      alt: null,
      credit: null,
      uses: [],
    };
    run.assets.set(id, asset);
  }
  const usable = (text: unknown): text is string => typeof text === "string" && text.trim() !== "";
  if (value.link_type !== "Media") {
    if (asset.alt === null && usable(value.alt)) asset.alt = value.alt;
    if (asset.credit === null && usable(value.copyright)) asset.credit = value.copyright;
  }
  asset.uses.push({ path: urlPath, rect });
  if (!run.docAssets.includes(id)) run.docAssets.push(id);

  const newUrl = `/cms/media/${id}/${asset.filename}${rect ? `?rect=${rect.join(",")}` : ""}`;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) =>
      key === "url" ? [key, newUrl] : [key, rewrite(child, `${path}/${key}`, run)],
    ),
  );
}

// Rules 17 to 19: the rewrite goes by shape. It returns new values and never changes its input.
function rewrite(value: unknown, path: string, run: Run): unknown {
  if (Array.isArray(value))
    return value.map((item, index) => rewrite(item, `${path}/${index}`, run));
  if (!isObject(value)) return value;
  if (value.link_type === "Document") {
    return Object.fromEntries(
      DOCUMENT_LINK_KEYS.filter((key) => key in value).map((key) => [key, value[key]]),
    );
  }
  if (isFile(value)) return fileObject(value, path, run);
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, rewrite(child, `${path}/${key}`, run)]),
  );
}

// Rule 16 step 3: a copy in which each url of our own starts with the stand-in origin.
function withOrigin(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withOrigin);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) =>
      key === "url" && typeof child === "string" && child.startsWith("/cms/media/")
        ? [key, `${STAND_IN_ORIGIN}${child}`]
        : [key, withOrigin(child)],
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

export function prepareDocuments(schema: Schema, repository: string, input: unknown): Prepared {
  const refusedAll = (issues: Issue[]): Prepared => ({
    issues,
    documents: [],
    assets: [],
    unknown: [],
    leftovers: [],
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

  const run: Run = { repository, assets: new Map(), docAssets: [] };
  const documents: PreparedDocument[] = [];
  const leftovers: string[] = [];
  const unknown: string[] = [];

  for (const { outer, group } of accepted) {
    const at = (path: string) =>
      path === "" ? `documents/${outer.index}` : `documents/${outer.index}/${path}`;
    const data = outer.doc.data as Obj;
    // Step 1: the validator on the data as Prismic served it.
    const first = validateDocument(schema, { type: outer.type, data: data as Obj });
    if (!first.ok) {
      for (const issue of first.errors) issues.push({ ...issue, path: at(issue.path) });
      continue;
    }
    for (const path of first.unknown) unknown.push(at(path));

    // Step 2: the rewrite.
    run.docAssets = [];
    let stored: unknown;
    try {
      stored = rewrite(data, `documents/${outer.index}`, run);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      issues.push(error.issue);
      continue;
    }

    // Step 3: the validator on the copy with the stand-in origin.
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
      { type: outer.type, data: withOrigin(stored) as Obj },
      { isOwnAsset: ownAsset },
    );
    if (!second.ok) {
      for (const issue of second.errors) issues.push({ ...issue, path: at(issue.path) });
      continue;
    }

    const found: string[] = [];
    leftoversIn(stored, `documents/${outer.index}`, found);
    leftovers.push(...found);

    documents.push({
      id: outer.id,
      type: outer.type,
      uid: outer.uid,
      lang: outer.lang,
      localeGroup: group,
      firstPublishedAt: outer.first,
      lastPublishedAt: outer.last,
      tags: JSON.stringify(outer.tags),
      data: JSON.stringify(stored),
      assets: [...run.docAssets],
    });
  }

  if (issues.length === 0 && run.assets.size > MAX_ASSETS) {
    issues.push({
      path: "documents",
      code: "too_many_assets",
      message: `At most ${MAX_ASSETS} pictures.`,
    });
  }
  if (issues.length > 0) return refusedAll(issues);

  const assets: PreparedAsset[] = [...run.assets.values()].map((asset) => ({
    id: asset.id,
    url: asset.url,
    filename: asset.filename,
    alt: asset.alt,
    credit: asset.credit,
    uses: asset.uses,
  }));
  return { issues, documents, assets, unknown, leftovers };
}
