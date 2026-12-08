import type { ElectronAPI } from "../electron/window-state";

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
