/** What the API said. Rule 8 of docs/tasks/15-editor-app.md. */
export type Answer<T> =
  | { kind: "ok"; value: T }
  | { kind: "signedOut" }
  | { kind: "refused"; message: string; code?: string; field?: string | undefined }
  | { kind: "missing" }
  /** Trying again may do. With the server's words when it said any, and none when nothing came. */
  | { kind: "failed"; message?: string; code?: string };

const LOAD = "We couldn't load this. Check your connection.";
const SEND = "That didn't go through. Check your connection, then try again.";
const NO_SENSE = "The site didn't answer as it should. Try again in a minute.";
// The buttons are off until an answer comes, so on a dead connection one has to come.
const LONGEST = 30_000;

let ahead = 0;
/** The time by the server's clock, as its last answer said. The device's own may be wrong. */
export const serverNow = (): number => Date.now() + ahead;

async function request(path: string, init: RequestInit): Promise<Response> {
  const response = await fetch(`/cms/api/v1/${path}`, init);
  const at = Date.parse(response.headers.get("date") ?? "");
  if (!Number.isNaN(at)) ahead = at - Date.now();
  return response;
}

/** Reads one address of the API. It never rejects: an aborted one is `failed`. */
export async function ask<T>(path: string, signal: AbortSignal): Promise<Answer<T>> {
  try {
    const response = await request(path, { signal });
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

/**
 * Asks for something to be done, or reads what the signed-out screens need, and keeps the server's own
 * words. It never rejects. Rule 16 of docs/tasks/18-sign-in-screens.md.
 */
export async function send<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  body: unknown = {},
  signal: AbortSignal = AbortSignal.timeout(LONGEST),
): Promise<Answer<T>> {
  const headers = { "Content-Type": "application/json" };
  const sent = method === "GET" ? {} : { headers, body: JSON.stringify(body) };
  let response: Response;
  let said: unknown;
  try {
    response = await request(path, { method, signal, ...sent });
    said = await response.json().catch((error: unknown) => {
      // A page in place of JSON is an answer. One that broke off is none.
      if (!(error instanceof SyntaxError)) throw error;
    });
  } catch {
    return { kind: "failed" };
  }
  if (response.ok && said !== undefined) return { kind: "ok", value: said as T };
  const { error } = (said ?? {}) as { error?: { code: string; message: string; field?: string } };
  if (error === undefined) return { kind: "failed", message: NO_SENSE };
  const { code, message, field } = error;
  if (code === "not_signed_in") return { kind: "signedOut" };
  if (response.status >= 500 || response.status === 429) return { kind: "failed", message, code };
  return { kind: "refused", message, code, field };
}

/** What is said of a press that came to nothing. */
export function refusal(answer: Answer<unknown>): string {
  if (answer.kind === "refused") return answer.message;
  return (answer.kind === "failed" && answer.message) || SEND;
}

/** What a screen says in place of what it could not load. A 401 has a screen of its own. */
export function trouble(answer: Answer<unknown>, missing: string): string {
  if (answer.kind === "failed") return answer.message ?? LOAD;
  if (answer.kind === "refused") return answer.message;
  return answer.kind === "missing" ? missing : "";
}
