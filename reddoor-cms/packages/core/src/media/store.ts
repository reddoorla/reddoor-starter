import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface OriginalsStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | undefined>;
}

const KEY = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/;
// A key with no file of its own: nothing there, a directory there, or a file
// where one of its directories would be.
const ABSENT = new Set(["ENOENT", "ENOTDIR", "EISDIR"]);

function pathFor(root: string, key: string): string {
  if (key.length > 200 || !KEY.test(key)) throw new Error("Not a store key.");
  return join(root, ...key.split("/"));
}

// The file system's own message names the path on disk, so it never becomes
// the message of an error this store throws; it is kept as the cause.
async function readOrUndefined(
  file: string,
  key: string,
  verb: "read" | "stored",
): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await readFile(file));
  } catch (error) {
    if (ABSENT.has((error as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw new Error(`${key} could not be ${verb}.`, { cause: error });
  }
}

export function directoryStore(root: string): OriginalsStore {
  return {
    async put(key, bytes) {
      const file = pathFor(root, key);
      let existing = await readOrUndefined(file, key, "stored");
      let failure: unknown;
      if (!existing) {
        const temporary = join(dirname(file), `${randomUUID()}.tmp`);
        try {
          await mkdir(dirname(file), { recursive: true });
          await writeFile(temporary, bytes, { flag: "wx" });
          // link() never replaces: of two writers, one creates the key and the
          // other finds it there.
          await link(temporary, file);
          return;
        } catch (error) {
          failure = error;
        } finally {
          await rm(temporary, { force: true }).catch(() => undefined);
        }
        existing = await readOrUndefined(file, key, "stored").catch(() => undefined);
      }
      if (existing && Buffer.from(existing).equals(Buffer.from(bytes))) return;
      if (existing) throw new Error(`${key} already holds other bytes.`);
      throw new Error(`${key} could not be stored.`, { cause: failure });
    },
    async get(key) {
      return readOrUndefined(pathFor(root, key), key, "read");
    },
  };
}
