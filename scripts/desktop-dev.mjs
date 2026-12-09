import electronBinary from "electron";
import { createRsbuild, loadConfig } from "@rsbuild/core";
import { spawn } from "node:child_process";
import { desktopEnv } from "../src/shared/application.ts";
import { prepareBrandedElectron } from "./branded-electron.mjs";
import {
  parseDesktopDevConfig,
  runDesktopDev,
  watchElectronInputs,
} from "./desktop-dev-runtime.mts";

try {
  const { port, cdpPort } = parseDesktopDevConfig(process.env);
  let binary = electronBinary;
  const desktop = runDesktopDev({
    watch: watchElectronInputs,
    build: () => spawn(process.execPath, ["scripts/build-electron.mjs"], { stdio: "inherit" }),
    async startServer(signal) {
      if (process.env[desktopEnv.brandedElectron] === "1" && process.platform === "win32") {
        binary = await prepareBrandedElectron();
      }
      const { content } = await loadConfig({ command: "dev" });
      signal.throwIfAborted();
      const rsbuild = await createRsbuild({
        rsbuildConfig: {
          ...content,
          mode: "development",
          dev: { ...content.dev, lazyCompilation: false },
          server: { ...content.server, host: "127.0.0.1", port, strictPort: true, open: false },
        },
      });
      signal.throwIfAborted();
      const { server, urls } = await rsbuild.startDevServer();
      return { url: urls[0], close: () => server.close() };
    },
    launchElectron: (devUrl) =>
      spawn(binary, ["."], {
        stdio: ["inherit", "inherit", "inherit", "ipc"],
        env: {
          ...process.env,
          [desktopEnv.devServerUrl]: devUrl,
          [desktopEnv.cdpPort]: String(cdpPort),
        },
      }),
  });
  const interrupt = () => desktop.stop(130);
  const terminate = () => desktop.stop(143);
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  try {
    process.exitCode = await desktop.exited;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
