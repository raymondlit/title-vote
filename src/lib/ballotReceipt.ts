import type { QueryClient } from "@tanstack/react-query";
import type { DeliveryResult, QueueEntry } from "./ballotQueue";

export type BallotItem = { ballot_id: string; candidate_id: string; choice: string };
/** signature_data 为提交当时固定在选票上的签名；刚提交时尚未读回，为 null。 */
export type BallotReceipt = { id: string; submitted_at: string; signed_at: string | null; signature_data: string | null };
export const ballotItemsKey = (ballotId: string | undefined, userId: string | undefined) =>
  ["ballot-confirmation-items", ballotId, userId] as const;

/** Only call after the server accepts the exact immutable payload (including reconciled retries). */
export async function cacheAcceptedBallot(
  client: QueryClient,
  entry: QueueEntry,
  result: Extract<DeliveryResult, { status: "accepted" }>,
) {
  // A pre-commit read may still be in flight. Cancel it before publishing the
  // receipt; otherwise its old ballot:null result can reopen the voting view.
  await client.cancelQueries({ queryKey: ["vote-session", entry.sessionId, entry.userId], exact: true }, { revert: false });
  // Populate details before publishing the receipt so rendering never starts a redundant read.
  client.setQueryData<BallotItem[]>(ballotItemsKey(result.ballotId, entry.userId),
    entry.choices.map(c => ({ ballot_id: result.ballotId, candidate_id: c.candidateId, choice: c.choice })));
  client.setQueryData<{ ballot: BallotReceipt | null }>(
    ["vote-session", entry.sessionId, entry.userId],
    previous => previous ? { ...previous, ballot: { id: result.ballotId, submitted_at: result.submittedAt, signed_at: result.signedAt ?? null, signature_data: null } } : undefined,
  );
}