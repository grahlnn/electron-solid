import { createHash, randomUUID } from "node:crypto";
import { copyFile, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rcedit } from "rcedit";
import electronBinary from "electron";
import manifest from "../package.json" with { type: "json" };
import { retryFileOperation } from "../electron/native-files.ts";
import { applicationName } from "../src/shared/application.ts";

const executableName = `${manifest.name}.exe`;
const versionStrings = {
  ProductName: applicationName,
  FileDescription: applicationName,
  OriginalFilename: executableName,
};

const ignoreMissing = (error) => {
  if (error.code !== "ENOENT") throw error;
};

export async function prepareBrandedElectron({
  source = String(electronBinary),
  icon = "dist-electron/icon.ico",
  platform = process.platform,
  applyBranding = rcedit,
} = {}) {
  if (platform !== "win32") throw new Error("Desktop executable branding is available on Windows");
  const output = join(dirname(source), executableName);
  const stamp = output + ".stamp";
  const [binary, artwork, branded, stored] = await Promise.all([
    stat(source),
    readFile(icon),
    stat(output).catch(ignoreMissing),
    readFile(stamp, "utf8").catch(ignoreMissing),
  ]);
  const fingerprint = JSON.stringify({
    binary: { size: binary.size, mtimeMs: binary.mtimeMs },
    artwork: createHash("sha256").update(artwork).digest("hex"),
    version: manifest.version,
    versionStrings,
  });
  if (branded?.isFile() && stored === fingerprint) return output;

  const temporary = output + "." + randomUUID() + ".exe";
  const temporaryStamp = temporary + ".stamp";
  try {
    await copyFile(source, temporary);
    await applyBranding(temporary, { icon, "version-string": versionStrings });
    await writeFile(temporaryStamp, fingerprint);
    await retryFileOperation(() => rename(temporary, output), true);
    await retryFileOperation(() => rename(temporaryStamp, stamp), true);
    return output;
  } finally {
    await Promise.all([temporary, temporaryStamp].map((file) => rm(file, { force: true })));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  console.log(await prepareBrandedElectron());
}
