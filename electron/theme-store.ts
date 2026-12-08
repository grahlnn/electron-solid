import type { NativeTheme } from "electron";
import { isThemeMode, type ThemeMode, type ThemeState } from "../src/shared/desktop-contract";
import { readStoredJson, writeFileAtomic } from "./native-files";
import { SerialWork } from "./serial-work";

export async function openThemeStore(
  filename: string,
  nativeTheme: NativeTheme,
  publish: (state: ThemeState) => void,
) {
  const queue = new SerialWork();
  const stored = await readStoredJson(filename);
  nativeTheme.themeSource = isThemeMode(stored) ? stored : "system";
  const snapshot = (): ThemeState => ({
    themeMode: nativeTheme.themeSource,
    resolvedTheme: nativeTheme.shouldUseDarkColors ? "dark" : "light",
  });
  let last = snapshot();
  const update = () => {
    const next = snapshot();
    if (next.themeMode === last.themeMode && next.resolvedTheme === last.resolvedTheme) return;
    last = next;
    publish(next);
  };
  nativeTheme.on("updated", update);
  return {
    snapshot,
    set(mode: ThemeMode) {
      return queue.run(async () => {
        if (nativeTheme.themeSource !== mode) {
          await writeFileAtomic(filename, JSON.stringify(mode));
          nativeTheme.themeSource = mode;
          update();
        }
        return snapshot();
      });
    },
    async close() {
      nativeTheme.removeListener("updated", update);
      await queue.drain();
    },
  };
}
