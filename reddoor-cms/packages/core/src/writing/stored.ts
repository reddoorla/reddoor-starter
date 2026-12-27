// A page's data as it is stored, made from what was sent by going through the schema. Rules 14 to
// 18 of docs/tasks/14-writing.md. It throws nothing: a value that is not of its field's shape is
// left as it is, for the validator to refuse.
import { emptyValue } from "../schema/empty.ts";
import { isRecord, isString, own, type Dict } from "../schema/guards.ts";
import type { FieldDef, Schema } from "../schema/types.ts";
import { MAX_VALUES } from "../schema/validate.ts";

/** Its field is worked out when asked: until the validator has been by, a key can be a megabyte. */
export interface Finding {
  field: () => string;
  code: string;
  message: string;
}

/** What a page may keep and not gain. `place` is where it is and what it holds, as one text. */
export interface Odd extends Finding {
  path: () => string;
  place: () => string;
}

export interface Stored {
  data: Dict;
  pictures: { field: () => string; url: string }[];
  /** What no page may have: with it, the page could not be drawn or the site not built. */
  wrong: Finding[];
  odd: Odd[];
}

// Where a value is. `as` tells its place whatever its number: 0 for a row, the layout of a slice,
// the kind of a block, a span or a link.
interface At {
  up: At | undefined;
  key: string | number;
  as: unknown;
}

const into = (up: At | undefined, key: string | number, as: unknown = key): At => ({ up, key, as });
const line = (at: At | undefined): At[] => (at === undefined ? [] : [...line(at.up), at]);
const pathOf = (at: At | undefined): string =>
  line(at)
    .map(({ key }) => key)
    .join("/");

// The keys each kind of object has, from Prismic's types. `text` is text or null, `plain` a number
// too, and `checked` is looked at by the validator or below.
type Keys = Readonly<Record<string, "text" | "plain" | "checked">>;
const LINK: Keys = {
  link_type: "checked",
  key: "plain",
  text: "text",
  variant: "text",
  target: "text",
};
const LINKS: Readonly<Record<string, Keys>> = {
  Any: LINK,
  Web: { ...LINK, url: "checked" },
  Document: { ...LINK, id: "checked" },
  Media: {
    ...LINK,
    id: "checked",
    url: "checked",
    name: "plain",
    kind: "plain",
    size: "plain",
    width: "plain",
    height: "plain",
  },
};
const PICTURE: Keys = {
  id: "plain",
  url: "checked",
  alt: "checked",
  copyright: "plain",
  dimensions: "checked",
  edit: "checked",
};
const IMAGE_BLOCK: Keys = { ...PICTURE, type: "checked", linkTo: "checked" };
const DIMENSIONS: Keys = { width: "checked", height: "checked" };
const EDIT: Keys = { x: "plain", y: "plain", zoom: "plain", background: "plain" };
const TEXT_BLOCK: Keys = { type: "checked", text: "checked", spans: "checked", direction: "text" };
const SPAN: Keys = { type: "checked", start: "checked", end: "checked" };
const SPAN_WITH_DATA: Keys = { ...SPAN, data: "checked" };
const LABEL: Keys = { label: "checked" };
const SLICE: Keys = {
  id: "checked",
  slice_type: "checked",
  slice_label: "text",
  variation: "checked",
  version: "text",
  primary: "checked",
  items: "checked",
};

/** What the stored form needs to know beside the model. */
export interface Making {
  publicOrigin: string;
  /** A new page takes a Boolean's default. On a save, that would switch something on unasked. */
  isNew: boolean;
}

// SvelteKit reads each address of its own site while it builds, and ends at one it cannot. This
// does as its `resolve` and `prerender` do: only what starts with `//` or a scheme can be another
// site's, whatever a browser makes of a space or a `\` before it; and this origin is its own.
const BUILDING = "http://sveltekit-prerender";
function isReadable(url: string, publicOrigin: string): boolean {
  const ours = [BUILDING, publicOrigin].map((origin) => new URL(origin).host);
  try {
    const { protocol, host, pathname, hash } = new URL(url, "a:///page");
    if (protocol === "a:" && !url.startsWith("//")) {
      const read = new URL(pathname + hash, BUILDING);
      if (!pathname.startsWith("//")) decodeURI(read.pathname + read.hash);
    } else if (ours.includes(host)) decodeURI(pathname + hash);
    return true;
  } catch {
    return false;
  }
}

export function storedForm(
  schema: Schema,
  type: string,
  data: Dict,
  { publicOrigin, isNew }: Making,
): Stored {
  const pictures: Stored["pictures"] = [];
  const wrong: Finding[] = [];
  const odd: Odd[] = [];
  let added = 0;

  function refuse(at: At, message: string, code = "bad_shape"): void {
    wrong.push({ field: () => pathOf(at), code, message });
  }

  function keep(at: At, value: unknown, code: string, message: string): void {
    const slash = String(at.key).includes("/");
    odd.push({
      path: () => pathOf(at),
      field: () => pathOf(slash ? at.up : at),
      code: slash ? "bad_key" : code,
      message: slash ? "A key can't have a slash in it." : message,
      place: () =>
        JSON.stringify([line(at).map(({ as }) => as), value], (_key, part: unknown) =>
          isRecord(part)
            ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)))
            : part,
        ),
    });
  }

  // The client fills whatever looks like a link to a page, and drops or renames what else is in it.
  function noLink(value: Dict, at: At | undefined): void {
    if (value.link_type === "Document" && isString(value.id)) {
      refuse(into(at, "link_type"), "This is not a link.", "bad_key");
    }
  }

  function look(value: Dict, keys: Keys, at: At): void {
    if (own(keys, "link_type") === undefined) noLink(value, at);
    for (const [key, child] of Object.entries(value)) {
      const kind = own(keys, key);
      if (kind === undefined) {
        // Spread onto an element by a component, `onclick`, `style` or `href` would do harm.
        const message = "A link, a picture or a text can't have this.";
        keep(into(at, key), child, "bad_key", message);
      } else if (kind !== "checked" && child !== null && !isString(child)) {
        if (kind === "text" || typeof child !== "number") {
          refuse(into(at, key), "This must be text or null.");
        }
      }
    }
  }

  // `at` is where the link is; with its kind, it is the place of what it holds.
  function link(value: unknown, at: At): unknown {
    const keys = isRecord(value) ? own(LINKS, value.link_type) : undefined;
    if (!isRecord(value) || keys === undefined) return value;
    const here = { ...at, as: [at.as, value.link_type] };
    if (value.link_type === "Document") {
      // The rest is filled in when it is read.
      const kept = Object.fromEntries(
        Object.entries(value).filter(([key]) => Object.hasOwn(keys, key)),
      );
      look(kept, keys, here);
      return kept;
    }
    look(value, keys, here);
    const { url } = value;
    if (isString(url) && url !== "") {
      if (value.link_type === "Media") pictures.push({ field: () => `${pathOf(at)}/url`, url });
      else if (!isReadable(url, publicOrigin)) {
        refuse(into(at, "url"), "This address can't be read. Write a % as %25.", "bad_address");
      }
    }
    return value;
  }

  // A picture, a view of one, or an image block.
  function picture(value: Dict, keys: Keys, at: At): void {
    look(value, keys, at);
    const { url, dimensions, edit } = value;
    if (isString(url)) pictures.push({ field: () => `${pathOf(at)}/url`, url });
    if (isRecord(dimensions)) look(dimensions, DIMENSIONS, into(at, "dimensions"));
    if (isRecord(edit)) look(edit, EDIT, into(at, "edit"));
    else if (edit !== undefined && edit !== null) {
      refuse(into(at, "edit"), "A picture's edit must be an object.");
    }
  }

  function image(value: unknown, at: At): void {
    if (!isRecord(value)) return;
    const isView = (key: string) => !Object.hasOwn(PICTURE, key);
    const entries = Object.entries(value);
    picture(Object.fromEntries(entries.filter(([key]) => !isView(key))), PICTURE, at);
    for (const [key, view] of entries) {
      if (isView(key) && isRecord(view)) picture(view, PICTURE, into(at, key));
    }
  }

  function span(value: unknown, at: At): unknown {
    if (!isRecord(value)) return value;
    const here = { ...at, as: value.type };
    const { data } = value;
    const inside = into(here, "data");
    const isLink = value.type === "hyperlink";
    look(value, isLink || value.type === "label" ? SPAN_WITH_DATA : SPAN, here);
    if (value.type === "label" && isRecord(data)) look(data, LABEL, inside);
    return isLink ? { ...value, data: link(data, inside) } : value;
  }

  function block(value: unknown, at: At): unknown {
    if (!isRecord(value)) return value;
    const here = { ...at, as: value.type };
    if (value.type !== "image") {
      look(value, TEXT_BLOCK, here);
      const spans = into(here, "spans");
      return Array.isArray(value.spans)
        ? { ...value, spans: value.spans.map((one, index) => span(one, into(spans, index, 0))) }
        : value;
    }
    // Prismic's asTree takes a block with one of these for a text or a list, and reads on.
    for (const key of ["text", "spans", "items"]) {
      if (Object.hasOwn(value, key)) {
        refuse(into(here, key), "An image block has no text.", "bad_key");
      }
    }
    picture(value, IMAGE_BLOCK, here);
    const { linkTo } = value;
    if (!isRecord(linkTo)) return value;
    const there = into(here, "linkTo");
    if (own(LINKS, linkTo.link_type) === undefined) {
      keep(there, linkTo, "bad_shape", "A link's link_type must be Any, Web, Document or Media.");
    }
    return { ...value, linkTo: link(linkTo, there) };
  }

  function rows(defs: Readonly<Record<string, FieldDef>>, value: unknown, at: At): unknown {
    if (!Array.isArray(value)) return value;
    return value.map((row: unknown, index) =>
      isRecord(row) ? fields(defs, row, into(at, index, 0)) : row,
    );
  }

  function slice(value: unknown, at: At): unknown {
    if (!isRecord(value)) return value;
    const { slice_type, variation, primary = {}, items = [] } = value;
    const model = own(own(schema.slices, slice_type)?.variations, variation);
    if (model === undefined) return value;
    const here = { ...at, as: [slice_type, variation] };
    look(value, SLICE, here);
    return {
      ...value,
      primary: isRecord(primary)
        ? fields(model.primary, primary, into(here, "primary"))
        : (primary as unknown),
      items: rows(model.items, items, into(here, "items")),
    };
  }

  function field(def: FieldDef, value: unknown, at: At): unknown {
    switch (def.type) {
      case "Group":
        return rows(def.config.fields, value, at);
      case "Slices":
        return Array.isArray(value)
          ? value.map((one, index) => slice(one, into(at, index)))
          : value;
      case "StructuredText":
        return Array.isArray(value)
          ? value.map((one, index) => block(one, into(at, index)))
          : value;
      case "Link":
        return link(value, at);
      case "Image":
        image(value, at);
        return value;
      case "UID":
        if (value !== null) {
          keep(at, value, "bad_body", "Give the address as uid, beside data.");
        }
        return value;
      default:
        return value;
    }
  }

  // Every field that is left out is stored in its empty form, after those that were sent.
  function fields(defs: Readonly<Record<string, FieldDef>>, value: Dict, at: At | undefined): Dict {
    noLink(value, at);
    const filled = Object.entries(value).map(([key, child]): [string, unknown] => {
      const def = own(defs, key);
      if (def !== undefined) return [key, field(def, child, into(at, key))];
      keep(into(at, key), child, "unknown_field", "This kind of page has no such field.");
      return [key, child];
    });
    // Past the validator's own limit it has enough to refuse.
    if (added <= MAX_VALUES) {
      for (const [id, def] of Object.entries(defs)) {
        if (def.type === "UID" || Object.hasOwn(value, id)) continue;
        filled.push([id, def.type === "Boolean" && !isNew ? false : emptyValue(def)]);
        added += 1;
      }
    }
    return Object.fromEntries(filled);
  }

  const stored = fields(schema.types[type]?.fields ?? {}, data, undefined);
  return { data: stored, pictures, wrong, odd };
}
