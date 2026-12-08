import { expect, rs, test } from "@rstest/core";
import { ChildProcess } from "node:child_process";
import {
  parseDesktopDevConfig,
  parseDevServerUrl,
  runDesktopDev,
} from "../scripts/desktop-dev-runtime.mts";

class TestChild extends ChildProcess {
  override kill = rs.fn(() => true);

  finish(code: number | null, signal: NodeJS.Signals | null = null) {
    Object.assign(this, { exitCode: code, signalCode: signal });
    this.emit("exit", code, signal);
  }
}

function fixture(url: string | undefined = "http://127.0.0.1:3000/") {
  const build = new TestChild();
  const electron = new TestChild();
  const close = rs.fn(async () => {});
  const startServer = rs.fn(async (_signal: AbortSignal) => ({ url, close }));
  const launched = Promise.withResolvers<void>();
  const launchElectron = rs.fn((_url: string) => {
    launched.resolve();
    return electron;
  });
  const desktop = runDesktopDev({ build: () => build, startServer, launchElectron });
  return {
    build,
    electron,
    desktop,
    close,
    startServer,
    launchElectron,
    launched: launched.promise,
  };
}

test.each(["", " ", "0", "-1", "65536", "abc", "3000.5", "NaN", "3e3", "0xff"])(
  "I6: rejects invalid port %j for both listeners",
  (port) => {
    expect(() => parseDesktopDevConfig({ INKA_DEV_SERVER_PORT: port })).toThrow(
      /INKA_DEV_SERVER_PORT/,
    );
    expect(() => parseDesktopDevConfig({ INKA_CDP_PORT: port })).toThrow(/INKA_CDP_PORT/);
  },
);

test("I6: accepts defaults and the full range of decimal ports", () => {
  expect(parseDesktopDevConfig({})).toEqual({ port: 3000, cdpPort: 9222 });
  for (const port of [1, ...Array.from({ length: 70 }, (_, index) => 2 + 937 * index), 65535]) {
    expect(
      parseDesktopDevConfig({ INKA_DEV_SERVER_PORT: String(port), INKA_CDP_PORT: String(port) }),
    ).toEqual({ port, cdpPort: port });
  }
});

test.each([
  undefined,
  "",
  " ",
  "bad",
  "file:///index.html",
  "http://example.test/",
  "http://user@127.0.0.1:3000/",
])("I6: refuses a missing or nonlocal development URL %j", (url) => {
  expect(() => parseDevServerUrl(url)).toThrow(/127\.0\.0\.1/);
  expect(parseDevServerUrl("https://127.0.0.1:3000")).toBe("https://127.0.0.1:3000/");
});

test("I6: stopping during the build waits for its exit and never starts a server", async () => {
  const { build, desktop, startServer } = fixture();
  const completed = rs.fn();
  void desktop.exited.then(completed);
  desktop.stop(130);
  desktop.stop(143);
  await Promise.resolve();
  expect(build.kill).toHaveBeenCalledTimes(1);
  expect(completed).not.toHaveBeenCalled();
  build.finish(null, "SIGTERM");
  await expect(desktop.exited).resolves.toBe(130);
  expect(startServer).not.toHaveBeenCalled();
});

test.each([
  [2, null, 2],
  [null, "SIGTERM", 1],
] as const)("I6: a build exit (%s, %s) never starts a server", async (code, signal, expected) => {
  const { build, desktop, startServer } = fixture();
  build.finish(code, signal);
  await expect(desktop.exited).resolves.toBe(expected);
  expect(startServer).not.toHaveBeenCalled();
});

test("I6: cancellation during server startup closes the late server without launching Electron", async () => {
  const build = new TestChild();
  const close = rs.fn(async () => {});
  const start = Promise.withResolvers<{ url: string; close: typeof close }>();
  const started = Promise.withResolvers<AbortSignal>();
  const startServer = rs.fn((signal: AbortSignal) => {
    started.resolve(signal);
    return start.promise;
  });
  const launchElectron = rs.fn(() => new TestChild());
  const desktop = runDesktopDev({ build: () => build, startServer, launchElectron });
  build.finish(0);
  const signal = await started.promise;
  desktop.stop(143);
  expect(signal.aborted).toBe(true);
  start.resolve({ url: "http://127.0.0.1:3000/", close });
  await expect(desktop.exited).resolves.toBe(143);
  expect(close).toHaveBeenCalledTimes(1);
  expect(launchElectron).not.toHaveBeenCalled();
});

test("I6: an empty server URL closes the server and cannot fall back to production", async () => {
  const { build, desktop, close, launchElectron } = fixture("");
  build.finish(0);
  await expect(desktop.exited).rejects.toThrow(/127\.0\.0\.1/);
  expect(close).toHaveBeenCalledTimes(1);
  expect(launchElectron).not.toHaveBeenCalled();
});

test("I6: shutdown waits for the active Electron process and closes Rsbuild once", async () => {
  const { build, electron, desktop, close, launchElectron, launched } = fixture();
  build.finish(0);
  await launched;
  expect(launchElectron).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:3000/");
  desktop.stop(143);
  desktop.stop(130);
  expect(build.kill).not.toHaveBeenCalled();
  expect(electron.kill).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  electron.finish(null, "SIGTERM");
  await expect(desktop.exited).resolves.toBe(143);
  expect(close).toHaveBeenCalledTimes(1);
});

test("I6: an independently signaled Electron process propagates failure", async () => {
  const { build, electron, desktop, close, launched } = fixture();
  build.finish(0);
  await launched;
  electron.finish(null, "SIGTERM");
  await expect(desktop.exited).resolves.toBe(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(electron.kill).not.toHaveBeenCalled();
});
