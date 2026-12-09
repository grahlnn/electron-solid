import { expect, rs, test } from "@rstest/core";
import { ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { prepareBrandedElectron } from "../scripts/branded-electron.mjs";
import {
  parseDesktopDevConfig,
  parseDevServerUrl,
  runDesktopDev,
  watchElectronInputs,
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
    expect(() => parseDesktopDevConfig({ APP_DEV_SERVER_PORT: port })).toThrow(
      /APP_DEV_SERVER_PORT/,
    );
    expect(() => parseDesktopDevConfig({ APP_CDP_PORT: port })).toThrow(/APP_CDP_PORT/);
  },
);

test("I6: accepts defaults and the full range of decimal ports", () => {
  expect(parseDesktopDevConfig({})).toEqual({ port: 3000, cdpPort: 9222 });
  for (const port of [1, ...Array.from({ length: 70 }, (_, index) => 2 + 937 * index), 65535]) {
    expect(
      parseDesktopDevConfig({ APP_DEV_SERVER_PORT: String(port), APP_CDP_PORT: String(port) }),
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

test("a changed input manifest disconnects Electron and serializes rebuilding before relaunch", async () => {
  const firstBuild = new TestChild();
  const rebuild = new TestChild();
  const first = new TestChild();
  const second = new TestChild();
  const running = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let next = 0;
  let onChange = () => {};
  const disconnected = Promise.withResolvers<void>();
  Object.assign(first, { connected: true });
  first.disconnect = () => {
    Object.assign(first, { connected: false });
    disconnected.resolve();
  };
  const watcher = { close: rs.fn(), beforeBuild: rs.fn(), afterBuild: rs.fn() };
  const build = rs
    .fn(() => firstBuild)
    .mockReturnValueOnce(firstBuild)
    .mockReturnValueOnce(rebuild);
  const launchElectron = () => {
    const index = next++;
    running[index].resolve();
    return [first, second][index];
  };
  const run = runDesktopDev({
    build,
    launchElectron,
    watch: (changed) => {
      onChange = changed;
      return watcher;
    },
    startServer: async () => ({ url: "http://127.0.0.1:3000/", close: async () => {} }),
  });
  firstBuild.finish(0);
  await running[0].promise;
  onChange();
  onChange();
  await disconnected.promise;
  expect(first.kill).not.toHaveBeenCalled();
  expect(build).toHaveBeenCalledTimes(1);
  first.finish(0);
  // Queue the completion after the runtime has observed the prior exit.
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(build).toHaveBeenCalledTimes(2);
  expect(watcher.beforeBuild).toHaveBeenCalledTimes(1);
  rebuild.finish(0);
  await running[1].promise;
  expect(watcher.afterBuild).toHaveBeenCalledTimes(1);
  second.finish(0);
  await expect(run.exited).resolves.toBe(0);
  expect(watcher.close).toHaveBeenCalledTimes(1);
});

test("Windows branding stamps content and only edits the temporary executable", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "electron-solid-brand-"));
  try {
    const source = path.join(directory, "electron.exe");
    const icon = path.join(directory, "icon.ico");
    await writeFile(source, "vendor binary");
    await writeFile(icon, "icon");
    const applyBranding = rs.fn(async (file: string) => {
      await writeFile(file, "branded binary");
    });
    const options = { platform: "win32" as const, source, icon, applyBranding };
    const branded = await prepareBrandedElectron(options);
    expect(await prepareBrandedElectron(options)).toBe(branded);
    expect(applyBranding).toHaveBeenCalledTimes(1);
    expect(applyBranding.mock.calls[0][0]).not.toBe(branded);
    expect(await readFile(source, "utf8")).toBe("vendor binary");
    expect(await readFile(branded, "utf8")).toBe("branded binary");
    await writeFile(icon, "replacement");
    expect(await prepareBrandedElectron(options)).toBe(branded);
    expect(applyBranding).toHaveBeenCalledTimes(2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the filesystem watcher observes manifest changes and tracks newly listed build inputs", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "electron-solid-watch-"));
  let watcher: ReturnType<typeof watchElectronInputs> | undefined;
  try {
    await Promise.all(
      ["electron", "dist-electron", "src"].map((directory) => mkdir(path.join(root, directory))),
    );
    const manifest = path.join(root, "dist-electron", "inputs.json");
    await writeFile(manifest, JSON.stringify(["electron/main.ts"]));
    const input = path.join(root, "src", "contract.ts");
    await writeFile(input, "export {}");
    let event = Promise.withResolvers<void>();
    watcher = watchElectronInputs(() => event.resolve(), root);
    await writeFile(manifest, JSON.stringify(["electron/main.ts", "src/contract.ts"]));
    await event.promise;
    watcher.beforeBuild();
    watcher.afterBuild();
    event = Promise.withResolvers<void>();
    await writeFile(input, "export const contract = 1");
    await event.promise;
  } finally {
    watcher?.close();
    await rm(root, { recursive: true, force: true });
  }
});
