import type { MessagePort, Worker } from "node:worker_threads";

type Methods<T> = { [K in keyof T]: (...args: never[]) => unknown };
type Reply = { id: number; result: unknown } | { id: number; error: string };

export class WorkerRpc<T extends Methods<T>> {
  readonly #pending = new Map<
    number,
    { resolve(value: unknown): void; reject(reason: Error): void }
  >();
  #nextId = 0;
  #stopped?: Error;
  #termination?: Promise<void>;

  constructor(readonly worker: Worker) {
    worker.on("message", (reply: Reply) => {
      const request = this.#pending.get(reply.id);
      if (!request) return;
      this.#pending.delete(reply.id);
      if ("error" in reply) request.reject(new Error(reply.error));
      else request.resolve(reply.result);
    });
    worker.on("error", (error) =>
      this.#fail(error instanceof Error ? error : new Error(String(error))),
    );
    worker.on("exit", (code) => this.#fail(new Error("Worker exited with code " + code)));
  }

  #fail(error: Error) {
    this.#stopped ??= error;
    for (const pending of this.#pending.values()) pending.reject(error);
    this.#pending.clear();
  }

  call<K extends keyof T>(
    method: K,
    ...args: Parameters<T[K]>
  ): Promise<Awaited<ReturnType<T[K]>>> {
    if (this.#stopped) return Promise.reject(this.#stopped);
    const id = ++this.#nextId;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, {
        resolve: (value) => resolve(value as Awaited<ReturnType<T[K]>>),
        reject,
      });
      try {
        this.worker.postMessage({ id, method, args });
      } catch (error) {
        this.#pending.delete(id);
        reject(error);
      }
    });
  }

  terminate() {
    this.#fail(new Error("Worker is terminating"));
    return (this.#termination ??= this.worker.terminate().then(() => {}));
  }
}

export function serveWorker<T extends Methods<T>>(port: MessagePort, handlers: T) {
  port.on(
    "message",
    async ({ id, method, args }: { id: number; method: keyof T; args: never[] }) => {
      try {
        if (!Object.hasOwn(handlers, method)) throw new Error("Unknown worker method");
        port.postMessage({ id, result: await handlers[method](...args) } satisfies Reply);
      } catch (error) {
        port.postMessage({
          id,
          error: error instanceof Error ? error.message : String(error),
        } satisfies Reply);
      }
    },
  );
}
