import { afterEach, expect, rs, test } from "@rstest/core";
import { render } from "@solidjs/web";
import { getByRole, getAllByRole } from "@testing-library/dom";
import { flush } from "solid-js";
import Topbar from "../src/topbar";
import type { ElectronAPI, WindowState } from "../electron/window-state";

afterEach(() => {
  delete window.electronAPI;
});

test("I5: a browser can render and click the Topbar without a desktop bridge", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <Topbar />, root);
  try {
    expect(getByRole(root, "banner")).toBeInTheDocument();
    for (const name of ["Minimize", "Maximize", "Close"])
      getByRole(root, "button", { name }).click();
  } finally {
    dispose();
    root.remove();
  }
});

test("I3, I4 and I7: subscriptions clean up and focus and maximize update locally", () => {
  const listeners = new Set<(state: WindowState) => void>();
  const minimize = rs.fn(async () => {});
  const toggleMaximize = rs.fn(async () => {});
  const close = rs.fn(async () => {});
  const onWindowState: ElectronAPI["onWindowState"] = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  window.electronAPI = { onWindowState, minimize, toggleMaximize, close };
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <Topbar />, root);
  const observer = new MutationObserver(() => {});
  const update = (state: WindowState) => {
    for (const listener of listeners) listener(state);
    flush();
  };
  try {
    flush();
    expect(listeners.size).toBe(1);
    const buttons = getAllByRole(root, "button");
    for (const button of buttons) {
      expect(button.hasAttribute("data-unfocused")).toBe(false);
      button.click();
    }
    expect(minimize).toHaveBeenCalledTimes(1);
    expect(toggleMaximize).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);

    observer.observe(root, { attributes: true, childList: true, subtree: true });
    update({ focused: false, maximized: false });
    const focusChanges = observer.takeRecords();
    expect(focusChanges.length).toBeGreaterThan(0);
    expect(new Set(focusChanges.map((record) => record.attributeName))).toEqual(
      new Set(["data-unfocused"]),
    );

    for (const button of buttons) {
      expect(button).toHaveAttribute("data-unfocused");
      expect(button).toHaveClass("hover:opacity-100", "data-[unfocused]:not-hover:opacity-30");
      for (
        let parent = button.parentElement;
        parent && parent !== root;
        parent = parent.parentElement
      ) {
        expect(parent).not.toHaveClass("opacity-30");
        expect(parent).not.toHaveAttribute("data-unfocused");
      }
    }
    update({ focused: false, maximized: false });
    expect(observer.takeRecords()).toEqual([]);

    update({ focused: false, maximized: true });
    expect(getByRole(root, "button", { name: "Restore" })).toBe(buttons[1]);
    expect(observer.takeRecords().some((record) => record.attributeName === "data-unfocused")).toBe(
      false,
    );
    update({ focused: false, maximized: true });
    expect(observer.takeRecords()).toEqual([]);
  } finally {
    observer.disconnect();
    dispose();
    root.remove();
  }
  expect(listeners.size).toBe(0);
});
