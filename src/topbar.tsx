import { createSignal, onSettled, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import electronIcon from "./assets/electron-icon.png";

type WindowControlProps = {
  label: string;
  onClick: () => void;
  children: JSX.Element;
  focused: boolean;
  close?: boolean;
};

function WindowControl(props: WindowControlProps) {
  const close = props.close;
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      class="flex h-8 w-11.5 items-center justify-center text-[#090909] transition duration-300 dark:text-[#f6f6f6] [-webkit-app-region:no-drag] hover:opacity-100 not-hover:opacity-60 data-[unfocused]:not-hover:opacity-30 not-data-[close]:hover:bg-black/5 dark:not-data-[close]:hover:bg-white/5 data-[close]:hover:bg-[#e81123] data-[close]:hover:text-[#f0f0f0]"
      data-unfocused={props.focused ? undefined : ""}
      data-close={close ? "" : undefined}
      onClick={() => props.onClick()}
    >
      {props.children}
    </button>
  );
}

function MinimizeIcon() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 18 18">
      <g
        fill="none"
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="1.5"
        stroke="currentColor"
      >
        <line x1="3.25" y1="9" x2="14.75" y2="9" />
      </g>
    </svg>
  );
}

function MaximizeIcon(props: { maximized: boolean }) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 18 18">
      <g
        fill="none"
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="1.5"
        stroke="currentColor"
      >
        <Show
          when={props.maximized}
          fallback={<rect x="2.75" y="2.75" width="12.5" height="12.5" rx="2" ry="2" />}
        >
          <rect x="2.75" y="4.75" width="10" height="10" rx="2" ry="2" />
          <path d="M15.25 11.25v-5a4 4 0 0 0-4-4h-5" />
        </Show>
      </g>
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
      <g
        fill="none"
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="1.5"
        stroke="currentColor"
      >
        <line x1="14" y1="4" x2="4" y2="14" />
        <line x1="4" y1="4" x2="14" y2="14" />
      </g>
    </svg>
  );
}

export default function Topbar() {
  const [focused, setFocused] = createSignal(true);
  const [maximized, setMaximized] = createSignal(false);
  onSettled(() =>
    window.electronAPI?.onWindowState((state) => {
      setFocused(state.focused);
      setMaximized(state.maximized);
    }),
  );

  const minimize = () => void window.electronAPI?.minimize();
  const toggleMaximize = () => void window.electronAPI?.toggleMaximize();
  const close = () => void window.electronAPI?.close();

  return (
    <header
      class="relative z-100 flex h-8 w-full flex-none select-none before:absolute before:inset-0 before:-z-10 before:bg-linear-to-b before:from-[var(--app-bg)] before:to-[var(--app-bg)]/60 before:transition-colors before:duration-500 after:absolute after:inset-0 after:-z-10 after:backdrop-blur-[16px] after:[mask-image:linear-gradient(to_bottom,rgba(0,0,0,1)_0%,rgba(0,0,0,0)_100%)]"
      data-ink-topbar="true"
    >
      <div class="grid h-full w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div class="flex min-w-0 justify-start pl-1" data-ink-topbar-left="true">
          <div
            class="flex h-full shrink-0 items-center px-1 transition duration-300 [-webkit-app-region:drag] data-[unfocused]:opacity-30"
            data-unfocused={focused() ? undefined : ""}
          >
            <img src={electronIcon} alt="Electron" class="size-4 shrink-0" draggable={false} />
          </div>
          <div class="h-full flex-1 [-webkit-app-region:drag]" />
        </div>

        <div
          class="flex min-w-0 justify-center [-webkit-app-region:drag]"
          data-ink-topbar-middle="true"
        />

        <div class="flex justify-end" data-ink-topbar-right="true">
          <div class="h-full flex-1 [-webkit-app-region:drag]" />
          <div class="relative z-10 flex items-center [-webkit-app-region:no-drag]">
            <WindowControl label="Minimize" onClick={minimize} focused={focused()}>
              <MinimizeIcon />
            </WindowControl>
            <WindowControl
              label={maximized() ? "Restore" : "Maximize"}
              onClick={toggleMaximize}
              focused={focused()}
            >
              <MaximizeIcon maximized={maximized()} />
            </WindowControl>
            <WindowControl label="Close" onClick={close} focused={focused()} close>
              <CloseIcon />
            </WindowControl>
          </div>
        </div>
      </div>
    </header>
  );
}
