import electronBinary from "electron";
import { createRsbuild, loadConfig } from "@rsbuild/core";
import { spawn } from "node:child_process";
import { parseDesktopDevConfig, runDesktopDev } from "./desktop-dev-runtime.mts";

try {
  const { port, cdpPort } = parseDesktopDevConfig(process.env);
  const desktop = runDesktopDev({
    build: () => spawn(process.execPath, ["scripts/build-electron.mjs"], { stdio: "inherit" }),
    async startServer(signal) {
      const { content } = await loadConfig({ command: "dev" });
      signal.throwIfAborted();
      const rsbuild = await createRsbuild({
        rsbuildConfig: {
          ...content,
          mode: "development",
          server: { ...content.server, host: "127.0.0.1", port, strictPort: true, open: false },
        },
      });
      signal.throwIfAborted();
      const { server, urls } = await rsbuild.startDevServer();
      return { url: urls[0], close: () => server.close() };
    },
    launchElectron: (devUrl) =>
      spawn(
        electronBinary,
        [
          "--remote-debugging-address=127.0.0.1",
          `--remote-debugging-port=${cdpPort}`,
          "dist-electron/main.js",
        ],
        { stdio: "inherit", env: { ...process.env, INKA_DEV_SERVER_URL: devUrl } },
      ),
  });

  const onInterrupt = () => desktop.stop(130);
  const onTerminate = () => desktop.stop(143);
  process.on("SIGINT", onInterrupt);
  process.on("SIGTERM", onTerminate);
  try {
    process.exitCode = await desktop.exited;
  } finally {
    process.off("SIGINT", onInterrupt);
    process.off("SIGTERM", onTerminate);
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
