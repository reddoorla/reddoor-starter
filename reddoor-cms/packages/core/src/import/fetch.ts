import { MAX_ORIGINAL_BYTES } from "../media/clean.ts";
import { parseAssetUrl } from "./urls.ts";

export interface FetchedAsset {
  bytes: Uint8Array;
  contentType: string;
}

export interface AssetFetcher {
  fetch(url: string): Promise<FetchedAsset>;
}

export type FetchErrorCode = "asset_host" | "asset_status" | "asset_size" | "asset_fetch";

export class AssetFetchError extends Error {
  readonly code: FetchErrorCode;

  constructor(code: FetchErrorCode, message: string) {
    super(message);
    this.name = "AssetFetchError";
    this.code = code;
  }
}

export interface AssetFetcherOptions {
  repository: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number; // 30_000
}

const DEFAULT_TIMEOUT_MS = 30_000;

// Not awaited: a cancel may never settle.
function cancel(body: { cancel(): Promise<void> } | null | undefined): void {
  body?.cancel().catch(() => undefined);
}

export function createAssetFetcher(options: AssetFetcherOptions): AssetFetcher {
  const { repository } = options;
  const send = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async fetch(url: string): Promise<FetchedAsset> {
      const address = parseAssetUrl(repository, url);
      if (!address) {
        throw new AssetFetchError("asset_host", "This address is not one of the site's assets.");
      }

      const signal = AbortSignal.timeout(timeoutMs);
      const expired = new Promise<never>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("timed out")));
      });
      expired.catch(() => undefined);

      let response: Response;
      try {
        response = await send(address.url, {
          redirect: "manual",
          credentials: "omit",
          signal,
        });
      } catch {
        throw new AssetFetchError("asset_fetch", "The file could not be fetched.");
      }
      if (response.status !== 200) {
        cancel(response.body);
        throw new AssetFetchError("asset_status", "The file was not served with status 200.");
      }

      const contentType = (response.headers.get("content-type") ?? "").split(";")[0] ?? "";
      const type = contentType.trim().toLowerCase();
      const chunks: Uint8Array[] = [];
      let total = 0;
      const reader = response.body?.getReader();
      try {
        for (;;) {
          // A body that ignores the signal still ends at the time-out.
          const next = reader ? await Promise.race([reader.read(), expired]) : undefined;
          if (!next || next.done) break;
          total += next.value.byteLength;
          if (total > MAX_ORIGINAL_BYTES) {
            throw new AssetFetchError("asset_size", "The file is larger than the limit.");
          }
          chunks.push(next.value);
        }
      } catch (error) {
        cancel(reader);
        if (error instanceof AssetFetchError) throw error;
        throw new AssetFetchError("asset_fetch", "The file could not be read.");
      }

      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return { bytes, contentType: type };
    },
  };
}
