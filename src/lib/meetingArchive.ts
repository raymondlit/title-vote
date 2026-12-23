import type { JudgeSheetData } from "@/components/JudgeBallotSheet";
import type { ResultSheetConfig, ResultSheetRow } from "@/components/ResultSheet";
import { remainingAfterRound, roundChain, type RoundFields } from "@/lib/rounds";
import { DEFAULT_VOTE_LABELS, type VoteLabels } from "@/lib/voteLabels";
import { isSignatureImage } from "@/lib/signatureSlots";

export type ArchiveSummaryRow = {
  rank: number;
  name: string;
  group: string;
  recommend: number;
};

export type RoundArchiveEntry = {
  id: string;
  round: number;
  title: string;
  status: string;
  poolSize: number;
  quota: number | null;
  confirmed: boolean;
  passed: { id: string; name: string; votes: number }[];
  notPassed: { id: string; name: string }[];
};

export type ArchiveSnapshot = {
  schoolName: string;
  labels: VoteLabels;
  judgeCount: number;
  submitted: number;
  categoryName?: string | undefined;
  groupName?: string | undefined;
  summary: ArchiveSummaryRow[];
  sheets: {
    judgeId?: string;
    judgeName: string;
    judgeUnit: string | null;
    submittedAt: string | null;
    /** 归档时已在线签署的评委：签署时间与签名图片随归档一并保存。 */
    signedAt?: string | null;
    signature?: string | null;
    rows: { id?: string; name: string; unit?: string | null; title?: string | null; choice: string | null }[];
  }[];
  /** 完整结果行与轮次记录让归档脱离原场次后仍可准确导出。 */
  resultRows?: ResultSheetRow[];
  rounds?: RoundArchiveEntry[];
  documentConfig?: ResultSheetConfig;
  savedAt?: string;
};

export type MeetingArchiveInput = {
  schoolName: string;
  sessionTitle: string;
  generatedAt: string;
  judgeCount: number;
  submitted: number;
  labels: VoteLabels;
  summary: ArchiveSummaryRow[];
  resultRows: ResultSheetRow[];
  sheets: JudgeSheetData[];
  rounds: RoundArchiveEntry[];
  config: ResultSheetConfig;
};

export function buildRoundArchive(input: {
  sessions: RoundFields[];
  currentId: string;
  currentPoolIds: string[];
  candidateNames: ReadonlyMap<string, string>;
  ballots: { id: string; session_id: string }[];
  items: { ballot_id: string; candidate_id: string; choice: string }[];
}): RoundArchiveEntry[] {
  const chain = roundChain(input.sessions, input.currentId);
  const sessionByBallot = new Map(input.ballots.map((ballot) => [ballot.id, ballot.session_id]));
  const votes = new Map<string, number>();
  const votedCandidates = new Map<string, Set<string>>();
  for (const item of input.items) {
    const sessionId = sessionByBallot.get(item.ballot_id);
    if (!sessionId) continue;
    let pool = votedCandidates.get(sessionId);
    if (!pool) {
      pool = new Set<string>();
      votedCandidates.set(sessionId, pool);
    }
    pool.add(item.candidate_id);
    if (item.choice !== "recommend") continue;
    const key = `${sessionId}|${item.candidate_id}`;
    votes.set(key, (votes.get(key) ?? 0) + 1);
  }

  return chain.map((session) => {
    const poolIds = session.candidate_ids
      ?? (session.id === input.currentId
        ? input.currentPoolIds
        : [...(votedCandidates.get(session.id) ?? new Set<string>())]);
    const passedIds = session.passed_candidate_ids ?? [];
    const name = (id: string) => input.candidateNames.get(id) ?? "（已删除）";
    return {
      id: session.id,
      round: session.round_number ?? 1,
      title: session.title,
      status: session.status,
      poolSize: poolIds.length,
      quota: session.max_recommend ?? null,
      confirmed: Array.isArray(session.passed_candidate_ids),
      passed: passedIds
        .map((id) => ({ id, name: name(id), votes: votes.get(`${session.id}|${id}`) ?? 0 }))
        .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name, "zh-Hans-CN")),
      notPassed: Array.isArray(session.passed_candidate_ids)
        ? remainingAfterRound(poolIds, passedIds).map((id) => ({ id, name: name(id) }))
        : [],
    };
  });
}

/** 旧归档没有结果行快照时，只在姓名唯一的前提下从个人表决单重算，避免同名人员串票。 */
export function resultRowsFromLegacySnapshot(snapshot: ArchiveSnapshot): ResultSheetRow[] {
  if (snapshot.resultRows) return snapshot.resultRows;
  const names = snapshot.summary.map((row) => row.name);
  if (new Set(names).size !== names.length) return [];
  const counts = new Map<string, { recommend: number; not_recommend: number; abstain: number }>();
  for (const sheet of snapshot.sheets) {
    for (const row of sheet.rows) {
      const count = counts.get(row.name) ?? { recommend: 0, not_recommend: 0, abstain: 0 };
      if (row.choice === "recommend" || row.choice === "not_recommend" || row.choice === "abstain") {
        count[row.choice] += 1;
      }
      counts.set(row.name, count);
    }
  }
  return snapshot.summary.map((row) => ({
    id: `legacy-${row.rank}`,
    name: row.name,
    unit: null,
    title: null,
    recommend: counts.get(row.name)?.recommend ?? row.recommend,
    not_recommend: counts.get(row.name)?.not_recommend ?? 0,
    abstain: counts.get(row.name)?.abstain ?? 0,
  }));
}

export function normalizeArchiveSnapshot(value: unknown): ArchiveSnapshot | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Partial<ArchiveSnapshot>;
  if (!Array.isArray(raw.summary) || !Array.isArray(raw.sheets)) return null;
  return {
    ...(raw as ArchiveSnapshot),
    schoolName: typeof raw.schoolName === "string" ? raw.schoolName : "",
    labels: { ...DEFAULT_VOTE_LABELS, ...(raw.labels ?? {}) },
    judgeCount: typeof raw.judgeCount === "number" ? raw.judgeCount : 0,
    submitted: typeof raw.submitted === "number" ? raw.submitted : raw.sheets.length,
  };
}

export function sheetsFromArchive(snapshot: ArchiveSnapshot): JudgeSheetData[] {
  return snapshot.sheets.map((sheet, judgeIndex) => ({
    judgeId: sheet.judgeId ?? `archive-judge-${judgeIndex + 1}`,
    judgeName: sheet.judgeName,
    judgeUnit: sheet.judgeUnit,
    submittedAt: sheet.submittedAt,
    ...(typeof sheet.signedAt === "string" && sheet.signedAt && isSignatureImage(sheet.signature)
      ? { signedAt: sheet.signedAt, signature: sheet.signature }
      : {}),
    rows: sheet.rows.map((row, rowIndex) => ({
      id: row.id ?? `archive-row-${judgeIndex + 1}-${rowIndex + 1}`,
      name: row.name,
      unit: row.unit ?? null,
      title: row.title ?? null,
      choice: row.choice === "recommend" || row.choice === "not_recommend" || row.choice === "abstain"
        ? row.choice
        : null,
    })),
  }));
}
