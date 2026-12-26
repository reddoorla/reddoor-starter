import { loadSchema, type Db, type GateRoute, type OriginalsStore } from "@reddoorla/cms-core";
import { expect, it, vi } from "vitest";
import { createCms, type Cms } from "./create-cms.ts";

const EDITOR = "https://demo.example.app";

// The one real row is open, so a row that is not, and one that throws, stand in for the later ones.
vi.mock("./routes.ts", () => ({
  cmsRoutes: (): GateRoute[] => [
    { method: "GET", path: "/cms/x", access: "see", handler: () => new Response("in") },
    {
      method: "GET",
      path: "/cms/boom",
      access: "open",
      handler: () => {
        throw new Error("boom");
      },
    },
  ],
}));

it("createCms lets nobody in, and a gate's 500 survives an onError that throws", async () => {
  const errors: string[] = [];
  const cms = createCms({
    db: {} as Db,
    schema: loadSchema({ customTypes: [], slices: [] }),
    originals: {} as OriginalsStore,
    imageKey: "test-image-key-0123456789abcdefghij",
    publicOrigin: "https://www.example.com",
    editorOrigin: EDITOR,
    onError: (error) => {
      errors.push(String(error));
      throw new Error("from onError");
    },
  });
  const ask = async (path: string, headers: Record<string, string> = {}) => {
    const request = new Request(`${EDITOR}${path}`, { headers });
    const event = { url: new URL(request.url), request };
    return (await cms.handle({ event } as unknown as Parameters<Cms["handle"]>[0])).status;
  };
  expect([
    await ask("/cms/x"),
    await ask("/cms/x", { Cookie: "s=admin" }),
    await ask("/cms/x", { Authorization: "Bearer admin" }),
  ]).toStrictEqual([401, 401, 401]);
  expect(await ask("/cms/boom")).toBe(500);
  expect(errors).toStrictEqual(["Error: boom"]);
});

it("answers media on an editor's origin that has a port, and not on the same name without it", async () => {
  const cms = createCms({
    db: {} as Db,
    schema: loadSchema({ customTypes: [], slices: [] }),
    originals: {} as OriginalsStore,
    imageKey: "test-image-key-0123456789abcdefghij",
    publicOrigin: "https://www.example.com",
    editorOrigin: `${EDITOR}:8443`,
  });
  const byGate = async (host: string) => {
    const request = new Request(`${host}/cms/media/x`);
    const event = { url: new URL(request.url), request };
    const answer = await cms.handle({ event } as unknown as Parameters<Cms["handle"]>[0]);
    return answer.headers.has("Content-Security-Policy");
  };
  expect([await byGate(`${EDITOR}:8443`), await byGate(EDITOR)]).toStrictEqual([false, true]);
});
