import { Show, For } from "solid-js";
import type { JSX } from "@solidjs/web";
import { reportDesktopError } from "../desktop";
import { useDesktop, useTheme, useWindowState } from "../desktop/window-state";
import electronIcon from "../assets/electron-icon.png";
import { applicationName } from "../shared/application";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import "./popover.css";

type Action = { label: string; run: () => void };

function WindowControl(props: {
  label: string;
  onClick: () => void;
  children: JSX.Element;
  focused: boolean;
  close?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      class="flex h-8 w-11.5 items-center justify-center transition duration-300 [-webkit-app-region:no-drag] hover:opacity-100 not-hover:opacity-60 data-[unfocused]:not-hover:opacity-30 not-data-[close]:hover:bg-foreground/5 data-[close]:hover:bg-[#e81123] data-[close]:hover:text-white"
      data-window-control=""
      data-unfocused={props.focused ? undefined : ""}
      data-close={props.close ? "" : undefined}
      onClick={() => props.onClick()}
    >
      {props.children}
    </button>
  );
}

export default function Topbar(props: {
  commands: readonly Action[];
  launchCount?: number;
  onStatusOpen?: () => void;
}) {
  const { platform, focused, maximized } = useWindowState();
  const { themeMode, resolvedTheme } = useTheme();
  const desktop = useDesktop();
  const run = (action: () => Promise<void>) => {
    void action().catch(reportDesktopError);
  };
  return (
    <header
      class="relative z-100 flex h-8 w-full flex-none select-none before:absolute before:inset-0 before:-z-10 before:bg-linear-to-b before:from-background before:to-background/60 before:transition-colors before:duration-500 after:absolute after:inset-0 after:-z-10 after:backdrop-blur-[16px] after:[mask-image:linear-gradient(to_bottom,rgba(0,0,0,1)_0%,rgba(0,0,0,0)_100%)]"
      data-app-topbar=""
    >
      <div
        data-traffic-light-space=""
        class="flex items-center pl-1 data-[native]:pl-[84px] [-webkit-app-region:drag]"
        data-native={platform() === "darwin" ? "" : undefined}
      >
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="Application menu"
            class="flex h-full items-center gap-1 px-2 [-webkit-app-region:no-drag] hover:bg-foreground/5"
          >
            <img class="size-4 shrink-0" src={electronIcon} alt="" draggable={false} />
            <span>{applicationName}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <For each={props.commands}>
              {(command) => (
                <DropdownMenuItem onSelect={command.run}>{command.label}</DropdownMenuItem>
              )}
            </For>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div data-drag-area="" class="flex-1 [-webkit-app-region:drag]" />
      <button
        type="button"
        popovertarget="window-status"
        class="status-trigger px-3 text-xs [-webkit-app-region:no-drag] hover:bg-foreground/5"
      >
        Status
      </button>
      <div
        id="window-status"
        class="window-status"
        popover="auto"
        onToggle={(event: ToggleEvent) => {
          if (event.newState === "open") props.onStatusOpen?.();
        }}
      >
        <div>
          Theme {themeMode()} · {resolvedTheme()}
        </div>
        <Show when={props.launchCount !== undefined}>
          <div>Launches {props.launchCount}</div>
        </Show>
      </div>
      <Show when={platform() !== "darwin"}>
        <div class="relative flex items-center [-webkit-app-region:no-drag]">
          <WindowControl label="Minimize" onClick={() => run(desktop.minimize)} focused={focused()}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 18 18">
              <path fill="none" stroke="currentColor" stroke-width="1.5" d="M3.25 9h11.5" />
            </svg>
          </WindowControl>
          <WindowControl
            label={maximized() ? "Restore" : "Maximize"}
            onClick={() => run(desktop.toggleMaximize)}
            focused={focused()}
          >
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 18 18"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
            >
              <Show
                when={maximized()}
                fallback={<rect x="2.75" y="2.75" width="12.5" height="12.5" rx="2" />}
              >
                <rect x="2.75" y="4.75" width="10" height="10" rx="2" />
                <path d="M15.25 11.25v-5a4 4 0 0 0-4-4h-5" />
              </Show>
            </svg>
          </WindowControl>
          <WindowControl label="Close" onClick={() => run(desktop.close)} focused={focused()} close>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
              <path fill="none" stroke="currentColor" stroke-width="1.5" d="m4 4 10 10M14 4 4 14" />
            </svg>
          </WindowControl>
        </div>
      </Show>
    </header>
  );
}
