import { contextBridge, ipcRenderer } from "electron";
import {
  desktopEvents,
  type BeforeCloseRequest,
  type DesktopAPI,
  type DesktopRequests,
  type WindowState,
} from "../src/shared/desktop-contract";

function invoke<K extends keyof DesktopRequests>(
  channel: K,
  ...args: Parameters<DesktopRequests[K]>
) {
  return ipcRenderer.invoke(channel, ...args) as Promise<ReturnType<DesktopRequests[K]>>;
}

let closeHandler: Parameters<DesktopAPI["onBeforeClose"]>[0] | undefined;
const electronAPI: DesktopAPI = {
  minimize: () => invoke("window:minimize"),
  toggleMaximize: () => invoke("window:toggle-maximize"),
  close: () => invoke("window:close"),
  openWindow: () => invoke("window:open"),
  setTheme: (mode) => invoke("theme:set", mode),
  readLaunchCount: () => invoke("app:launch-count"),
  onWindowState(callback) {
    let active = true;
    let receivedUpdate = false;
    const listener = (_event: Electron.IpcRendererEvent, state: WindowState) => {
      if (!active) return;
      receivedUpdate = true;
      callback(state);
    };
    ipcRenderer.on(desktopEvents.windowState, listener);
    void invoke("window:get-state").then(
      (state) => {
        if (active && !receivedUpdate && state) callback(state);
      },
      () => {},
    );
    return () => {
      if (!active) return;
      active = false;
      ipcRenderer.removeListener(desktopEvents.windowState, listener);
    };
  },
  onBeforeClose(callback) {
    if (closeHandler) throw new Error("A before-close handler is already registered");
    closeHandler = callback;
    const listener = async (_event: Electron.IpcRendererEvent, request: BeforeCloseRequest) => {
      let approved = false;
      try {
        approved = await callback(request);
      } catch (error) {
        globalThis.reportError(error);
      }
      if (closeHandler === callback) {
        await invoke("window:answer-close", request.requestId, approved).catch(() => {});
      }
    };
    ipcRenderer.on(desktopEvents.beforeClose, listener);
    void invoke("window:observe-close", true).catch(() => {});
    return () => {
      if (closeHandler !== callback) return;
      closeHandler = undefined;
      ipcRenderer.removeListener(desktopEvents.beforeClose, listener);
      void invoke("window:observe-close", false).catch(() => {});
    };
  },
};

contextBridge.exposeInMainWorld("electronAPI", electronAPI);
