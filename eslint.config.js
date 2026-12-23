import { createEslintConfig } from "@reddoorla/maintenance/configs/eslint";
import svelteConfig from "./sveltekit.config.js";

// reddoor-cms/ is a self-contained workspace on the claude/reddoor-cms build
// branch, with its own eslint config, tsconfig and CI job (reddoor-cms.yml).
// The starter's lint must not parse it: two tsconfig roots make
// typescript-eslint refuse every file. This line leaves with the folder.
export default [{ ignores: ["reddoor-cms/**"] }, ...createEslintConfig({ svelteConfig })];
