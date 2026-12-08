import { createContext, createRenderEffect, createSignal, onSettled, useContext } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { DesktopAPI, WindowState } from "../shared/desktop-contract";
import { createWebDesktop, initialWindowState } from ".";

type WindowSignals = { [K in keyof WindowState]: () => WindowState[K] };
const DesktopContext = createContext<{ api: DesktopAPI; state: WindowSignals }>();

export function WindowStateBoundary(props: { children: JSX.Element; api?: DesktopAPI }) {
  const api = props.api ?? globalThis.window?.electronAPI ?? createWebDesktop();
  const initial = initialWindowState();
  const [platform, setPlatform] = createSignal(initial.platform);
  const [focused, setFocused] = createSignal(initial.focused);
  const [maximized, setMaximized] = createSignal(initial.maximized);
  const [canOpenWindow, setCanOpenWindow] = createSignal(initial.canOpenWindow);
  const [themeMode, setThemeMode] = createSignal(initial.themeMode);
  const [resolvedTheme, setResolvedTheme] = createSignal(initial.resolvedTheme);
  const state = { platform, focused, maximized, canOpenWindow, themeMode, resolvedTheme };

  onSettled(() =>
    api.onWindowState((next) => {
      setPlatform(next.platform);
      setFocused(next.focused);
      setMaximized(next.maximized);
      setCanOpenWindow(next.canOpenWindow);
      setThemeMode(next.themeMode);
      setResolvedTheme(next.resolvedTheme);
    }),
  );
  createRenderEffect(themeMode, (mode) => {
    document.documentElement.dataset.theme = mode;
  });
  createRenderEffect(resolvedTheme, (theme) => {
    document.documentElement.dataset.resolvedTheme = theme;
  });
  return <DesktopContext value={{ api, state }}>{props.children}</DesktopContext>;
}

export const useDesktop = () => useContext(DesktopContext).api;
export const useWindowState = () => useContext(DesktopContext).state;
export const useTheme = () => {
  const { themeMode, resolvedTheme } = useWindowState();
  return { themeMode, resolvedTheme };
};
