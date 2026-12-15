// The pre-commit leak guard, run against a throwaway repo. Keys are generated
// here at run time, so no key-shaped string is ever committed.
import { execFileSync, spawnSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const hook = join(here, "gitleaks-staged.sh");
const config = resolve(here, "../../.gitleaks.toml");

const pick = (alphabet: string, n: number) =>
  Array.from({ length: n }, () => alphabet[randomInt(alphabet.length)]).join("");
const awsKey = () => "AKIA" + pick("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", 16);
const googleKey = () =>
  "AIza" + pick("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-", 35);

function stage(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "gitleaks-hook-"));
  execFileSync("git", ["init", "-q", dir]);
  copyFileSync(config, join(dir, ".gitleaks.toml"));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  execFileSync("git", ["add", "-A"], { cwd: dir });
  const run = spawnSync("sh", [hook], { cwd: dir, encoding: "utf8" });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

// The first case downloads the pinned gitleaks release into ~/.cache.
describe("pre-commit gitleaks hook", { timeout: 120_000 }, () => {
  it("blocks a staged AWS key and never prints it", () => {
    const key = awsKey();
    const run = stage({ "src/lib/aws.ts": `export const id = "${key}";\n` });
    expect(run.status).toBe(1);
    expect(run.output).toContain("aws-access-token");
    expect(run.output).not.toContain(key);
  });

  it("blocks an AWS key even inside an allowlisted page capture", () => {
    const key = awsKey();
    const run = stage({
      "matching/spec/capture/files/example.com/__analytics.js": `var a="${key}";\n`,
    });
    expect(run.status).toBe(1);
    expect(run.output).not.toContain(key);
  });

  it("lets a known-public Google key in a page capture through", () => {
    const run = stage({
      "matching/spec/capture/files/example.com/__analytics.js": `var k="${googleKey()}";\n`,
    });
    expect(run.output).not.toContain("leaks found");
    expect(run.status).toBe(0);
  });

  it("blocks the same Google key outside the capture paths", () => {
    const key = googleKey();
    const run = stage({ "src/lib/maps.ts": `export const maps = "${key}";\n` });
    expect(run.status).toBe(1);
    expect(run.output).not.toContain(key);
  });

  it("lets a clean change through", () => {
    const run = stage({ "src/lib/x.ts": "export const x = 1;\n" });
    expect(run.status).toBe(0);
  });
});
