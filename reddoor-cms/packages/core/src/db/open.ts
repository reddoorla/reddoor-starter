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
const TOKEN_IN_URL = "Pass the token as authToken, not in the URL.";
const LOCAL_SERVER_PREFIXES = ["http://127.0.0.1:", "http://localhost:", "http://[::1]:"];

// The scheme is the text before the first ':' (at most 16 characters). The
// message never includes the rest of the URL, which may hold a token.
function refuseScheme(url: unknown): never {
  const text = typeof url === "string" ? url : typeof url;
  const colon = text.indexOf(":");
  const scheme = (colon === -1 ? text : text.slice(0, colon)).slice(0, 16);
  throw new Error(
    `Unsupported database URL scheme ${JSON.stringify(scheme)}: use file: or libsql:`,
  );
}

function checkUrl(url: string): void {
  const accepted =
    url.startsWith("file:") ||
    url.startsWith("libsql:") ||
    LOCAL_SERVER_PREFIXES.some((prefix) => url.startsWith(prefix));
  if (!accepted) refuseScheme(url);

  if (url.startsWith("file:")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(url);
    } catch {
      throw new Error(IN_MEMORY);
    }
    const rest = decoded.slice("file:".length);
    const queryAt = rest.indexOf("?");
    const path = queryAt === -1 ? rest : rest.slice(0, queryAt);
    const query = queryAt === -1 ? "" : rest.slice(queryAt + 1);
    if (path === "" || path.includes(":memory:") || query.includes("mode=memory")) {
      throw new Error(IN_MEMORY);
    }
    return;
  }

  const queryAt = url.indexOf("?");
  if (queryAt !== -1 && /authtoken/i.test(url.slice(queryAt + 1))) {
    throw new Error(TOKEN_IN_URL);
  }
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

function checkToken(token: string): string {
  const trimmed = token.trim();
  if (trimmed === "" || hasWhitespaceOrControl(trimmed)) {
    throw new Error("authToken contains whitespace or control characters.");
  }
  return trimmed;
}

export function openDb(options: OpenDbOptions): Db {
  const { url } = options;
  checkUrl(url);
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
