export class CoalescingTask<T> {
  #next?: { value: T };
  #active?: Promise<void>;

  constructor(readonly work: (value: T) => void | Promise<void>) {}

  request(value: T): Promise<void> {
    this.#next = { value };
    return (this.#active ??= Promise.resolve().then(async () => {
      const errors: unknown[] = [];
      try {
        while (this.#next) {
          const { value } = this.#next;
          this.#next = undefined;
          try {
            await this.work(value);
          } catch (error) {
            errors.push(error);
          }
        }
        if (errors.length) throw new AggregateError(errors, "Coalesced work failed");
      } finally {
        this.#active = undefined;
      }
    }));
  }
}
