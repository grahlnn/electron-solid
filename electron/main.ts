import { app, BrowserWindow, ipcMain, nativeTheme, session } from "electron";
import type { IpcMainInvokeEvent } from "electron";
import path from "node:path";
import { buildContentSecurityPolicy, createAppUrlPolicy, isAllowedAppUrl } from "./security";
import type { WindowState } from "./window-state";

const developmentUrl = process.env.INKA_DEV_SERVER_URL;
const appDirectory = app.getAppPath();
const entryHtml = path.join(appDirectory, "..", "dist", "index.html");
const policy = createAppUrlPolicy({
  devUrl: developmentUrl,
  entryHtml,
  platform: process.platform,
});
let mainWindow: BrowserWindow | null = null;
let exiting = false;

app.enableSandbox();

function getOwnedWindow({ sender, senderFrame }: IpcMainInvokeEvent): BrowserWindow | null {
  const window = mainWindow;
  if (!window || window.isDestroyed()) return null;
  const contents = window.webContents;
  if (
    contents.isDestroyed() ||
    sender !== contents ||
    !senderFrame ||
    senderFrame !== contents.mainFrame ||
    !isAllowedAppUrl(senderFrame.url, policy)
  ) {
    return null;
  }
  return window;
}

function readWindowState(window: BrowserWindow): WindowState {
  return { focused: window.isFocused(), maximized: window.isMaximized() };
}

ipcMain.handle("window:get-state", (event) => {
  const window = getOwnedWindow(event);
  return window ? readWindowState(window) : undefined;
});

ipcMain.handle("window:minimize", (event) => {
  getOwnedWindow(event)?.minimize();
});

ipcMain.handle("window:toggle-maximize", (event) => {
  const window = getOwnedWindow(event);
  if (!window) return;

  if (window.isMaximized()) {
    window.unmaximize();
  } else {
    window.maximize();
  }
});

ipcMain.handle("window:close", (event) => {
  getOwnedWindow(event)?.close();
});

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    show: false,
    frame: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0a0a0a" : "#f5f8fa",
    webPreferences: {
      preload: path.join(appDirectory, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = window;
  window.removeMenu();

  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  const restrictNavigation = (event: { url: string; preventDefault(): void }) => {
    if (!isAllowedAppUrl(event.url, policy)) event.preventDefault();
  };
  contents.on("will-navigate", restrictNavigation);
  contents.on("will-redirect", restrictNavigation);

  let lastState = readWindowState(window);
  const publishWindowState = () => {
    if (mainWindow !== window || window.isDestroyed() || contents.isDestroyed()) return;
    const state = readWindowState(window);
    if (state.focused === lastState.focused && state.maximized === lastState.maximized) {
      return;
    }
    lastState = state;
    if (isAllowedAppUrl(contents.getURL(), policy)) contents.send("window:state", state);
  };
  window.on("maximize", publishWindowState);
  window.on("unmaximize", publishWindowState);
  window.on("focus", publishWindowState);
  window.on("blur", publishWindowState);

  let shown = false;
  window.once("ready-to-show", () => {
    if (mainWindow !== window || window.isDestroyed() || contents.isDestroyed()) return;
    shown = true;
    window.show();
  });
  window.on("closed", () => {
    if (mainWindow === window) mainWindow = null;
  });

  const failLoad = (error: unknown) => {
    if (exiting || mainWindow !== window) return;
    exiting = true;
    console.error("Failed to load the renderer:", error);
    if (!window.isDestroyed()) window.destroy();
    app.exit(1);
  };
  contents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
    if (!shown && isMainFrame) failLoad(new Error(`${description} (${code})`));
  });
  const load =
    developmentUrl === undefined ? window.loadFile(entryHtml) : window.loadURL(developmentUrl);
  void load.catch(failLoad);
}

void app.whenReady().then(() => {
  const csp = buildContentSecurityPolicy(policy);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType !== "mainFrame" || !isAllowedAppUrl(details.url, policy)) {
      callback({});
      return;
    }
    const headers = { ...details.responseHeaders };
    const policyHeader =
      Object.keys(headers).find((name) => name.toLowerCase() === "content-security-policy") ??
      "Content-Security-Policy";
    headers[policyHeader] = [...(headers[policyHeader] ?? []), csp];
    callback({ responseHeaders: headers });
  });
  createWindow();
  app.on("activate", () => {
    if (!exiting && !mainWindow) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (!exiting && process.platform !== "darwin") {
    app.quit();
  }
});
