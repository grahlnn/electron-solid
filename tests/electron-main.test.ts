import { afterEach, expect, rs, test } from "@rstest/core";
import { EventEmitter } from "node:events";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { WindowState } from "../electron/window-state";

class TestContents extends EventEmitter {
  destroyed = false;
  mainFrame = { url: "" };
  isDestroyed = () => this.destroyed;
  getURL = () => this.mainFrame.url;
  send = rs.fn<(_channel: string, _state: WindowState) => void>();
  setWindowOpenHandler = rs.fn();
}

class TestWindow extends EventEmitter {
  destroyed = false;
  focused = false;
  maximized = false;
  webContents = new TestContents();
  show = rs.fn();
  removeMenu = rs.fn();
  isDestroyed = () => this.destroyed;
  isFocused = rs.fn(() => this.focused);
  isMaximized = rs.fn(() => this.maximized);
  minimize = rs.fn();
  maximize = rs.fn();
  unmaximize = rs.fn();
  close = rs.fn();

  loadFile = (file: string) => this.loadURL(pathToFileURL(file).href);
  loadURL = (url: string) => {
    this.webContents.mainFrame.url = url;
    return this.loading.promise;
  };
  loading = Promise.withResolvers<void>();
  destroy = rs.fn(() => {
    this.webContents.destroyed = true;
    this.destroyed = true;
    this.emit("closed");
  });

  constructor(readonly options: Electron.BrowserWindowConstructorOptions) {
    super();
  }
}

type Message = { sender: TestContents; senderFrame: { url: string } | null };
type HeadersListener = (
  details: Pick<
    Electron.OnHeadersReceivedListenerDetails,
    "resourceType" | "url" | "responseHeaders"
  >,
  callback: (response: Electron.HeadersReceivedResponse) => void,
) => void;

async function startMain(devUrl?: string) {
  rs.resetModules();
  rs.stubEnv("INKA_DEV_SERVER_URL", devUrl);
  const app = Object.assign(new EventEmitter(), {
    enableSandbox: rs.fn(),
    getAppPath: () => path.resolve("dist-electron"),
    whenReady: () => Promise.resolve(),
    quit: rs.fn(),
    exit: rs.fn(),
  });
  const windows: TestWindow[] = [];
  const handles = new Map<string, (event: Message) => unknown>();
  const onHeadersReceived = rs.fn<(_listener: HeadersListener) => void>();
  rs.doMock("electron", () => ({
    app,
    nativeTheme: { shouldUseDarkColors: !!devUrl },
    session: { defaultSession: { webRequest: { onHeadersReceived } } },
    ipcMain: {
      handle: (channel: string, handle: (event: Message) => unknown) =>
        handles.set(channel, handle),
    },
    BrowserWindow: class extends TestWindow {
      constructor(options: Electron.BrowserWindowConstructorOptions) {
        super(options);
        windows.push(this);
      }
    },
  }));
  await import("../electron/main");

  return { app, windows, handles, onHeadersReceived };
}

afterEach(() => {
  rs.restoreAllMocks();
  rs.unstubAllEnvs();
});

test("I1: both navigation hooks and privileged IPC enforce the app policy", async () => {
  const {
    windows: [window],
    handles,
    onHeadersReceived,
  } = await startMain("http://127.0.0.1:3000/");
  const contents = window.webContents;
  expect(window.options.backgroundColor).toBe("#0a0a0a");
  expect(window.options.webPreferences).toMatchObject({
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  });
  for (const event of ["will-navigate", "will-redirect"]) {
    const preventDefault = rs.fn();
    contents.emit(event, { url: "http://127.0.0.1:3000/settings", preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    contents.emit(event, { url: "http://example.test/", preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
  }

  const minimize = handles.get("window:minimize")!;
  minimize({ sender: contents, senderFrame: { url: contents.getURL() } });
  minimize({ sender: new TestContents(), senderFrame: contents.mainFrame });
  minimize({ sender: contents, senderFrame: null });
  contents.mainFrame.url = "http://example.test/";
  minimize({ sender: contents, senderFrame: contents.mainFrame });
  expect(window.minimize).not.toHaveBeenCalled();
  contents.mainFrame.url = "http://127.0.0.1:3000/settings";
  minimize({ sender: contents, senderFrame: contents.mainFrame });
  expect(window.minimize).toHaveBeenCalledTimes(1);

  const [addHeaders] = onHeadersReceived.mock.calls[0];
  const callback = rs.fn();
  addHeaders(
    {
      url: contents.getURL(),
      resourceType: "mainFrame",
      responseHeaders: {
        "content-security-policy": ["form-action 'self'"],
        "Content-Type": ["text/html"],
      },
    },
    callback,
  );
  expect(callback).toHaveBeenCalledWith({
    responseHeaders: {
      "Content-Type": ["text/html"],
      "content-security-policy": [
        "form-action 'self'",
        expect.stringContaining("frame-ancestors 'none'"),
      ],
    },
  });
  addHeaders({ url: contents.getURL(), resourceType: "script" }, callback);
  expect(callback).toHaveBeenLastCalledWith({});
});

test("I2: a stale close event cannot clear ownership and destroyed windows never publish", async () => {
  const { app, windows, handles } = await startMain();
  const first = windows[0];
  expect(first.options.backgroundColor).toBe("#f5f8fa");
  first.emit("closed");
  app.emit("activate");
  const current = windows[1];
  first.emit("closed");
  const contents = current.webContents;
  const request = { sender: contents, senderFrame: contents.mainFrame };
  expect(handles.get("window:get-state")!(request)).toEqual({ focused: false, maximized: false });

  current.isFocused.mockClear();
  contents.destroyed = true;
  current.emit("focus");
  expect(handles.get("window:get-state")!(request)).toBeUndefined();
  contents.destroyed = false;
  current.destroyed = true;
  current.emit("blur");
  expect(handles.get("window:get-state")!(request)).toBeUndefined();
  expect(contents.send).not.toHaveBeenCalled();
  expect(current.isFocused).not.toHaveBeenCalled();
});

test.each(["event", "promise"])("I2: a startup load failure exits once via %s", async (cause) => {
  const log = rs.spyOn(console, "error").mockImplementation(() => {});
  const {
    app,
    windows: [window],
  } = await startMain();
  window.webContents.emit("did-fail-load", {}, -6, "ERR_FILE_NOT_FOUND", "", false);
  expect(app.exit).not.toHaveBeenCalled();

  if (cause === "event") {
    window.webContents.emit("did-fail-load", {}, -6, "ERR_FILE_NOT_FOUND", "", true);
  }
  window.loading.reject(new Error("load failed"));
  await Promise.resolve();
  window.emit("ready-to-show");
  app.emit("activate");
  expect(window.show).not.toHaveBeenCalled();
  expect(window.destroy).toHaveBeenCalledTimes(1);
  expect(app.exit).toHaveBeenCalledExactlyOnceWith(1);
  expect(log).toHaveBeenCalledTimes(1);
});

test("I7: initial reads reply individually and pushes require a changed snapshot", async () => {
  const {
    windows: [window],
    handles,
  } = await startMain();
  const contents = window.webContents;
  const getState = () =>
    handles.get("window:get-state")!({ sender: contents, senderFrame: contents.mainFrame });
  expect(getState()).toEqual({ focused: false, maximized: false });
  expect(getState()).toEqual({ focused: false, maximized: false });
  window.emit("blur");
  expect(contents.send).not.toHaveBeenCalled();
  window.focused = true;
  window.emit("focus");
  window.emit("focus");
  window.maximized = true;
  window.emit("maximize");
  expect(getState()).toEqual({ focused: true, maximized: true });
  expect(contents.send.mock.calls).toEqual([
    ["window:state", { focused: true, maximized: false }],
    ["window:state", { focused: true, maximized: true }],
  ]);
});
