import { afterEach, expect, rs, test } from "@rstest/core";
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { getByRole, waitFor } from "@testing-library/dom";
import { applicationCommands, routeApplicationCommand } from "../src/app/application-commands";
import { ApplicationErrorBoundary } from "../src/app/application-errors";
import { WindowStateBoundary } from "../src/desktop/window-state";
import type { DesktopAPI, WindowState } from "../src/shared/desktop-contract";
import { animateElement, prefersReducedMotion } from "../src/ui/animation";
import { bindElement, createObservedValue, toDOMStyle } from "../src/ui/dom";
import Topbar from "../src/ui/topbar";

function mount(view: Parameters<typeof render>[0]) {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(view, root);
  return {
    root,
    close: () => {
      dispose();
      root.remove();
    },
  };
}

const animation = rs.hoisted(() => ({ animate: rs.fn() }));
rs.mock("motion", () => animation);
afterEach(() => {
  rs.restoreAllMocks();
  rs.unstubAllGlobals();
});

test("DOM observation publishes and releases its subscription and ref with Solid", async () => {
  const stop = rs.fn();
  let publish = () => {};
  let current = 1;
  const ref = { current: null as HTMLSpanElement | null };
  function View() {
    const observed = createObservedValue(
      (callback) => {
        publish = callback;
        return stop;
      },
      () => current,
    );
    const bind = bindElement(ref);
    return <span ref={bind}>{observed()}</span>;
  }
  const mounted = mount(() => <View />);
  try {
    await waitFor(() => expect(mounted.root.textContent).toBe("1"));
    expect(ref.current).toBeInstanceOf(HTMLSpanElement);
    current = 2;
    publish();
    await waitFor(() => expect(mounted.root.textContent).toBe("2"));
    expect(toDOMStyle({ backgroundColor: "red", width: 12, opacity: 0.5, "--scale": 3 })).toEqual({
      "background-color": "red",
      width: "12px",
      opacity: 0.5,
      "--scale": 3,
    });
  } finally {
    mounted.close();
  }
  expect(stop).toHaveBeenCalledTimes(1);
  expect(ref.current).toBeNull();
});

test("motion stops retired trajectories and only completes the live frame", async () => {
  const active: {
    stop: ReturnType<typeof rs.fn>;
    done: ReturnType<typeof Promise.withResolvers<void>>;
  }[] = [];
  animation.animate.mockImplementation(() => {
    const done = Promise.withResolvers<void>();
    const stop = rs.fn();
    active.push({ stop, done });
    return { stop, then: done.promise.then.bind(done.promise) };
  });
  const completed = rs.fn();
  const [opacity, setOpacity] = createSignal(1);
  function View() {
    const ref = animateElement(() => ({ opacity: opacity() }), completed);
    return <div ref={ref} />;
  }
  expect(prefersReducedMotion()).toBe(prefersReducedMotion());
  const mounted = mount(() => <View />);
  try {
    await waitFor(() => expect(active).toHaveLength(1));
    setOpacity(0.4);
    await waitFor(() => expect(active).toHaveLength(2));
    expect(active[0].stop).toHaveBeenCalled();
    active[0].done.resolve();
    await Promise.resolve();
    expect(completed).not.toHaveBeenCalled();
    active[1].done.resolve();
    await waitFor(() => expect(completed).toHaveBeenCalledTimes(1));
  } finally {
    mounted.close();
  }
});

test.each(["win32", "darwin"] as const)(
  "Topbar uses one subscription and renders correct controls on %s",
  async (platform) => {
    const start: WindowState = {
      platform,
      focused: true,
      maximized: false,
      canOpenWindow: false,
      themeMode: "system",
      resolvedTheme: "light",
    };
    const listeners = new Set<(state: WindowState) => void>();
    const noop = async () => {};
    const api: DesktopAPI = {
      minimize: noop,
      toggleMaximize: noop,
      close: noop,
      openWindow: noop,
      setTheme: async () => start,
      readLaunchCount: async () => 0,
      onBeforeClose: () => () => {},
      onWindowState(callback) {
        listeners.add(callback);
        callback(start);
        return () => {
          listeners.delete(callback);
        };
      },
    };
    const mounted = mount(() => (
      <WindowStateBoundary api={api}>
        <Topbar commands={[]} />
      </WindowStateBoundary>
    ));
    try {
      await waitFor(() => expect(listeners.size).toBe(1));
      await waitFor(() =>
        expect(mounted.root.querySelectorAll("[data-window-control]").length).toBe(
          platform === "darwin" ? 0 : 3,
        ),
      );
      if (platform === "darwin") {
        expect(mounted.root.querySelector("[data-traffic-light-space]")).toHaveAttribute(
          "data-native",
        );
      } else {
        const button = getByRole(mounted.root, "button", { name: "Minimize" });
        const initialClass = button.getAttribute("class");
        for (const listener of listeners) listener({ ...start, focused: false, maximized: true });
        await waitFor(() => expect(button).toHaveAttribute("data-unfocused"));
        expect(button.getAttribute("class")).toBe(initialClass);
        expect(getByRole(mounted.root, "button", { name: "Restore" })).toBeTruthy();
      }
    } finally {
      mounted.close();
    }
    expect(listeners.size).toBe(0);
  },
);

test("commands skip composing input and repeats", () => {
  const run = rs.fn();
  const commands = applicationCommands(
    { setTheme: run, cycleTheme: run, toggleCommands: run, openWindow: run, close: run },
    false,
  );
  for (const details of [{ isComposing: true }, { repeat: true }, { altKey: true }, {}]) {
    const event = new KeyboardEvent("keydown", {
      key: "k",
      ctrlKey: true,
      cancelable: true,
      ...details,
    });
    routeApplicationCommand(event, commands);
  }
  expect(run).toHaveBeenCalledTimes(1);
});

test("Errored rerenders after retry and global error alerts can be dismissed", async () => {
  let failing = true;
  function Child() {
    if (failing) throw new Error("render failed");
    return <p>Recovered</p>;
  }
  const mounted = mount(() => (
    <ApplicationErrorBoundary>
      <Child />
    </ApplicationErrorBoundary>
  ));
  try {
    await waitFor(() =>
      expect(getByRole(mounted.root, "alert")).toHaveTextContent("render failed"),
    );
    failing = false;
    getByRole(mounted.root, "button", { name: "Retry" }).click();
    await waitFor(() => expect(mounted.root.textContent).toContain("Recovered"));
    window.dispatchEvent(new ErrorEvent("error", { message: "runtime failed" }));
    await waitFor(() =>
      expect(getByRole(mounted.root, "alert")).toHaveTextContent("runtime failed"),
    );
    getByRole(mounted.root, "button", { name: "Dismiss" }).click();
    await waitFor(() => expect(mounted.root.textContent).toBe("Recovered"));
  } finally {
    mounted.close();
  }
});
