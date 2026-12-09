import { createEffectActor, createEffectLogic, setupEffect } from "@xstate/effect";
import { Context, Effect, Layer, ManagedRuntime } from "effect";
import { types } from "xstate";
import type { ThemeMode } from "../../shared/desktop-contract";
import { RetryableValue } from "../../shared/retryable-value";
import { AsyncLifetime } from "../scheduling/lifetime";

export type SetTheme = (mode: ThemeMode, signal: AbortSignal) => Promise<unknown>;

export class DesktopThemeService extends Context.Service<
  DesktopThemeService,
  { readonly setTheme: SetTheme }
>()("electron-solid/DesktopThemeService") {}

const theme = createEffectLogic({
  effect: ({ input }: { input: ThemeMode }) =>
    DesktopThemeService.use(({ setTheme }) =>
      Effect.tryPromise({
        try: (signal) => setTheme(input, signal),
        catch: (error) => (error instanceof Error ? error : new Error(String(error))),
      }),
    ),
});

export const appSessionMachine = setupEffect({
  schemas: {
    context: types<{
      requested: ThemeMode;
      overlay: "commands" | "dialog" | null;
      error: string;
    }>(),
    events: {
      SET_THEME: types<{ mode: ThemeMode }>(),
      TOGGLE_COMMANDS: types<Record<never, never>>(),
      OPEN_DIALOG: types<Record<never, never>>(),
      DISMISS: types<Record<never, never>>(),
      RETRY: types<Record<never, never>>(),
    },
  },
  actors: { theme },
}).createMachine({
  context: { requested: "system", overlay: null, error: "" },
  initial: "idle",
  on: {
    SET_THEME: ({ context, event }) => ({
      target: ".updating",
      reenter: true,
      context: { ...context, requested: event.mode, error: "" },
    }),
    TOGGLE_COMMANDS: ({ context }) => ({
      context: { ...context, overlay: context.overlay === "commands" ? null : "commands" },
    }),
    OPEN_DIALOG: ({ context }) => ({ context: { ...context, overlay: "dialog" } }),
    DISMISS: ({ context }) => ({ context: { ...context, overlay: null } }),
  },
  states: {
    idle: {},
    updating: {
      invoke: {
        src: "theme",
        input: ({ context }) => context.requested,
        onDone: { target: "idle" },
        onError: ({ context, event }) => ({
          target: "error",
          context: { ...context, error: String(event.error) },
        }),
      },
    },
    error: {
      on: {
        RETRY: ({ context }) => ({ target: "updating", context: { ...context, error: "" } }),
      },
    },
  },
});

const sessionActor = createEffectActor(appSessionMachine);
class AppSession extends Context.Service<
  AppSession,
  { readonly actor: Effect.Success<typeof sessionActor> }
>()("electron-solid/AppSession") {}

export function createAppSession(setTheme: SetTheme) {
  const desktop = Layer.succeed(DesktopThemeService, { setTheme });
  const session = Layer.effect(
    AppSession,
    Effect.map(sessionActor, (actor) => ({ actor })),
  );
  const runtime = ManagedRuntime.make(session.pipe(Layer.provide(desktop)));
  const lifetime = new AsyncLifetime();
  const actor = new RetryableValue<Effect.Success<typeof sessionActor>>();
  lifetime.defer(() => runtime.dispose());
  return {
    actor() {
      lifetime.signal.throwIfAborted();
      return actor.get(() =>
        runtime.runPromise(
          AppSession.use(({ actor }) => Effect.succeed(actor)),
          { signal: lifetime.signal },
        ),
      );
    },
    dispose: () => lifetime.close(),
  };
}
