import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Maximize, Minimize, RefreshCw, ArrowLeft, LockKeyhole } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useSession, useSchool } from "@/lib/session";
import { meetingProgress } from "@/lib/meetingProgress";
import { judgeStatus, judgeStatusHint, judgeStatusLabel, type JudgeStatus } from "@/lib/judgePresence";
import { createBatchedTask } from "@/lib/batchedTask";
import { SchoolAppearance } from "@/components/SchoolAppearance";
import { Button } from "@/components/ui/button";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";

export const Route = createFileRoute("/_authenticated/admin/monitor")({
  validateSearch: (search: Record<string, unknown>) => ({ session: typeof search["session"] === "string" ? search["session"] : "" }),
  head: () => ({ meta: [
    { title: "会场投票进度 — 职称评审推荐投票平台" },
    { name: "description", content: "查看会场评委提交进度与未提交名单，不公开候选人得票。" },
    { property: "og:title", content: "会场投票进度 — 职称评审推荐投票平台" },
    { property: "og:description", content: "只展示评委提交状态的会场监控大屏。" },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: MeetingMonitor,
});

function MeetingMonitor() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data: account, isPending: accountPending } = useSession();
  const { data: school } = useSchool(account?.schoolId);
  const allowed = !!account && (account.isSuper || account.isAdmin && account.permissions.includes("results"));
  const schoolId = account?.schoolId;
  const queryClient = useQueryClient();
  const surface = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [pendingOnly, setPendingOnly] = useState(false);
  const sessions = useQuery({ queryKey: ["meeting-sessions", schoolId], enabled: allowed && !!schoolId,
    refetchInterval: () => document.visibilityState === "visible" ? 10000 : false,
    queryFn: async () => {
      const { data, error } = await supabase.from("vote_sessions").select("id,title,status,voter_scope,group_id").eq("school_id", schoolId ?? "").is("archived_at", null).order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const current = sessions.data?.find(s => s.id === search.session);
  const judges = useQuery({ queryKey: ["meeting-judges", schoolId], enabled: allowed && !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase.from("judges").select("id,full_name,group_id,is_committee_member").eq("school_id", schoolId ?? "").order("full_name");
      if (error) throw error;
      return data ?? [];
    },
  });
  const submitted = useQuery({ queryKey: ["meeting-submitted", schoolId, search.session], enabled: allowed && !!current,
    refetchInterval: () => document.visibilityState === "visible" ? 10000 : false,
    queryFn: async () => {
      const { data, error } = await supabase.from("ballots").select("judge_id").eq("session_id", search.session);
      if (error) throw error;
      return (data ?? []).map(b => b.judge_id);
    },
  });
  const presence = useQuery({ queryKey: ["meeting-presence", schoolId, search.session], enabled: allowed && !!current,
    refetchInterval: () => document.visibilityState === "visible" ? 10000 : false,
    queryFn: async () => {
      const { data, error } = await supabase.from("judge_presence").select("judge_id,stage,last_seen_at").eq("session_id", search.session);
      if (error) throw error;
      return new Map((data ?? []).map(p => [p.judge_id, p]));
    },
  });
  useEffect(() => {
    if (!allowed || !current) return;
    const refresh = createBatchedTask(() => { void queryClient.invalidateQueries({ queryKey: ["meeting-submitted", schoolId, current.id] }); }, 2000);
    const channel = supabase.channel(`meeting-${current.id}-${Math.random().toString(36).slice(2)}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "ballots", filter: `session_id=eq.${current.id}` }, () => refresh.schedule()).subscribe(status => { if (status === "SUBSCRIBED") refresh.schedule(); });
    return () => { refresh.cancel(); void supabase.removeChannel(channel); };
  }, [allowed, current?.id, schoolId, queryClient]);
  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === surface.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  async function toggleFullscreen() {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await surface.current?.requestFullscreen(); }
    catch { /* The full-page view remains usable if fullscreen is denied. */ }
  }
  const progress = current ? meetingProgress(judges.data ?? [], current, submitted.data ?? []) : null;
  const error = sessions.error || judges.error || submitted.error || presence.error;
  const now = presence.dataUpdatedAt || Date.now();
  const statusOf = (id: string, done: boolean): JudgeStatus => judgeStatus(done, presence.data?.get(id), now);
  const counts = progress ? progress.seats.reduce((acc, j) => { acc[statusOf(j.id, j.submitted)] += 1; return acc; }, { offline: 0, browsing: 0, filled: 0, submitted: 0 } as Record<JudgeStatus, number>) : null;
  const [statusFilter, setStatusFilter] = useState<JudgeStatus | null>(null);
  const tone: Record<JudgeStatus, string> = {
    offline: "border-dashed border-border bg-background text-muted-foreground",
    browsing: "border-border bg-card text-foreground",
    filled: "border-vote-pending/40 bg-vote-pending-bg text-vote-pending",
    submitted: "border-vote-recommend/30 bg-vote-recommend-bg text-vote-recommend",
  };
  const loading = judges.isPending || submitted.isPending;
  return <SchoolAppearance settings={school}>
    <div ref={surface} className="min-h-dvh overflow-auto bg-background text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b px-6 py-5">
        <div><div className="text-sm text-muted-foreground">{school?.name ?? "职称评审推荐投票平台"}</div><h1 className="mt-1 text-2xl">会场投票进度</h1></div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" asChild><Link to="/admin/results"><ArrowLeft /> 返回管理</Link></Button>
          <Button variant="outline" title={fullscreen ? "退出全屏" : "全屏投屏"} aria-label={fullscreen ? "退出全屏" : "全屏投屏"} onClick={() => void toggleFullscreen()}>{fullscreen ? <Minimize /> : <Maximize />}</Button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-8 sm:px-10">
        {!allowed ? <p role="alert">{accountPending ? "正在确认身份…" : "您没有查看本校投票进度的权限。"}</p> : <>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Select value={search.session} onValueChange={value => { setPendingOnly(false); void navigate({ search: { session: value } }); }}>
              <SelectTrigger className="w-full sm:w-96"><SelectValue placeholder={sessions.isPending ? "正在读取场次…" : "选择投票场次"} /></SelectTrigger>
              <SelectContent>{sessions.data?.map(s => <SelectItem key={s.id} value={s.id}>{s.title}</SelectItem>)}</SelectContent>
            </Select>
            <span className="flex items-center gap-2 text-sm text-muted-foreground"><LockKeyhole className="size-4" /> 得票不公开</span>
          </div>
          {error && <div role="alert" className="mt-5 flex flex-wrap items-center gap-3 text-destructive">进度更新失败，保留上次数据。<Button variant="outline" onClick={() => { void sessions.refetch(); void judges.refetch(); if (current) void submitted.refetch(); }}><RefreshCw /> 重试更新</Button></div>}
          {!current ? <p className="py-16 text-center text-muted-foreground">{sessions.isPending ? "正在读取场次…" : "请选择本次评审场次"}</p> : <>
            <div className="border-b py-10"><h2 className="break-words text-3xl">{current.title}</h2><p className="mt-3 text-muted-foreground">{current.status === "open" ? "投票进行中" : current.status === "closed" ? "投票已结束" : "投票尚未开始"}</p></div>
            {loading ? <p role="status" className="py-16">正在读取提交进度…</p> : progress && <>
              <section className="grid items-center gap-8 border-b py-10 sm:grid-cols-[240px_1fr]">
                <div className="relative mx-auto size-56" role="progressbar" aria-label="评委提交进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}>
                  <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden="true"><circle cx="60" cy="60" r="52" pathLength="100" fill="none" stroke="currentColor" strokeWidth="5" className="text-border" /><circle cx="60" cy="60" r="52" pathLength="100" fill="none" stroke="currentColor" strokeWidth="5" strokeDasharray={`${progress.percent} 100`} className="text-vote-recommend" /></svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center"><strong className="text-5xl font-normal tabular-nums">{progress.percent}%</strong><span className="mt-2 text-muted-foreground">已提交</span></div>
                </div>
                <dl className="grid grid-cols-3 gap-4 text-center"><div><dt className="text-muted-foreground">应投评委</dt><dd className="mt-3 text-4xl tabular-nums">{progress.total}</dd></div><div><dt className="text-vote-recommend">已提交</dt><dd className="mt-3 text-4xl tabular-nums">{progress.done}</dd></div><div><dt className="text-muted-foreground">未提交</dt><dd className="mt-3 text-4xl tabular-nums">{progress.pending}</dd></div></dl>
              </section>
              <section className="py-8"><div className="mb-6 flex flex-wrap items-center justify-between gap-3"><h3 className="text-lg">评委提交状态</h3><div className="flex items-center gap-3"><Button variant={pendingOnly ? "default" : "outline"} aria-pressed={pendingOnly} onClick={() => { setStatusFilter(null); setPendingOnly(v => !v); }}>仅看未提交</Button><Button variant="ghost" size="icon" title="刷新进度" aria-label="刷新进度" disabled={submitted.isFetching} onClick={() => { void submitted.refetch(); void presence.refetch(); }}><RefreshCw /></Button></div></div>
                {counts && <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label="按状态筛选">{(["offline","browsing","filled","submitted"] as JudgeStatus[]).map(k => <Button key={k} variant={statusFilter === k ? "default" : "outline"} size="sm" aria-pressed={statusFilter === k} onClick={() => { setPendingOnly(false); setStatusFilter(v => v === k ? null : k); }}>{judgeStatusLabel[k]} <span className="tabular-nums">{counts[k]}</span></Button>)}</div>}
                <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">{progress.seats.map(j => ({ ...j, status: statusOf(j.id, j.submitted) })).filter(j => (!pendingOnly || !j.submitted) && (!statusFilter || j.status === statusFilter)).map(j => <div key={j.id} data-testid="judge-status-card" className={`flex min-h-24 flex-col justify-between gap-2 rounded-sm border p-4 ${tone[j.status]}`}><span className="break-words text-lg">{j.name}</span><span className="flex items-center justify-between gap-2 text-sm"><span className="flex items-center gap-1">{j.status === "submitted" && <Check className="size-4" />}{judgeStatusLabel[j.status]}</span><span className="text-xs opacity-75">{judgeStatusHint[j.status]}</span></span></div>)}</div>
                {progress.total === 0 ? <p className="py-6 text-muted-foreground">本场暂无符合范围的评委。</p> : pendingOnly && progress.pending === 0 ? <p className="py-6 text-vote-recommend">全体评委已提交。</p> : null}
                <p className="mt-6 text-sm text-muted-foreground">{error ? "等待恢复更新" : submitted.isFetching ? "正在更新…" : `最近更新：${new Date(submitted.dataUpdatedAt).toLocaleTimeString("zh-CN")}`}</p>
              </section>
            </>}
          </>}
        </>}
      </main>
    </div>
  </SchoolAppearance>;
}