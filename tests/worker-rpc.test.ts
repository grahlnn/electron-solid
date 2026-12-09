import { expect, test } from "@rstest/core";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { WorkerRpc } from "../electron/worker-rpc";
import type { SQLiteMethods } from "../electron/sqlite-worker";

test("real worker runs concurrent SQLite calls in WAL mode and persists versioned data", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "electron-solid-sqlite-"));
  const filename = path.join(dir, "app.sqlite");
  let rpc: WorkerRpc<SQLiteMethods> | undefined;
  try {
    const entry = path.join(dir, "sqlite-worker.mjs");
    const builder = spawn(
      "bun",
      ["build", "electron/sqlite-worker.ts", "--target=node", "--outfile=" + entry],
      { stdio: "inherit" },
    );
    const [code] = await once(builder, "exit");
    expect(code).toBe(0);
    rpc = new WorkerRpc(new Worker(entry, { workerData: filename }));
    await Promise.all(Array.from({ length: 12 }, () => rpc!.call("recordLaunch")));
    expect(await rpc.call("readLaunchCount")).toBe(12);
    await rpc.call("close");
    await expect(rpc.call("readLaunchCount")).rejects.toThrow();
    const first = rpc.terminate();
    expect(rpc.terminate()).toBe(first);
    await first;
    const database = new DatabaseSync(filename);
    try {
      expect(database.prepare("PRAGMA journal_mode").get()?.journal_mode).toBe("wal");
      expect(database.prepare("PRAGMA user_version").get()?.user_version).toBe(1);
      expect(database.prepare("SELECT count FROM launch_count").get()?.count).toBe(12);
    } finally {
      database.close();
    }
  } finally {
    await rpc?.terminate();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an unexpected worker failure rejects every pending request and subsequent calls", async () => {
  const worker = new Worker('throw new Error("worker failed")', { eval: true });
  const rpc = new WorkerRpc<{ read(): number }>(worker);
  try {
    const results = await Promise.allSettled([rpc.call("read"), rpc.call("read")]);
    expect(results).toEqual([
      { status: "rejected", reason: new Error("worker failed") },
      { status: "rejected", reason: new Error("worker failed") },
    ]);
    await expect(rpc.call("read")).rejects.toThrow("worker failed");
  } finally {
    await rpc.terminate();
  }
});
