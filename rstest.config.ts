import { withRsbuildConfig } from "@rstest/adapter-rsbuild";
import { defineConfig, defineInlineProject } from "@rstest/core";

export default defineConfig({
  projects: [
    defineInlineProject({ name: "node", include: ["tests/*.test.ts"], testEnvironment: "node" }),
    defineInlineProject({
      name: "dom",
      extends: withRsbuildConfig(),
      include: ["tests/*.test.tsx"],
      setupFiles: ["./tests/rstest.setup.ts"],
      testEnvironment: "happy-dom",
    }),
  ],
});
