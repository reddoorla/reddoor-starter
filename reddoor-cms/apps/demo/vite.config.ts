import { sveltekit } from "@sveltejs/kit/vite";
import adapter from "@sveltejs/adapter-netlify";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { PREVIEW_CSP } from "@reddoorla/cms-sveltekit/kit-config";

// SvelteKit 3 takes its options here, not from svelte.config.js, which it refuses to start beside.
// The copied components import by $lib, which kit 3 no longer provides, so the alias is given.
// The build then prints config_option_deprecated_alias; that is expected.
export default defineConfig({
  plugins: [
    sveltekit({ adapter: adapter(), alias: { $lib: "src/lib" }, csp: PREVIEW_CSP }),
    tailwindcss(),
  ],
  // Both hold native files, so they are loaded by Node and not bundled.
  ssr: { external: ["@libsql/client", "sharp"] },
});
