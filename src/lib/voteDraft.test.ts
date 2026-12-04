import { afterEach, describe, expect, it, vi } from "vitest";
import { createDraftSaver, saveVoteDraft } from "./voteDraft";

describe("draft batching", () => {
  afterEach(() => vi.useRealTimers());
  it("writes only the latest choices after 300ms of quiet", () => {
    vi.useFakeTimers();
    const write = vi.fn();
    const saver = createDraftSaver(write);
    saver.schedule({ a: "recommend" });
    vi.advanceTimersByTime(200);
    saver.schedule({ a: "recommend", b: "not_recommend" });
    vi.advanceTimersByTime(299);
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(write).toHaveBeenCalledExactlyOnceWith({ a: "recommend", b: "not_recommend" });
  });
  it("flushes latest choices immediately on leaving, without a later duplicate write", () => {
    vi.useFakeTimers();
    const write = vi.fn();
    const saver = createDraftSaver(write);
    saver.schedule({ a: "recommend" });
    saver.flush();
    vi.advanceTimersByTime(300);
    expect(write).toHaveBeenCalledExactlyOnceWith({ a: "recommend" });
  });
  it("cancels a discarded draft without writing", () => {
    vi.useFakeTimers();
    const write = vi.fn();
    const saver = createDraftSaver(write);
    saver.schedule({ a: "recommend" });
    saver.cancel();
    vi.advanceTimersByTime(300);
    expect(write).not.toHaveBeenCalled();
  });
});

describe("draft durability", () => {
  it("reports saved only after persisting the exact choices", () => {
    const values = new Map<string, string>();
    const result = saveVoteDraft({ setItem: (k, v) => { values.set(k, v); }, removeItem: k => { values.delete(k); } }, "draft:account", { a: "recommend", b: "not_recommend" });
    expect(result.status).toBe("saved");
    expect(JSON.parse(values.get("draft:account") ?? "null").choices).toEqual({ a: "recommend", b: "not_recommend" });
  });
  it("reports failure without changing current choices when storage is full", () => {
    const choices = { a: "recommend" as const };
    expect(saveVoteDraft({ setItem: () => { throw new Error("quota"); }, removeItem: () => {} }, "draft:account", choices)).toEqual({ status: "error" });
    expect(choices).toEqual({ a: "recommend" });
  });
  it("clears an empty draft without claiming it was saved", () => {
    let removed = "";
    expect(saveVoteDraft({ setItem: () => { throw new Error("unexpected write"); }, removeItem: k => { removed = k; } }, "draft:account", {})).toEqual({ status: "empty" });
    expect(removed).toBe("draft:account");
  });
});