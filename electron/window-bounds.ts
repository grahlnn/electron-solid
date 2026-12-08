import type { BrowserWindow, Rectangle } from "electron";
import { readStoredJson, writeFileAtomic } from "./native-files";
import { SerialWork } from "./serial-work";
import { fitWindow } from "./window-placement";

type Geometry = Readonly<{ bounds: Rectangle; maximized: boolean }>;

function isGeometry(value: unknown): value is Geometry {
  if (
    !value ||
    typeof value !== "object" ||
    !("bounds" in value) ||
    !("maximized" in value) ||
    typeof value.maximized !== "boolean"
  )
    return false;
  const { bounds } = value;
  if (!bounds || typeof bounds !== "object") return false;
  const box = bounds as Partial<Rectangle>;
  return (
    [box.x, box.y, box.width, box.height].every(
      (part) => Number.isSafeInteger(part) && Math.abs(part!) < 1_000_000,
    ) &&
    box.width! > 0 &&
    box.height! > 0
  );
}

export function recoverWindowBounds(bounds: Rectangle, workAreas: readonly Rectangle[]) {
  if (workAreas.length === 0) return fitWindow(bounds);
  const distance = (area: Rectangle) => {
    const cx = bounds.x + bounds.width / 2;
    const cy = bounds.y + bounds.height / 2;
    return (
      Math.max(area.x - cx, cx - area.x - area.width, 0) ** 2 +
      Math.max(area.y - cy, cy - area.y - area.height, 0) ** 2
    );
  };
  const closest = workAreas.reduce((a, b) => (distance(a) <= distance(b) ? a : b));
  return fitWindow(bounds, closest);
}

export function windowBoundsStore(filename: string, report: (error: unknown) => void) {
  const queue = new SerialWork();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest: Geometry | undefined;
  let saved: string | undefined;
  const flush = () => {
    clearTimeout(timer);
    const snapshot = latest;
    if (snapshot) {
      const json = JSON.stringify(snapshot);
      void queue
        .run(async () => {
          if (saved === json) return;
          await writeFileAtomic(filename, json);
          saved = json;
        })
        .catch(report);
    }
    return queue.drain();
  };

  return {
    async restore(workAreas: readonly Rectangle[], fallback: Rectangle): Promise<Geometry> {
      await queue.drain();
      const saved = await readStoredJson(filename);
      const geometry = isGeometry(saved) ? saved : { bounds: fallback, maximized: false };
      return { ...geometry, bounds: recoverWindowBounds(geometry.bounds, workAreas) };
    },
    track(window: BrowserWindow) {
      const capture = () => {
        if (window.isDestroyed()) return;
        if (window.isMinimized()) return;
        latest = { bounds: window.getNormalBounds(), maximized: window.isMaximized() };
        clearTimeout(timer);
        timer = setTimeout(() => {
          void flush();
        }, 150);
      };
      window.on("move", capture);
      window.on("resize", capture);
      window.on("maximize", capture);
      window.on("unmaximize", capture);
      window.once("closed", () => {
        void flush();
      });
    },
    drain: flush,
  };
}
