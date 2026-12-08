export type WindowState = Readonly<{
  focused: boolean;
  maximized: boolean;
}>;

export type ElectronAPI = Readonly<{
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<void>;
  close: () => Promise<void>;
  onWindowState: (callback: (state: WindowState) => void) => () => void;
}>;
