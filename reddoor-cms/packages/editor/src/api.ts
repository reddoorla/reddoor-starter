/** What the API said. Rule 8 of docs/tasks/15-editor-app.md. */
export type Answer<T> =
  | { kind: "ok"; value: T }
  | { kind: "signedOut" }
  | { kind: "refused"; message: string }
  | { kind: "missing" }
  | { kind: "failed" };

/** Reads one address of the API. It never rejects: an aborted one is `failed`. */
export async function ask<T>(path: string, signal: AbortSignal): Promise<Answer<T>> {
  try {
    const response = await fetch(`/cms/api/v1/${path}`, { signal });
    if (response.ok) return { kind: "ok", value: (await response.json()) as T };
    if (response.status === 401) return { kind: "signedOut" };
    if (response.status === 404) return { kind: "missing" };
    if (response.status === 403) {
      const { error } = (await response.json()) as { error: { message: string } };
      return { kind: "refused", message: error.message };
    }
  } catch {
    // No connection, an abort, or an answer that is not the API's.
  }
  return { kind: "failed" };
}

/** What a screen says in place of what it could not load. A 401 has a screen of its own. */
export function trouble(answer: Answer<unknown>, missing: string): string {
  if (answer.kind === "failed") return "We couldn't load this. Check your connection.";
  if (answer.kind === "refused") return answer.message;
  return answer.kind === "missing" ? missing : "";
}
