import { expect, test } from "@rstest/core";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { retryFileOperation, writeFileAtomic } from "../electron/native-files";
import { SerialWork } from "../electron/serial-work";
import { RetryableValue } from "../src/shared/retryable-value";

test("Windows transient file errors retry in order while other failures surface", async () => {
  const codes = ["EPERM", "EBUSY"];
  const value = await retryFileOperation(async () => {
    const code = codes.shift();
    if (code) throw Object.assign(new Error(code), { code });
    return "saved";
  }, true);
  expect(value).toBe("saved");
  await expect(
    retryFileOperation(async () => {
      throw new Error("unexpected");
    }, true),
  ).rejects.toThrow("unexpected");
});

test("atomic replacement and serial drain recover from a rejected job", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "electron-solid-files-"));
  try {
    const file = path.join(dir, "config.json");
    const queue = new SerialWork();
    const first = queue.run(async () => {
      await writeFileAtomic(file, "old");
      throw new Error("rejected");
    });
    const second = queue.run(async () => {
      expect(await readFile(file, "utf8")).toBe("old");
      await writeFileAtomic(file, "new");
    });
    await expect(first).rejects.toThrow("rejected");
    await second;
    await queue.drain();
    expect(await readFile(file, "utf8")).toBe("new");
    expect(await readdir(dir)).toEqual(["config.json"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("RetryableValue shares one opening and retries failures", async () => {
  const cache = new RetryableValue<number>();
  let calls = 0;
  const bad = cache.get(() => {
    calls++;
    throw new Error("open failed");
  });
  expect(cache.get(() => 9)).toBe(bad);
  await expect(bad).rejects.toThrow("open failed");
  const success = cache.get(() => {
    calls++;
    return 7;
  });
  expect(cache.get(() => 8)).toBe(success);
  await expect(success).resolves.toBe(7);
  expect(calls).toBe(2);
});
