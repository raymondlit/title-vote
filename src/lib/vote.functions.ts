import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { sameBallot, type BallotChoice, type DeliveryResult } from "@/lib/ballotQueue";
import { fetchAllBallotItems } from "@/lib/rounds";

const choiceEnum = z.enum(["recommend", "not_recommend", "abstain"]);

/**
 * 评委提交选票。
 * 全部校验（身份、场次状态、评委范围、参评名单、多轮名额、投票规则）与写入
 * 都在数据库函数 submit_ballot 中一次完成，任一步失败整张票回滚，
 * 并发重复提交由唯一约束兜底。函数以评委自己的身份运行，行级权限照常生效。
 */
export const submitBallot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        sessionId: z.string().uuid(),
        expectedUserId: z.string().uuid(),
        choices: z
          .array(z.object({ candidateId: z.string().uuid(), choice: choiceEnum }))
          .max(500),
        sign: z.boolean().optional(),
        revision: z.number().int().nonnegative().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<DeliveryResult> => {
    if (data.expectedUserId !== context.userId) return { status: "rejected", message: "登录账号已变化，请用原评委账号登录后核对选票" };
    // A lost response can mean the transaction committed. Always reconcile as
    // the caller, including after a concurrent duplicate or a closed session.
    async function existing(): Promise<DeliveryResult | null> {
      const { data: judge, error: judgeError } = await context.supabase.from("judges")
        .select("id").eq("profile_id", context.userId).maybeSingle();
      if (judgeError) throw judgeError;
      if (!judge) return null;
      const { data: ballot, error } = await context.supabase.from("ballots")
        .select("id, submitted_at, signed_at").eq("session_id", data.sessionId).eq("judge_id", judge.id).maybeSingle();
      if (error) throw error;
      if (!ballot) return null;
      const { data: latest, error: revisionError } = await context.supabase.from("ballot_returns").select("revision").eq("session_id", data.sessionId).eq("judge_id", judge.id).order("revision", { ascending: false }).limit(1).maybeSingle();
      if (revisionError) throw revisionError;
      if ((latest?.revision ?? 0) !== (data.revision ?? 0)) return { status: "rejected", message: "选票已退回，请解除旧选票锁定并重新核对提交" };
      const items = await fetchAllBallotItems(context.supabase, [ballot.id]);
      const stored = items.map(i => ({ candidateId: i.candidate_id, choice: i.choice })) as BallotChoice[];
      return sameBallot(data.choices, stored)
        ? { status: "accepted", ballotId: ballot.id, submittedAt: ballot.submitted_at, signedAt: ballot.signed_at }
        : { status: "rejected", message: "服务器已有不同内容的选票；本次未覆盖，请查看表决确认单" };
    }
    try {
    const { data: result, error } = await context.supabase.rpc("submit_ballot", {
      _session_id: data.sessionId,
      _choices: data.choices,
      // 签名图片由数据库从管理员绑定的签名中取，这里只传“本人是否授权”。
      _sign: data.sign === true,
      _revision: data.revision ?? 0,
    });
    if (error) {
      const committed = await existing();
      if (committed) return committed;
      return error.code === "P0001" || error.code === "42501"
        ? { status: "rejected", message: error.message || "选票未被接受，请检查场次与规则" }
        : { status: "retry", message: "暂时无法确认提交，选票已保留，将自动重试" };
    }
    const out = (result ?? {}) as { ballotId?: string; submittedAt?: string; signedAt?: string | null };
    if (!out.ballotId) return { status: "retry", message: "暂时无法确认提交，将自动核对重试" };
    return {
      status: "accepted",
      ballotId: out.ballotId,
      submittedAt: out.submittedAt ?? new Date().toISOString(),
      signedAt: out.signedAt ?? null,
    };
    } catch {
      return { status: "retry", message: "连接不稳定，选票已保留，将自动核对重试" };
    }
  });
