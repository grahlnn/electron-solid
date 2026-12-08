import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout } from "node:timers/promises";

export async function retryFileOperation<T>(
  operation: () => Promise<T>,
  retry = process.platform === "win32",
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (!retry || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") || attempt === 5) {
        throw error;
      }
      await setTimeout(8 * 2 ** attempt);
    }
  }
}

export async function writeFileAtomic(filename: string, contents: string) {
  await mkdir(dirname(filename), { recursive: true });
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, contents, { flag: "wx" });
    await retryFileOperation(() => rename(temporary, filename));
  } finally {
    await retryFileOperation(() => rm(temporary, { force: true }));
  }
}

export async function readStoredJson(filename: string): Promise<unknown> {
  try {
    return JSON.parse(await retryFileOperation(() => readFile(filename, "utf8"))) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}
