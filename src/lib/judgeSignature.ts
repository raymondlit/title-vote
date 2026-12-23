import { supabase } from "@/integrations/supabase/client";

/**
 * 评委手写签名的存取。签名单独存放在 judge_signatures 表：
 * 只有本校管理员能绑定或更换，评委只能读到自己的那一张。
 * 选票上的签名快照由数据库在提交时从这里复制，前端从不上传快照。
 */

export const SIGNATURE_PREFIX = "data:image/png;base64,";
/** 与数据库约束一致：整段 data URL 不超过 300000 个字符（约 220KB 图片）。 */
export const SIGNATURE_MAX_CHARS = 300_000;

/** 返回 null 表示可以保存，否则返回给管理员看的原因。 */
export function signatureProblem(data: string | null | undefined): string | null {
  if (!data) return "签名图片为空";
  if (!data.startsWith(SIGNATURE_PREFIX)) return "签名须为 PNG 图片";
  const body = data.slice(SIGNATURE_PREFIX.length);
  if (!/^[A-Za-z0-9+/]+=*$/.test(body)) return "签名图片内容无效";
  if (data.length > SIGNATURE_MAX_CHARS) return "签名图片过大，请缩小后重试";
  return null;
}

export type SignatureStatus = { judge_id: string; updated_at: string };
export type JudgeSignature = SignatureStatus & { signature_data: string };

/** 只查哪些评委已绑定签名，不取图片，供名单标记使用。 */
export async function fetchSignatureStatus(judgeIds: string[]): Promise<SignatureStatus[]> {
  if (judgeIds.length === 0) return [];
  const { data, error } = await supabase
    .from("judge_signatures")
    .select("judge_id, updated_at")
    .in("judge_id", judgeIds);
  if (error) throw error;
  return data ?? [];
}

/** 取签名图片；评委本人只会得到自己的，管理员得到本校的。 */
export async function fetchSignatures(judgeIds: string[]): Promise<JudgeSignature[]> {
  if (judgeIds.length === 0) return [];
  const { data, error } = await supabase
    .from("judge_signatures")
    .select("judge_id, signature_data, updated_at")
    .in("judge_id", judgeIds);
  if (error) throw error;
  return data ?? [];
}

/** 管理员确认后批量绑定或更换签名；任何一张不合格都不写入。 */
export async function saveSignatures(
  rows: { judgeId: string; signatureData: string }[],
  updatedBy: string | null,
): Promise<void> {
  for (const r of rows) {
    const problem = signatureProblem(r.signatureData);
    if (problem) throw new Error(problem);
  }
  if (rows.length === 0) return;
  const { error } = await supabase.from("judge_signatures").upsert(
    rows.map((r) => ({ judge_id: r.judgeId, signature_data: r.signatureData, updated_by: updatedBy })),
    { onConflict: "judge_id" },
  );
  if (error) throw error;
}

/** 解除某位评委的签名绑定；已提交选票上的快照不受影响。 */
export async function removeSignature(judgeId: string): Promise<void> {
  const { error } = await supabase.from("judge_signatures").delete().eq("judge_id", judgeId);
  if (error) throw error;
}
