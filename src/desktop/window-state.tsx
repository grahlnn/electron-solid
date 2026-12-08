import { createContext, createRenderEffect, createSignal, onSettled, useContext } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { DesktopAPI, WindowState } from "../shared/desktop-contract";
import { desktop, initialWindowState } from ".";

const StateContext = createContext<() => WindowState>(initialWindowState);

export function WindowStateBoundary(props: { children: JSX.Element; api?: DesktopAPI }) {
  const [state, setState] = createSignal(initialWindowState());
  onSettled(() => (props.api ?? desktop()).onWindowState(setState));
  createRenderEffect(state, ({ themeMode, resolvedTheme }) => {
    document.documentElement.dataset.theme = themeMode;
    document.documentElement.dataset.resolvedTheme = resolvedTheme;
  });
  return <StateContext value={state}>{props.children}</StateContext>;
}

export const useWindowState = () => useContext(StateContext);
export const useTheme = () => {
  const state = useWindowState();
  return () => ({ themeMode: state().themeMode, resolvedTheme: state().resolvedTheme });
};
