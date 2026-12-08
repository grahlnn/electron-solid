import { animate } from "motion";
import { createRenderEffect, createSignal } from "solid-js";
import { bindElement, toDOMStyle } from "./dom";

let reducedMotion: (() => boolean) | undefined;

export function prefersReducedMotion() {
  if (typeof window === "undefined" || !window.matchMedia) return () => false;
  if (reducedMotion) return reducedMotion;
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  const [reduced, setReduced] = createSignal(media.matches);
  media.addEventListener("change", (event) => setReduced(event.matches));
  return (reducedMotion = reduced);
}

export function animateElement(
  frame: () => { opacity: number; duration?: number },
  complete?: () => void,
) {
  const [element, setElement] = createSignal<HTMLElement | null>(null, { ownedWrite: true });
  const reduced = prefersReducedMotion();
  createRenderEffect(
    () => ({ node: element(), frame: frame(), reduced: reduced() }),
    ({ node, frame, reduced }) => {
      if (!node) return;
      const { opacity } = toDOMStyle({ opacity: frame.opacity });
      if (reduced) {
        node.style.opacity = String(opacity);
        complete?.();
        return;
      }
      const animation = animate(
        node,
        { opacity: frame.opacity },
        { duration: frame.duration ?? 0.15 },
      );
      let active = true;
      void animation.then(() => {
        if (active) complete?.();
      });
      return () => {
        active = false;
        animation.stop();
      };
    },
  );
  return bindElement<HTMLElement>((node) => {
    setElement(node);
  });
}
