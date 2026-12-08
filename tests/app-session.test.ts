import { expect, test } from "@rstest/core";
import { testPaths } from "@xstate/test";
import { waitFor } from "xstate";
import fc from "fast-check";
import { appSessionMachine, createAppSession } from "../src/core/app-session/machine";
import type { ThemeMode } from "../src/shared/desktop-contract";

test("generated paths cover theme transitions and overlay commands", async () => {
  const { coverage, results } = await testPaths(appSessionMachine, {
    pathGenerator: "edges",
    serializeState: (snapshot) => JSON.stringify([snapshot.value, snapshot.context.overlay]),
    events: { SET_THEME: fc.constant({ mode: "dark" as const }) },
  });
  expect(results.length).toBeGreaterThan(2);
  expect(coverage.states.covered).toHaveLength(3);
  expect(coverage.states.uncovered).toEqual([]);
  expect(coverage.eventTypes.uncovered).toEqual([]);
});

test("latest theme wins, old effects abort and disposal is idempotent", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom<ThemeMode>("light", "dark", "system"), {
        minLength: 2,
        maxLength: 8,
      }),
      async (modes) => {
        const requests: {
          mode: ThemeMode;
          signal: AbortSignal;
          done: ReturnType<typeof Promise.withResolvers<void>>;
        }[] = [];
        const starts = Array.from(modes, () => Promise.withResolvers<void>());
        const session = createAppSession((mode, signal) => {
          const done = Promise.withResolvers<void>();
          requests.push({ mode, signal, done });
          starts[requests.length - 1].resolve();
          return done.promise;
        });
        try {
          const actor = await session.actor();
          for (const [index, mode] of modes.entries()) {
            actor.send({ type: "SET_THEME", mode });
            await starts[index].promise;
          }
          expect(requests.slice(0, -1).every(({ signal }) => signal.aborted)).toBe(true);
          for (const request of requests) request.done.resolve();
          const state = await waitFor(actor, (snapshot) => snapshot.matches("idle"), {
            timeout: 2000,
          });
          expect(state.context.requested).toBe(modes.at(-1));
        } finally {
          const disposal = session.dispose();
          expect(session.dispose()).toBe(disposal);
          await disposal;
        }
      },
    ),
    { numRuns: 25 },
  );
});
