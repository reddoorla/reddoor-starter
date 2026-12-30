// The site's secret, and the keys made from it. Rule 7 of docs/tasks/11-mail.md.
import { createHmac, hkdfSync } from "node:crypto";
import { holds128Bits } from "./setup.ts";

const WEAK =
  "secret must be at least 128 random bits in plain characters, such as `openssl rand -hex 32` gives.";

/** The secret, or undefined when the site has none. It throws for one that cannot hold 128 bits. */
export function readSecret(given: string | undefined): string | undefined {
  const secret = given?.trim() ?? "";
  if (secret === "") return undefined;
  if (!holds128Bits(secret)) throw new Error(WEAK);
  return secret;
}

/** Hashes a text under a key of its own for each purpose, so no hash is good for another one. */
export type KeyedHash = (text: string) => string;

export function keyedHash(secret: string, purpose: string): KeyedHash {
  const key = Buffer.from(hkdfSync("sha256", secret, "", `reddoor-cms ${purpose}`, 32));
  return (text) => createHmac("sha256", key).update(text).digest("hex");
}
