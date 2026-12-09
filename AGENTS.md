# Electron Solid

Use Bun and the checked-in lockfile. Run the local checks in `package.json` and keep dev listeners on `127.0.0.1`.

Keep contracts in `src/shared`, native Electron code in `electron`, state machines in `src/core`, and renderer IPC in `src/desktop`. Compose UI in `src/app`. The architecture check enforces the dependency graph.
