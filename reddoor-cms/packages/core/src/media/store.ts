import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface OriginalsStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | undefined>;
}

const KEY = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/;

function pathFor(root: string, key: string): string {
  if (key.length > 200 || !KEY.test(key)) throw new Error("Not a store key.");
  return join(root, ...key.split("/"));
}

async function readOrUndefined(file: string): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await readFile(file));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export function directoryStore(root: string): OriginalsStore {
  return {
    async put(key, bytes) {
      const file = pathFor(root, key);
      const existing = await readOrUndefined(file);
      if (existing) {
        if (Buffer.from(existing).equals(Buffer.from(bytes))) return;
        throw new Error(`${key} already holds other bytes.`);
      }
      await mkdir(dirname(file), { recursive: true });
      const temporary = join(dirname(file), `${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, bytes, { flag: "wx" });
        await rename(temporary, file);
      } finally {
        await rm(temporary, { force: true });
      }
    },
    async get(key) {
      return readOrUndefined(pathFor(root, key));
    },
  };
}
