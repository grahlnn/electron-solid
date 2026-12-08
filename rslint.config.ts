import { defineConfig, globalIgnores, js, ts } from "@rslint/core";

export default defineConfig([
  globalIgnores(["dist/**", "dist-electron/**", "release/**", "storybook-static/**", "val/**"]),
  js.configs.recommended,
  ts.configs.recommended,
]);
