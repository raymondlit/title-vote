import { afterEach, expect, it, vi } from "vitest";
import { createBatchedTask } from "./batchedTask";

afterEach(() => vi.useRealTimers());

it("merges 29 ballot notifications into one refresh after two seconds", () => {
  vi.useFakeTimers();
  const refresh = vi.fn();
  const task = createBatchedTask(refresh, 2000);
  for (let i = 0; i < 29; i++) task.schedule();
  vi.advanceTimersByTime(1999);
  expect(refresh).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("continuous notifications cannot starve a refresh", () => {
  vi.useFakeTimers();
  const refresh = vi.fn();
  const task = createBatchedTask(refresh, 2000);
  for (let i = 0; i < 4; i++) { task.schedule(); vi.advanceTimersByTime(500); }
  expect(refresh).toHaveBeenCalledTimes(1);
  task.schedule();
  vi.advanceTimersByTime(2000);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("cancels a refresh when the session changes or the view unmounts", () => {
  vi.useFakeTimers();
  const refresh = vi.fn();
  const task = createBatchedTask(refresh, 2000);
  task.schedule();
  task.cancel();
  vi.advanceTimersByTime(2000);
  expect(refresh).not.toHaveBeenCalled();
});