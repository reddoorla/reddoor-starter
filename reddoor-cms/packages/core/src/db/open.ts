import { createClient, type Client } from "@libsql/client";
import { Kysely } from "kysely";
import { LibsqlDialect } from "./dialect.ts";
import type { Database } from "./schema.ts";

export interface Db {
  kysely: Kysely<Database>;
  client: Client;
  readOnly: boolean;
  close(): Promise<void>;
}

export interface OpenDbOptions {
  url: string;
  authToken?: string;
  readOnly?: boolean;
}

export function openDb(options: OpenDbOptions): Db {
  const { url } = options;
  if (url === "file::memory:" || url === ":memory:" || url.includes("mode=memory")) {
    throw new Error(
      "In-memory databases are not supported: two connections to one in-memory database do not share data. Use a file: URL.",
    );
  }
  if (!url.startsWith("file:") && !url.startsWith("libsql:")) {
    throw new Error(
      `Unsupported database URL scheme in ${JSON.stringify(url)}: use file: or libsql:`,
    );
  }

  // concurrency: 1 keeps every query on one SQLite connection, so the foreign
  // key pragma set by the dialect applies to all of them (see dialect.ts).
  const client = createClient(
    options.authToken !== undefined
      ? { url, authToken: options.authToken, concurrency: 1 }
      : { url, concurrency: 1 },
  );
  const kysely = new Kysely<Database>({ dialect: new LibsqlDialect(client) });

  return {
    kysely,
    client,
    readOnly: options.readOnly ?? false,
    close: () => kysely.destroy(),
  };
}
