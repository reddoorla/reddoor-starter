// The demo's build for the public, with `csp: PREVIEW_CSP` when WITH_CSP is set and without it when
// not: V11 of docs/tasks/16-preview.md. One config and one folder, since both are in the files' names.
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { PREVIEW_CSP } from "@reddoorla/cms-sveltekit/kit-config";

export default defineConfig({
  plugins: [
    sveltekit({
      outDir: ".svelte-kit/csp",
      alias: { $lib: "src/lib" },
      ...(process.env.WITH_CSP === undefined ? {} : { csp: PREVIEW_CSP }),
    }),
    tailwindcss(),
  ],
  ssr: { external: ["@libsql/client", "sharp"] },
});
