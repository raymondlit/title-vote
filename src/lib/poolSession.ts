export type PoolCandidate = { id: string; category_id: string | null; group_id: string | null };

/** 由勾选的参评人推导场次范围：类别/学科组仅在全体一致时锁定 */
export function poolSessionScope(cands: PoolCandidate[]) {
  const cats = new Set(cands.map((c) => c.category_id));
  const grps = new Set(cands.map((c) => c.group_id));
  const categoryId = cats.size === 1 ? ([...cats][0] ?? null) : null;
  const groupId = grps.size === 1 ? ([...grps][0] ?? null) : null;
  return { categoryId, groupId, candidateIds: cands.map((c) => c.id) };
}

/** 名额：留空表示沿用规则；否则须为 1..人数 的整数 */
export function parsePoolQuota(raw: string, poolSize: number): { ok: true; value: number | null } | { ok: false; error: string } {
  const t = raw.trim();
  if (!t) return { ok: true, value: null };
  const n = Number(t);
  if (!Number.isInteger(n) || n < 1) return { ok: false, error: "推荐名额须为正整数" };
  if (n > poolSize) return { ok: false, error: `推荐名额不能超过参评人数 ${poolSize}` };
  return { ok: true, value: n };
}
