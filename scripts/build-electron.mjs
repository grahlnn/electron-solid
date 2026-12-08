import { writeFile } from "node:fs/promises";

await Bun.build({
  entrypoints: ["electron/main.ts", "electron/preload.ts"],
  outdir: "dist-electron",
  target: "node",
  format: "cjs",
  external: ["electron"],
});

await writeFile("dist-electron/package.json", '{"type":"commonjs"}\n');
