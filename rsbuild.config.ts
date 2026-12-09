import { defineConfig } from "@rsbuild/core";
import { pluginSolid } from "@rsbuild/plugin-solid";
import { pluginTailwindcss } from "@rsbuild/plugin-tailwindcss";
import { buildContentSecurityPolicy } from "./electron/security";
import { applicationName } from "./src/shared/application";

export default defineConfig(({ command }) => ({
  plugins: [pluginSolid(), pluginTailwindcss()],
  html: {
    title: applicationName,
    favicon: "./src/assets/electron-icon.png",
    meta:
      command === "build"
        ? {
            "Content-Security-Policy": {
              "http-equiv": "Content-Security-Policy",
              content: buildContentSecurityPolicy({ mode: "production" }, "meta"),
            },
          }
        : undefined,
  },
  output: {
    assetPrefix: "auto",
    dataUriLimit: 0,
    injectStyles: false,
  },
  dev: { lazyCompilation: false },
  server: {
    host: "127.0.0.1",
    port: 3000,
    strictPort: true,
    open: false,
  },
}));
