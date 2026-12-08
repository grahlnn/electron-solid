import type { BrowserWindow } from "electron";
import { desktopEvents } from "../src/shared/desktop-contract";
import type { RendererIncarnation } from "./renderer-incarnation";

export function guardWindowClose(
  window: BrowserWindow,
  onTimeout: (signal: AbortSignal) => Promise<boolean>,
  deadlineMs = 10_000,
) {
  let observed: RendererIncarnation | undefined;
  let pending:
    | { requestId: number; timer: ReturnType<typeof setTimeout>; prompt: AbortController }
    | undefined;
  let approved = false;
  let sequence = 0;

  const cancel = () => {
    if (!pending) return;
    const { timer, prompt } = pending;
    pending = undefined;
    clearTimeout(timer);
    prompt.abort();
  };
  const unobserve = () => {
    observed?.signal.removeEventListener("abort", unobserve);
    observed = undefined;
    cancel();
  };
  const observe = (renderer: RendererIncarnation, enabled: boolean) => {
    if (observed === renderer && enabled) return;
    if (!enabled && observed !== renderer) return;
    unobserve();
    if (enabled && !renderer.signal.aborted) {
      observed = renderer;
      renderer.signal.addEventListener("abort", unobserve, { once: true });
    }
  };
  const answer = (renderer: RendererIncarnation, requestId: number, allow: boolean) => {
    if (renderer !== observed || pending?.requestId !== requestId || renderer.signal.aborted)
      return;
    cancel();
    if (allow === true) {
      approved = true;
      setImmediate(() => {
        if (!window.isDestroyed()) window.close();
      });
    }
  };

  window.on("close", (event) => {
    const renderer = observed;
    if (approved || !renderer || renderer.frame.detached) return;
    event.preventDefault();
    if (pending) return;
    const requestId = ++sequence;
    const prompt = new AbortController();
    const timer = setTimeout(() => {
      void Promise.resolve()
        .then(() => !prompt.signal.aborted && onTimeout(prompt.signal))
        .then(
          (allow) => answer(renderer, requestId, allow),
          () => answer(renderer, requestId, false),
        );
    }, deadlineMs);
    pending = { requestId, timer, prompt };
    try {
      renderer.frame.send(desktopEvents.beforeClose, { requestId });
    } catch {
      unobserve();
      setImmediate(() => {
        if (!window.isDestroyed()) window.close();
      });
    }
  });
  window.once("closed", unobserve);
  return { observe, answer };
}
