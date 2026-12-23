import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import globals from "globals";
import ts from "typescript-eslint";

export default ts.config(
  { ignores: ["**/dist/", "**/build/", "**/.svelte-kit/", "**/.netlify/", "**/node_modules/"] },
  js.configs.recommended,
  ...ts.configs.recommended,
  prettier,
  { languageOptions: { globals: { ...globals.node, ...globals.browser } } },
);
