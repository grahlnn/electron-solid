# Electron Solid

Electron Solid is an Electron 45 desktop template with a Solid 2 renderer, Tailwind CSS 4, and an XState 6 application session backed by Effect 4.

## Local commands

- `bun install --frozen-lockfile` installs the locked dependencies. The desktop launcher and test scripts prepare the Electron binary when needed. Use Bun and Node.js 22.22 or newer.
- `bun run dev` starts Rsbuild at `127.0.0.1:3000` and Electron's dev debugger at `127.0.0.1:9222`. Override the ports with `APP_DEV_SERVER_PORT` and `APP_CDP_PORT`. Changes to Electron inputs rebuild and restart the desktop process.
- `bun run check:all` runs formatting, lint, types, architecture, Node and DOM tests, production builds, and Storybook.
- `bun run test:e2e` exercises the built application with the project Electron binary. Run `bun run build` first.
- `bun run dist:dir` packages an unpacked application from the build outputs. `bun run dist` builds the platform installer. The tag workflow produces Windows NSIS, macOS DMG, and Linux AppImage artifacts.
- `bun run desktop:brand` prepares the optional branded Windows development executable. Set `APP_BRANDED_ELECTRON=1` to use it in the dev launcher.

Production uses `app://renderer/index.html` with a sandboxed preload and a strict Content Security Policy. Set `APP_MULTI_WINDOW=1` to enable the New window command. The production debugging port is enabled only when `APP_CDP_PORT` is supplied. Theme, window geometry, the SQLite launch counter, and bounded crash logs live under Electron's `userData` directory.

## Layers

- `src/shared` owns runtime-independent contracts.
- `electron` owns native windows, security, persistence and worker lifetime.
- `src/core` owns scheduling and the XState/Effect session. `src/desktop` owns the renderer bridge and window subscriptions.
- `src/ui` contains reusable Solid primitives and the title bar. `src/app` composes the session, commands, error boundary and views.
