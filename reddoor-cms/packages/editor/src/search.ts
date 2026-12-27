/** What the list shows, as the app's own address holds it: `/cms?q=aed&archived=true`. */
export interface Search {
  q: string;
  archived: boolean;
}

// The API refuses a longer one.
export const Q_MAX = 200;

export function readSearch(search: string): Search {
  const query = new URLSearchParams(search);
  const q = (query.get("q") ?? "").trim().slice(0, Q_MAX).trim();
  return { q, archived: query.get("archived") === "true" };
}

/** The query for a search, with its "?", or nothing. The API takes the same names. */
export function writeSearch({ q, archived }: Search): string {
  const query = new URLSearchParams();
  if (q.trim() !== "") query.set("q", q.trim());
  if (archived) query.set("archived", "true");
  return query.size === 0 ? "" : `?${query}`;
}
