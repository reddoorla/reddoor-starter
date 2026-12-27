import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

/** Where the nonce of an answer goes in the built page. */
export const NONCE = "__NONCE__";

export default defineConfig({
  base: "/cms/app/",
  plugins: [svelte()],
  // Vite puts it on every script, stylesheet and preload, and in the tag that its own loader reads.
  html: { cspNonce: NONCE },
  build: {
    // build.ts writes the files, all in one module.
    write: false,
    // The gate's policy has no `data:`, so a small picture stays a file.
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        // A path of the gate has no capital letters.
        hashCharacters: "hex",
        entryFileNames: "app-[hash].js",
        chunkFileNames: "[name]-[hash].js",
        assetFileNames: "[name]-[hash][extname]",
      },
    },
  },
});
