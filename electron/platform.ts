import type { App, BrowserWindow, BrowserWindowConstructorOptions } from "electron";
import path from "node:path";
import type { Platform } from "../src/shared/desktop-contract";

export const applicationId = "com.example.electron-solid";

const defaultAdapter = {
  id: "linux" as Platform,
  icon: "icon.png",
  keepAliveWithoutWindows: false,
  windowChrome: { frame: false } as Pick<
    BrowserWindowConstructorOptions,
    "frame" | "titleBarStyle"
  >,
  pathKey: (filename: string) => path.resolve(filename),
  initialize(_app: App) {},
  configure(_window: BrowserWindow, _app: App, _icon: string) {},
};

const adapters: Partial<Record<NodeJS.Platform, typeof defaultAdapter>> = {
  darwin: {
    ...defaultAdapter,
    id: "darwin",
    keepAliveWithoutWindows: true,
    windowChrome: { titleBarStyle: "hiddenInset" },
  },
  win32: {
    ...defaultAdapter,
    id: "win32",
    icon: "icon.ico",
    pathKey: (filename) => path.resolve(filename).toLowerCase(),
    initialize(app) {
      app.setAppUserModelId(applicationId);
    },
    configure(window, app, icon) {
      window.setAppDetails({
        appId: applicationId,
        appIconPath: icon,
        relaunchDisplayName: app.getName(),
        relaunchCommand: process.defaultApp
          ? `"${process.execPath}" "${app.getAppPath()}"`
          : `"${process.execPath}"`,
      });
    },
  },
};

export const platform = adapters[process.platform] ?? defaultAdapter;
