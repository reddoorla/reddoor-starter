import { describe, it, expect, afterEach, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });
import { render, cleanup } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { beforeNavigate, goto, refreshAll } from "$app/navigation";

vi.mock("$app/navigation", () => ({
  afterNavigate: vi.fn(),
  beforeNavigate: vi.fn(),
  goto: vi.fn(() => Promise.resolve()),
  refreshAll: vi.fn(() => Promise.resolve()),
}));
vi.mock("$app/state", () => ({
  page: { data: {}, url: new URL("https://example.com/"), params: {}, status: 200 },
}));

const page = createRawSnippet(() => ({ render: () => "<p>page</p>" }));

afterEach(() => {
  cleanup();
  vi.mocked(goto).mockClear();
  vi.mocked(refreshAll).mockClear();
  vi.mocked(beforeNavigate).mockClear();
});

function endPreview(path: string) {
  window.history.replaceState(null, "", path);
  const event = new CustomEvent("prismicPreviewEnd", { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

describe("ending a Prismic preview on SvelteKit 3", () => {
  it("navigates with kit 3's options: reset false, never noScroll or keepFocus", async () => {
    const { default: Layout } = await import("./+layout.svelte");
    render(Layout, { data: { isPreviewSession: true }, children: page });
    // The toolbar reloads the whole page unless the event is handled.
    expect(endPreview("/preview/about").defaultPrevented).toBe(true);

    expect(goto).toHaveBeenCalledTimes(1);
    const [url, opts] = vi.mocked(goto).mock.calls[0];
    expect(String(url)).toBe(`${window.location.origin}/about`);
    expect(opts).toMatchObject({ reset: false, refreshAll: true, replace: true });
    expect(opts).not.toHaveProperty("noScroll");
    expect(opts).not.toHaveProperty("keepFocus");
  });

  it("strips a bare /preview to the home page", async () => {
    const { default: Layout } = await import("./+layout.svelte");
    render(Layout, { data: { isPreviewSession: true }, children: page });
    endPreview("/preview");

    expect(String(vi.mocked(goto).mock.calls[0][0])).toBe(`${window.location.origin}/`);
  });

  it("mounts nothing that listens when there is no preview session", async () => {
    const { default: Layout } = await import("./+layout.svelte");
    render(Layout, { data: { isPreviewSession: false }, children: page });
    endPreview("/about");

    expect(goto).not.toHaveBeenCalled();
  });
});

/** Navigates away from /preview/about the way kit reports it to
 *  `beforeNavigate`; returns whether the component cancelled it. */
function leavePreviewFor(url: string, route: string | null, params: object | null = {}) {
  const cancel = vi.fn();
  const navigation = {
    from: {
      params: { preview: "preview", uid: "about" },
      route: { id: UID_ROUTE },
    },
    to: { params, route: { id: route }, url: new URL(url, "https://example.com") },
    cancel,
  };
  for (const [callback] of vi.mocked(beforeNavigate).mock.calls) callback(navigation as never);
  return cancel.mock.calls.length > 0;
}
const UID_ROUTE = "/[[preview=preview]]/[uid]";

describe("during a Prismic preview", () => {
  const renderPreview = async () => {
    const { default: PrismicPreview } = await import("$lib/components/PrismicPreview.svelte");
    render(PrismicPreview, { repositoryName: "a-repo" });
  };

  it("refetches the page when the toolbar reports an edit", async () => {
    await renderPreview();
    const event = new CustomEvent("prismicPreviewUpdate", { cancelable: true });
    window.dispatchEvent(event);
    expect(refreshAll).toHaveBeenCalledTimes(1);
    // The toolbar reloads the whole page unless the event is handled.
    expect(event.defaultPrevented).toBe(true);
  });

  it.each([
    ["a page", "/services", UID_ROUTE, { uid: "services" }],
    ["the home page", "/", "/[[preview=preview]]", {}],
  ])("keeps a link to %s inside the preview", async (_, path, route, params) => {
    await renderPreview();
    expect(leavePreviewFor(path, route, params)).toBe(true);
    expect(String(vi.mocked(goto).mock.calls[0][0])).toBe(`https://example.com/preview${path}`);
  });

  it.each([
    ["another site", "https://other.com/x", null, null],
    ["a file on this origin", "/files/brochure.pdf", null, null],
    ["a static route", "/privacy", "/privacy", {}],
    ["a page already in the preview", "/preview/services", UID_ROUTE, { preview: "preview" }],
  ])("leaves a link to %s alone", async (_, url, route, params) => {
    await renderPreview();
    expect(leavePreviewFor(url, route, params)).toBe(false);
    expect(goto).not.toHaveBeenCalled();
  });

  it("lets the navigation that ends the preview through, and only that one", async () => {
    await renderPreview();
    endPreview("/preview/about");
    vi.mocked(goto).mockClear();
    expect(leavePreviewFor("/about", UID_ROUTE, { uid: "about" })).toBe(false);
    expect(leavePreviewFor("/services", UID_ROUTE, { uid: "services" })).toBe(true);
  });
});
