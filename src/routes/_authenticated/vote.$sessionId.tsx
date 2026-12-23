import { useEffect, useMemo, useRef, useState } from "react";
import { useJudgePresence, type PresenceStage } from "@/lib/judgePresence";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PageTitle, Panel } from "@/components/Shell";
import { useSession, useSchool } from "@/lib/session";
import { useBallotDelivery } from "@/components/BallotDelivery";
import { hasCandidateNotes, loadJudgeCandidates } from "@/lib/judgeOrder";
import { pickVotingRule } from "@/lib/voteRules";
import { effectiveRoundRule, fetchAllBallotItems } from "@/lib/rounds";
import { voteLabels } from "@/lib/voteLabels";
import { createDraftSaver, saveVoteDraft } from "@/lib/voteDraft";
import { returnedChoices } from "@/lib/ballotReturn";
import { ballotItemsKey, type BallotReceipt } from "@/lib/ballotReceipt";
import { fetchSignatures, signatureEnabled, signOwnBallot } from "@/lib/judgeSignature";
import { Checkbox } from "@/components/ui/checkbox";
import { abstainEnabled } from "@/lib/voteLabels";
import { quotaStatus } from "@/lib/voteRules";
import { fillRemainingRejected, matchesFilter, nextPendingId, type VoteFilter } from "@/lib/voteNav";
import { Button } from "@/components/ui/button";
import { Crosshair, Type, Minus, Plus, CheckCircle2, PenLine } from "lucide-react";
import { VoteCandidateList } from "@/components/VoteCandidateList";
import { ListSkeleton } from "@/components/DataState";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/_authenticated/vote/$sessionId")({
  head: () => ({ meta: [
    { title: "评委表决 — 职称评审推荐投票平台" },
    { name: "description", content: "按学科分组核对参评人员，完成本轮职称推荐表决与确认。" },
    { property: "og:title", content: "评委表决 — 职称评审推荐投票平台" },
    { property: "og:description", content: "按学科分组核对参评人员，完成本轮职称推荐表决与确认。" },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: VotePage,
});

type Choice = "recommend" | "not_recommend" | "abstain";

function VotePage() {
  const { sessionId } = Route.useParams();
  const { data: session } = useSession();
  const { data: school } = useSchool(session?.schoolId);
  const delivery = useBallotDelivery();
  const pending = delivery.entries.find(entry => entry.sessionId === sessionId);
  const labels = useMemo(() => voteLabels(school), [school]);
  const choiceLabel = (choice: Choice) => labels[choice];

  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [fillOpen, setFillOpen] = useState(false);
  const [overPick, setOverPick] = useState<{ candidateId: string; nextCount: number } | null>(
    null,
  );
  const saving = !!pending;
  // Connection transitions: keep choices in memory/local draft, flag a brief "reconnected" state.
  const [reconnectedAt, setReconnectedAt] = useState<number | null>(null);
  const wasOnline = useRef(delivery.online);
  useEffect(() => {
    if (wasOnline.current === delivery.online) return;
    wasOnline.current = delivery.online;
    if (!delivery.online) { setReconnectedAt(null); toast.warning("网络已断开，请留在当前页面并查看选择保存状态"); return; }
    setReconnectedAt(Date.now());
    toast.success("网络已恢复，未提交的选择已完整保留");
    const timer = window.setTimeout(() => setReconnectedAt(null), 6000);
    return () => window.clearTimeout(timer);
  }, [delivery.online]);
  const [ruleFloat, setRuleFloat] = useState<{ x: number; y: number } | null>(null);
  // 表态状态筛选：切换筛选时记录名单快照，表态后的人员不会立即从当前列表消失，避免误点
  const [filter, setFilter] = useState<VoteFilter>("all");
  const [filterIds, setFilterIds] = useState<Set<string> | null>(null);
  const [locatedId, setLocatedId] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [readingSize, setReadingSize] = useState<"standard" | "comfortable" | "large">("comfortable");
  useEffect(() => {
    try {
      const stored = localStorage.getItem("vote-reading-size");
      if (stored === "standard" || stored === "comfortable" || stored === "large") setReadingSize(stored);
    } catch { /* Storage may be disabled. */ }
  }, []);
  function changeReadingSize(next: "standard" | "comfortable" | "large") {
    setReadingSize(next);
    try { localStorage.setItem("vote-reading-size", next); } catch { /* Optional preference. */ }
  }
  const flashTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["vote-session", sessionId, session?.userId],
    enabled: !!session?.userId,
    queryFn: async () => {
      const userId = session?.userId;
      if (!userId) throw new Error("登录状态已失效");
      const [judgeResult, sessionResult] = await Promise.all([supabase
        .from("judges")
        .select("id, full_name, unit, title, school_id, group_id, is_committee_member")
        .eq("profile_id", userId)
        .maybeSingle(), supabase
        .from("vote_sessions")
        .select(
          "id, title, status, category_id, group_id, school_id, opened_at, closed_at, voter_scope, round_number, candidate_ids, max_recommend",
        )
        .eq("id", sessionId)
        .maybeSingle()]);
      if (judgeResult.error) throw judgeResult.error;
      if (sessionResult.error) throw sessionResult.error;
      const judge = judgeResult.data;
      const vs = sessionResult.data;
      const isCommittee = vs?.voter_scope === "committee";
      const outOfScope = isCommittee
        ? !(judge as { is_committee_member?: boolean } | null)?.is_committee_member
        : !!vs?.group_id && vs.voter_scope !== "all" && vs.group_id !== judge?.group_id;
      if (!vs || !judge || vs.school_id !== judge.school_id || outOfScope)
        return { judge, vs: null, candidates: [], rule: null, ballot: null };

      const [roster, rulesResult, ballotResult, returnedResult] = await Promise.all([
        loadJudgeCandidates(supabase, vs), supabase
        .from("voting_rules")
        .select("category_id, group_id, total_count, max_recommend, allow_abstain, require_all")
        .eq("school_id", vs.school_id), supabase
        .from("ballots").select("id, submitted_at, signed_at, signature_data")
        .eq("session_id", sessionId).eq("judge_id", judge.id).maybeSingle(),
        supabase.from("ballot_returns").select("revision, choices, reason, returned_at").eq("session_id", sessionId).eq("judge_id", judge.id).order("revision", { ascending: false }).limit(1).maybeSingle(),
      ]);
      if (rulesResult.error) throw rulesResult.error;
      if (ballotResult.error) throw ballotResult.error;
      if (returnedResult.error) throw returnedResult.error;
      const { candidates, groupNames } = roster;
      const rule = effectiveRoundRule(
        pickVotingRule(rulesResult.data, vs.category_id, vs.group_id),
        vs,
        candidates.length,
      );

      return {
        judge,
        vs,
        candidates,
        rule,
        ballot: ballotResult.data,
        returned: returnedResult.data,
        groupNames,
      };
    },
  });

  // 本人已绑定的手写签名（只有管理员能绑定）。读取失败时按“未绑定”处理，不影响投票。
  const judgeId = data?.judge?.id;
  const returnState = useQuery({
    queryKey: ["vote-return-state", sessionId, session?.userId, data?.ballot?.id],
    enabled: !!judgeId && !!data?.ballot,
    refetchInterval: () => document.visibilityState === "visible" ? 10000 : false,
    queryFn: async () => {
      if (!judgeId) throw new Error("评委身份未就绪");
      const { data: ballot, error } = await supabase.from("ballots").select("id").eq("session_id", sessionId).eq("judge_id", judgeId).maybeSingle();
      if (error) throw error;
      return ballot?.id ?? null;
    },
  });
  useEffect(() => {
    if (data?.ballot && returnState.isSuccess && returnState.data !== data.ballot.id) void refetch();
  }, [data?.ballot, returnState.isSuccess, returnState.data, refetch]);
  const signatureOn = signatureEnabled(school);
  const ownSignature = useQuery({
    queryKey: ["own-signature", judgeId, session?.userId],
    enabled: !!judgeId && signatureOn,
    staleTime: 60_000,
    queryFn: async () => (judgeId ? ((await fetchSignatures([judgeId]))[0] ?? null) : null),
  });
  const boundSignature = signatureOn ? (ownSignature.data?.signature_data ?? null) : null;
  const [signOnSubmit, setSignOnSubmit] = useState(true);
  const [signOpen, setSignOpen] = useState(false);
  const queryClient = useQueryClient();
  const signNow = useMutation({
    mutationFn: (ballotId: string) => signOwnBallot(ballotId),
    onSuccess: (signed) => {
      queryClient.setQueryData<{ ballot: BallotReceipt | null }>(
        ["vote-session", sessionId, session?.userId],
        (previous) => previous?.ballot ? { ...previous, ballot: { ...previous.ballot, ...signed } } : previous,
      );
      setSignOpen(false);
      toast.success("已使用本人手写签名完成签署");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "签署未完成，请稍后重试"),
  });

  // Immutable submitted details have their own query. A read failure must never
  // hide the successful receipt, reopen voting, or trigger another submission.
  const confirmation = useQuery({
    queryKey: ballotItemsKey(data?.ballot?.id, session?.userId),
    enabled: !!data?.ballot && !!session?.userId,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      if (!data?.ballot) throw new Error("尚无提交记录");
      return fetchAllBallotItems(supabase, [data.ballot.id]);
    },
  });

  useEffect(() => {
    if (data?.ballot?.id) window.scrollTo({ top: 0, behavior: "instant" });
  }, [data?.ballot?.id]);

  const recommendCount = useMemo(
    () => Object.values(choices).filter((c) => c === "recommend").length,
    [choices],
  );

  // 草稿：未提交的选择自动保存在本机，离开页面后可恢复
  const draftKey = session?.userId ? `vote-draft:${sessionId}:${session.userId}${data?.returned ? `:revision-${data.returned.revision}` : ""}` : null;
  const draftLoaded = useRef<string | null>(null);
  const [draftRestoredAt, setDraftRestoredAt] = useState<string | null>(null);
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);
  const [draftSaveError, setDraftSaveError] = useState(false);
  const draftSaver = useRef<ReturnType<typeof createDraftSaver> | null>(null);
  const [savedChoices, setSavedChoices] = useState<Record<string, Choice> | null>(null);
  const alreadySubmitted = !!data?.ballot;
  const draftSaving = !pending && !alreadySubmitted && savedChoices !== choices;
  const presenceStage: PresenceStage | null = !data?.vs || alreadySubmitted ? null
    : pending || (data.candidates.length > 0 && data.candidates.every(c => choices[c.id])) ? "filled" : "browsing";
  useJudgePresence(sessionId, data?.judge?.id, presenceStage);

  useEffect(() => {
    if (!draftKey) return;
    if (alreadySubmitted) {
      try { window.localStorage.removeItem(draftKey); } catch { /* Best-effort cleanup. */ }
      setDraftSavedAt(null);
      setDraftRestoredAt(null);
      return;
    }
    if (pending && (pending.revision ?? 0) === (data?.returned?.revision ?? 0)) {
      draftLoaded.current = draftKey;
      setChoices(Object.fromEntries(pending.choices.map(c => [c.candidateId, c.choice])));
      return;
    }
    if (draftLoaded.current === draftKey) return;
    draftLoaded.current = draftKey;
    setChoices(data?.returned ? returnedChoices(data.returned.choices) : {});
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { choices?: Record<string, Choice>; savedAt?: string };
      if (parsed?.choices && Object.keys(parsed.choices).length > 0) {
        setChoices(parsed.choices);
        setDraftRestoredAt(parsed.savedAt ?? null);
        setDraftSavedAt(parsed.savedAt ?? null);
      }
    } catch {
      toast.error("无法读取本机草稿，请检查浏览器存储设置");
    }
  }, [draftKey, alreadySubmitted, pending, data?.returned]);

  useEffect(() => {
    if (!draftKey || draftLoaded.current !== draftKey || alreadySubmitted || pending) return;
    const saver = createDraftSaver((snapshot) => {
      try {
        const result = saveVoteDraft(window.localStorage, draftKey, snapshot);
        setDraftSavedAt(result.status === "saved" ? result.savedAt : null);
        setDraftSaveError(result.status === "error");
        setSavedChoices(result.status === "error" ? null : snapshot);
      } catch {
        setDraftSavedAt(null);
        setDraftSaveError(true);
        setSavedChoices(null);
      }
    });
    draftSaver.current = saver;
    const flush = () => saver.flush();
    const onVisibility = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      saver.flush();
      draftSaver.current = null;
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [draftKey, alreadySubmitted, !!pending]);

  useEffect(() => {
    if (alreadySubmitted || pending) return;
    draftSaver.current?.schedule(choices);
  }, [choices, draftKey, alreadySubmitted, !!pending]);

  // Safe recovery: a restored draft may name people no longer in this round's pool; drop only those.
  useEffect(() => {
    const pool = data?.candidates;
    if (!pool || pending || alreadySubmitted) return;
    const ids = new Set(pool.map((c) => c.id));
    const stale = Object.keys(choices).filter((id) => !ids.has(id));
    if (stale.length === 0) return;
    setChoices((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => ids.has(id))));
    toast.info(`名单已更新，${stale.length} 项不在本轮名单中的选择已移除，其余选择保持不变`);
  }, [data?.candidates, choices, pending, alreadySubmitted]);


  if (isError && !data) return <><PageTitle title="投票信息暂时无法加载" /><p className="text-muted-foreground">网络波动，已保存的选择未清除。</p><Button variant="outline" onClick={() => void refetch()}>重试加载</Button></>;
  if (isLoading || !data) return <ListSkeleton rows={6} />;
  if (!data.vs) {
    return (
      <>
        <PageTitle title="投票" />
        <Panel>
          <p className="text-[12px] tracking-[0.1em] text-muted-foreground">投票不存在或未开放。</p>
        </Panel>
      </>
    );
  }

  const rule = data.rule;
  const showNotes = hasCandidateNotes(data.candidates);
  const hasGroupVotes = data.candidates.some((c) => (c.agree_votes ?? 0) > 0);
  const distinctGroups = new Set(data.candidates.map((c) => c.group_id ?? "none"));
  const showGroupHeaders = distinctGroups.size > 1;
  const groupLabel = (groupId: string | null) =>
    groupId ? (data.groupNames[groupId] ?? "未分组") : "未分组";
  const maxRecommend = rule?.max_recommend ?? 0;
  const overLimit = maxRecommend > 0 && recommendCount > maxRecommend;
  const abstainOn = abstainEnabled(school, rule);
  const underLimit = quotaStatus(recommendCount, maxRecommend, abstainOn) === "under";
  const remaining = maxRecommend > 0 ? maxRecommend - recommendCount : null;
  const missing = data.candidates.filter((c) => !choices[c.id]).length;
  const mustVoteAll = rule ? rule.require_all || !rule.allow_abstain : true;
  const showFloatingRule = Boolean(school?.enable_floating_vote_status) && data.candidates.length > 20;
  const overReason =
    maxRecommend > 0 && overLimit
      ? `${labels.recommend}人数超出名额：名额 ${maxRecommend} 人，已选 ${recommendCount} 人，超出 ${recommendCount - maxRecommend} 人，请改回 ${labels.recommend}后再提交`
      : null;
  const blockReason = !rule
    ? missing > 0
      ? `还有 ${missing} 人未表态，须对每位评审对象表态后方可提交`
      : null
    : overReason
      ? overReason
      : underLimit
        ? `${labels.recommend}人数不足，须${labels.recommend} ${maxRecommend} 人，还差 ${maxRecommend - recommendCount} 人`
        : mustVoteAll && missing > 0
          ? `还有 ${missing} 人未表态，须对每位评审对象表态后方可提交`
          : null;

  // 已提交：确认单
  if (data.ballot) {
    const ballot: BallotReceipt = data.ballot;
    // 学校关闭手写签名自动带入时，确认单签字处留空，供打印后手签。
    const signedAt = signatureOn ? ballot.signed_at : null;
    // 已签署时优先显示固定在选票上的签名；刚提交尚未读回时显示本人已绑定的同一张。
    const receiptSignature = signedAt ? (ballot.signature_data ?? boundSignature) : null;
    const map = new Map((confirmation.data ?? []).map((i) => [i.candidate_id, i.choice as Choice]));
    const resultClass = (choice: Choice | undefined) =>
      choice === "recommend"
        ? "border-vote-recommend/30 bg-vote-recommend-bg text-vote-recommend"
        : choice === "not_recommend"
          ? "border-vote-reject/30 bg-vote-reject-bg text-vote-reject"
          : choice === "abstain"
          ? "border-foreground/30 bg-muted text-foreground"
          : "border-border bg-muted text-muted-foreground";
    return (
      <>
        <div className="no-print">
          <PageTitle
            title="表决确认单"
            description={`已于 ${new Date(data.ballot.submitted_at).toLocaleString("zh-CN")} 提交，内容不可更改。`}
          />
        </div>
        <div role="status" aria-live="polite" className="no-print mb-6 border-y border-border py-4 text-vote-recommend">
          <span className="inline-flex items-center gap-2"><CheckCircle2 className="size-5" />已提交成功，服务器已确认，表决内容不可更改。</span>
          {!confirmation.data && <p className="mt-2 text-muted-foreground">{confirmation.isError ? "确认单明细暂时无法加载；选票已提交，无需再次投票。" : "正在加载确认单明细；选票已提交，无需再次投票。"}</p>}
          {confirmation.isError && <Button variant="outline" className="mt-3" disabled={confirmation.isFetching} onClick={() => void confirmation.refetch()}>重试加载确认单</Button>}
        </div>
        <div className="no-print mb-6 flex flex-wrap items-center gap-x-6 gap-y-3 border p-4 text-[12px] tracking-[0.1em]" data-testid="signature-status">
          {!signatureOn ? (
            <span className="text-muted-foreground">请联系会务组打印确认单后手写签字。</span>
          ) : signedAt ? (
            <span className="inline-flex items-center gap-2 text-vote-recommend"><PenLine className="size-4" />已于 {new Date(signedAt).toLocaleString("zh-CN")} 使用本人手写签名签署，不可撤销。</span>
          ) : boundSignature ? (
            <>
              <span className="min-w-0 flex-1 text-muted-foreground">本表决确认单尚未签署。管理员已为您绑定手写签名，可一键完成签署，无需再纸质手签。</span>
              <Button className="h-10 rounded-none text-[12px] tracking-[0.2em]" onClick={() => setSignOpen(true)}><PenLine className="mr-1.5 size-4" />一键签署确认</Button>
            </>
          ) : (
            <span className="text-muted-foreground">{ownSignature.isPending ? "正在读取您的签名绑定状态…" : "管理员尚未为您绑定手写签名，请打印确认单后手写签字。"}</span>
          )}
        </div>
        <AlertDialog open={signOpen} onOpenChange={(open) => { if (!signNow.isPending) setSignOpen(open); }}>
          <AlertDialogContent className="rounded-none">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-[14px] tracking-[0.16em]">确认签署</AlertDialogTitle>
              <AlertDialogDescription className="text-[12px] leading-loose tracking-[0.1em]">
                将使用下方您本人的手写签名签署「{data.vs.title}」表决确认单。签署后不可撤销。
              </AlertDialogDescription>
            </AlertDialogHeader>
            {boundSignature ? <div className="flex h-24 items-center justify-center border bg-white p-2"><img src={boundSignature} alt={`${data.judge?.full_name ?? "评委"}的手写签名`} className="max-h-full max-w-full object-contain" /></div> : null}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={signNow.isPending} className="rounded-none text-[12px] tracking-[0.2em]">暂不签署</AlertDialogCancel>
              <AlertDialogAction disabled={signNow.isPending || !boundSignature} className="rounded-none text-[12px] tracking-[0.2em]" onClick={(e) => { e.preventDefault(); signNow.mutate(ballot.id); }}>
                {signNow.isPending ? "正在签署…" : "确认签署"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {confirmation.data ? <>
        <div className="print-area border bg-card p-10">
          <div className="mb-8 text-center">
            <div className="text-[15px] tracking-[0.2em]">{school?.name ?? ""}</div>
            <div className="mt-3 text-[13px] tracking-[0.16em]">{data.vs.title} 表决确认单</div>
          </div>
          <div className="mb-6 flex justify-between text-[12px] tracking-[0.1em] text-muted-foreground">
            <span>评委：{data.judge?.full_name}</span>
            <span>提交时间：{new Date(data.ballot.submitted_at).toLocaleString("zh-CN")}</span>
          </div>
          <table className="w-full text-[12px]">
            <thead>
              <tr className="hairline-b text-left tracking-[0.14em] text-muted-foreground">
                <th className="py-3 font-normal">姓名</th>
                <th className="py-3 font-normal">推荐类别</th>
                {showNotes ? <th className="py-3 font-normal">备注</th> : null}
                <th className="py-3 font-normal">表决</th>
              </tr>
            </thead>
            <tbody>
              {data.candidates.map((c) => (
                <tr key={c.id} className="hairline-b">
                  <td className="py-3 tracking-[0.1em]">{c.full_name}</td>
                  <td className="py-3 text-muted-foreground">{c.category_name ?? "—"}</td>
                  {showNotes ? <td className="whitespace-pre-wrap break-words py-3 text-muted-foreground">{c.notes?.trim() || "—"}</td> : null}
                  <td className="py-3 tracking-[0.12em]">
                    <span
                      className={`inline-flex min-w-16 justify-center border px-3 py-1 ${resultClass(map.get(c.id))}`}
                    >
                      {map.get(c.id) ? choiceLabel(map.get(c.id) as Choice) : "未表态"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-16 flex items-end justify-end pr-4 text-[12px] tracking-[0.16em]">
            <span>评委签字：</span>
            <span className="ml-2 inline-flex h-12 w-48 items-end justify-center border-b border-foreground/60">
              {receiptSignature ? <img src={receiptSignature} alt={`${data.judge?.full_name ?? "评委"}的手写签名`} className="max-h-12 max-w-full bg-white object-contain" /> : null}
            </span>
            {signedAt ? <span className="ml-6">日期：{new Date(signedAt).toLocaleDateString("zh-CN")}</span> : null}
          </div>
        </div>
        <div className="no-print mt-8 flex gap-4">
          <Button onClick={() => window.print()} className="h-10 rounded-none text-[12px] tracking-[0.2em]">
            打印 / 存为 PDF
          </Button>
          <Link
            to="/vote"
            className="flex h-10 items-center border px-6 text-[12px] tracking-[0.2em] text-muted-foreground hover:text-foreground"
          >
            返回列表
          </Link>
        </div>
        </> : <Link to="/vote" className="text-sm underline underline-offset-4">返回列表</Link>}
      </>
    );
  }

  if (data.vs.status !== "open") {
    return (
      <>
        <PageTitle title={data.vs.title} />
        <Panel>
          <p className="text-[12px] tracking-[0.1em] text-muted-foreground">
            该场投票已结束，您未提交表决。
          </p>
        </Panel>
      </>
    );
  }

  function doSubmit() {
    if (saving || blockReason) return;
    try {
      delivery.enqueue({
          sessionId,
          revision: data?.returned?.revision ?? 0,
          choices: Object.entries(choices).map(([candidateId, choice]) => ({
            candidateId,
            choice,
          })),
          ...(boundSignature && signOnSubmit ? { sign: true } : {}),
      }, data?.vs?.title ?? "投票");
      toast.info("选票已保存在本机，等待服务器确认，请勿清理浏览器数据");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "提交失败");
    } finally {
      setConfirmOpen(false);
    }
  }

  function pick(candidateId: string, value: Choice) {
    if (saving) return;
    setLocatedId(candidateId);
    if (choices[candidateId] === value) {
      // 再次点击已选项：撤销为未表态
      setChoices((p) => {
        const next = { ...p };
        delete next[candidateId];
        return next;
      });
      return;
    }
    if (value === "recommend" && maxRecommend > 0 && recommendCount >= maxRecommend) {
      setOverPick({ candidateId, nextCount: recommendCount + 1 });
      return;
    }
    setChoices((p) => ({ ...p, [candidateId]: value }));
  }

  function applyFilter(next: VoteFilter) {
    if (!data) return;
    setLocatedId(null);
    setFilter(next);
    setFilterIds(
      next === "all"
        ? null
        : new Set(data.candidates.filter((c) => matchesFilter(choices[c.id], next)).map((c) => c.id)),
    );
  }

  function locateNextPending() {
    if (!data) return;
    const id = nextPendingId(
      data.candidates.map((c) => c.id),
      choices,
      locatedId,
    );
    if (!id) {
      toast.success("已全部表态");
      return;
    }
    // 当前筛选看不到该人员时切回「未表态」视图
    if (filterIds && !filterIds.has(id)) applyFilter("pending");
    setLocatedId(id);
    setFlashId(id);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlashId(null), 1800);

  }

  const visibleCandidates = filterIds
    ? data.candidates.filter((c) => filterIds.has(c.id))
    : data.candidates;
  const countRecommend = recommendCount;
  const countReject = data.candidates.filter((c) => choices[c.id] === "not_recommend").length;
  const filterTabs: { key: VoteFilter; label: string; count: number; activeClass: string }[] = [
    { key: "all", label: "全部", count: data.candidates.length, activeClass: "bg-foreground text-background" },
    { key: "pending", label: "未表态", count: missing, activeClass: "bg-primary text-primary-foreground" },
    {
      key: "recommend",
      label: `已${labels.recommend}`,
      count: countRecommend,
      activeClass: "bg-vote-recommend-bg text-vote-recommend",
    },
    {
      key: "not_recommend",
      label: labels.not_recommend,
      count: countReject,
      activeClass: "bg-vote-reject-bg text-vote-reject",
    },
    ...(abstainOn ? [{
      key: "abstain" as const,
      label: labels.abstain,
      count: data.candidates.filter((c) => choices[c.id] === "abstain").length,
      activeClass: "bg-muted text-foreground",
    }] : []),
  ];

  return (
    <>
      <PageTitle
        title={data.vs.title}
        description={
          ((data.vs.round_number ?? 1) > 1 ? `第 ${data.vs.round_number} 轮 · ` : "") +
          (rule
            ? `本场参评 ${data.candidates.length} 人，${labels.recommend}名额 ${maxRecommend} 人，实时显示剩余名额，超出名额无法提交。${abstainOn ? `可选「${labels.abstain}」，${labels.recommend}人数不超过名额即可提交。` : ""}${mustVoteAll ? "须对每位评审对象表态。" : ""}`
            : `本场参评 ${data.candidates.length} 人，请对每位评审对象逐一表态后方可提交。`)
        }
      />

        {data.returned && <div role="status" className="mb-4 border border-border bg-muted p-4 text-sm">本场选票已被退回：{data.returned.reason}。已保留上次表决选项，请修改后重新核对提交；原签名不自动沿用，需重新授权。</div>}

      <div role="status" aria-live="polite" className="mb-4 flex flex-wrap items-center gap-3 text-[12px] tracking-[0.1em] text-muted-foreground">
        <span className={`inline-flex items-center gap-1.5 border px-2 py-0.5 ${delivery.online ? "border-border" : "border-destructive text-destructive"}`}>
          <span aria-hidden className={`inline-block h-2 w-2 rounded-full ${delivery.online ? (reconnectedAt ? "bg-primary" : "bg-vote-recommend") : "bg-destructive"}`} />
          {delivery.online ? (reconnectedAt ? "已恢复连接，选择完好" : "网络连接正常") : draftSaveError || draftSaving ? "网络已断开 · 当前选择保留在页面" : "网络已断开 · 选择仍保存在本机"}
        </span>
        <span>
          {draftSaveError
            ? "本机保存失败；请勿刷新、关闭页面或清理数据，当前选择仍保留"
            : draftSaving
            ? "正在保存最新选择，请稍候…"
            : draftSavedAt
            ? `未提交的选择已自动保存（${new Date(draftSavedAt).toLocaleTimeString("zh-CN")}），离开页面后可继续填写`
            : "未提交的选择会自动保存在本机，离开页面后可继续填写"}
        </span>
        {draftSaveError && <Button variant="outline" size="sm" disabled={saving} onClick={() => {
          draftSaver.current?.schedule(choices);
          draftSaver.current?.flush();
        }}>重试保存</Button>}
        {draftRestoredAt ? (
          <>
            <span className="text-foreground">
              已恢复 {new Date(draftRestoredAt).toLocaleString("zh-CN")} 的未提交选择
            </span>
            <Button
              variant="link"
              disabled={saving}
              className="h-auto p-0 underline underline-offset-4"
              onClick={() => {
                setChoices({});
                setDraftRestoredAt(null);
              }}
            >
              清空重填
            </Button>
          </>
        ) : null}
      </div>

      {/* 表态状态切换 + 未表态人员快速定位：常驻顶部，滚动时不消失 */}
      <div className="vote-toolbar sticky top-0 z-20 mb-3 border-y bg-background/95 py-3 backdrop-blur">
        <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
          <div className="min-w-0 text-[14px]" role="status" aria-live="polite" aria-atomic="true">
            <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
              <span>表态完成 {data.candidates.length - missing}/{data.candidates.length}</span>
              <span className={overLimit ? "text-destructive" : "text-vote-recommend"}>已{labels.recommend} {recommendCount}{maxRecommend > 0 ? `/${maxRecommend}` : ""}</span>
              {remaining !== null ? <span className={remaining < 0 ? "text-destructive" : "text-muted-foreground"}>{remaining < 0 ? `超额 ${-remaining} 人` : `剩余 ${remaining} 人`}</span> : null}
            </div>
            <div className={`mt-1 min-h-10 ${blockReason ? "text-muted-foreground" : "text-vote-recommend"}`}>
              {blockReason ?? <span className="inline-flex items-center gap-1"><CheckCircle2 className="h-4 w-4 shrink-0" />符合规则，可以提交</span>}
            </div>
          </div>
          <div role="group" aria-label="名单字号" className="grid grid-cols-3 shrink-0 border">
            <Button variant="ghost" size="icon" title="标准字号（12）" aria-label="标准字号" aria-pressed={readingSize === "standard"} onClick={() => changeReadingSize("standard")} className={`h-11 w-11 rounded-none ${readingSize === "standard" ? "bg-muted" : ""}`}><Minus /></Button>
            <Button variant="ghost" size="icon" title="舒适字号（14）" aria-label="舒适字号" aria-pressed={readingSize === "comfortable"} onClick={() => changeReadingSize("comfortable")} className={`h-11 w-11 rounded-none border-x ${readingSize === "comfortable" ? "bg-muted" : ""}`}><Type /></Button>
            <Button variant="ghost" size="icon" title="放大字号（16）" aria-label="放大字号" aria-pressed={readingSize === "large"} onClick={() => changeReadingSize("large")} className={`h-11 w-11 rounded-none ${readingSize === "large" ? "bg-muted" : ""}`}><Plus /></Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="按表态状态筛选" className="grid w-full grid-cols-4 border sm:w-auto">
          {filterTabs.map((t) => (
            <Button
              variant="ghost"
              key={t.key}
              type="button"
              role="tab"
              aria-selected={filter === t.key}
              onClick={() => applyFilter(t.key)}
              className={`min-h-11 h-auto min-w-0 whitespace-normal rounded-none px-2 py-2 text-[12px] transition-colors [&+&]:border-l ${
                filter === t.key
                  ? t.activeClass
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              }`}
            >
              {t.label}
              <span className="ml-1.5 tabular-nums">{t.count}</span>
            </Button>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={locateNextPending}
          disabled={missing === 0}
          className="min-h-11 h-auto whitespace-normal rounded-none text-[12px]"
        >
          <Crosshair className="mr-1.5 h-4 w-4" />
          {missing === 0 ? "已全部表态" : `定位下一个未表态（${missing}）`}
        </Button>
        {maxRecommend > 0 && recommendCount === maxRecommend && !saving ? (
          <Button
            variant="outline"
            disabled={missing === 0}
            aria-hidden={missing === 0}
            tabIndex={missing === 0 ? -1 : undefined}
            onClick={() => setFillOpen(true)}
            className={`min-h-11 h-auto whitespace-normal rounded-none ${missing === 0 ? "invisible" : "text-vote-reject"}`}
          >
            <CheckCircle2 className="mr-1.5 h-4 w-4" />
            剩余 {missing} 人全部设为{labels.not_recommend}
          </Button>
        ) : null}
        {filterIds && filter !== "all" ? (
          <button
            type="button"
            onClick={() => applyFilter(filter)}
            className="text-[11px] tracking-[0.1em] text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            刷新筛选结果
          </button>
        ) : null}
        </div>
      </div>

      <div className="vote-reading" data-reading-size={readingSize}
        onMouseMove={(event) => {
          if (!showFloatingRule || !window.matchMedia("(hover: hover) and (min-width: 1024px)").matches) return;
          const panelWidth = 310;
          const panelHeight = 126;
          const gap = 18;
          const x = Math.min(event.clientX + gap, window.innerWidth - panelWidth - gap);
          const y = Math.min(event.clientY + gap, window.innerHeight - panelHeight - gap);
          setRuleFloat({ x: Math.max(gap, x), y: Math.max(gap, y) });
        }}
        onMouseLeave={() => setRuleFloat(null)}
      >
        <VoteCandidateList
          candidates={visibleCandidates} choices={choices} groupNames={data.groupNames ?? {}}
          totalCount={data.candidates.length}
          showGroups={showGroupHeaders} showVotes={hasGroupVotes} showNotes={showNotes}
          activeId={locatedId} flashId={flashId} labels={labels}
          abstain={abstainOn}
          keyboardEnabled={!confirmOpen && !ruleOpen && !fillOpen && !overPick && !saving}
          onActivate={setLocatedId} onPick={pick} onPending={locateNextPending}
          emptyText={filter === "pending" ? "已全部表态" : "当前筛选下没有人员"}
          onShowAll={() => applyFilter("all")}
        />
      </div>

      {showFloatingRule && ruleFloat ? (
        <aside
          className="pointer-events-none fixed z-40 hidden w-[310px] border border-primary/40 bg-card p-4 text-[12px] leading-loose shadow-sm lg:block"
          style={{ left: ruleFloat.x, top: ruleFloat.y }}
          aria-live="polite"
        >
          <div className="mb-1 tracking-[0.12em] text-muted-foreground">投票规则提醒</div>
          <div className="tracking-[0.08em]">
            本轮{labels.recommend}名额 <span className="text-primary">{maxRecommend}</span> 人
            <br />
            当前已{labels.recommend} <span className="text-primary">{recommendCount}</span> 人
            <br />
            <span className={remaining !== null && remaining < 0 ? "text-destructive" : ""}>
              剩余{labels.recommend}名额 {Math.max(remaining ?? 0, 0)} 人
            </span>
            <br />
            尚有 {missing} 人未表态
          </div>
        </aside>
      ) : null}

      <div className="mt-8 flex flex-col gap-4 max-lg:min-h-[66px] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-[12px] tracking-[0.14em]">
          <span className={overLimit ? "text-destructive" : "text-muted-foreground"}>
            已{labels.recommend} {recommendCount}
            {maxRecommend > 0 ? ` / ${maxRecommend}` : ""} 人
          </span>
          {remaining !== null ? (
            <span className={remaining < 0 ? "ml-6 text-destructive" : "ml-6"}>
              {remaining < 0
                ? `超出名额 ${-remaining} 人，无法提交`
                : `剩余${labels.recommend}名额 ${remaining} 人`}
            </span>
          ) : null}
          {missing > 0 ? (
            <span className="ml-6 text-muted-foreground">未表态 {missing} 人</span>
          ) : null}
          {blockReason ? (
            <span className="ml-6 text-destructive">{blockReason}</span>
          ) : null}
        </div>
        <Button
          disabled={saving || data.candidates.length === 0}
          onClick={() => {
            if (blockReason) {
              setRuleOpen(true);
              return;
            }
            setConfirmOpen(true);
          }}
          className={`min-h-11 h-auto whitespace-normal rounded-none px-10 py-3 text-[14px] ${!blockReason ? "ring-2 ring-vote-recommend/40 ring-offset-2 ring-offset-background" : ""}`}
        >
          {saving ? "已确认，等待服务器确认" : "提交表决"}
        </Button>
      </div>

      <AlertDialog open={fillOpen} onOpenChange={setFillOpen}>
        <AlertDialogContent className="rounded-none">
          <AlertDialogHeader>
            <AlertDialogTitle>确认剩余人员表态</AlertDialogTitle>
            <AlertDialogDescription>
              已{labels.recommend} {recommendCount}/{maxRecommend} 人。将本轮尚未表态的 {missing} 人全部设为“{labels.not_recommend}”，已表态人员保持不变；提交前仍可逐人修改。本次操作不会提交选票。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction disabled={saving || recommendCount !== maxRecommend || maxRecommend <= 0} onClick={() => {
              setChoices(previous => fillRemainingRejected(data.candidates.map(c => c.id), previous, maxRecommend));
              setFillOpen(false);
            }}>确认补齐表态</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 名额已满仍选择推荐：明确提醒规则数与剩余名额，由评委决定是否继续 */}
      <AlertDialog
        open={!!overPick}
        onOpenChange={(o) => {
          if (!o) setOverPick(null);
        }}
      >
        <AlertDialogContent className="rounded-none">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[14px] tracking-[0.16em]">
              {labels.recommend}名额提醒
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[12px] leading-loose tracking-[0.1em]">
              本轮规则：{abstainOn ? "最多" : "须"}{labels.recommend} {maxRecommend} 人，剩余名额{" "}
              {Math.max(maxRecommend - recommendCount, 0)} 人。
              <br />
              若继续将超出名额{" "}
              {overPick ? overPick.nextCount - maxRecommend : 0} 人，超出后无法提交。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="rounded-none text-[12px] tracking-[0.2em]"
              onClick={() => setOverPick(null)}
            >
              取消本次选择
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={saving}
              onClick={(e) => {
                e.preventDefault();
                if (overPick) {
                  const { candidateId } = overPick;
                  setChoices((p) => ({ ...p, [candidateId]: "recommend" }));
                }
                setOverPick(null);
              }}
              className="rounded-none text-[12px] tracking-[0.2em]"
            >
              继续投票（保留选择，稍后调整）
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 提交时人数与规则不符：说明规则数与剩余名额，决定是否继续投票 */}
      <AlertDialog open={ruleOpen} onOpenChange={setRuleOpen}>
        <AlertDialogContent className="rounded-none">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[14px] tracking-[0.16em]">
              表决尚未符合规则
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[12px] leading-loose tracking-[0.1em]">
              {rule
                ? `本轮规则：${abstainOn ? "最多" : "须"}${labels.recommend} ${maxRecommend} 人，当前已${labels.recommend} ${recommendCount} 人，剩余名额 ${Math.max(maxRecommend - recommendCount, 0)} 人${
                    overLimit
                      ? `，已超出 ${recommendCount - maxRecommend} 人`
                      : underLimit
                        ? `，还差 ${maxRecommend - recommendCount} 人`
                        : ""
                  }。`
                : `尚有 ${missing} 人未表态，须对每位评审对象表态后方可提交。`}
              {blockReason ? (
                <>
                  <br />
                  {blockReason}
                </>
              ) : null}
              {missing > 0 && rule ? <><br />尚有 {missing} 人未表态。</> : null}
              <br />
              是否继续投票（返回调整选择）？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            {missing > 0 ? <AlertDialogAction onClick={() => {
              setRuleOpen(false);
              locateNextPending();
            }} className="rounded-none"><Crosshair className="mr-1.5 h-4 w-4" />定位未表态人员</AlertDialogAction> : null}
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                setRuleOpen(false);
              }}
              className="rounded-none text-[12px] tracking-[0.2em]"
            >
              继续投票
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className="max-w-2xl rounded-none md:max-w-3xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[14px] tracking-[0.16em]">确认提交</AlertDialogTitle>
            <AlertDialogDescription className="text-[12px] leading-loose tracking-[0.1em]">
              本次共{labels.recommend} {recommendCount} 人
              {missing > 0 ? `，未表态 ${missing} 人` : ""}。提交后不可修改，是否确认？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-80 overflow-auto">
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-[12px] leading-loose sm:grid-cols-3 md:grid-cols-4">
              {data.candidates
                .filter((c) => choices[c.id] === "recommend")
                .map((c, i) => (
                  <div key={c.id} className="flex items-baseline gap-2 tracking-[0.1em]">
                    <span className="text-muted-foreground">{i + 1}.</span>
                    <span>{c.full_name}</span>
                  </div>
                ))}
            </div>
          </div>
          {boundSignature ? (
            <label className="flex cursor-pointer items-center gap-4 border p-4 text-[12px] leading-relaxed tracking-[0.1em]">
              <Checkbox checked={signOnSubmit} onCheckedChange={(v) => setSignOnSubmit(v === true)} aria-label="授权使用本人手写签名签署本表决单" />
              <span className="min-w-0 flex-1">
                授权使用本人手写签名签署本表决单
                <span className="mt-1 block text-muted-foreground">提交时一并完成签署，无需再纸质手签；取消勾选则只提交，之后仍可在确认单上签署。</span>
              </span>
              <span className="flex h-14 w-36 shrink-0 items-center justify-center border bg-white p-1"><img src={boundSignature} alt="本人手写签名" className="max-h-full max-w-full object-contain" /></span>
            </label>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-none text-[12px] tracking-[0.2em]">
              返回修改
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void doSubmit();
              }}
              className="rounded-none text-[12px] tracking-[0.2em]"
            >
              {boundSignature && signOnSubmit ? "确认提交并签署" : "确认提交"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
