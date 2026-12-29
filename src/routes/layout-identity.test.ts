import { describe, it, expect, afterEach, vi } from "vitest";

// The layout imports the whole chrome; its first transform is slow cold.
vi.setConfig({ testTimeout: 60_000 });
import { render, cleanup } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import type { SiteConfig } from "$lib/site-config";
import { ORGANIZATION_LOGO, PORTRAIT_CROP, SITE_NAME } from "$lib/seo";

// The site's name and logo reach a visitor (the footer) and a search engine
// (the home page's Organization JSON-LD) from one place, src/lib/seo.ts.

const state = vi.hoisted(() => ({
  page: {
    data: {} as Record<string, unknown>,
    url: new URL("https://example.com/"),
    params: {},
    status: 200,
  },
  footer: { socials: [] } as SiteConfig["footer"],
}));
// The site's own footer settings are its to change (a columns footer has no
// copyright line at all), so the layout is given a config of this test's.
vi.mock("$lib/site-config", async (original) => ({
  ...(await original<typeof import("$lib/site-config")>()),
  loadSiteConfig: (): SiteConfig => ({ nav: { items: [] }, footer: state.footer }),
}));
vi.mock("$app/navigation", () => ({ afterNavigate: vi.fn(), beforeNavigate: vi.fn() }));
vi.mock("$app/state", () => ({ page: state.page }));

const child = createRawSnippet(() => ({ render: () => "<p>page</p>" }));

async function renderAt(path: string, footer: Partial<SiteConfig["footer"]> = {}) {
  state.footer = { socials: [], ...footer };
  state.page.url = new URL(path, "https://example.com");
  const { default: Layout } = await import("./+layout.svelte");
  render(Layout, { data: { isPreviewSession: false }, children: child });
}

const structuredData = () =>
  [...document.head.querySelectorAll('script[type="application/ld+json"]')].map((node) =>
    JSON.parse(node.textContent ?? ""),
  );

afterEach(cleanup);

const footerText = () => document.querySelector("footer")?.textContent;

/** The page's blocks that describe this site as an organization of any type. */
const organizations = () => structuredData().filter((node) => node.name === SITE_NAME && node.url);

describe("the site's identity in the root layout", () => {
  it.each([undefined, ""])("names the site in the footer when the owner is %j", async (owner) => {
    await renderAt("/privacy", { owner });
    expect(footerText()).toContain(SITE_NAME);
    expect(footerText()).not.toContain("Company Name");
  });

  it("names the copyright holder instead where the site sets one", async () => {
    await renderAt("/privacy", { owner: "Acme Holdings" });
    expect(footerText()).toContain("Acme Holdings");
    expect(footerText()).not.toContain(SITE_NAME);
  });

  it("describes the organization to search engines once, on the home page", async () => {
    await renderAt("/?utm_source=x");
    expect(organizations()).toHaveLength(1);
    const [organization] = organizations();
    expect(organization["@type"]).toBeTruthy();
    expect(organization.url).toBe("https://example.com/");
    expect(organization.logo).toBe(
      ORGANIZATION_LOGO ? `https://example.com${ORGANIZATION_LOGO}` : undefined,
    );
  });

  it("does not repeat it on other pages", async () => {
    await renderAt("/privacy");
    expect(organizations()).toEqual([]);
  });
});

// A page whose card is cut from a headshot asks for the face by page data, the
// one way a page speaks to the head.
it("crops the share card where the page's data says to", async () => {
  state.page.data = {
    title: "Team",
    meta_image: "https://images.prismic.io/acme/head.jpg",
    meta_image_crop: PORTRAIT_CROP,
  };
  await renderAt("/team");
  state.page.data = {};
  const card = document.head.querySelector('meta[property="og:image"]')?.getAttribute("content");
  expect(new URL(card ?? "").searchParams.get("crop")).toBe(PORTRAIT_CROP);
});
