import { expect, test } from "@rstest/core";
import { AsyncLifetime } from "../src/core/scheduling/lifetime";
import { CoalescingTask } from "../src/core/scheduling/coalescing";

test("AsyncLifetime aborts once, drains in reverse order and reports every failure", async () => {
  const lifetime = new AsyncLifetime();
  const releases: number[] = [];
  expect(lifetime.state).toBe("open");
  lifetime.defer(() => {
    releases.push(1);
    throw new Error("first");
  });
  lifetime.defer(async () => {
    releases.push(2);
    throw new Error("second");
  });
  const closed = lifetime.close();
  expect(lifetime.state).toBe("closing");
  expect(lifetime.signal.aborted).toBe(true);
  expect(lifetime.close()).toBe(closed);
  await expect(closed).rejects.toMatchObject({ errors: [new Error("second"), new Error("first")] });
  expect(lifetime.state).toBe("closed");
  expect(releases).toEqual([2, 1]);
  expect(() => lifetime.defer(() => {})).toThrow();
});

test("CoalescingTask runs one request at a time and keeps only the latest queued value", async () => {
  const release = Promise.withResolvers<void>();
  const seen: number[] = [];
  const task = new CoalescingTask(async (value: number) => {
    seen.push(value);
    if (value === 1) await release.promise;
  });
  const first = task.request(1);
  await Promise.resolve();
  for (let i = 2; i <= 100; i++) expect(task.request(i)).toBe(first);
  release.resolve();
  await first;
  expect(seen).toEqual([1, 100]);
  await task.request(101);
  expect(seen).toEqual([1, 100, 101]);
});
