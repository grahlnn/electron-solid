import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { inspect } from "node:util";
import path from "node:path";

export function crashLogger(userData: string, maxBytes = 512 * 1024) {
  const directory = path.join(userData, "logs");
  const filename = path.join(directory, "crash.jsonl");
  return (kind: string, reason: unknown) => {
    try {
      const detail = inspect(reason, {
        depth: 3,
        maxArrayLength: 20,
        maxStringLength: 2048,
        customInspect: false,
      });
      const serialize = (error: string) =>
        JSON.stringify({ time: new Date().toISOString(), kind, error }) + "\n";
      let line = serialize(detail.slice(0, Math.floor(maxBytes / 2)));
      if (Buffer.byteLength(line) > maxBytes) line = serialize("[error exceeded log record limit]");
      if (Buffer.byteLength(line) > maxBytes) return;
      mkdirSync(directory, { recursive: true });
      if (
        (statSync(filename, { throwIfNoEntry: false })?.size ?? 0) + Buffer.byteLength(line) >
        maxBytes
      ) {
        rmSync(filename + ".1", { force: true });
        renameSync(filename, filename + ".1");
      }
      appendFileSync(filename, line);
    } catch {
      // Logging is a last-resort sink during process failure.
    }
  };
}

export function installCrashLog(userData: string) {
  const log = crashLogger(userData);
  process.on("uncaughtExceptionMonitor", (error) => log("uncaughtException", error));
  process.on("unhandledRejection", (reason) => log("unhandledRejection", reason));
  return log;
}
