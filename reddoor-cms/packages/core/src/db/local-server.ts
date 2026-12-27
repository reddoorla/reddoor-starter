// For tests: a local sqld, found as in remote.test.ts (SQLD_BIN, or one on PATH). Never exported.
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { createServer } from "node:net";
import { delimiter, join } from "node:path";

export function findSqld(): string | undefined {
  if (process.env.SQLD_BIN) return process.env.SQLD_BIN;
  return (process.env.PATH ?? "")
    .split(delimiter)
    .filter((place) => place !== "")
    .map((place) => join(place, "sqld"))
    .find((file) => {
      try {
        accessSync(file, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (typeof address === "object" && address !== null) resolve(address.port);
        else reject(new Error("no port"));
      });
    });
  });
}

/** Starts `binary` on a free port over the folder `dir`. It is given PATH and no other variable. */
export async function startSqld(
  binary: string,
  dir: string,
): Promise<{ url: string; stop: () => Promise<void> }> {
  const port = await freePort();
  const child = spawn(binary, ["--db-path", dir, "--http-listen-addr", `127.0.0.1:${port}`], {
    env: { PATH: process.env.PATH ?? "" },
    stdio: "ignore",
  });
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  const kill = () => void child.kill("SIGTERM");
  process.once("exit", kill);
  const stop = async () => {
    process.off("exit", kill);
    kill();
    await exited;
  };
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      if ((await fetch(`${url}/health`)).ok) return { url, stop };
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) {
      await stop();
      throw new Error("sqld did not answer GET /health");
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
