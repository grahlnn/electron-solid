import * as Menu from "@kobalte/core/dropdown-menu";
import type { JSX } from "@solidjs/web";

export const DropdownMenu = Menu.Root;
export const DropdownMenuTrigger = Menu.Trigger;

export function DropdownMenuContent(props: { children: JSX.Element }) {
  return (
    <Menu.Portal>
      <Menu.Content
        class="z-200 min-w-44 rounded-md border border-border bg-popover p-1 text-sm text-foreground shadow-lg outline-none data-[expanded]:animate-[menu-in_100ms_ease-out] motion-reduce:animate-none [-webkit-app-region:no-drag]"
        onCloseAutoFocus={(event) => {
          // Keep the focus deliberately moved by a menu command (for example into a dialog).
          if (
            document.activeElement instanceof HTMLElement &&
            document.activeElement.closest("dialog[open]")
          )
            event.preventDefault();
        }}
      >
        {props.children}
      </Menu.Content>
    </Menu.Portal>
  );
}

export function DropdownMenuItem(props: { children: JSX.Element; onSelect: () => void }) {
  return (
    <Menu.Item
      class="cursor-default rounded-sm px-3 py-1.5 outline-none data-[highlighted]:bg-accent"
      onSelect={props.onSelect}
    >
      {props.children}
    </Menu.Item>
  );
}
