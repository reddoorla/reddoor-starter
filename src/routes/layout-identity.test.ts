import { describe, it, expect, afterEach, vi } from "vitest";

// The layout imports the whole chrome; its first transform is slow cold.
vi.setConfig({ testTimeout: 60_000 });
import { render, cleanup } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { ORGANIZATION_LOGO, SITE_NAME } from "$lib/seo";
import { loadSiteConfig } from "$lib/site-config";

// The site's name and logo reach a visitor (the footer) and a search engine
// (the home page's Organization JSON-LD) from one place, src/lib/seo.ts.

const state = vi.hoisted(() => ({
  page: { data: {}, url: new URL("https://example.com/"), params: {}, status: 200 },
}));
vi.mock("$app/navigation", () => ({ afterNavigate: vi.fn(), beforeNavigate: vi.fn() }));
vi.mock("$app/state", () => state);

const child = createRawSnippet(() => ({ render: () => "<p>page</p>" }));

async function renderAt(path: string) {
  state.page.url = new URL(path, "https://example.com");
  const { default: Layout } = await import("./+layout.svelte");
  render(Layout, { data: { isPreviewSession: false }, children: child });
}

const structuredData = () =>
  [...document.head.querySelectorAll('script[type="application/ld+json"]')].map((node) =>
    JSON.parse(node.textContent ?? ""),
  );

afterEach(cleanup);

describe("the site's identity in the root layout", () => {
  it("names the site in the footer's copyright line", async () => {
    await renderAt("/privacy");
    const footer = document.querySelector("footer")?.textContent;
    // A site that names another holder, or writes the whole line, keeps it.
    const { owner = SITE_NAME, text = `© ${new Date().getFullYear()} ${owner}` } =
      loadSiteConfig().footer;
    expect(footer).toContain(text);
    expect(footer).not.toContain("Company Name");
  });

  it("describes the organization to search engines on the home page", async () => {
    await renderAt("/?utm_source=x");
    const [organization, ...others] = structuredData();
    expect(others).toEqual([]);
    expect(organization).toMatchObject({
      "@type": "Organization",
      name: SITE_NAME,
      url: "https://example.com/",
    });
    expect(organization.logo).toBe(
      ORGANIZATION_LOGO ? `https://example.com${ORGANIZATION_LOGO}` : undefined,
    );
  });

  it("does not repeat it on other pages", async () => {
    await renderAt("/privacy");
    expect(structuredData()).toEqual([]);
  });
});
