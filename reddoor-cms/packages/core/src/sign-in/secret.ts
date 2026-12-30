// The site's secrets, and the keys made from it. Rule 7 of docs/tasks/11-mail.md.
import { createHmac, hkdfSync } from "node:crypto";

/** Whether 128 bits fit: its length times the bits of the smallest alphabet it could be from. */
function holds128Bits(code: string): boolean {
  const letters = code.replaceAll("-", "");
  const alphabets: [RegExp, number][] = [
    [/^\d*$/, 10],
    [/^(?:[\da-f]*|[\dA-F]*)$/, 16],
    [/^(?:[\da-z]*|[\dA-Z]*)$/, 36],
    [/^\w*$/, 64],
    [/^[!-~]*$/, 94],
  ];
  const size = alphabets.find(([pattern]) => pattern.test(letters))?.[1] ?? 1;
  return letters.length * Math.log2(size) >= 128;
}

/**
 * One of the site's secrets, or undefined when it has none. It throws for one that cannot hold 128
 * bits, and names it by `option`. How random it is, nobody can see from one.
 */
export function readSecret(option: string, given: string | undefined): string | undefined {
  const secret = given?.trim() ?? "";
  if (secret === "") return undefined;
  if (holds128Bits(secret)) return secret;
  throw new Error(
    `${option} must be at least 128 random bits in plain characters, such as \`openssl rand -hex 32\` gives.`,
  );
}

/** Hashes a text under a key of its own for each purpose, so no hash is good for another one. */
export type KeyedHash = (text: string) => string;

export function keyedHash(secret: string, purpose: string): KeyedHash {
  const key = Buffer.from(hkdfSync("sha256", secret, "", `reddoor-cms ${purpose}`, 32));
  return (text) => createHmac("sha256", key).update(text).digest("hex");
}
