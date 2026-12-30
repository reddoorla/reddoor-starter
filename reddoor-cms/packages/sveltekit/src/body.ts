// Reads what a write sends. Rules 1 to 4 of docs/tasks/14-writing.md.
import { errorResponse, type GateContext } from "@reddoorla/cms-core";

const BODY_MAX = 1_000_000;
// Cut off sooner, a browser that is still sending sees its connection end and never the 413.
const READ_MAX = 10 * BODY_MAX;
const DEPTH_MAX = 100;
const LONE_SURROGATE = /\p{Surrogate}/u;

type Dict = Record<string, unknown>;

// The bytes of the body, or undefined once there are too many. Content-Length is not looked at: it
// can be missing or false, and the count is right either way.
async function bytesOf(request: Request, max: number): Promise<Uint8Array | undefined> {
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const part = await reader?.read();
    if (part === undefined || part.done) break;
    size += part.value.byteLength;
    if (size <= max) chunks.push(part.value);
    else chunks.length = 0;
    if (size > READ_MAX) {
      reader?.cancel().catch(() => undefined);
      break;
    }
  }
  return size > max ? undefined : Buffer.concat(chunks);
}

// The first value no table should hold: a NUL ends a text for some readers of SQLite, half a
// surrogate pair has no UTF-8, and a page with a key `__proto__` cannot be built.
function badValue(value: unknown, field: string, depth: number): Response | undefined {
  const bad = (code: string, message: string) =>
    errorResponse(400, code, message, field.slice(0, 200) || undefined);
  if (depth > DEPTH_MAX) return bad("too_deep", `Nest no deeper than ${DEPTH_MAX}.`);
  const isBad = (text: string) => text.includes("\0") || LONE_SURROGATE.test(text);
  if (typeof value === "string") {
    return isBad(value) ? bad("bad_text", "This text has a character that is none.") : undefined;
  }
  // JSON's 1e999 is Infinity here, and would be stored as null.
  if (value === Infinity || value === -Infinity)
    return bad("bad_number", "This number is too big.");
  if (typeof value !== "object" || value === null) return undefined;
  for (const [key, child] of Object.entries(value)) {
    if (key === "__proto__" || isBad(key)) return bad("bad_key", "A key in here can't be used.");
    const found = badValue(child, field === "" ? key : `${field}/${key}`, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * The body as one JSON object, or the answer that refuses it. A key given twice counts last.
 *
 * It is the one reader of a write's body, so no write can forget the second look: once the body is
 * here, who sent it is asked again, and a person who was removed, held, given a lower role or
 * turned into somebody else is refused. What is left is the moment between that look and the
 * write's own transaction (rule 18 of docs/tasks/09-sessions.md).
 */
export async function readBody(context: GateContext, max = BODY_MAX): Promise<Dict | Response> {
  const body = await readOwnBody(context.request, max);
  if (body instanceof Response) return body;
  return (await context.stillAllowed()) ?? body;
}

async function readOwnBody(request: Request, max: number): Promise<Dict | Response> {
  let body: unknown;
  try {
    const bytes = await bytesOf(request, max);
    if (bytes === undefined) {
      return errorResponse(413, "too_large", `Send at most ${max} bytes.`);
    }
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    // Cut off on its way, not UTF-8, or not JSON: the sender's to send again.
    return errorResponse(400, "bad_json", "This did not arrive as JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return errorResponse(400, "bad_body", "Send one JSON object.");
  }
  return badValue(body, "", 0) ?? (body as Dict);
}
