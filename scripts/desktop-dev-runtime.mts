import type { ChildProcess } from "node:child_process";
import { once } from "node:events";

function parsePort(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined) return fallback;
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} must be an integer from 1 to 65535`);
  }
  return port;
}

export function parseDesktopDevConfig(env: NodeJS.ProcessEnv) {
  return {
    port: parsePort(env.INKA_DEV_SERVER_PORT, 3000, "INKA_DEV_SERVER_PORT"),
    cdpPort: parsePort(env.INKA_CDP_PORT, 9222, "INKA_CDP_PORT"),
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

type DevServer = {
  url: string | undefined;
  close(): Promise<void>;
};

export function runDesktopDev({
  build,
  startServer,
  launchElectron,
}: {
  build(): ChildProcess;
  startServer(signal: AbortSignal): Promise<DevServer>;
  launchElectron(url: string): ChildProcess;
}) {
  const shutdown = new AbortController();
  let activeChild: ChildProcess | undefined;
  let server: DevServer | undefined;
  let exitCode = 0;

  function stop(code: number) {
    if (shutdown.signal.aborted) return;
    exitCode = code;
    shutdown.abort();
    if (activeChild && activeChild.exitCode === null && activeChild.signalCode === null) {
      activeChild.kill();
    }
  }

  async function runChild(child: ChildProcess): Promise<number> {
    activeChild = child;
    try {
      if (child.exitCode !== null) return child.exitCode;
      if (child.signalCode !== null) return 1;
      const [code, signal] = (await once(child, "exit")) as [number | null, NodeJS.Signals | null];
      return signal ? 1 : (code ?? 1);
    } finally {
      activeChild = undefined;
    }
  }

  const exited = (async () => {
    try {
      const buildCode = await runChild(build());
      if (shutdown.signal.aborted) return exitCode;
      if (buildCode !== 0) return buildCode;

      server = await startServer(shutdown.signal);
      if (shutdown.signal.aborted) return exitCode;

      const electronCode = await runChild(launchElectron(parseDevServerUrl(server.url)));
      return shutdown.signal.aborted ? exitCode : electronCode;
    } catch (error) {
      if (shutdown.signal.aborted) return exitCode;
      throw error;
    } finally {
      await server?.close();
    }
  })();

  return { stop, exited };
}
