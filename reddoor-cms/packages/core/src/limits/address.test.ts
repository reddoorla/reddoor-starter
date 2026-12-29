import { expect, it } from "vitest";
import { clientAddress, countedAddress } from "./address.ts";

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

// Rule 42 of docs/tasks/10-setup-and-passkeys.md: what a limit counts by.
it.each<[string, string | undefined]>([
  ["203.0.113.9", "203.0.113.9"],
  ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
  ["2001:DB8:0001:0002::", "2001:db8:1:2::/64"],
  ["2001:db8::1", "2001:db8:0:0::/64"],
  ["2001:db8::1:2:3:4:5", "2001:db8:0:1::/64"],
  ["::1", "0:0:0:0::/64"],
  ["::", "0:0:0:0::/64"],
  ["fe80::1%eth0", "fe80:0:0:0::/64"],
  ["1:2:3:4:5:6:203.0.113.9", "1:2:3:4::/64"],
  // An IPv4 address, however it is written, is that one and not all of them.
  ["::ffff:203.0.113.9", "203.0.113.9"],
  ["::FFFF:cb00:7109", "203.0.113.9"],
  ["0:0:0:0:0:ffff:1.2.3.4", "1.2.3.4"],
  ["::ffff:0:1", "0.0.0.1"],
  ["", undefined],
  ["unknown", undefined],
  ["203.0.113.9, 1.2.3.4", undefined],
])("counts %s as %s", (given, counted) => {
  expect(countedAddress(new Request("https://a.example", { headers: { [NF]: given } }))).toBe(
    counted,
  );
});
