import { createClient, type Client } from "@libsql/client";
import { Kysely } from "kysely";
import { LibsqlDialect } from "./dialect.ts";
import type { Database } from "./schema.ts";

export interface Db {
  kysely: Kysely<Database>;
  client: Client;
  /**
   * Advisory. It makes migrate() refuse; it does not stop a Kysely write on a
   * file: database. Remotely the read-only token is the control.
   */
  readOnly: boolean;
  close(): Promise<void>;
}

export interface OpenDbOptions {
  url: string;
  authToken?: string;
  readOnly?: boolean;
}

const IN_MEMORY =
  "In-memory databases are not supported: two connections to one in-memory database do not share data. Use a file: URL.";
const BAD_FILE =
  "Unsupported file: database URL. Use file: followed by a plain path to the database file, with no host, query or fragment.";
const BAD_URL =
  "Unsupported database URL. Use file:<path>, libsql://<host>, or http:// on 127.0.0.1, localhost or [::1] for a local server. Pass the token as authToken, not in the URL; the only query allowed is tls=1, or tls=0 on a local host.";
const NOT_A_STRING = "The database URL must be a string.";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

// Every refusal is one of the fixed messages above. None echoes any part of
// the URL, which may hold a token.
function hasControl(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

// Returns the path the client is given, as file:<path>.
function checkFileUrl(url: string): string {
  let rest = url.slice("file:".length);
  if (rest.startsWith("//")) {
    const slash = rest.indexOf("/", 2);
    const authority = slash === -1 ? rest.slice(2) : rest.slice(2, slash);
    if (authority !== "" && authority !== "localhost") throw new Error(BAD_FILE);
    rest = slash === -1 ? "" : rest.slice(slash);
    if (rest.startsWith("//")) throw new Error(BAD_FILE);
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    throw new Error(BAD_FILE);
  }
  if (decoded.trim() === "" || /:memory:/i.test(decoded) || /mode=memory/i.test(decoded)) {
    throw new Error(IN_MEMORY);
  }
  if (/[?#]/.test(rest) || hasControl(decoded) || /^[a-z][a-z0-9+.-]*:/i.test(decoded)) {
    throw new Error(BAD_FILE);
  }
  return `file:${rest}`;
}

// Returns the URL the client is given, rebuilt from the parsed parts, so the
// client never parses text this function did not.
function checkServerUrl(url: string): string {
  if (!url.startsWith("libsql://") && !url.startsWith("http://")) throw new Error(BAD_URL);
  // Printable ASCII only, and no '@', '\\' or '%': the client decodes the host
  // after this check, and new URL() strips tabs and newlines and encodes other
  // characters, so none of those may reach it.
  if (!/^[\x21-\x7e]*$/.test(url) || /[@\\%]/.test(url)) throw new Error(BAD_URL);
  let parsed: URL;
  try {
    parsed = new URL(url);
    // The client rebuilds the URL as https:, where a host is parsed more
    // strictly (libsql://x.1 is fine here and an invalid IPv4 address there),
    // and Node's error for that carries the whole input.
    new URL(`https://${parsed.host}`);
  } catch {
    throw new Error(BAD_URL);
  }
  const loopback = LOOPBACK_HOSTS.has(parsed.hostname);
  const ok =
    parsed.hostname !== "" &&
    !url.includes("#") &&
    (parsed.pathname === "" || parsed.pathname === "/") &&
    (parsed.search === "" ||
      // The client refuses tls=1 on http: with its own error, so we refuse it first.
      (parsed.search === "?tls=1" && parsed.protocol === "libsql:") ||
      (parsed.search === "?tls=0" && loopback)) &&
    (parsed.protocol === "libsql:" || loopback);
  if (!ok) throw new Error(BAD_URL);
  return `${parsed.protocol}//${parsed.host}${parsed.search}`;
}

/**
 * Checks a database URL and returns the one the client is given. Exported for
 * the tests; openDb is the only caller.
 */
export function canonicalDbUrl(url: unknown): string {
  if (typeof url !== "string") throw new TypeError(NOT_A_STRING);
  if (url === ":memory:") throw new Error(IN_MEMORY);
  return url.startsWith("file:") ? checkFileUrl(url) : checkServerUrl(url);
}

// Whitespace, or a control character (U+0000 to U+001F, U+007F). The value
// itself is never put in the message.
function hasWhitespaceOrControl(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f || /\s/.test(character)) return true;
  }
  return false;
}

function checkToken(token: unknown): string {
  if (typeof token !== "string") throw new TypeError("authToken must be a string.");
  const trimmed = token.trim();
  if (trimmed === "" || hasWhitespaceOrControl(trimmed)) {
    throw new Error("authToken contains whitespace or control characters.");
  }
  return trimmed;
}

export function openDb(options: OpenDbOptions): Db {
  const url = canonicalDbUrl(options.url);
  const authToken = options.authToken === undefined ? undefined : checkToken(options.authToken);

  // concurrency: 1 keeps every query on one SQLite connection (see dialect.ts).
  const client = createClient(
    authToken !== undefined ? { url, authToken, concurrency: 1 } : { url, concurrency: 1 },
  );
  const kysely = new Kysely<Database>({ dialect: new LibsqlDialect(client) });

  return {
    kysely,
    client,
    readOnly: options.readOnly ?? false,
    close: async () => {
      try {
        await kysely.destroy();
      } finally {
        if (!client.closed) client.close();
      }
    },
  };
}
