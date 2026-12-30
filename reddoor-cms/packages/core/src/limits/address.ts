// Where a request came from. Rule 28 of docs/tasks/08-gate.md.
import { isIP } from "node:net";

/** Netlify's own header, or "unknown": all requests without it count as one address. */
export function clientAddress(request: Request): string {
  const value = request.headers.get("x-nf-client-connection-ip") ?? "";
  return isIP(value) === 0 ? "unknown" : value.toLowerCase();
}

/**
 * The address as a limit counts it, or undefined when there is none to count by. A home or an
 * office is given 2^64 IPv6 addresses and may use a new one for each request, so those count as
 * one: the first 64 bits. Rules 42 and 43 of docs/tasks/10-setup-and-passkeys.md.
 */
export function countedAddress(request: Request): string | undefined {
  const address = clientAddress(request);
  if (address === "unknown") return undefined;
  if (isIP(address) === 4) return address;
  // The URL parser writes an address in one form: no zone, no dots, no zeros in front.
  const { hostname } = new URL(`http://[${address.replace(/%.*$/, "")}]`);
  const [head = "", tail] = hostname.slice(1, -1).split("::");
  const front = head === "" ? [] : head.split(":");
  const back = tail === undefined || tail === "" ? [] : tail.split(":");
  const zeros = Array.from({ length: 8 - front.length - back.length }, () => "0");
  const groups = [...front, ...zeros, ...back];
  // An IPv4 address in IPv6's clothes. By its first 64 bits it would be every other one too.
  if (groups.slice(0, 6).join(":") === "0:0:0:0:0:ffff") {
    const [high = 0, low = 0] = groups.slice(6).map((group) => Number.parseInt(group, 16));
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}
