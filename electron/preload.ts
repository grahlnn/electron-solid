import { contextBridge, ipcRenderer } from "electron";
import type { ElectronAPI, WindowState } from "./window-state";

const electronAPI: ElectronAPI = {
  minimize: () => ipcRenderer.invoke("window:minimize"),
  toggleMaximize: () => ipcRenderer.invoke("window:toggle-maximize"),
  close: () => ipcRenderer.invoke("window:close"),
  onWindowState: (callback) => {
    let active = true;
    let receivedUpdate = false;
    const listener = (_event: Electron.IpcRendererEvent, state: WindowState) => {
      receivedUpdate = true;
      if (active) callback(state);
    };
    ipcRenderer.on("window:state", listener);
    const initial: Promise<WindowState | undefined> = ipcRenderer.invoke("window:get-state");
    void initial.then(
      (state) => {
        if (active && !receivedUpdate && state) callback(state);
      },
      () => {
        // The document can close while the initial IPC request is pending.
      },
    );
    return () => {
      if (!active) return;
      active = false;
      ipcRenderer.removeListener("window:state", listener);
    };
  },
};

contextBridge.exposeInMainWorld("electronAPI", electronAPI);
