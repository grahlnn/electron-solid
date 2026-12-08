import { createSignal, onCleanup, onSettled, untrack } from "solid-js";
import type { JSX } from "@solidjs/web";

export function createObservedValue<T>(
  subscribe: (notify: () => void) => (() => void) | { unsubscribe(): void },
  snapshot: () => T,
) {
  const [value, setValue] = createSignal<T>(untrack(snapshot) as Exclude<T, Function>);
  onSettled(() => {
    const publish = () => setValue(() => untrack(snapshot));
    const subscription = subscribe(publish);
    publish();
    return typeof subscription === "function" ? subscription : () => subscription.unsubscribe();
  });
  return value;
}

export type ElementBinding<T> = { current: T | null } | ((node: T | null) => void | (() => void));

export function bindElement<T>(binding?: ElementBinding<T>) {
  let release: (() => void) | undefined;
  onCleanup(() => release?.());
  return (element: T) => {
    release?.();
    if (typeof binding === "function") {
      const cleanup = untrack(() => binding(element));
      release =
        typeof cleanup === "function"
          ? cleanup
          : () => {
              binding(null);
            };
    } else if (binding) {
      binding.current = element;
      release = () => {
        if (binding.current === element) binding.current = null;
      };
    }
  };
}

const unitless = new Set([
  "opacity",
  "z-index",
  "font-weight",
  "line-height",
  "order",
  "flex",
  "flex-grow",
  "flex-shrink",
  "scale",
  "aspect-ratio",
  "zoom",
]);

export function toDOMStyle(input: Record<string, string | number | undefined>): JSX.CSSProperties {
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => {
      const name = key.startsWith("--")
        ? key
        : key.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
      return [
        name,
        typeof value === "number" && !name.startsWith("--") && !unitless.has(name)
          ? value + "px"
          : value,
      ];
    }),
  ) as JSX.CSSProperties;
}
