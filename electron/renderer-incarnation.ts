import type { BrowserWindow, WebFrameMain } from "electron";

export interface RendererIncarnation {
  readonly frame: WebFrameMain;
  readonly signal: AbortSignal;
}

export function rendererIncarnations(window: BrowserWindow) {
  let current: { renderer: RendererIncarnation; controller: AbortController } | undefined;
  let closed = false;
  const retire = () => {
    const previous = current;
    current = undefined;
    previous?.controller.abort();
  };
  const close = () => {
    closed = true;
    retire();
  };

  const { webContents } = window;
  webContents.on("did-navigate", retire);
  webContents.on("render-process-gone", retire);
  webContents.once("destroyed", close);
  window.once("closed", close);

  return (frame: WebFrameMain): RendererIncarnation | undefined => {
    if (
      closed ||
      window.isDestroyed() ||
      webContents.isDestroyed() ||
      frame.detached ||
      frame !== webContents.mainFrame
    )
      return;
    if (current?.renderer.frame === frame) return current.renderer;
    retire();
    const controller = new AbortController();
    const renderer = { frame, signal: controller.signal };
    current = { renderer, controller };
    return renderer;
  };
}
