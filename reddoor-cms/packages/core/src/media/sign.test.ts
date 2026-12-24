import { describe, expect, it } from "vitest";
import { imageSignature, verifyImageSignature } from "./sign.ts";

const KEY = "test-image-key-0123456789abcdefghij";

describe("imageSignature (S1)", () => {
  it("gives the exact values the brief fixes", () => {
    expect(
      imageSignature(KEY, { id: "Z4W9e5bqstJ99Z7B", rect: "0,49,1200,630", fpX: "", fpY: "" }),
    ).toBe("cwkoqmBnOfkGyTlK5E6trc");
    expect(imageSignature(KEY, { id: "a_-1", rect: "", fpX: "0.4", fpY: "0.25" })).toBe(
      "xN-ugerrV0Kv05r9P1Jb0w",
    );
    expect(imageSignature(KEY, { id: "a_-1", rect: "1,2,3,4", fpX: "0", fpY: "1" })).toBe(
      "gQy6lnaMd9Xjo6e3XGdM9C",
    );
  });
});

describe("verifyImageSignature (S2)", () => {
  const image = { id: "Z4W9e5bqstJ99Z7B", rect: "0,49,1200,630", fpX: "", fpY: "" };
  const good = "cwkoqmBnOfkGyTlK5E6trc";

  it("accepts the signature of the image", () => {
    expect(verifyImageSignature(KEY, image, good)).toBe(true);
  });

  it("refuses each change, without throwing", () => {
    expect(verifyImageSignature(KEY, { ...image, id: "other" }, good)).toBe(false);
    expect(verifyImageSignature("another-key-0123456789abcdefghijklmn", image, good)).toBe(false);
    expect(verifyImageSignature(KEY, { ...image, rect: "0,49,1200,631" }, good)).toBe(false);
    expect(verifyImageSignature(KEY, { ...image, rect: "" }, good)).toBe(false);
    expect(verifyImageSignature(KEY, { ...image, fpX: "0.5", fpY: "0.5" }, good)).toBe(false);
    expect(verifyImageSignature(KEY, { ...image, fpX: "0.5" }, good)).toBe(false);
    expect(verifyImageSignature(KEY, { ...image, fpY: "0.5" }, good)).toBe(false);
    expect(verifyImageSignature(KEY, image, "")).toBe(false);
    expect(verifyImageSignature(KEY, image, good.slice(0, 21))).toBe(false);
    expect(verifyImageSignature(KEY, image, `${good}A`)).toBe(false);
    expect(verifyImageSignature(KEY, image, good.toLowerCase())).toBe(false);
    expect(verifyImageSignature(KEY, image, "é".repeat(22))).toBe(false);
    expect(verifyImageSignature(KEY, image, "é".repeat(11))).toBe(false);
  });
});

describe("the signed parts (S3)", () => {
  it("does not let a value move between places", () => {
    const sign = (id: string, rect: string, fpX: string, fpY: string) =>
      imageSignature(KEY, { id, rect, fpX, fpY });
    const base = sign("a", "", "0.4", "0.2");
    expect(sign("a", "", "0.4", "0.2")).toBe(base);
    expect(sign("a\n", "", "0.4", "0.2")).not.toBe(base);
    expect(sign("a", "", "0.4\n0.2", "")).not.toBe(base);
    expect(sign("a", "", "0.4", "0.2\n")).not.toBe(base);
    expect(sign("a", "\n", "0.4", "0.2")).not.toBe(base);
    expect(sign("a\n0.4", "", "", "0.2")).not.toBe(base);
  });
});
