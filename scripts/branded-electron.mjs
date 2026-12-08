import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rcedit } from "rcedit";
import electronBinary from "electron";

async function digest(filename) {
  const hash = createHash("sha256");
  for await (const data of createReadStream(filename)) hash.update(data);
  return hash.digest("hex");
}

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
  const output = join(dirname(source), "Inka.exe");
  const stamp = output + ".stamp";
  const [binary, artwork, branded, stored] = await Promise.all([
    digest(source),
    digest(icon),
    digest(output).catch(ignoreMissing),
    readFile(stamp, "utf8").catch(ignoreMissing),
  ]);
  const inputs = { binary, artwork, product: "Inka" };
  if (branded && stored === JSON.stringify({ ...inputs, branded })) return output;

  const temporary = output + "." + randomUUID() + ".exe";
  const temporaryStamp = temporary + ".stamp";
  try {
    await copyFile(source, temporary);
    await applyBranding(temporary, {
      icon,
      "version-string": {
        ProductName: "Inka",
        FileDescription: "Inka",
        OriginalFilename: "Inka.exe",
      },
    });
    await writeFile(
      temporaryStamp,
      JSON.stringify({ ...inputs, branded: await digest(temporary) }),
    );
    await rename(temporary, output);
    await rename(temporaryStamp, stamp);
    return output;
  } finally {
    await Promise.all([temporary, temporaryStamp].map((file) => rm(file, { force: true })));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  console.log(await prepareBrandedElectron());
}
