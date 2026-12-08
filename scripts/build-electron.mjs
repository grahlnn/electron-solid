import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import pngToIco from "png-to-ico";

const outdir = path.resolve("dist-electron");
await rm(outdir, { recursive: true, force: true });
const result = Bun.spawn(
  [process.execPath, "node_modules/typescript/bin/tsc", "-p", "electron/tsconfig.json"],
  { stdio: ["inherit", "inherit", "inherit"] },
);
if ((await result.exited) !== 0) process.exit(result.exitCode ?? 1);
const options = { outdir, target: "node", external: ["electron"], metafile: true };
const main = await Bun.build({
  ...options,
  entrypoints: ["electron/main.ts", "electron/sqlite-worker.ts"],
  format: "esm",
});
const preload = await Bun.build({
  ...options,
  entrypoints: ["electron/preload.ts"],
  format: "cjs",
  naming: "[name].cjs",
});
const icon = "src/assets/electron-icon.png";
await mkdir(outdir, { recursive: true });
const inputs = [
  ...new Set([...Object.keys(main.metafile.inputs), ...Object.keys(preload.metafile.inputs), icon]),
].sort();
await Promise.all([
  copyFile(icon, path.join(outdir, "icon.png")),
  writeFile(path.join(outdir, "package.json"), '{"type":"module"}\n'),
  writeFile(path.join(outdir, "inputs.json"), JSON.stringify(inputs) + "\n"),
  ...(process.platform === "win32"
    ? [pngToIco(icon).then((data) => writeFile(path.join(outdir, "icon.ico"), data))]
    : []),
]);
