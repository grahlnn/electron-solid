import type { DesktopAPI, ThemeMode, WindowState } from "../shared/desktop-contract";

const query = "(prefers-color-scheme: dark)";
let themeMode: ThemeMode = "system";
const listeners = new Set<() => void>();
const snapshot = (): WindowState => ({
  platform: "linux",
  focused: true,
  maximized: false,
  canOpenWindow: false,
  themeMode,
  resolvedTheme:
    themeMode === "system"
      ? globalThis.matchMedia?.(query)?.matches
        ? "dark"
        : "light"
      : themeMode,
});
const noop = async () => {};

const webDesktop: DesktopAPI = {
  minimize: noop,
  toggleMaximize: noop,
  close: noop,
  openWindow: noop,
  readLaunchCount: async () => 0,
  async setTheme(mode) {
    themeMode = mode;
    for (const publish of listeners) publish();
    return snapshot();
  },
  onWindowState(callback) {
    const media = globalThis.matchMedia?.(query);
    const publish = () => callback(snapshot());
    listeners.add(publish);
    media?.addEventListener("change", publish);
    publish();
    return () => {
      media?.removeEventListener("change", publish);
      listeners.delete(publish);
    };
  },
  onBeforeClose(callback) {
    const onUnload = (event: BeforeUnloadEvent) => {
      const result = callback({ requestId: 0 });
      if (result !== true) {
        event.preventDefault();
        event.returnValue = "";
        void Promise.resolve(result).catch(reportError);
      }
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  },
};

export const desktop = () => globalThis.window?.electronAPI ?? webDesktop;
export const initialWindowState = snapshot;
