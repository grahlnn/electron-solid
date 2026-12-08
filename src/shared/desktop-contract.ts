export type Platform = "win32" | "darwin" | "linux";
export type ThemeMode = "system" | "light" | "dark";
export type ResolvedTheme = Exclude<ThemeMode, "system">;

export type ThemeState = Readonly<{ themeMode: ThemeMode; resolvedTheme: ResolvedTheme }>;
export type WindowState = ThemeState &
  Readonly<{
    platform: Platform;
    focused: boolean;
    maximized: boolean;
    canOpenWindow: boolean;
  }>;

export type BeforeCloseRequest = Readonly<{ requestId: number }>;

export interface DesktopRequests {
  "window:get-state": () => WindowState | undefined;
  "window:minimize": () => void;
  "window:toggle-maximize": () => void;
  "window:close": () => void;
  "window:open": () => void;
  "window:observe-close": (enabled: boolean) => void;
  "window:answer-close": (requestId: number, approved: boolean) => void;
  "theme:set": (mode: ThemeMode) => ThemeState;
  "app:launch-count": () => number;
}

export interface DesktopAPI {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  openWindow(): Promise<void>;
  setTheme(mode: ThemeMode): Promise<ThemeState>;
  readLaunchCount(): Promise<number>;
  onWindowState(callback: (state: WindowState) => void): () => void;
  onBeforeClose(callback: (request: BeforeCloseRequest) => boolean | Promise<boolean>): () => void;
}

export const desktopEvents = {
  windowState: "window:state",
  beforeClose: "window:before-close",
} as const;

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "system" || value === "light" || value === "dark";
}
