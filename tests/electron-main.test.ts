import { afterEach, expect, rs, test } from "@rstest/core";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout, setImmediate } from "node:timers/promises";
import { guardApplicationShutdown } from "../electron/application-shutdown";
import { crashLogger } from "../electron/crash-log";
import { rendererIncarnations } from "../electron/renderer-incarnation";
import { openThemeStore } from "../electron/theme-store";
import { recoverWindowBounds, windowBoundsStore } from "../electron/window-bounds";
import { guardWindowClose } from "../electron/window-close";
import { offsetWindowPosition } from "../electron/window-placement";

class FakeContents extends EventEmitter {
  destroyed = false;
  mainFrame = { url: "app://renderer/index.html", detached: false, send: rs.fn() };
  isDestroyed = () => this.destroyed;
  getURL = () => this.mainFrame.url;
  send = rs.fn();
  setWindowOpenHandler = rs.fn();
}

class FakeWindow extends EventEmitter {
  webContents = new FakeContents();
  destroyed = false;
  bounds = { x: 10, y: 25, width: 900, height: 700 };
  maximal = false;
  isDestroyed = () => this.destroyed;
  isFocused = () => true;
  isMaximized = () => this.maximal;
  isMinimized = () => false;
  getNormalBounds = () => this.bounds;
  minimize = rs.fn();
  restore = rs.fn();
  focus = rs.fn();
  maximize = rs.fn();
  unmaximize = rs.fn();
  show = rs.fn();
  close = rs.fn(() => {
    const event = { preventDefault: rs.fn() };
    this.emit("close", event);
    if (!event.preventDefault.mock.calls.length) this.destroy();
  });
  destroy = rs.fn(() => {
    this.destroyed = true;
    this.emit("closed");
  });
  removeMenu = rs.fn();
  setAppDetails = rs.fn();
  loadURL = rs.fn(async (_url: string) => {});
  asWindow() {
    return this as unknown as Electron.BrowserWindow;
  }
  frame() {
    return this.webContents.mainFrame as unknown as Electron.WebFrameMain;
  }
}

afterEach(() => {
  rs.restoreAllMocks();
  rs.unstubAllEnvs();
});

test.each(["did-navigate", "render-process-gone", "destroyed", "closed"])(
  "renderer incarnation retires on %s",
  (event) => {
    const window = new FakeWindow();
    const acquire = rendererIncarnations(window.asWindow());
    const first = acquire(window.frame())!;
    expect(acquire(window.frame())).toBe(first);
    (event === "closed" ? window : window.webContents).emit(event);
    expect(first.signal.aborted).toBe(true);
    if (event === "closed" || event === "destroyed")
      expect(acquire(window.frame())).toBeUndefined();
    else expect(acquire(window.frame())?.signal.aborted).toBe(false);
  },
);

test("close guard handles denial, waits once, and aborts the native timeout prompt on renderer approval", async () => {
  const window = new FakeWindow();
  const renderer = rendererIncarnations(window.asWindow())(window.frame())!;
  const prompt = Promise.withResolvers<AbortSignal>();
  const native = Promise.withResolvers<boolean>();
  const guard = guardWindowClose(
    window.asWindow(),
    (signal) => {
      prompt.resolve(signal);
      return native.promise;
    },
    10,
  );
  guard.observe(renderer, true);
  window.close();
  const firstId = window.webContents.mainFrame.send.mock.calls[0][1].requestId;
  guard.answer(renderer, firstId, false);
  expect(window.destroyed).toBe(false);
  window.close();
  window.close();
  expect(window.webContents.mainFrame.send).toHaveBeenCalledTimes(2);
  const signal = await prompt.promise;
  expect(signal.aborted).toBe(false);
  const secondId = window.webContents.mainFrame.send.mock.calls[1][1].requestId;
  guard.answer(renderer, firstId, true);
  expect(signal.aborted).toBe(false);
  guard.answer(renderer, secondId, true);
  expect(signal.aborted).toBe(true);
  native.resolve(false);
  await setImmediate();
  expect(window.destroyed).toBe(true);
});

test("the native timeout prompt can approve closing with an unresponsive renderer", async () => {
  const window = new FakeWindow();
  const guard = guardWindowClose(window.asWindow(), async () => true, 1);
  guard.observe(rendererIncarnations(window.asWindow())(window.frame())!, true);
  const closed = new Promise<void>((resolve) => window.once("closed", resolve));
  window.close();
  await closed;
  expect(window.destroyed).toBe(true);
});

test("application shutdown prevents repeated quits until every cleanup task settles", async () => {
  const app = Object.assign(new EventEmitter(), { quit: rs.fn() });
  const gate = Promise.withResolvers<void>();
  const failure = new Error("failed cleanup");
  const report = rs.fn();
  guardApplicationShutdown(
    app as unknown as Electron.App,
    [
      () => gate.promise,
      () => {
        throw failure;
      },
    ],
    report,
  );
  const event = { preventDefault: rs.fn() };
  app.emit("will-quit", event);
  app.emit("will-quit", event);
  expect(event.preventDefault).toHaveBeenCalledTimes(2);
  expect(app.quit).not.toHaveBeenCalled();
  gate.resolve();
  await setImmediate();
  expect(report).toHaveBeenCalledWith(expect.objectContaining({ errors: [failure] }));
  app.emit("will-quit", event);
  expect(app.quit).toHaveBeenCalledTimes(1);
  expect(event.preventDefault).toHaveBeenCalledTimes(2);
});

test("geometry recovers into a surviving work area and cascades away from existing top-left positions", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "electron-solid-geometry-"));
  try {
    const filename = path.join(directory, "window.json");
    const area = { x: -1000, y: 0, width: 1000, height: 720 };
    const primary = { x: 0, y: 0, width: 1440, height: 900 };
    const offscreen = { x: 1800, y: 150, width: 1200, height: 800 };
    expect(recoverWindowBounds(offscreen, [area, primary])).toEqual({
      ...offscreen,
      x: 240,
      y: 100,
    });
    const window = new FakeWindow();
    const store = windowBoundsStore(filename, (error) => {
      throw error;
    });
    store.track(window.asWindow());
    window.bounds = { x: -940, y: 20, width: 810, height: 610 };
    window.maximal = true;
    window.emit("maximize");
    await store.drain();
    expect(await store.restore([area, primary], offscreen)).toEqual({
      bounds: window.bounds,
      maximized: true,
    });
    expect((await store.restore([primary], offscreen)).bounds.x).toBe(0);
    expect(recoverWindowBounds({ ...offscreen, width: 12, height: 40 }, [])).toEqual({
      ...offscreen,
      width: 800,
      height: 600,
    });
    window.destroyed = true;
    window.isMinimized = () => {
      throw new Error("Native window was destroyed");
    };
    window.getNormalBounds = () => {
      throw new Error("Native window was destroyed");
    };
    for (const event of ["move", "resize", "maximize", "unmaximize"]) {
      expect(() => window.emit(event)).not.toThrow();
    }
    await store.drain();
    expect((await store.restore([area, primary], offscreen)).bounds).toEqual(window.bounds);
    const placed = offsetWindowPosition(window.bounds, area, [window.bounds]);
    expect(placed.x >= area.x && placed.x + placed.width <= area.x + area.width).toBe(true);
    expect(placed).not.toEqual(window.bounds);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("theme store serializes writes and deduplicates native updates", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "electron-solid-theme-"));
  const native = Object.assign(new EventEmitter(), {
    themeSource: "system",
    shouldUseDarkColors: false,
  });
  const sink = rs.fn();
  const close: (() => Promise<void>)[] = [];
  try {
    const filename = path.join(directory, "theme.json");
    const store = await openThemeStore(filename, native as unknown as Electron.NativeTheme, sink);
    close.push(store.close);
    native.shouldUseDarkColors = true;
    native.emit("updated");
    native.emit("updated");
    await Promise.all([store.set("dark"), store.set("light"), store.set("system")]);
    expect(sink.mock.calls).toHaveLength(4);
    expect(JSON.parse(await readFile(filename, "utf8"))).toBe("system");
    await store.set("dark");
    await store.close();
    const reopened = await openThemeStore(
      filename,
      native as unknown as Electron.NativeTheme,
      sink,
    );
    close.push(reopened.close);
    expect(reopened.snapshot().themeMode).toBe("dark");
  } finally {
    await Promise.all(close.map((dispose) => dispose()));
    await rm(directory, { recursive: true, force: true });
  }
});

test("crash log rotates bounded JSONL records and remains safe when the sink is unavailable", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "electron-solid-crash-"));
  try {
    const log = crashLogger(directory, 256);
    for (let index = 0; index < 10; index++)
      log("unhandledRejection", new Error("failure " + index));
    for (const name of ["crash.jsonl", "crash.jsonl.1"]) {
      const contents = await readFile(path.join(directory, "logs", name), "utf8");
      expect(Buffer.byteLength(contents)).toBeLessThanOrEqual(256);
      for (const entry of contents.trim().split("\n"))
        expect(JSON.parse(entry).kind).toBe("unhandledRejection");
    }
    expect(() =>
      crashLogger(path.join(directory, "logs", "crash.jsonl"))("uncaughtException", "detail"),
    ).not.toThrow();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("main validates the IPC owner and defers close, denies permissions and focuses the singleton", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "electron-solid-main-"));
  try {
    rs.resetModules();
    rs.stubEnv("APP_DEV_SERVER_URL", "http://127.0.0.1:33123/");
    rs.stubEnv("APP_MULTI_WINDOW", "1");
    const ready = Promise.withResolvers<void>();
    const app = Object.assign(new EventEmitter(), {
      isPackaged: false,
      enableSandbox: rs.fn(),
      whenReady: () => ready.promise,
      requestSingleInstanceLock: rs.fn(() => true),
      getPath: () => directory,
      setAppUserModelId: rs.fn(),
      getName: () => "Electron Solid",
      quit: rs.fn(),
      exit: rs.fn(),
    });
    const windows: FakeWindow[] = [];
    type Handler = (event: { sender: FakeContents; senderFrame: object | null }) => unknown;
    const handlers = new Map<string, Handler>();
    const setPermissionCheckHandler = rs.fn();
    const setPermissionRequestHandler = rs.fn();
    const onHeadersReceived = rs.fn();
    const area = { x: 0, y: 0, width: 1024, height: 768 };
    rs.doMock("../electron/crash-log", () => ({ installCrashLog: () => rs.fn() }));
    rs.doMock("node:worker_threads", () => ({
      Worker: class extends EventEmitter {
        postMessage({ id }: { id: number }) {
          this.emit("message", { id, result: 1 });
        }
        terminate() {
          return Promise.resolve(0);
        }
      },
    }));
    rs.doMock("electron", () => ({
      app,
      dialog: { showMessageBox: rs.fn() },
      shell: { openExternal: rs.fn() },
      BrowserWindow: class extends FakeWindow {
        static fromWebContents(contents: FakeContents) {
          return windows.find((item) => item.webContents === contents);
        }
        constructor() {
          super();
          windows.push(this);
        }
      },
      ipcMain: {
        handle: (name: string, handler: Handler) => {
          handlers.set(name, handler);
        },
      },
      nativeTheme: Object.assign(new EventEmitter(), {
        themeSource: "system",
        shouldUseDarkColors: false,
      }),
      session: {
        defaultSession: {
          setPermissionCheckHandler,
          setPermissionRequestHandler,
          webRequest: { onHeadersReceived },
        },
      },
      protocol: { registerSchemesAsPrivileged: rs.fn() },
      screen: {
        getPrimaryDisplay: () => ({ workArea: area }),
        getAllDisplays: () => [],
        getDisplayMatching: () => ({ workArea: area }),
      },
    }));
    await import("../electron/main");
    ready.resolve();
    for (let turn = 0; windows.length === 0 && turn < 100; turn++) await setTimeout(5);
    expect(app.requestSingleInstanceLock).toHaveBeenCalledTimes(1);
    expect(app.enableSandbox).toHaveBeenCalledTimes(1);
    const [window] = windows;
    app.emit("second-instance");
    expect(window.focus).toHaveBeenCalledTimes(1);
    const sender = window.webContents;
    const minimize = handlers.get("window:minimize")!;
    sender.mainFrame.url = "https://example.com";
    minimize({ sender, senderFrame: sender.mainFrame });
    sender.mainFrame.url = "http://127.0.0.1:33123/";
    minimize({ sender, senderFrame: { url: sender.mainFrame.url } });
    minimize({ sender, senderFrame: null });
    expect(window.minimize).not.toHaveBeenCalled();
    minimize({ sender, senderFrame: sender.mainFrame });
    expect(window.minimize).toHaveBeenCalledTimes(1);
    for (const event of ["will-navigate", "will-redirect"]) {
      const preventDefault = rs.fn();
      sender.emit(event, { url: "file:///other.html", preventDefault });
      expect(preventDefault).toHaveBeenCalledTimes(1);
    }
    expect(setPermissionCheckHandler.mock.calls[0][0]()).toBe(false);
    const answer = rs.fn();
    setPermissionRequestHandler.mock.calls[0][0](null, "camera", answer);
    expect(answer).toHaveBeenCalledWith(false);
    const open = handlers.get("window:open")!;
    await open({ sender, senderFrame: sender.mainFrame });
    expect(windows).toHaveLength(2);
    const secondary = windows[1];
    secondary.destroyed = true;
    secondary.getNormalBounds = () => {
      throw new Error("Native window was destroyed");
    };
    await open({ sender, senderFrame: sender.mainFrame });
    expect(windows).toHaveLength(3);
    handlers.get("window:close")!({ sender, senderFrame: sender.mainFrame });
    expect(window.close).not.toHaveBeenCalled();
    await setImmediate();
    expect(window.close).toHaveBeenCalledTimes(1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
