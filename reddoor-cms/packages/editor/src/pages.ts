import type { DocumentSummary, Schema } from "@reddoorla/cms-core";
import { ask, type Answer } from "./api.ts";
import { writeSearch, type Search } from "./search.ts";

export interface Group {
  type: string;
  label: string;
  documents: DocumentSummary[];
}

export interface List {
  /** What this answers. The address can be a question ahead of it. */
  search: Search;
  documents: DocumentSummary[];
  /** There are more pages than the API lists. */
  more: boolean;
  /** Each type's label, in the order of the models. */
  labels: ReadonlyMap<string, string>;
}

let labels: ReadonlyMap<string, string> | undefined;
let last: List | undefined;

/** The list as it was last seen, so that Back shows it at once. It is read again all the same. */
export function lastSeen(search: Search): List | undefined {
  return last !== undefined && writeSearch(last.search) === writeSearch(search) ? last : undefined;
}

/** What the list last said of one page. */
export function listed(id: string): DocumentSummary | undefined {
  return last?.documents.find((document) => document.id === id);
}

export async function readList(search: Search, signal: AbortSignal): Promise<Answer<List>> {
  const [schema, answer] = await Promise.all([
    labels === undefined ? ask<Schema>("schema", signal) : undefined,
    ask<Pick<List, "documents" | "more">>(`documents${writeSearch(search)}`, signal),
  ]);
  if (answer.kind !== "ok") return answer;
  if (schema !== undefined) {
    if (schema.kind !== "ok") return schema;
    labels = new Map(Object.values(schema.value.types).map(({ id, label }) => [id, label]));
  }
  const list = { ...answer.value, search, labels: labels ?? new Map<string, string>() };
  if (!signal.aborted) last = list;
  return { kind: "ok", value: list };
}

/** The pages by type: the models' order, then any type no model has. Within one, as they came. */
export function grouped({ documents, labels }: List): Group[] {
  const groups = new Map<string, Group>(
    [...labels].map(([type, label]) => [type, { type, label, documents: [] }]),
  );
  for (const document of documents) {
    const { type } = document;
    const group = groups.get(type) ?? { type, label: type, documents: [] };
    group.documents.push(document);
    groups.set(type, group);
  }
  return [...groups.values()].filter((group) => group.documents.length > 0);
}

/** How many pages the list holds, in words. */
export function counted({ documents, more, search }: List): string {
  if (documents.length === 0) {
    return search.q === "" ? "No pages to show." : `Nothing matches '${search.q}'.`;
  }
  const count = documents.length.toLocaleString("en-US");
  if (more) return `Showing the ${count} pages changed last. Search to find the others.`;
  return documents.length === 1 ? "1 page" : `${count} pages`;
}

const STATUS: Record<string, string> = {
  live: "Live",
  changed: "Changed",
  draft: "Draft",
  unpublished: "Unpublished",
};

/** A word that later tasks add is shown as it comes. */
export function statusWord({ status, archived }: DocumentSummary): string {
  return archived ? "Archived" : (STATUS[status] ?? status);
}

/** Where its changes are, when that is not the release that is always open. */
export function waitingIn({ release }: DocumentSummary): string {
  return release === null || release.id === "next-publish" ? "" : `In '${release.name}'`;
}

/** Who changed it last. The API gives an id; the CMS's own work is `system:` and what it was. */
export function changedBy({ changed }: DocumentSummary): string {
  return changed.by.startsWith("system:") ? "Reddoor" : changed.by;
}
