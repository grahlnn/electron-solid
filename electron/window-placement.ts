import type { Rectangle } from "electron";

export function fitWindow(bounds: Rectangle, workArea?: Rectangle): Rectangle {
  const width = Math.min(Math.max(800, bounds.width), workArea?.width ?? Infinity);
  const height = Math.min(Math.max(600, bounds.height), workArea?.height ?? Infinity);
  if (!workArea) return { ...bounds, width, height };
  return {
    x: Math.min(Math.max(workArea.x, bounds.x), workArea.x + workArea.width - width),
    y: Math.min(Math.max(workArea.y, bounds.y), workArea.y + workArea.height - height),
    width,
    height,
  };
}

export function offsetWindowPosition(
  bounds: Rectangle,
  workArea: Rectangle,
  occupied: readonly Rectangle[],
) {
  const step = 28;
  bounds = fitWindow(bounds, workArea);
  if (occupied.length === 0) return bounds;
  const maxX = workArea.x + workArea.width - bounds.width;
  const maxY = workArea.y + workArea.height - bounds.height;
  const slots = (start: number, min: number, max: number) => {
    const positions = [min, max, start];
    for (let value = start + step; value <= max; value += step) positions.push(value);
    for (let value = start - step; value >= min; value -= step) positions.push(value);
    return [...new Set(positions)].sort(
      (a, b) => Math.abs(a - start - step) - Math.abs(b - start - step),
    );
  };
  const xs = slots(bounds.x, workArea.x, maxX);
  const ys = slots(bounds.y, workArea.y, maxY);
  let best = bounds;
  let bestDistance = -Infinity;
  for (const y of ys) {
    for (const x of xs) {
      const distance = occupied.reduce(
        (closest, window) =>
          Math.min(closest, Math.max(Math.abs(x - window.x), Math.abs(y - window.y))),
        Infinity,
      );
      const candidate = { ...bounds, x, y };
      if (distance >= step) return candidate;
      if (distance <= bestDistance) continue;
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}
