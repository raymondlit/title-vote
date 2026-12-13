import { validRuleCounts } from "./ruleInput";

export type SelectedCandidate = { id: string; school_id: string; category_id: string | null; full_name: string };

/** Freeze only the explicitly selected, still-valid roster; never expand by category. */
export function selectedSessionPayload(schoolId: string, title: string, quota: string, ids: string[], candidates: SelectedCandidate[]) {
  const uniqueIds = [...new Set(ids)];
  const pool = uniqueIds.map((id) => candidates.find((c) => c.id === id));
  if (!uniqueIds.length || pool.some((c) => !c || c.school_id !== schoolId)) {
    throw new Error("所选名单已变化，请关闭后重新勾选人员");
  }
  const categoryId = pool[0]?.category_id;
  if (!categoryId || pool.some((c) => c?.category_id !== categoryId)) {
    throw new Error("请在同一评审类别下勾选人员后发起场次");
  }
  if (!title.trim()) throw new Error("请填写场次名称");
  if (!validRuleCounts(String(uniqueIds.length), quota)) {
    throw new Error(`推荐名额须为 1–${uniqueIds.length} 之间的整数`);
  }
  return { school_id: schoolId, title: title.trim(), category_id: categoryId, group_id: null,
    voter_scope: "all", candidate_ids: uniqueIds, max_recommend: Number(quota), status: "draft", round_number: 1 };
}