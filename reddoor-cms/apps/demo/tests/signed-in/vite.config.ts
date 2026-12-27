// The demo as it is, but for one module: its createCms is the one of cms-sveltekit.ts beside this
// file, which signs a test in. It is built with no adapter and into a folder of its own, so nothing
// of it can be deployed or be mistaken for the site's build. Run by playwright.config.ts.
import { fileURLToPath } from "node:url";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    sveltekit({
      outDir: ".svelte-kit/signed-in",
      alias: {
        $lib: "src/lib",
        "@reddoorla/cms-sveltekit": fileURLToPath(new URL("./cms-sveltekit.ts", import.meta.url)),
      },
    }),
    tailwindcss(),
  ],
  ssr: { external: ["@libsql/client", "sharp"] },
});
