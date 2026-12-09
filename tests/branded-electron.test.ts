import { afterEach, expect, rs, test } from "@rstest/core";
import * as nativeStreams from "node:fs" with { rstest: "importActual" };
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import * as nativeFiles from "node:fs/promises" with { rstest: "importActual" };
import os from "node:os";
import path from "node:path";
import { prepareBrandedElectron } from "../scripts/branded-electron.mjs";

const observed = rs.hoisted(() => ({
  reads: rs.fn(),
  streams: rs.fn(),
  renamed: rs.fn(),
}));

rs.mock("node:fs", () => {
  return {
    ...nativeStreams,
    createReadStream: (...args: Parameters<typeof nativeStreams.createReadStream>) => {
      observed.streams(args[0]);
      return nativeStreams.createReadStream(...args);
    },
  };
});

rs.mock("node:fs/promises", () => {
  return {
    ...nativeFiles,
    readFile: (...args: Parameters<typeof nativeFiles.readFile>) => {
      observed.reads(args[0]);
      return nativeFiles.readFile(...args);
    },
    rename: (from: string, to: string) => {
      observed.renamed(to);
      return nativeFiles.rename(from, to);
    },
  };
});

afterEach(() => {
  observed.reads.mockReset();
  observed.streams.mockReset();
  observed.renamed.mockReset();
});

async function withBranding(
  run: (
    options: { source: string; icon: string; platform: "win32" },
    output: string,
  ) => Promise<void>,
) {
  const root = await mkdtemp(path.join(os.tmpdir(), "electron-solid-brand-audit-"));
  try {
    const source = path.join(root, "electron.exe");
    const icon = path.join(root, "icon.ico");
    await writeFile(source, "electron");
    await writeFile(icon, "icon");
    await run({ source, icon, platform: "win32" }, path.join(root, "electron-solid.exe"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("a valid branding stamp reads only the icon and stamp and never hashes executables", async () => {
  await withBranding(async (options, output) => {
    const brand = rs.fn(async (temporary: string) => {
      await copyFile(options.icon, temporary);
    });
    expect(await prepareBrandedElectron({ ...options, applyBranding: brand })).toBe(output);
    expect(observed.streams).not.toHaveBeenCalled();
    observed.reads.mockClear();
    expect(await prepareBrandedElectron({ ...options, applyBranding: brand })).toBe(output);
    expect(observed.reads.mock.calls.map(([file]) => file).sort()).toEqual(
      [options.icon, output + ".stamp"].sort(),
    );
    expect(observed.streams).not.toHaveBeenCalled();
    expect(brand).toHaveBeenCalledTimes(1);
    await writeFile(options.source, "updated source with a different size");
    await prepareBrandedElectron({ ...options, applyBranding: brand });
    expect(brand).toHaveBeenCalledTimes(2);
  });
});

test("branding retries EPERM, EBUSY and EACCES for both atomic publishes", async () => {
  await withBranding(async (options, output) => {
    const stamp = output + ".stamp";
    const failures = new Map([
      [output, ["EPERM", "EBUSY"]],
      [stamp, ["EACCES", "EPERM"]],
    ]);
    observed.renamed.mockImplementation((file: string) => {
      const code = failures.get(file)?.shift();
      if (code) throw Object.assign(new Error(code), { code });
    });
    const applyBranding = rs.fn(async (file: string) => {
      await writeFile(file, "branded");
    });
    expect(await prepareBrandedElectron({ ...options, applyBranding })).toBe(output);
    expect(applyBranding).toHaveBeenCalledTimes(1);
    expect(observed.renamed.mock.calls.flat()).toEqual([
      output,
      output,
      output,
      stamp,
      stamp,
      stamp,
    ]);
    expect(await readFile(output, "utf8")).toBe("branded");
    expect(JSON.parse(await readFile(stamp, "utf8")).binary.size).toBe(8);
  });
});
