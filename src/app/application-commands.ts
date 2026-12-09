import type { ThemeMode } from "../shared/desktop-contract";

type Actions = {
  setTheme: (theme: ThemeMode) => void;
  cycleTheme: () => void;
  toggleCommands: () => void;
  openAbout: () => void;
  openWindow: () => void;
  close: () => void;
};

export function applicationCommands(actions: Actions, canOpenWindow: boolean) {
  return [
    { label: "Command palette", key: "k", run: actions.toggleCommands },
    { label: "Cycle theme", key: "t", run: actions.cycleTheme },
    { label: "System theme", run: () => actions.setTheme("system") },
    { label: "Light theme", run: () => actions.setTheme("light") },
    { label: "Dark theme", run: () => actions.setTheme("dark") },
    ...(canOpenWindow ? [{ label: "New window", key: "n", run: actions.openWindow }] : []),
    { label: "About", run: actions.openAbout },
    { label: "Close window", key: "w", run: actions.close },
  ];
}

export function routeApplicationCommand(
  event: KeyboardEvent,
  commands: ReturnType<typeof applicationCommands>,
) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.repeat ||
    event.altKey ||
    event.shiftKey ||
    !(event.metaKey || event.ctrlKey)
  )
    return;
  const command = commands.find(
    (candidate) => "key" in candidate && candidate.key === event.key.toLowerCase(),
  );
  if (!command) return;
  event.preventDefault();
  command.run();
}
