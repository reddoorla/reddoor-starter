import type { Client, InArgs, ResultSet, Transaction as LibsqlTransaction } from "@libsql/client";
import {
  CompiledQuery,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type DatabaseConnection,
  type DatabaseIntrospector,
  type Dialect,
  type DialectAdapter,
  type Driver,
  type Kysely,
  type QueryCompiler,
  type QueryResult,
} from "kysely";

// A small Kysely dialect over one @libsql/client Client. It is written here
// rather than taken from @libsql/kysely-libsql, which pins its own
// @libsql/client 0.8 and ships a second native build beside the current 0.18.
//
// One connection per Db: open.ts sets `concurrency: 1`, so every query runs on
// the client's one SQLite connection. A second Kysely call on the same Db waits
// for an open Kysely transaction (92 ms behind a 100 ms transaction, measured);
// it does not run beside it. A raw db.client call made while a transaction is
// open on a file: Db does not wait: the client refuses it (TRANSACTION_ACTIVE).
//
// Foreign keys: we set no pragma. A local file: connection enforces them by the
// client's default, and reconnect() keeps that. The remote server's default is
// the same, to be confirmed on hosted Turso when the demo database exists.
//
// No busy_timeout: a local file: statement runs synchronously, so a busy_timeout
// blocks the event loop for its whole length, and the lock holder may be another
// handle in this process, which can only release the lock once the loop runs.
// A busy error is retried here instead, asynchronously.
//
// After one SQLITE_BUSY the connection is poisoned: later writes on it report
// success and are lost. reconnect() heals it, so a busy error from a statement
// run outside a transaction, or from beginning one, is followed by
// healAfterBusy() before the retry or the final throw; migrate.ts does the same
// for its claim and its release. A busy error inside an open transaction is
// neither retried nor healed here: the transaction ends and the caller sees it.
//
// reconnect() closes anything open on db.client. A caller that uses
// db.client.transaction() directly must not run Kysely queries on the same Db
// beside it.

const BUSY_RETRY_MS = 20;
const BUSY_BUDGET_MS = 2_000;

export function isBusy(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "SQLITE_BUSY"
  );
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** After a busy error on a file: connection, reconnect it; a remote client needs nothing. */
export async function healAfterBusy(client: Client): Promise<void> {
  if (client.protocol === "file") await client.reconnect();
}

async function retryBusy<T>(operation: () => Promise<T>, client: Client): Promise<T> {
  const start = Date.now();
  for (;;) {
    try {
      return await operation();
    } catch (error) {
      if (!isBusy(error)) throw error;
      await healAfterBusy(client);
      if (client.protocol !== "file" || Date.now() - start >= BUSY_BUDGET_MS) throw error;
      await sleep(BUSY_RETRY_MS);
    }
  }
}

function toQueryResult<R>(result: ResultSet): QueryResult<R> {
  const rows = result.rows.map(
    (row) => Object.fromEntries(result.columns.map((name, i) => [name, row[i]])) as R,
  );
  return {
    rows,
    numAffectedRows: BigInt(result.rowsAffected),
    ...(result.lastInsertRowid !== undefined ? { insertId: result.lastInsertRowid } : {}),
  };
}

class LibsqlConnection implements DatabaseConnection {
  readonly #client: Client;
  /** Set by beginTransaction and cleared when it ends; while set, statements run inside it. */
  transaction: LibsqlTransaction | undefined;

  constructor(client: Client) {
    this.#client = client;
  }

  async executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
    const statement = { sql: compiled.sql, args: compiled.parameters as InArgs };
    // Statements inside a transaction are never retried: a busy error there
    // ends the transaction, and the caller sees it.
    const result =
      this.transaction !== undefined
        ? await this.transaction.execute(statement)
        : await retryBusy(() => this.#client.execute(statement), this.#client);
    return toQueryResult<R>(result);
  }

  streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
    throw new Error("streamQuery is not supported by the libSQL dialect");
  }
}

class LibsqlDriver implements Driver {
  readonly #client: Client;

  constructor(client: Client) {
    this.#client = client;
  }

  // Kysely requires the method; nothing is needed before the first connection.
  async init(): Promise<void> {}

  async acquireConnection(): Promise<DatabaseConnection> {
    return new LibsqlConnection(this.#client);
  }

  async beginTransaction(connection: DatabaseConnection): Promise<void> {
    (connection as LibsqlConnection).transaction = await retryBusy(
      () => this.#client.transaction("write"),
      this.#client,
    );
  }

  async commitTransaction(connection: DatabaseConnection): Promise<void> {
    const conn = connection as LibsqlConnection;
    const transaction = conn.transaction as LibsqlTransaction;
    try {
      await transaction.commit();
    } finally {
      conn.transaction = undefined;
      transaction.close();
    }
  }

  async rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    const conn = connection as LibsqlConnection;
    const transaction = conn.transaction;
    conn.transaction = undefined;
    if (transaction === undefined) return;
    try {
      if (!transaction.closed) await transaction.rollback();
    } catch {
      // A rollback error must not replace the error that caused the rollback.
    }
    transaction.close();
  }

  async releaseConnection(): Promise<void> {}

  async destroy(): Promise<void> {
    this.#client.close();
  }
}

export class LibsqlDialect implements Dialect {
  readonly #client: Client;

  constructor(client: Client) {
    this.#client = client;
  }

  createDriver(): Driver {
    return new LibsqlDriver(this.#client);
  }

  createQueryCompiler(): QueryCompiler {
    return new SqliteQueryCompiler();
  }

  createAdapter(): DialectAdapter {
    return new SqliteAdapter();
  }

  createIntrospector(db: Kysely<unknown>): DatabaseIntrospector {
    return new SqliteIntrospector(db);
  }
}
