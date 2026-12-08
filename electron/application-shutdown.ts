import type { App } from "electron";

export function guardApplicationShutdown(
  app: Pick<App, "on" | "quit">,
  tasks: readonly (() => void | Promise<void>)[],
  report: (failure: AggregateError) => void,
) {
  let phase: "running" | "draining" | "drained" = "running";
  app.on("will-quit", (event) => {
    if (phase === "drained") return;
    event.preventDefault();
    if (phase === "draining") return;

    phase = "draining";
    void Promise.allSettled(tasks.map((task) => Promise.resolve().then(task)))
      .then((results) => {
        const errors = results.flatMap((result) =>
          result.status === "rejected" ? [result.reason as unknown] : [],
        );
        if (errors.length) report(new AggregateError(errors, "Application drain failed"));
      })
      .finally(() => {
        phase = "drained";
        app.quit();
      });
  });
}
