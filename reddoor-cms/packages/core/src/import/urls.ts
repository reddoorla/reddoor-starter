// Which addresses the importer may fetch, and the file name each one is stored under.
// Not exported from the package: the fetcher and the preparer are the only callers.

export interface AssetAddress {
  url: string; // host and path only: the one address ever fetched
  path: string;
  segment: string; // the path's last part, still percent-encoded
  params: URLSearchParams;
}

const REPOSITORY = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SAFE_CHARS = /[^A-Za-z0-9._-]+/g;
const MAX_ADDRESS_LENGTH = 2_048;
// An encoded slash, backslash or NUL: a server that decodes it sees another path.
const ENCODED_BREAK = /%(?:2f|5c|00)/i;

export function isRepository(repository: unknown): repository is string {
  return typeof repository === "string" && repository.length <= 63 && REPOSITORY.test(repository);
}

export function parseAssetUrl(repository: string, raw: string): AssetAddress | undefined {
  if (!isRepository(repository) || typeof raw !== "string") return undefined;
  if (raw.length > MAX_ADDRESS_LENGTH) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:") return undefined;
  if (parsed.host !== "images.prismic.io" && parsed.host !== `${repository}.cdn.prismic.io`) {
    return undefined;
  }
  if (parsed.username !== "" || parsed.password !== "") return undefined;
  const prefix = `/${repository}/`;
  if (!parsed.pathname.startsWith(prefix)) return undefined;
  const segment = parsed.pathname.slice(prefix.length);
  if (segment === "" || segment.includes("/") || ENCODED_BREAK.test(segment)) return undefined;
  return {
    url: `https://${parsed.host}${parsed.pathname}`,
    path: parsed.pathname,
    segment,
    params: parsed.searchParams,
  };
}

// Drops the dots and hyphens at both ends. A loop, since /[.-]+$/ takes quadratic time.
function trimEnds(text: string): string {
  const isEnd = (index: number) => text[index] === "." || text[index] === "-";
  let start = 0;
  let end = text.length;
  while (isEnd(start)) start++;
  while (isEnd(end - 1)) end--;
  return text.slice(start, end);
}

// The name a stored file gets: the address's last part, made safe for a URL and
// a file system, with the id's prefix dropped and the extension kept.
export function safeFileName(segment: string, id: string): string {
  let text: string;
  try {
    text = decodeURIComponent(segment);
  } catch {
    text = segment;
  }
  if (text.startsWith(`${id}_`)) text = text.slice(id.length + 1);
  text = trimEnds(text.replace(SAFE_CHARS, "-").replace(/\.{2,}/g, "."));
  if (text.length > 100) {
    const dot = text.lastIndexOf(".");
    const extension = dot > 0 && text.length - dot < 50 ? text.slice(dot) : "";
    text = trimEnds(text.slice(0, 100 - extension.length)) + extension;
  }
  return text === "" ? "file" : text;
}
