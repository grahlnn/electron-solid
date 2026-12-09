import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { readFileSync, watch as watchFileSystem } from "node:fs";
import path from "node:path";
import { desktopEnv } from "../src/shared/application.ts";

function parsePort(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined) return fallback;
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(name + " must be an integer from 1 to 65535");
  }
  return port;
}

export function parseDesktopDevConfig(env: NodeJS.ProcessEnv) {
  return {
    port: parsePort(env, desktopEnv.devServerPort, 3000),
    cdpPort: parsePort(env, desktopEnv.cdpPort, 9222),
  };
}

export function parseDevServerUrl(raw: string | undefined): string {
  const url = raw ? URL.parse(raw) : null;
  if (
    !url ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.hostname !== "127.0.0.1"
  ) {
    throw new Error("Rsbuild must return an HTTP(S) URL on 127.0.0.1");
  }
  return url.href;
}

type DevServer = { url: string | undefined; close(): Promise<void> };
type Watcher = { close(): void; beforeBuild(): void; afterBuild(): void };

export function watchElectronInputs(notify: () => void, root = process.cwd()): Watcher {
  const output = path.join(root, "dist-electron");
  const manifest = path.join(output, "inputs.json");
  const electron = path.join(root, "electron");
  const sources = new Map<string, ReturnType<typeof watchFileSystem>>();
  let names = new Map<string, Set<string>>();
  let manifestWatcher: ReturnType<typeof watchFileSystem> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    clearTimeout(deadline);
    deadline = setTimeout(notify, 90);
  };
  const observe = (directory: string, accept: (file: string) => boolean, recursive = false) => {
    const watcher = watchFileSystem(directory, { recursive }, (_event, file) => {
      if (file === null || accept(file)) changed();
    });
    watcher.on("error", changed);
    return watcher;
  };
  const electronWatcher = observe(electron, () => true, true);
  const beforeBuild = () => {
    manifestWatcher?.close();
    manifestWatcher = undefined;
  };
  const afterBuild = () => {
    beforeBuild();
    const inputs = JSON.parse(readFileSync(manifest, "utf8")) as string[];
    names = new Map();
    for (const input of inputs) {
      const file = path.resolve(root, input);
      if (file.startsWith(electron + path.sep)) continue;
      const directory = path.dirname(file);
      const files = names.get(directory) ?? new Set();
      files.add(path.basename(file));
      names.set(directory, files);
    }
    for (const directory of names.keys()) {
      if (!sources.has(directory)) {
        sources.set(
          directory,
          observe(directory, (file) => names.get(directory)?.has(file) ?? false),
        );
      }
    }
    for (const [directory, watcher] of sources) {
      if (names.has(directory)) continue;
      watcher.close();
      sources.delete(directory);
    }
    manifestWatcher = observe(output, (file) => file === "inputs.json");
  };
  const close = () => {
    clearTimeout(deadline);
    beforeBuild();
    electronWatcher.close();
    for (const watcher of sources.values()) watcher.close();
  };
  try {
    afterBuild();
    return { close, beforeBuild, afterBuild };
  } catch (error) {
    close();
    throw error;
  }
}

function childExit(child: ChildProcess) {
  if (child.exitCode !== null) return Promise.resolve(child.exitCode);
  if (child.signalCode !== null) return Promise.resolve(1);
  return once(child, "exit").then(([code]) => (typeof code === "number" ? code : 1));
}

export function runDesktopDev({
  build,
  startServer,
  launchElectron,
  watch,
}: {
  build(): ChildProcess;
  startServer(signal: AbortSignal): Promise<DevServer>;
  launchElectron(url: string): ChildProcess;
  watch?(changed: () => void): Watcher;
}) {
  const shutdown = new AbortController();
  let active: ChildProcess | undefined;
  let server: DevServer | undefined;
  let watcher: Watcher | undefined;
  let exitCode = 0;
  let dirty = false;
  let changed = Promise.withResolvers<void>();

  const markChanged = () => {
    dirty = true;
    changed.resolve();
  };
  const awaitChange = () => (dirty ? Promise.resolve() : changed.promise);
  const runChild = (child: ChildProcess) => {
    active = child;
    return childExit(child).finally(() => {
      if (active === child) active = undefined;
    });
  };
  const stopChild = (child = active) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    if (!child.connected) {
      child.kill();
      return;
    }
    child.disconnect();
    const timer = setTimeout(() => child.kill(), 5000);
    timer.unref();
    child.once("exit", () => clearTimeout(timer));
  };
  function stop(code: number) {
    if (shutdown.signal.aborted) return;
    exitCode = code;
    shutdown.abort();
    stopChild();
    changed.resolve();
  }
  const rebuild = async () => {
    dirty = false;
    changed = Promise.withResolvers<void>();
    watcher?.beforeBuild();
    const code = await runChild(build());
    if (code === 0) watcher?.afterBuild();
    return code;
  };

  const exited = (async () => {
    try {
      const buildCode = await rebuild();
      if (shutdown.signal.aborted) return exitCode;
      if (buildCode !== 0) return buildCode;

      server = await startServer(shutdown.signal);
      if (shutdown.signal.aborted) return exitCode;
      const url = parseDevServerUrl(server.url);
      watcher = watch?.(markChanged);
      while (!shutdown.signal.aborted) {
        const child = launchElectron(url);
        const done = runChild(child);
        if (!watcher) {
          const code = await done;
          return shutdown.signal.aborted ? exitCode : code;
        }
        const code = await Promise.race([done, awaitChange().then(() => undefined)]);
        if (code !== undefined && !dirty) return shutdown.signal.aborted ? exitCode : code;
        if (!shutdown.signal.aborted) stopChild(child);
        await done;
        while (!shutdown.signal.aborted && (await rebuild()) !== 0) await awaitChange();
      }
      return exitCode;
    } catch (error) {
      if (shutdown.signal.aborted) return exitCode;
      throw error;
    } finally {
      watcher?.close();
      await server?.close();
    }
  })();

  return { stop, exited };
}
