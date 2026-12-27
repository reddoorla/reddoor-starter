// The demo as it is, but for two modules: its createCms is the one of cms-sveltekit.ts beside this
// file, which signs a test in, and its slices have one more, which draws raw HTML. It is built with no adapter and into a folder of its own, so nothing
// of it can be deployed or be mistaken for the site's build. Run by playwright.config.ts.
import { fileURLToPath } from "node:url";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { PREVIEW_CSP } from "@reddoorla/cms-sveltekit/kit-config";

const beside = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  plugins: [
    sveltekit({
      outDir: ".svelte-kit/signed-in",
      alias: {
        "$lib/slices": beside("./slices.ts"),
        $lib: "src/lib",
        "@reddoorla/cms-sveltekit": beside("./cms-sveltekit.ts"),
      },
      csp: PREVIEW_CSP,
    }),
    tailwindcss(),
  ],
  ssr: { external: ["@libsql/client", "sharp"] },
});
