import type { DesktopAPI } from "./shared/desktop-contract";

declare global {
  interface Window {
    electronAPI?: DesktopAPI;
  }
}
