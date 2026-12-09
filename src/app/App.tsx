import { createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { configureRefresh } from "solid-js/refresh";
import { createAppSession } from "../core/app-session/machine";
import { CoalescingTask } from "../core/scheduling/coalescing";
import { reportDesktopError } from "../desktop";
import { useDesktop, useTheme, useWindowState, WindowStateBoundary } from "../desktop/window-state";
import { applicationName } from "../shared/application";
import type { DesktopAPI, ThemeMode } from "../shared/desktop-contract";
import { animateElement } from "../ui/animation";
import { createObservedValue } from "../ui/dom";
import Topbar from "../ui/topbar";
import { applicationCommands, routeApplicationCommand } from "./application-commands";
import { ApplicationErrorBoundary } from "./application-errors";
import "./App.css";

type Session = ReturnType<typeof createAppSession>;
type Actor = Awaited<ReturnType<Session["actor"]>>;
type RefreshSession = { desktop: DesktopAPI; session: Session };
const hot = import.meta.webpackHot;
let parked = (hot?.data as { session?: RefreshSession } | undefined)?.session;
let current: RefreshSession | undefined;
let retainOnRefresh = false;

if (hot) {
  configureRefresh({ invalidate: () => hot.invalidate() });
  hot.dispose((data) => {
    retainOnRefresh = true;
    Object.assign(data, { session: current });
  });
}

function DesktopSession() {
  const desktop = useDesktop();
  if (parked && parked.desktop !== desktop) {
    void parked.session.dispose().catch(reportDesktopError);
    parked = undefined;
  }
  const session =
    parked?.session ??
    createAppSession(async (mode, signal) => {
      signal.throwIfAborted();
      await desktop.setTheme(mode);
      signal.throwIfAborted();
    });
  parked = undefined;
  if (hot) current = { desktop, session };
  const [actor, setActor] = createSignal<Actor>();
  onSettled(() => {
    let active = true;
    void session.actor().then(
      (actor) => {
        if (active) setActor(actor);
      },
      (error: unknown) => {
        if (active) reportDesktopError(error);
      },
    );
    return () => {
      active = false;
      if (!retainOnRefresh) {
        if (current?.session === session) current = undefined;
        void session.dispose().catch(reportDesktopError);
      }
    };
  });
  return (
    <Show when={actor() !== undefined} fallback={<p role="status">Starting…</p>}>
      <DesktopView actor={actor()!} />
    </Show>
  );
}

function DesktopView(props: { actor: Actor }) {
  const actor = untrack(() => props.actor);
  const desktop = useDesktop();
  const snapshot = createObservedValue(
    (publish) => actor.subscribe(publish),
    () => actor.getSnapshot(),
  );
  const [launchCount, setLaunchCount] = createSignal<number>();
  const refreshStatus = new CoalescingTask(async () => {
    setLaunchCount(await desktop.readLaunchCount());
  });
  const { themeMode } = useTheme();
  const { canOpenWindow } = useWindowState();
  const overlay = () => snapshot()?.context.overlay;
  const modes: readonly ThemeMode[] = ["system", "light", "dark"];
  const send = (event: Parameters<Actor["send"]>[0]) => actor.send(event);
  const setTheme = (mode: ThemeMode) => send({ type: "SET_THEME", mode });
  const commands = createMemo(() =>
    applicationCommands(
      {
        setTheme,
        cycleTheme: () =>
          setTheme(
            modes[
              (modes.indexOf(
                snapshot()?.matches("updating") ? snapshot()!.context.requested : themeMode(),
              ) +
                1) %
                modes.length
            ],
          ),
        toggleCommands: () => send({ type: "TOGGLE_COMMANDS" }),
        openAbout: () => send({ type: "OPEN_DIALOG" }),
        openWindow: () => {
          void desktop.openWindow().catch(reportDesktopError);
        },
        close: () => {
          void desktop.close().catch(reportDesktopError);
        },
      },
      canOpenWindow(),
    ),
  );

  onSettled(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape" && overlay()) send({ type: "DISMISS" });
      else routeApplicationCommand(event, commands());
    };
    window.addEventListener("keydown", onKey);
    const unobserve = desktop.onBeforeClose(() => {
      send({ type: "DISMISS" });
      return true;
    });
    return () => {
      window.removeEventListener("keydown", onKey);
      unobserve();
    };
  });

  return (
    <>
      <main class="flex h-full min-h-0 flex-col" inert={!!overlay()}>
        <Topbar
          commands={commands()}
          launchCount={launchCount()}
          onStatusOpen={() => {
            void refreshStatus.request(undefined).catch(reportDesktopError);
          }}
        />
        <Show when={snapshot()?.matches("error")}>
          <div role="alert" class="flex justify-between bg-card px-4 py-2">
            {snapshot()?.context.error}
            <button type="button" onClick={() => send({ type: "RETRY" })}>
              Retry
            </button>
          </div>
        </Show>
        <div class="grid min-h-0 flex-1 place-items-center p-8 text-center">
          <h1 class="m-0 text-3xl font-semibold tracking-tight">{applicationName}</h1>
        </div>
      </main>
      <Show when={overlay()}>
        <Overlay kind={overlay()!} close={() => send({ type: "DISMISS" })} commands={commands()} />
      </Show>
    </>
  );
}

function Overlay(props: {
  kind: "dialog" | "commands";
  close: () => void;
  commands: ReturnType<typeof applicationCommands>;
}) {
  const animation = animateElement(() => ({ opacity: 1 }));
  let dialog: HTMLDialogElement;
  onSettled(() => {
    const active = document.activeElement;
    const trigger = active?.closest('[role="menu"]')?.getAttribute("aria-labelledby");
    const previous = trigger ? document.getElementById(trigger) : active;
    dialog.querySelector("button")?.focus();
    return () => {
      if (previous instanceof HTMLElement) queueMicrotask(() => previous.focus());
    };
  });
  return (
    <div class="fixed inset-0 z-300 grid place-items-center bg-black/30">
      <dialog
        open
        aria-modal="true"
        aria-labelledby="overlay-title"
        ref={(node) => {
          dialog = node;
          animation(node);
        }}
        class="static m-0 w-80 rounded-lg border border-border bg-card p-5 text-foreground opacity-0 shadow-xl"
      >
        <h2 id="overlay-title" class="mb-3 text-lg font-semibold">
          {props.kind === "commands" ? "Command palette" : `About ${applicationName}`}
        </h2>
        <Show
          when={props.kind === "commands"}
          fallback={<p>A desktop template for Electron and Solid.</p>}
        >
          <For each={props.commands.filter((command) => command.label !== "Command palette")}>
            {(command) => (
              <button
                type="button"
                class="block w-full rounded px-2 py-1 text-left hover:bg-accent"
                onClick={() => {
                  props.close();
                  command.run();
                }}
              >
                {command.label}
              </button>
            )}
          </For>
        </Show>
        <button
          type="button"
          class="mt-2 rounded bg-secondary px-3 py-1"
          onClick={() => props.close()}
        >
          Done
        </button>
      </dialog>
    </div>
  );
}

export default function App() {
  return (
    <WindowStateBoundary>
      <ApplicationErrorBoundary>
        <DesktopSession />
      </ApplicationErrorBoundary>
    </WindowStateBoundary>
  );
}
