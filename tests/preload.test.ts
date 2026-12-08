import { expect, rs, test } from "@rstest/core";
import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";
import type { DesktopAPI, WindowState } from "../src/shared/desktop-contract";

test("sandbox bridge owns subscription cleanup and ignores late initial window state", async () => {
  const initial = Promise.withResolvers<WindowState>();
  const unsubscribed = Promise.withResolvers<WindowState>();
  const invoke = rs
    .fn<(_channel: string, ..._args: unknown[]) => Promise<unknown>>()
    .mockReturnValueOnce(initial.promise)
    .mockReturnValueOnce(unsubscribed.promise)
    .mockResolvedValue(undefined);
  const renderer = Object.assign(new EventEmitter(), { invoke });
  const expose = rs.fn<(_key: string, _api: DesktopAPI) => void>();
  rs.doMock("electron", () => ({
    contextBridge: { exposeInMainWorld: expose },
    ipcRenderer: renderer,
  }));
  await import("../electron/preload");
  const [key, api] = expose.mock.calls[0];
  expect(key).toBe("electronAPI");

  const next = rs.fn();
  const stale = rs.fn();
  const dispose = api.onWindowState(next);
  const disposeStale = api.onWindowState(stale);
  disposeStale();
  disposeStale();
  const state: WindowState = {
    platform: "win32",
    focused: false,
    maximized: true,
    themeMode: "system",
    resolvedTheme: "light",
    canOpenWindow: false,
  };
  renderer.emit("window:state", {}, state);
  initial.resolve({ ...state, maximized: false });
  unsubscribed.resolve(state);
  await setImmediate();
  expect(next).toHaveBeenCalledExactlyOnceWith(state);
  expect(stale).not.toHaveBeenCalled();
  dispose();
  dispose();
  expect(renderer.listenerCount("window:state")).toBe(0);

  const answer = Promise.withResolvers<boolean>();
  const beforeClose = rs.fn(() => answer.promise);
  const stopClose = api.onBeforeClose(beforeClose);
  renderer.emit("window:before-close", {}, { requestId: 11 });
  answer.resolve(true);
  await setImmediate();
  expect(beforeClose).toHaveBeenCalledExactlyOnceWith({ requestId: 11 });
  expect(invoke).toHaveBeenCalledWith("window:answer-close", 11, true);
  stopClose();
  stopClose();
  expect(renderer.listenerCount("window:before-close")).toBe(0);
  expect(invoke).toHaveBeenLastCalledWith("window:observe-close", false);
});
