import type { DesktopAPI, ThemeMode, WindowState } from "../shared/desktop-contract";

const query = "(prefers-color-scheme: dark)";
const noop = async () => {};

export function reportDesktopError(error: unknown) {
  if (typeof globalThis.reportError === "function") globalThis.reportError(error);
  else if (typeof window !== "undefined") {
    window.dispatchEvent(new ErrorEvent("error", { error, message: String(error) }));
  } else console.error(error);
}

function windowSnapshot(themeMode: ThemeMode, systemDark: boolean): WindowState {
  return {
    platform: "linux",
    focused: true,
    maximized: false,
    canOpenWindow: false,
    themeMode,
    resolvedTheme: themeMode === "system" ? (systemDark ? "dark" : "light") : themeMode,
  };
}

export function initialWindowState(target = globalThis.window): WindowState {
  return windowSnapshot("system", target?.matchMedia?.(query)?.matches ?? false);
}

export function createWebDesktop(target = globalThis.window): DesktopAPI {
  const media = target?.matchMedia?.(query);
  let themeMode: ThemeMode = "system";
  const listeners = new Set<() => void>();
  const snapshot = () => windowSnapshot(themeMode, media?.matches ?? false);

  return {
    minimize: noop,
    toggleMaximize: noop,
    close: noop,
    openWindow: noop,
    readLaunchCount: async () => 0,
    async setTheme(mode) {
      if (themeMode !== mode) {
        themeMode = mode;
        for (const publish of listeners) publish();
      }
      return snapshot();
    },
    onWindowState(callback) {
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
          void Promise.resolve(result).catch(reportDesktopError);
        }
      };
      target?.addEventListener("beforeunload", onUnload);
      return () => target?.removeEventListener("beforeunload", onUnload);
    },
  };
}
