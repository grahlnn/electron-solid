import { expect, rs, test } from "@rstest/core";
import { EventEmitter } from "node:events";
import type { ElectronAPI, WindowState } from "../electron/window-state";

test("I3 and I7: each preload subscriber owns its initialization and disposal", async () => {
  const firstState = Promise.withResolvers<WindowState>();
  const secondState = Promise.withResolvers<WindowState>();
  const thirdState = Promise.withResolvers<WindowState>();
  const fourthState = Promise.withResolvers<WindowState>();
  const invoke = rs
    .fn<(_channel: string) => Promise<WindowState>>()
    .mockReturnValueOnce(firstState.promise)
    .mockReturnValueOnce(secondState.promise)
    .mockReturnValueOnce(thirdState.promise)
    .mockReturnValueOnce(fourthState.promise);
  const renderer = Object.assign(new EventEmitter(), { invoke });
  const expose = rs.fn<(_key: string, _api: ElectronAPI) => void>();
  rs.doMock("electron", () => ({
    contextBridge: { exposeInMainWorld: expose },
    ipcRenderer: renderer,
  }));
  await import("../electron/preload");
  const [key, api] = expose.mock.calls[0];
  expect(key).toBe("electronAPI");

  const first = rs.fn();
  const second = rs.fn();
  const third = rs.fn();
  const fourth = rs.fn();
  const disposeFirst = api.onWindowState(first);
  firstState.resolve({ focused: true, maximized: false });
  await firstState.promise;
  const disposeSecond = api.onWindowState(second);
  const disposeThird = api.onWindowState(third);
  disposeThird();
  disposeThird();
  secondState.resolve({ focused: true, maximized: false });
  thirdState.resolve({ focused: true, maximized: false });
  await thirdState.promise;
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
  expect(third).not.toHaveBeenCalled();
  expect(renderer.listenerCount("window:state")).toBe(2);

  const disposeFourth = api.onWindowState(fourth);
  const pushed = { focused: false, maximized: true };
  renderer.emit("window:state", {}, pushed);
  fourthState.resolve({ focused: true, maximized: false });
  await fourthState.promise;
  expect(first).toHaveBeenLastCalledWith(pushed);
  expect(second).toHaveBeenLastCalledWith(pushed);
  expect(fourth).toHaveBeenCalledExactlyOnceWith(pushed);
  expect(invoke.mock.calls).toEqual(Array.from({ length: 4 }, () => ["window:get-state"]));

  disposeFirst();
  disposeSecond();
  disposeFourth();
  expect(renderer.listenerCount("window:state")).toBe(0);
});
