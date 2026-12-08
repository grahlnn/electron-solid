export class AsyncLifetime {
  readonly #controller = new AbortController();
  readonly #releases: (() => void | Promise<void>)[] = [];
  #closed = false;
  #closing?: Promise<void>;

  get signal() {
    return this.#controller.signal;
  }

  get state() {
    return this.#closed ? "closed" : this.#closing ? "closing" : "open";
  }

  defer(release: () => void | Promise<void>) {
    this.signal.throwIfAborted();
    this.#releases.push(release);
  }

  close(): Promise<void> {
    if (this.#closing) return this.#closing;
    this.#closing = Promise.resolve().then(async () => {
      const errors: unknown[] = [];
      for (const release of this.#releases.splice(0).reverse()) {
        try {
          await release();
        } catch (error) {
          errors.push(error);
        }
      }
      this.#closed = true;
      if (errors.length) throw new AggregateError(errors, "Resource cleanup failed");
    });
    this.#controller.abort();
    return this.#closing;
  }
}
