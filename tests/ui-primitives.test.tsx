import { afterEach, expect, rs, test } from "@rstest/core";
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { getByRole, waitFor } from "@testing-library/dom";
import App from "../src/app/App";
import { applicationCommands, routeApplicationCommand } from "../src/app/application-commands";
import { ApplicationErrorBoundary } from "../src/app/application-errors";
import { initialWindowState } from "../src/desktop";
import { useDesktop, WindowStateBoundary } from "../src/desktop/window-state";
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

const animation = rs.hoisted(() => {
  const done = Promise.resolve();
  return { animate: rs.fn(() => ({ stop() {}, then: done.then.bind(done) })) };
});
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

function mediaQuery(matches: boolean) {
  return Object.assign(new EventTarget(), { matches }) as unknown as MediaQueryList;
}

test("reduced motion observes the current media query for each scope and releases listeners", async () => {
  const first = mediaQuery(false);
  const second = mediaQuery(true);
  const match = rs.spyOn(window, "matchMedia").mockReturnValue(first);
  const subscribeFirst = rs.spyOn(first, "addEventListener");
  const releaseFirst = rs.spyOn(first, "removeEventListener");
  const releaseSecond = rs.spyOn(second, "removeEventListener");
  function View() {
    const reduced = prefersReducedMotion();
    return <span>{reduced() ? "reduced" : "normal"}</span>;
  }
  const a = mount(() => <View />);
  let b: ReturnType<typeof mount> | undefined;
  try {
    await waitFor(() => expect(subscribeFirst).toHaveBeenCalledTimes(1));
    expect(a.root.textContent).toBe("normal");
    match.mockReturnValue(second);
    b = mount(() => <View />);
    expect(b.root.textContent).toBe("reduced");
    expect(a.root.textContent).toBe("normal");
    Object.assign(first, { matches: true });
    first.dispatchEvent(new Event("change"));
    await waitFor(() => expect(a.root.textContent).toBe("reduced"));
  } finally {
    b?.close();
    a.close();
  }
  expect(releaseFirst).toHaveBeenCalledExactlyOnceWith("change", subscribeFirst.mock.calls[0][1]);
  expect(releaseSecond).toHaveBeenCalledTimes(1);
});

test("web desktop instances belong to their window boundaries and leave the default snapshot clean", async () => {
  const media = mediaQuery(false);
  rs.spyOn(window, "matchMedia").mockReturnValue(media);
  const remove = rs.spyOn(media, "removeEventListener");
  const api: DesktopAPI[] = [];
  function View() {
    api.push(useDesktop());
    return null;
  }
  const a = mount(() => (
    <WindowStateBoundary>
      <View />
    </WindowStateBoundary>
  ));
  const b = mount(() => (
    <WindowStateBoundary>
      <View />
    </WindowStateBoundary>
  ));
  const observed = rs.fn();
  const stop = api[1].onWindowState(observed);
  try {
    expect(api[0]).not.toBe(api[1]);
    expect((await api[0].setTheme("dark")).themeMode).toBe("dark");
    expect(observed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ themeMode: "system" }),
    );
    expect(initialWindowState().themeMode).toBe("system");
  } finally {
    stop();
    a.close();
    b.close();
  }
  expect(remove).toHaveBeenCalledTimes(3);
});

function desktopFixture(start: WindowState) {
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
  return {
    api,
    listeners,
    publish(next: WindowState) {
      for (const listener of listeners) listener(next);
    },
  };
}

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
    const { api, listeners, publish } = desktopFixture(start);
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
        publish({ ...start, focused: false, maximized: true });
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

test("focus leaves theme attributes and the open menu intact, and equal snapshots make zero mutations", async () => {
  const start: WindowState = {
    ...initialWindowState(),
    platform: "win32",
    canOpenWindow: true,
    themeMode: "dark",
    resolvedTheme: "dark",
  };
  const { api, publish } = desktopFixture(start);
  const previous = window.electronAPI;
  window.electronAPI = api;
  const app = mount(() => <App />);
  const records: MutationRecord[] = [];
  const observer = new MutationObserver((entries) => records.push(...entries));
  try {
    const command = { name: "Dark theme", exact: true };
    const menuTrigger = await waitFor(() =>
      getByRole(app.root, "button", { name: "Application menu" }),
    );
    const minimize = getByRole(app.root, "button", { name: "Minimize" });
    menuTrigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
    );
    const menuItem = await waitFor(() => getByRole(document.body, "menuitem", command));
    const menu = getByRole(document.body, "menu");
    expect(document.documentElement.dataset.theme).toBe("dark");
    observer.observe(document.documentElement, { attributes: true });
    observer.observe(app.root, { attributes: true, subtree: true, childList: true });
    observer.observe(menu, { childList: true, subtree: true });
    const unfocused = { ...start, focused: false };
    publish(unfocused);
    await waitFor(() => expect(minimize).toHaveAttribute("data-unfocused"));
    records.push(...observer.takeRecords());
    expect(records.some((record) => record.target === document.documentElement)).toBe(false);
    expect(records.some((record) => record.type === "childList")).toBe(false);
    expect(getByRole(document.body, "menuitem", command)).toBe(menuItem);
    records.length = 0;
    publish({ ...unfocused });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([...records, ...observer.takeRecords()]).toHaveLength(0);
    publish({ ...unfocused, themeMode: "system" });
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("system"));
    records.push(...observer.takeRecords());
    expect(
      records
        .filter((record) => record.target === document.documentElement)
        .map((record) => record.attributeName),
    ).toEqual(["data-theme"]);
  } finally {
    observer.disconnect();
    app.close();
    window.electronAPI = previous;
  }
});

test("Escape cancels IME composition without dismissing the open dialog", async () => {
  const app = mount(() => <App />);
  try {
    const trigger = await waitFor(() =>
      getByRole(app.root, "button", { name: "Application menu" }),
    );
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
    );
    const about = await waitFor(() => getByRole(document.body, "menuitem", { name: "About" }));
    about.focus();
    about.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    const dialog = await waitFor(() =>
      getByRole(app.root, "dialog", { name: "About Electron Solid" }),
    );
    const done = getByRole(dialog, "button", { name: "Done" });
    done.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getByRole(app.root, "dialog")).toBe(dialog);
    done.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await waitFor(() => expect(app.root.querySelector("dialog")).toBeNull());
  } finally {
    app.close();
  }
});

test("commands skip composing input and repeats", () => {
  const run = rs.fn();
  const commands = applicationCommands(
    {
      setTheme: run,
      cycleTheme: run,
      toggleCommands: run,
      openAbout: run,
      openWindow: run,
      close: run,
    },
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
