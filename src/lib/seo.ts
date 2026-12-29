// Site-wide SEO configuration + helpers.
// PER-SITE: `/new-site` sets SITE_NAME, SITE_LOCALE and DEFAULT_OG_IMAGE;
// ORGANIZATION_LOGO is set once the site has a logo file. SITE_NAME is also the
// footer's copyright name, unless site-config's `footer.owner` says otherwise.

import { imgix, isPrismicImageUrl } from "$lib/utils/image";

export const SITE_NAME = "Reddoor";
export const SITE_LOCALE = "en_US";

/** Fallback meta description when a page has none. Empty = omit the tag —
 *  an absent description beats a generic one repeated on every result, since
 *  search engines then synthesize a snippet from the page copy instead. */
export const DEFAULT_DESCRIPTION = "";

/** Fallback social-share card for pages with no `meta_image`. Empty = no
 *  card (Twitter downgrades to a small summary). Set this to a shipped asset
 *  (e.g. "/og-default.png") per site so shares are never imageless — a
 *  Reddoor-branded default is deliberately NOT shipped, since every cloned
 *  site would then leak the Reddoor card until the owner replaced it. */
export const DEFAULT_OG_IMAGE = "";

/** The logo search engines are given, in the home page's Organization data: a
 *  root-relative static asset. Empty = no logo. Google wants at least 112x112
 *  and an image that reads on pure white, which a wide nav logo often fails, so
 *  this is its own file rather than site-config's `nav.logo`. Empty here for the
 *  same reason as DEFAULT_OG_IMAGE: a clone would leak Reddoor's. */
export const ORGANIZATION_LOGO = "";

/** Social-card canvas. Prismic og images are cropped to this exact box so a
 *  card never ships a multi-MB original, and width/height can be advertised. */
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

/**
 * Route prefixes that must never be indexed: the dev fixtures, the slice
 * simulator, and Prismic preview URLs (which canonicalize to the real page
 * anyway).
 *
 * ONE list, two consumers — robots.txt's Disallow lines and the layout's
 * `noindex` meta — because they answer different questions and only one of them
 * was being asked. `prerender = "auto"` emits the /dev/* fixtures as public
 * static HTML in the deployed build, and a robots.txt Disallow stops a crawler
 * FETCHING them but does not stop Google indexing a URL it found elsewhere and
 * listing it with no snippet. The meta tag is what actually says "not in the
 * index", and it needs the page to be crawlable to be seen at all. Keeping both
 * from one constant means adding a prefix cannot fix one and forget the other
 * (see the drift guard in seo.test.ts and robots.txt/server.test.ts).
 */
export const NOINDEX_PREFIXES = ["/dev/", "/slice-simulator", "/preview/"];

/** Whether a pathname falls under NOINDEX_PREFIXES. The trailing slash on
 *  "/dev/" is load-bearing: "/development" is a content route. */
export function isNoindexPath(pathname: string): boolean {
  return NOINDEX_PREFIXES.some((p) => pathname.startsWith(p));
}

export function isNoindexPage(pathname: string, data?: Record<string, unknown>): boolean {
  return isNoindexPath(pathname) || data?.noindex === true;
}

/** Noindex is a PRODUCTION contract, and the vite dev server must NOT enforce
 *  it: the fleet lighthouse audit scores /dev/a11y-fixtures on `vite dev`, and
 *  BOTH the robots meta and a robots.txt Disallow fail its is-crawlable audit
 *  (weight 4 of 13). Vitest also runs with DEV=true but must exercise the
 *  production contract, hence the MODE escape (vitest sets MODE to "test"). */
export const NOINDEX_ENFORCED = !import.meta.env.DEV || import.meta.env.MODE === "test";

/**
 * Compose a page's <title>: append "| SITE_NAME" for brand recall, unless the
 * title is empty, is the site name itself (the home page), or already contains
 * it (an editor-authored meta_title that mentions the brand). Falls back to the
 * bare site name when there is no page title.
 */
export function composeTitle(title: string | null | undefined): string {
  const t = title?.trim();
  if (!t) return SITE_NAME;
  if (t === SITE_NAME || t.includes(SITE_NAME)) return t;
  return `${t} | ${SITE_NAME}`;
}

/**
 * Serialize structured data for a JSON-LD script tag rendered with {@html}.
 * `<` is escaped to the < JSON escape so CMS-authored strings can never
 * close the script tag and inject markup (the `</script><script>` break-out).
 */
export function jsonLdScript(data: unknown): string {
  const json = JSON.stringify(data).replaceAll("<", "\\u003c");
  return `<script type="application/ld+json">${json}</script>`;
}

/** The origin SvelteKit gives `page.url` while prerendering, when no
 *  `paths.origin` is set (kit 3: core/postbuild/prerender.js). */
export const PRERENDER_PLACEHOLDER_ORIGIN = "http://sveltekit-prerender";

const BUILD_ORIGIN = typeof __REDDOOR_SITE_ORIGIN__ === "string" ? __REDDOOR_SITE_ORIGIN__ : null;

/**
 * The origin a page's canonical and og:url carry. Per request it is the host
 * that asked. While prerendering, kit's placeholder is replaced with Netlify's
 * production `URL` from the build; the starter does not set `paths.origin`,
 * because kit 3 would then refuse form posts from every other host.
 */
export function siteOrigin(
  url: Pick<URL, "origin"> | string,
  buildOrigin: string | null = BUILD_ORIGIN,
): string {
  const origin = typeof url === "string" ? new URL(url).origin : url.origin;
  return origin === PRERENDER_PLACEHOLDER_ORIGIN && buildOrigin ? buildOrigin : origin;
}

/**
 * Canonical URL for a page: the production origin + path with the optional
 * `/preview` route segment removed and the query string / hash dropped (so
 * `?utm_*`-tagged and previewed URLs both canonicalize to the real page).
 * The origin is {@link siteOrigin}'s.
 */
export function canonicalUrl(
  url: Pick<URL, "origin" | "pathname"> | string,
  buildOrigin: string | null = BUILD_ORIGIN,
): string {
  const u = typeof url === "string" ? new URL(url) : url;
  let path = u.pathname;
  if (path === "/preview" || path === "/preview/") {
    path = "/";
  } else if (path.startsWith("/preview/")) {
    path = path.slice("/preview".length);
  }
  return `${siteOrigin(u, buildOrigin)}${path}`;
}

export interface ResolvedOgImage {
  url: string;
  width?: number;
  height?: number;
}

/** imgix `crop` for a card cut from a portrait: find the face, and where none
 *  is found keep the top. The default, the centre, can cut through the eyes. */
export const PORTRAIT_CROP = "faces,top";

/**
 * Resolve an og:image to an absolute URL. Prismic assets are imgix-cropped to
 * the card canvas (so width/height are known and advertised); other absolute
 * URLs pass through; root-relative static assets are made absolute against the
 * page origin. Returns undefined when there is no image. `crop` says which part
 * of a Prismic image to keep (imgix's `crop`); unset is the centre.
 */
export function resolveOgImage(
  image: string | null | undefined,
  origin: string,
  crop?: string,
): ResolvedOgImage | undefined {
  if (!image) return undefined;
  // Alias the string before the type-guard call: `isPrismicImageUrl`'s
  // `url is string` predicate would otherwise narrow `image` to `never` in
  // the fallback branch (it's already string). `src` is not narrowed.
  const src = image;
  if (isPrismicImageUrl(image)) {
    return {
      url: imgix(image, {
        w: OG_IMAGE_WIDTH,
        h: OG_IMAGE_HEIGHT,
        fit: "crop",
        ...(crop ? { crop } : {}),
      }),
      width: OG_IMAGE_WIDTH,
      height: OG_IMAGE_HEIGHT,
    };
  }
  try {
    const parsed = new URL(src);
    // Only http(s) belongs in og:image — reject a CMS value that parses as
    // javascript:/data:/etc. rather than emitting it as a card URL.
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return undefined;
    }
    return { url: parsed.toString() };
  } catch {
    // Root-relative static asset, e.g. /og-default.png.
    return { url: `${origin}${src.startsWith("/") ? "" : "/"}${src}` };
  }
}

export interface OrganizationInput {
  name: string;
  url: string;
  /** e.g. "LocalBusiness", "MedicalBusiness", "HomeAndConstructionBusiness".
   *  Pick the most specific type that fits: https://schema.org/Organization */
  type?: string;
  logo?: string;
  telephone?: string;
  /** Social/profile URLs (Instagram, LinkedIn, ...) for the sameAs field. */
  sameAs?: string[];
  address?: {
    streetAddress: string;
    addressLocality: string;
    addressRegion: string;
    postalCode: string;
    addressCountry?: string;
  };
}

/** Minimal Organization structured data. Only provided fields are emitted. */
export function organizationJsonLd(input: OrganizationInput): object {
  const { type, address, sameAs, ...rest } = input;
  return {
    "@context": "https://schema.org",
    "@type": type ?? "Organization",
    ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v != null && v !== "")),
    ...(sameAs && sameAs.length > 0 ? { sameAs } : {}),
    ...(address
      ? {
          address: {
            "@type": "PostalAddress",
            addressCountry: "US",
            ...address,
          },
        }
      : {}),
  };
}

/**
 * The structured data a page carries: the organization's name, address on the
 * web and logo on the home page, nothing elsewhere. Google asks for it on one
 * page, not all: https://developers.google.com/search/docs/appearance/structured-data/organization
 */
export function siteJsonLd(url: Pick<URL, "origin" | "pathname">): object | undefined {
  if (url.pathname !== "/") return undefined;
  const origin = siteOrigin(url);
  return organizationJsonLd({
    name: SITE_NAME,
    url: canonicalUrl(url),
    logo: ORGANIZATION_LOGO && `${origin}${ORGANIZATION_LOGO}`,
  });
}
