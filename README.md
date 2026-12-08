# inka

inka is a Solid and Electron desktop template with a custom title bar and Tailwind CSS.

- `bun install --frozen-lockfile` installs the locked dependencies.
- `bun run dev` starts Electron and Rsbuild on `127.0.0.1:3000`. Electron's debugging port defaults to `9222`. Set `INKA_DEV_SERVER_PORT` or `INKA_CDP_PORT` to override either port.
- `bun run build` verifies the source and builds the renderer in `dist` and Electron in `dist-electron`.
- `bun run storybook` opens the Topbar story on `127.0.0.1:6006`.
