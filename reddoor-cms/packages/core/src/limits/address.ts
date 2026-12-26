// Where a request came from. Rule 25 of docs/tasks/08-gate.md.
import { isIP } from "node:net";

/** Netlify's own header, or "unknown": all requests without it count as one address. */
export function clientAddress(request: Request): string {
  const value = request.headers.get("x-nf-client-connection-ip") ?? "";
  return isIP(value) === 0 ? "unknown" : value.toLowerCase();
}
