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

async function cancel(body: ReadableStream<Uint8Array> | null): Promise<void> {
  await body?.cancel().catch(() => undefined);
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

      let response: Response;
      try {
        response = await send(address.url, {
          redirect: "manual",
          credentials: "omit",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new AssetFetchError("asset_fetch", "The file could not be fetched.");
      }
      if (response.status !== 200) {
        await cancel(response.body);
        throw new AssetFetchError("asset_status", "The file was not served with status 200.");
      }

      const contentType = (response.headers.get("content-type") ?? "").split(";")[0] ?? "";
      const type = contentType.trim().toLowerCase();
      const chunks: Uint8Array[] = [];
      let total = 0;
      const reader = response.body?.getReader();
      try {
        for (;;) {
          const next = reader ? await reader.read() : undefined;
          if (!next || next.done) break;
          total += next.value.byteLength;
          if (total > MAX_ORIGINAL_BYTES) {
            await reader?.cancel().catch(() => undefined);
            throw new AssetFetchError("asset_size", "The file is larger than the limit.");
          }
          chunks.push(next.value);
        }
      } catch (error) {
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
