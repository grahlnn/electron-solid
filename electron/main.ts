import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  net,
  protocol,
  screen,
  session,
  shell,
} from "electron";
import type { IpcMainInvokeEvent } from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { applicationName, desktopEnv } from "../src/shared/application";
import {
  desktopEvents,
  isThemeMode,
  type DesktopRequests,
  type WindowState,
} from "../src/shared/desktop-contract";
import { guardApplicationShutdown } from "./application-shutdown";
import { installCrashLog } from "./crash-log";
import { platform } from "./platform";
import { rendererIncarnations } from "./renderer-incarnation";
import {
  applicationEntry,
  applicationScheme,
  buildContentSecurityPolicy,
  createAppUrlPolicy,
  findRendererFile,
  isAllowedAppUrl,
  isAllowedExternalUrl,
} from "./security";
import type { SQLiteMethods } from "./sqlite-worker";
import { windowBoundsStore } from "./window-bounds";
import { guardWindowClose } from "./window-close";
import { offsetWindowPosition } from "./window-placement";
import { openThemeStore } from "./theme-store";
import { WorkerRpc } from "./worker-rpc";

const developmentUrl = !app.isPackaged ? process.env[desktopEnv.devServerUrl] : undefined;
const policy = createAppUrlPolicy(developmentUrl);
const dist = path.resolve(import.meta.dirname, "../dist");
const icon = path.join(import.meta.dirname, platform.icon);
const canOpenWindow = process.env[desktopEnv.multiWindow] === "1";
const cdpPort = process.env[desktopEnv.cdpPort];

app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  {
    scheme: applicationScheme,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

if (cdpPort !== undefined) {
  if (!/^\d+$/.test(cdpPort) || Number(cdpPort) < 1 || Number(cdpPort) > 65535) {
    throw new Error(`${desktopEnv.cdpPort} must be an integer from 1 to 65535`);
  }
  app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
  app.commandLine.appendSwitch("remote-debugging-port", cdpPort);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  const userData = app.getPath("userData");
  const log = installCrashLog(userData);
  if (developmentUrl && process.send) {
    process.once("disconnect", () => {
      for (const window of BrowserWindow.getAllWindows()) window.destroy();
      app.quit();
    });
  }
  void app
    .whenReady()
    .then(() => start(userData, log))
    .catch((error: unknown) => {
      log("startup", error);
      console.error(`${applicationName} startup failed`, error);
      app.exit(1);
    });
}

async function start(userData: string, log: ReturnType<typeof installCrashLog>) {
  if (policy.mode === "production" && !(await findRendererFile(applicationEntry, dist))) {
    throw new Error("Missing production renderer entry: " + applicationEntry);
  }
  platform.initialize(app);
  configureSession();
  const windows = new Map<BrowserWindow, ReturnType<typeof createWindowBinding>>();
  let mainWindow: BrowserWindow | undefined;
  const restarting = () => !!developmentUrl && process.connected === false;
  const boundsStore = windowBoundsStore(path.join(userData, "window.json"), (error) =>
    log("window-bounds", error),
  );
  const theme = await openThemeStore(path.join(userData, "theme.json"), nativeTheme, () => {
    for (const binding of windows.values()) binding.publish();
  });
  const sqlite = new WorkerRpc<SQLiteMethods>(
    new Worker(new URL("./sqlite-worker.js", import.meta.url), {
      workerData: path.join(userData, "app.sqlite"),
    }),
  );
  void sqlite.call("recordLaunch").catch((error: unknown) => log("sqlite", error));

  guardApplicationShutdown(
    app,
    [
      boundsStore.drain,
      theme.close,
      async () => {
        try {
          await sqlite.call("close");
        } finally {
          await sqlite.terminate();
        }
      },
    ],
    (error) => log("shutdown", error),
  );

  function createWindowBinding(window: BrowserWindow) {
    const contents = window.webContents;
    const incarnation = rendererIncarnations(window);
    const closeGuard = guardWindowClose(window, async (signal) => {
      const result = await dialog.showMessageBox(window, {
        type: "warning",
        message: "The window is taking longer to close.",
        buttons: ["Keep open", "Close window"],
        cancelId: 0,
        defaultId: 0,
        signal,
      });
      return result.response === 1;
    });
    const snapshot = (): WindowState => ({
      focused: window.isFocused(),
      maximized: window.isMaximized(),
      platform: platform.id,
      canOpenWindow,
      ...theme.snapshot(),
    });
    let last = snapshot();
    const publish = () => {
      if (
        window.isDestroyed() ||
        contents.isDestroyed() ||
        !isAllowedAppUrl(contents.getURL(), policy)
      )
        return;
      const state = snapshot();
      if (
        state.focused === last.focused &&
        state.maximized === last.maximized &&
        state.themeMode === last.themeMode &&
        state.resolvedTheme === last.resolvedTheme
      )
        return;
      last = state;
      contents.send(desktopEvents.windowState, state);
    };
    window.on("focus", publish);
    window.on("blur", publish);
    window.on("maximize", publish);
    window.on("unmaximize", publish);
    contents.on("did-navigate", () => {
      last = snapshot();
    });
    const restrictNavigation = (event: { url: string; preventDefault(): void }) => {
      if (!isAllowedAppUrl(event.url, policy)) event.preventDefault();
    };
    contents.on("will-navigate", restrictNavigation);
    contents.on("will-redirect", restrictNavigation);
    contents.setWindowOpenHandler(({ url }) => {
      if (isAllowedExternalUrl(url))
        void shell.openExternal(url).catch((error: unknown) => log("external-url", error));
      return { action: "deny" };
    });
    return { incarnation, closeGuard, snapshot, publish };
  }

  async function createWindow(parent?: BrowserWindow) {
    const primary = screen.getPrimaryDisplay().workArea;
    const areas = screen.getAllDisplays().map((display) => display.workArea);
    const width = Math.min(1280, primary.width);
    const height = Math.min(800, primary.height);
    const restored = await boundsStore.restore(areas.length ? areas : [primary], {
      x: primary.x + Math.floor((primary.width - width) / 2),
      y: primary.y + Math.floor((primary.height - height) / 2),
      width,
      height,
    });
    if (restarting() || (parent && parent.isDestroyed())) return;
    if (!parent && mainWindow) return;
    const parentBounds = parent?.getNormalBounds();
    const workArea = parentBounds ? screen.getDisplayMatching(parentBounds).workArea : primary;
    const bounds = parentBounds
      ? offsetWindowPosition(
          parentBounds,
          workArea,
          [...windows.keys()]
            .filter((window) => !window.isDestroyed())
            .map((window) => window.getNormalBounds()),
        )
      : restored.bounds;
    const window = new BrowserWindow({
      ...bounds,
      minWidth: Math.min(800, bounds.width),
      minHeight: Math.min(600, bounds.height),
      show: false,
      ...platform.windowChrome,
      title: applicationName,
      icon,
      backgroundColor: theme.snapshot().resolvedTheme === "dark" ? "#0a0a0a" : "#f5f8fa",
      webPreferences: {
        preload: path.join(import.meta.dirname, "preload.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    window.removeMenu();
    platform.configure(window, app, icon);
    windows.set(window, createWindowBinding(window));
    window.once("closed", () => {
      windows.delete(window);
      if (mainWindow === window) mainWindow = undefined;
    });
    window.once("ready-to-show", () => {
      if (!parent && restored.maximized) window.maximize();
      window.show();
      if (!parent) boundsStore.track(window);
    });
    if (!parent) {
      mainWindow = window;
    }
    try {
      await window.loadURL(developmentUrl ?? applicationEntry);
    } catch (error) {
      if (window.isDestroyed() || restarting()) return;
      window.destroy();
      throw error;
    }
  }

  function getOwnedWindow({ sender, senderFrame }: IpcMainInvokeEvent) {
    if (!senderFrame || sender.isDestroyed() || !isAllowedAppUrl(senderFrame.url, policy)) return;
    const window = BrowserWindow.fromWebContents(sender);
    const binding = window && !window.isDestroyed() ? windows.get(window) : undefined;
    const renderer = binding?.incarnation(senderFrame);
    if (window && binding && renderer) return { ...binding, window, renderer };
  }

  type Owned = NonNullable<ReturnType<typeof getOwnedWindow>>;
  function handle<K extends keyof DesktopRequests>(
    channel: K,
    action: (
      owner: Owned,
      ...args: Parameters<DesktopRequests[K]>
    ) => ReturnType<DesktopRequests[K]> | Promise<ReturnType<DesktopRequests[K]>>,
  ) {
    ipcMain.handle(channel, (event, ...args: Parameters<DesktopRequests[K]>) => {
      const owner = getOwnedWindow(event);
      if (owner && !restarting()) return action(owner, ...args);
    });
  }
  handle("window:get-state", ({ snapshot }) => snapshot());
  handle("window:minimize", ({ window }) => window.minimize());
  handle("window:toggle-maximize", ({ window }) =>
    window.isMaximized() ? window.unmaximize() : window.maximize(),
  );
  handle("window:close", ({ window }) => {
    setImmediate(() => {
      if (!window.isDestroyed()) window.close();
    });
  });
  handle("window:open", ({ window }) => (canOpenWindow ? createWindow(window) : undefined));
  handle("window:observe-close", ({ closeGuard, renderer }, enabled) =>
    closeGuard.observe(renderer, enabled === true),
  );
  handle("window:answer-close", ({ closeGuard, renderer }, id, approved) =>
    closeGuard.answer(renderer, id, approved),
  );
  handle("theme:set", (_owner, mode) => {
    if (!isThemeMode(mode)) throw new TypeError("Invalid theme mode");
    return theme.set(mode);
  });
  handle("app:launch-count", () => sqlite.call("readLaunchCount"));

  app.on("second-instance", () => {
    const window = mainWindow ?? windows.keys().next().value;
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on("activate", () => {
    if (windows.size === 0)
      void createWindow().catch((error: unknown) => log("window-load", error));
  });
  app.on("window-all-closed", () => {
    if (!restarting() && !platform.keepAliveWithoutWindows) app.quit();
  });

  await createWindow();
}

function configureSession() {
  const current = session.defaultSession;
  current.setPermissionCheckHandler(() => false);
  current.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  const csp = buildContentSecurityPolicy(policy);
  if (policy.mode === "development") {
    current.webRequest.onHeadersReceived((details, send) => {
      if (details.resourceType !== "mainFrame" || !isAllowedAppUrl(details.url, policy)) {
        send({});
        return;
      }
      const headers = { ...details.responseHeaders };
      const key =
        Object.keys(headers).find((name) => name.toLowerCase() === "content-security-policy") ??
        "Content-Security-Policy";
      headers[key] = [...(headers[key] ?? []), csp];
      send({ responseHeaders: headers });
    });
    return;
  }
  current.protocol.handle(applicationScheme, async ({ url, method }) => {
    const file =
      method === "GET" || method === "HEAD" ? await findRendererFile(url, dist) : undefined;
    if (!file) return new Response(null, { status: 404 });
    try {
      const response = await net.fetch(pathToFileURL(file).href, { method });
      const headers = new Headers(response.headers);
      headers.set("Content-Security-Policy", csp);
      headers.set("X-Content-Type-Options", "nosniff");
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
