# inka

The renderer uses Solid and Tailwind CSS. Electron's main process owns navigation, window state, and native controls. The preload exposes the typed desktop API to the renderer.

Use the scripts in `package.json` for validation. `bun run dev` starts both Rsbuild and Electron. Keep local listeners on `127.0.0.1`.
