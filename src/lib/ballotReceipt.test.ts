import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { ballotItemsKey, cacheAcceptedBallot } from "./ballotReceipt";
import { BallotQueue, type QueueEntry } from "./ballotQueue";

const entry: QueueEntry = {
  sessionId: "round-1", userId: "judge-1", title: "首轮", createdAt: "2026-12-04",
  attempts: 0, nextAttemptAt: 0, state: "sending", message: "等待确认",
  choices: Array.from({ length: 84 }, (_, i) => ({ candidateId: `person-${i}`, choice: i < 57 ? "recommend" : "not_recommend" })),
};
const result = { status: "accepted" as const, ballotId: "ballot-1", submittedAt: "2026-12-04T05:00:00Z" };

describe("server-acknowledged confirmation cache", () => {
  it("shows the acknowledged 84 choices and 57 recommendations without reloading the voting page", async () => {
    const client = new QueryClient();
    const key = ["vote-session", "round-1", "judge-1"];
    client.setQueryData(key, { ballot: null, candidates: ["kept"], vs: { title: "首轮" } });
    await cacheAcceptedBallot(client, entry, result);
    const items = client.getQueryData<{ choice: string }[]>(ballotItemsKey("ballot-1", "judge-1"));
    expect(items).toHaveLength(84);
    expect(items?.filter(i => i.choice === "recommend")).toHaveLength(57);
    expect(client.getQueryData(key)).toEqual({ ballot: { id: "ballot-1", submitted_at: result.submittedAt, signed_at: null, signature_data: null }, candidates: ["kept"], vs: { title: "首轮" } });
    expect(client.getQueryData(ballotItemsKey("ballot-1", "judge-2"))).toBeUndefined();
    client.clear();
  });
  it("does not turn an unacknowledged or retrying ballot into a confirmation", async () => {
    const client = new QueryClient();
    const queue = new BallotQueue("judge-1", { getItem: () => null, setItem: () => {} }, () => {});
    queue.enqueue(entry, entry.title);
    await queue.flush(true, async () => "judge-1", async () => ({ status: "retry", message: "等待核对" }), (e, r) => cacheAcceptedBallot(client, e, r));
    expect(client.getQueryData(ballotItemsKey("ballot-1", "judge-1"))).toBeUndefined();
    expect(queue.entries).toHaveLength(1);
    client.clear();
  });
  it("publishes a server receipt only after acceptance and preserves the queued choices", async () => {
    const client = new QueryClient();
    client.setQueryData(["vote-session", "round-1", "judge-1"], { ballot: null });
    const queue = new BallotQueue("judge-1", { getItem: () => null, setItem: () => {} }, () => {});
    const input = structuredClone(entry);
    queue.enqueue(input, input.title);
    const choice = input.choices[0];
    if (!choice) throw new Error("Missing fixture");
    choice.choice = "not_recommend";
    let acknowledge: ((value: typeof result) => void) | undefined;
    const response = new Promise<typeof result>(resolve => { acknowledge = resolve; });
    const task = queue.flush(true, async () => "judge-1", () => response, (e, r) => cacheAcceptedBallot(client, e, r));
    expect(client.getQueryData(["vote-session", "round-1", "judge-1"])).toEqual({ ballot: null });
    if (!acknowledge) throw new Error("Missing acknowledgement");
    acknowledge(result);
    await task;
    expect(queue.entries).toHaveLength(0);
    expect(client.getQueryData<{ choice: string }[]>(ballotItemsKey("ballot-1", "judge-1"))?.filter(i => i.choice === "recommend")).toHaveLength(57);
    expect(client.getQueryData(["vote-session", "round-1", "judge-1"])).toEqual({ ballot: { id: result.ballotId, submitted_at: result.submittedAt, signed_at: null, signature_data: null } });
    client.clear();
  });
  it("does not allow a delayed pre-commit read to overwrite a successful receipt", async () => {
    const client = new QueryClient();
    const key = ["vote-session", "round-1", "judge-1"];
    client.setQueryData(key, { ballot: null });
    let finishRead: ((value: { ballot: null }) => void) | undefined;
    const slowRead = new Promise<{ ballot: null }>(resolve => { finishRead = resolve; });
    const request = client.fetchQuery({ queryKey: key, staleTime: 0, queryFn: () => slowRead }).catch(() => undefined);
    await cacheAcceptedBallot(client, entry, result);
    if (!finishRead) throw new Error("Missing read fixture");
    finishRead({ ballot: null });
    await request;
    await Promise.resolve();
    expect(client.getQueryData(key)).toEqual({ ballot: { id: result.ballotId, submitted_at: result.submittedAt, signed_at: null, signature_data: null } });
    client.clear();
  });
  it("carries the server's signing time into the receipt when the judge authorised signing", async () => {
    const client = new QueryClient();
    const key = ["vote-session", "round-1", "judge-1"];
    client.setQueryData(key, { ballot: null });
    await cacheAcceptedBallot(client, { ...entry, sign: true }, { ...result, signedAt: "2026-12-04T05:00:01Z" });
    expect(client.getQueryData(key)).toEqual({ ballot: { id: "ballot-1", submitted_at: result.submittedAt, signed_at: "2026-12-04T05:00:01Z", signature_data: null } });
    client.clear();
  });
});
