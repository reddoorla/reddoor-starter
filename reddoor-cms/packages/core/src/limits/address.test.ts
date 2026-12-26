import { expect, it } from "vitest";
import { clientAddress } from "./address.ts";

const NF = "x-nf-client-connection-ip";
it.each<[Record<string, string>, string]>([
  [{ [NF]: "203.0.113.9" }, "203.0.113.9"],
  [{ [NF]: "2001:DB8::1" }, "2001:db8::1"],
  [{ [NF]: "203.0.113.9", "x-forwarded-for": "198.51.100.1" }, "203.0.113.9"],
  [
    {
      "x-forwarded-for": "198.51.100.1",
      "x-real-ip": "198.51.100.1",
      "client-ip": "198.51.100.1",
      forwarded: "for=198.51.100.1",
    },
    "unknown",
  ],
  [{}, "unknown"],
  [{ [NF]: "" }, "unknown"],
  [{ [NF]: "203.0.113.9, 198.51.100.1" }, "unknown"],
  [{ [NF]: "203.0.113.9:443" }, "unknown"],
  [{ [NF]: "example.com" }, "unknown"],
])("%j", (headers, address) => {
  expect(clientAddress(new Request("https://demo.example.app/cms", { headers }))).toBe(address);
});
