export class RetryableValue<T> {
  #current?: Promise<T>;

  get(open: () => T | Promise<T>): Promise<T> {
    return (this.#current ??= Promise.resolve()
      .then(open)
      .catch((error: unknown) => {
        this.#current = undefined;
        throw error;
      }));
  }
}
