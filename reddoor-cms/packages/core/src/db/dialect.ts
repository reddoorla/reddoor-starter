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

// A small Kysely dialect over one @libsql/client Client. We write it rather
// than use @libsql/kysely-libsql, which pins its own @libsql/client 0.8 and
// ships a second native build beside the current 0.18 client.
//
// Two settings make it safe for the migration runner:
// - `concurrency: 1` on the client (set in open.ts) means every query goes
//   through one SQLite connection, so `PRAGMA foreign_keys` set once applies to
//   all of them. libsql's pool otherwise opens fresh connections with FKs off.
// - SQLITE_BUSY is retried here, asynchronously. libsql's local client is
//   synchronous, so a busy_timeout would block the event loop, and the lock
//   holder (another connection in this process) could never run to release it.

const BUSY_RETRY_MS = 20;
const BUSY_BUDGET_MS = 30_000;

export function isBusy(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if ((error as { code?: unknown }).code === "SQLITE_BUSY") return true;
  return error instanceof Error && /SQLITE_BUSY|database is locked/.test(error.message);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function retryBusy<T>(operation: () => Promise<T>): Promise<T> {
  const start = Date.now();
  for (;;) {
    try {
      return await operation();
    } catch (error) {
      if (!isBusy(error) || Date.now() - start >= BUSY_BUDGET_MS) throw error;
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
  #transaction: LibsqlTransaction | undefined;

  constructor(client: Client) {
    this.#client = client;
  }

  begin(transaction: LibsqlTransaction): void {
    this.#transaction = transaction;
  }

  take(): LibsqlTransaction {
    const transaction = this.#transaction;
    this.#transaction = undefined;
    if (transaction === undefined)
      throw new Error("No libSQL transaction is open on this connection");
    return transaction;
  }

  async executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
    const statement = { sql: compiled.sql, args: compiled.parameters as InArgs };
    const result =
      this.#transaction !== undefined
        ? await this.#transaction.execute(statement)
        : await retryBusy(() => this.#client.execute(statement));
    return toQueryResult<R>(result);
  }

  streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
    throw new Error("streamQuery is not supported by the libSQL dialect");
  }
}

function asLibsqlConnection(connection: DatabaseConnection): LibsqlConnection {
  if (!(connection instanceof LibsqlConnection)) {
    throw new Error("Connection was not created by the libSQL dialect");
  }
  return connection;
}

class LibsqlDriver implements Driver {
  readonly #client: Client;
  #ready: Promise<void> | undefined;

  constructor(client: Client) {
    this.#client = client;
  }

  init(): Promise<void> {
    this.#ready ??= (async () => {
      await this.#client.execute("PRAGMA busy_timeout = 0");
      await this.#client.execute("PRAGMA foreign_keys = ON");
    })();
    return this.#ready;
  }

  async acquireConnection(): Promise<DatabaseConnection> {
    await this.init();
    return new LibsqlConnection(this.#client);
  }

  async beginTransaction(connection: DatabaseConnection): Promise<void> {
    const conn = asLibsqlConnection(connection);
    conn.begin(await retryBusy(() => this.#client.transaction("write")));
  }

  async commitTransaction(connection: DatabaseConnection): Promise<void> {
    const transaction = asLibsqlConnection(connection).take();
    try {
      await transaction.commit();
    } finally {
      transaction.close();
    }
  }

  async rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    const transaction = asLibsqlConnection(connection).take();
    try {
      await transaction.rollback();
    } finally {
      transaction.close();
    }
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
