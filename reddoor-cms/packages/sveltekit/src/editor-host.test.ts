import { describe, expect, it } from "vitest";
import { editorHostRedirect } from "./editor-host.ts";

const PUBLIC = "https://www.example.com";
const EDITOR = "https://demo.example.app";
const PREVIEW = "https://deploy-preview-1--demo.example.app";

// Tests K9: the address a request on the editor's host goes to, or undefined.
describe("editorHostRedirect (K9)", () => {
  it("sends the editor host's public pages to the public domain, whole", () => {
    const sent = (path: string) => editorHostRedirect(new URL(`${EDITOR}${path}`), EDITOR, PUBLIC);
    expect({
      root: sent("/"),
      query: sent("/contact?a=1&b=2"),
      json: sent("/cms-live.json"),
      cmsx: sent("/cmsx"),
      appx: sent("/_appx"),
      favicon: sent("/favicon.png"),
      encoded: sent("/%63ms"),
      health: sent("/health"),
      slashes: sent("//evil.example/x"),
    }).toStrictEqual({
      root: "https://www.example.com/",
      query: "https://www.example.com/contact?a=1&b=2",
      json: "https://www.example.com/cms-live.json",
      cmsx: "https://www.example.com/cmsx",
      appx: "https://www.example.com/_appx",
      favicon: "https://www.example.com/favicon.png",
      encoded: "https://www.example.com/%63ms",
      health: "https://www.example.com/health",
      slashes: "https://www.example.com//evil.example/x",
    });
  });

  it("gives an address on www.example.com for the protocol-relative path", () => {
    const sent = editorHostRedirect(new URL(`${EDITOR}//evil.example/x`), EDITOR, PUBLIC);
    expect(new URL(sent ?? "").host).toBe("www.example.com");
  });

  it("lets through the paths that are, or are under, /cms, /preview, /_app and /.netlify", () => {
    const passed = [
      "/cms",
      "/cms/media/a/b.png",
      "/preview/x",
      "/_app/immutable/a.js",
      "/.netlify/x",
    ].map((path) => editorHostRedirect(new URL(`${EDITOR}${path}`), EDITOR, PUBLIC));
    expect(passed).toStrictEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it("gives undefined on the public host and on the deploy preview's host, for every path", () => {
    const paths = [
      "/",
      "/contact?a=1&b=2",
      "/cms-live.json",
      "/cmsx",
      "/_appx",
      "/favicon.png",
      "/%63ms",
      "/health",
      "//evil.example/x",
      "/cms",
      "/cms/media/a/b.png",
      "/preview/x",
      "/_app/immutable/a.js",
      "/.netlify/x",
    ];
    const answers = [PUBLIC, PREVIEW].map((host) =>
      paths.map((path) => editorHostRedirect(new URL(`${host}${path}`), EDITOR, PUBLIC)),
    );
    expect(answers).toStrictEqual([paths.map(() => undefined), paths.map(() => undefined)]);
  });

  it("gives undefined on the editor's host with another port", () => {
    const answer = editorHostRedirect(
      new URL("https://demo.example.app:8443/contact"),
      EDITOR,
      PUBLIC,
    );
    expect(answer).toBeUndefined();
  });
});
