import { categoriesQueryOptions, groupsQueryOptions, METADATA_CACHE } from "@/lib/metadata";
import { createBatchedTask } from "@/lib/batchedTask";
import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Archive, Download, Eye, Printer, Settings2, Monitor } from "lucide-react";
import { useConfirm } from "@/components/ConfirmDialog";
import { PasswordConfirmDialog } from "@/components/PasswordConfirmDialog";
import { useServerFn } from "@tanstack/react-start";
import { deleteVoteArchive, returnJudgeBallots } from "@/lib/admin.functions";
import { MeetingArchiveExport } from "@/components/MeetingArchiveExport";
import {
  buildRoundArchive,
  normalizeArchiveSnapshot,
  type ArchiveSnapshot,
  type MeetingArchiveInput,
} from "@/lib/meetingArchive";
import { archiveInputFromSnapshot } from "@/lib/meetingArchiveDocuments";
import { downloadBlob } from "@/lib/download";
import { wordDocumentBlob } from "@/lib/wordDocument";
import { fetchBallotSignatures, signatureEnabled } from "@/lib/judgeSignature";
import { isSignatureImage, signatureImgHtml } from "@/lib/signatureSlots";
import {
  DOCUMENT_SECURITY_CSS,
  documentWatermarkHtml,
  sealPlaceholderHtml,
} from "@/lib/documentSecurity";

type ArchiveRow = {
  id: string;
  title: string;
  snapshot: unknown;
  created_at: string;
  school_id: string | null;
  session_id: string | null;
  category_id: string | null;
  group_id: string | null;
};
import { toast } from "sonner";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { fetchRecommendedCandidateIds } from "@/lib/committee";
import { effectiveRoundRule, fetchAllBallotItems, hasFixedPool, roundChain } from "@/lib/rounds";
import { applySessionCounts, sessionSummarySchema } from "@/lib/sessionSummary";
import { pickVotingRule } from "@/lib/voteRules";
import { RoundPanel } from "@/components/RoundPanel";
import { PageTitle, Panel } from "@/components/Shell";
import { useSession, useSchool } from "@/lib/session";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  DEFAULT_RESULT_SHEET_CONFIG,
  normalizeResultSheetConfig,
  ResultSheet,
  resultSheetHtml,
  type ResultSheetConfig,
  type ResultSheetRow,
} from "@/components/ResultSheet";
import { ResultSheetConfigEditor } from "@/components/ResultSheetConfigEditor";
import { ListSkeleton } from "@/components/DataState";
import { escapeHtml, openPrintWindow, printDocumentHtml } from "@/lib/print";
import { voteLabels } from "@/lib/voteLabels";
import {
  JudgeBallotSheet,
  JudgeBallotSheetPreview,
  formatDate,
  judgeBallotSheetHtml,
  type JudgeSheetData,
  type JudgeSheetRow,
} from "@/components/JudgeBallotSheet";
import { JudgeSheetPrintEditor } from "@/components/JudgeSheetPrintEditor";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const Route = createFileRoute("/_authenticated/admin/results")({
  head: () => ({
    meta: [
      { title: "投票结果与确认单配置" },
      { name: "description", content: "查看职称评审投票结果并配置全校统一确认单。" },
      { property: "og:title", content: "投票结果与确认单配置" },
      { property: "og:description", content: "查看职称评审投票结果并配置全校统一确认单。" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResultsPage,
});

function ResultsPage() {
  const { data: session } = useSession();
  const { data: school } = useSchool(session?.schoolId);
  const schoolId = session?.schoolId ?? null;
  const queryClient = useQueryClient();
  const [sessionId, setSessionId] = useState<string>("");
  const [showConfig, setShowConfig] = useState(false);
  const [showPrintLayout, setShowPrintLayout] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [previewJudgeId, setPreviewJudgeId] = useState("");
  const [archiving, setArchiving] = useState(false);
  const [showSheets, setShowSheets] = useState(false);
  useEffect(() => { setShowSheets(false); setShowPrintLayout(false); }, [sessionId]);
  const { confirm, dialog: confirmDialog } = useConfirm();
  const deleteArchiveFn = useServerFn(deleteVoteArchive);
  const returnFn = useServerFn(returnJudgeBallots);
  const [selectedBallots, setSelectedBallots] = useState<string[]>([]);
  const [returnTarget, setReturnTarget] = useState<{ id: string; name: string }[]>([]);
  const [returnReason, setReturnReason] = useState("");
  useEffect(() => { setSelectedBallots([]); setReturnTarget([]); setReturnReason(""); }, [sessionId]);
  const returnMutation = useMutation({
    mutationFn: returnFn,
    onSuccess: async (returned) => {
      toast.success(`已退回 ${returned.count} 位评委选票，等待修正后重新提交`);
      setReturnTarget([]); setSelectedBallots([]); setReturnReason(""); setPreviewJudgeId("");
      await Promise.all(["result-submitted", "result", "result-details", "result-signatures", "ballot-returns", "admin-stats"].map(key => queryClient.invalidateQueries({ queryKey: [key] })));
    },
  });
  const [archiveDelete, setArchiveDelete] = useState<{ id: string; title: string } | null>(null);
  const { data: archives } = useQuery({
    queryKey: ["vote-archives", schoolId ?? "all"],
    enabled: !!schoolId || !!session?.isSuper,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("vote_archives")
        .select("id, title, snapshot, created_at, school_id, session_id, category_id, group_id")
        .order("created_at", { ascending: false })
        .returns<ArchiveRow[]>();
      if (error) throw error;
      const rows = data ?? [];
      return schoolId ? rows.filter((a) => a.school_id === schoolId) : rows;
    },
  });

  // 归档筛选所需名称：高校、评审类别、学科组
  const categoryMetadata = useQuery({ ...categoriesQueryOptions(schoolId), enabled: !!schoolId || !!session?.isSuper });
  const groupMetadata = useQuery({ ...groupsQueryOptions(schoolId), enabled: !!schoolId || !!session?.isSuper });
  const schoolNamesMetadata = useQuery({
    ...METADATA_CACHE,
    queryKey: ["school-names", schoolId ?? "all"],
    enabled: !!schoolId || !!session?.isSuper,
    queryFn: async () => {
      const { data, error } = await supabase.from("schools").select("id, name");
      if (error) throw error;
      return data ?? [];
    },
  });
  const scopeNames = {
    categoryNames: new Map((categoryMetadata.data ?? []).map((c) => [c.id, c.name])),
    groupNames: new Map((groupMetadata.data ?? []).map((g) => [g.id, g.name])),
    schoolNames: new Map((schoolNamesMetadata.data ?? []).map((s) => [s.id, s.name])),
  };

  const [filterSchool, setFilterSchool] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterGroup, setFilterGroup] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const archiveRows = useMemo(() => {
    return (archives ?? []).map((a) => {
      const snap = a.snapshot as ArchiveSnapshot | null;
      return {
        ...a,
        snap,
        schoolName:
          (a.school_id ? scopeNames?.schoolNames.get(a.school_id) : null) ??
          snap?.schoolName ??
          "—",
        categoryName:
          (a.category_id ? scopeNames?.categoryNames.get(a.category_id) : null) ??
          snap?.categoryName ??
          null,
        groupName:
          (a.group_id ? scopeNames?.groupNames.get(a.group_id) : null) ?? snap?.groupName ?? null,
      };
    });
  }, [archives, scopeNames]);

  const filterOptions = useMemo(() => {
    const schools = new Map<string, string>();
    const cats = new Map<string, string>();
    const grps = new Map<string, string>();
    for (const a of archiveRows) {
      if (a.school_id) schools.set(a.school_id, a.schoolName);
      if (a.category_id) cats.set(a.category_id, a.categoryName ?? "未知类别");
      if (a.group_id) grps.set(a.group_id, a.groupName ?? "未知学科组");
    }
    const sortByName = (m: Map<string, string>) =>
      [...m.entries()].sort((x, y) => x[1].localeCompare(y[1], "zh-Hans-CN"));
    return { schools: sortByName(schools), categories: sortByName(cats), groups: sortByName(grps) };
  }, [archiveRows]);

  const filteredArchives = useMemo(
    () =>
      archiveRows.filter((a) => {
        if (filterSchool && a.school_id !== filterSchool) return false;
        if (filterCategory && a.category_id !== filterCategory) return false;
        if (filterGroup && a.group_id !== filterGroup) return false;
        const day = a.created_at.slice(0, 10);
        if (dateFrom && day < dateFrom) return false;
        if (dateTo && day > dateTo) return false;
        return true;
      }),
    [archiveRows, filterSchool, filterCategory, filterGroup, dateFrom, dateTo],
  );

  const hasArchiveFilter = !!(
    filterSchool ||
    filterCategory ||
    filterGroup ||
    dateFrom ||
    dateTo
  );
  const [config, setConfig] = useState<ResultSheetConfig>(() =>
    structuredClone(DEFAULT_RESULT_SHEET_CONFIG),
  );

  useEffect(() => {
    if (school) setConfig(normalizeResultSheetConfig(school.result_sheet_config));
  }, [school]);

  const { data: sessions } = useQuery({
    queryKey: ["result-sessions", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("vote_sessions")
        .select(
          "id, title, status, category_id, group_id, school_id, voter_scope, round_number, parent_session_id, candidate_ids, passed_candidate_ids, max_recommend",
        )
        .eq("school_id", schoolId ?? "")
        .is("archived_at", null)
        .order("created_at", { ascending: false });
      return data ?? [];
    },
  });

  const current = (sessions ?? []).find((s) => s.id === sessionId) ?? null;

  const returnAllowed = current?.status === "open" && !(sessions ?? []).some(s => s.parent_session_id === sessionId) && !(archives ?? []).some(a => a.session_id === sessionId);
  const { data: returnedBallots } = useQuery({
    queryKey: ["ballot-returns", sessionId], enabled: !!current,
    queryFn: async () => {
      const { data, error } = await supabase.from("ballot_returns").select("id, judge_id, revision, reason, returned_at").eq("session_id", sessionId).order("returned_at", { ascending: false }).limit(100);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: () => document.visibilityState === "visible" ? 10000 : false,
  });

  // 轻量轮询：只查本场已提交评委，页面不可见时自动暂停
  const { data: submittedIdsLive } = useQuery({
    queryKey: ["result-submitted", sessionId],
    enabled: !!current,
    refetchInterval: () => (document.visibilityState === "visible" ? 10000 : false),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ballots")
        .select("id, judge_id, signed_at")
        .eq("session_id", sessionId);
      if (error) throw error;
      // 评委事后签署也会改变这个标记，从而刷新确认单上的签名；只读时间，不读图片。
      return (data ?? []).map((b) => `${b.id}:${b.judge_id}${b.signed_at ? "*" : ""}`).sort().join(",");
    },
  });

  // Only committed ballot inserts ring this view; item count never amplifies refresh work.
  useEffect(() => {
    if (!sessionId) return;
    const refresh = createBatchedTask(() => {
      void queryClient.invalidateQueries({ queryKey: ["result-submitted", sessionId] });
    }, 2000);
    let subscribed = false;
    const channel = supabase
      .channel(`results-${sessionId}-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "ballots", filter: `session_id=eq.${sessionId}` },
        () => refresh.schedule(),
      )
      .subscribe(status => {
        if (status !== "SUBSCRIBED") return;
        if (subscribed) refresh.schedule();
        subscribed = true;
      });
    return () => {
      refresh.cancel();
      void supabase.removeChannel(channel);
    };
  }, [sessionId, queryClient]);

  const { data: result, isLoading: resultLoading, error: resultError } = useQuery({
    queryKey: ["result", sessionId, submittedIdsLive ?? ""],
    enabled: !!current,
    queryFn: async () => {
      if (!current) throw new Error("请选择投票场次");
      const fixedPool = hasFixedPool(current);
      let cq = supabase
        .from("candidates")
        .select("id, full_name, unit, current_title, group_id")
        .eq("school_id", current.school_id);
      if (fixedPool) {
        cq = cq.in("id", current.candidate_ids ?? []);
      } else {
        if (current.category_id) cq = cq.eq("category_id", current.category_id);
        if (current.group_id) cq = cq.eq("group_id", current.group_id);
      }

      const [
        { data: candidates, error: candidateError },
        summaryResponse,
        { data: judges, error: judgeError },
        { data: groups },
        { data: rules, error: ruleError },
      ] = await Promise.all([
        cq,
        supabase.rpc("get_session_summary", { _session_id: current.id }),
        supabase
          .from("judges")
          .select("id, full_name, unit, group_id, is_committee_member")
          .eq("school_id", current.school_id)
          .order("full_name"),
        queryClient.fetchQuery(groupsQueryOptions(current?.school_id)).then((data) => ({ data })),
        supabase
          .from("voting_rules")
          .select("category_id, group_id, total_count, max_recommend, allow_abstain, require_all")
          .eq("school_id", current.school_id),
      ]);

      if (summaryResponse.error) throw summaryResponse.error;
      if (candidateError) throw candidateError;
      if (judgeError) throw judgeError;
      if (ruleError) throw ruleError;
      const summaryData = sessionSummarySchema.parse(summaryResponse.data);
      const ballots = summaryData.ballots;

      const scopedCandidates =
        !fixedPool && current.voter_scope === "committee"
          ? await (async () => {
              const recommended = await fetchRecommendedCandidateIds(
                supabase,
                current.school_id,
                current.category_id,
              );
              return (candidates ?? []).filter((c) => recommended.has(c.id));
            })()
          : candidates ?? [];
      const rule = effectiveRoundRule(
        pickVotingRule(rules, current.category_id, current.group_id),
        current,
        scopedCandidates.length,
      );

      const eligibleJudges = (judges ?? []).filter((j) =>
        current.voter_scope === "committee"
          ? !!(j as { is_committee_member?: boolean }).is_committee_member
          : !current.group_id ||
            current.voter_scope === "all" ||
            j.group_id === current.group_id,
      );

      const rows: ResultSheetRow[] = applySessionCounts(scopedCandidates.map(c => ({
        id: c.id, name: c.full_name, unit: c.unit, title: c.current_title,
      })), summaryData);
      const judgeById = new Map(eligibleJudges.map((j) => [j.id, j]));
      const candidateOrder = scopedCandidates.map((c) => ({
        id: c.id,
        name: c.full_name,
        unit: c.unit,
        title: c.current_title,
      }));
      const submittedJudges = ballots.filter(b => judgeById.has(b.judge_id)).map(b => {
        const judge = judgeById.get(b.judge_id);
        return { judgeId: b.judge_id, judgeName: judge?.full_name ?? "", judgeUnit: judge?.unit ?? null, submittedAt: b.submitted_at, ballotId: b.id };
      }).sort((a, b) => a.judgeName.localeCompare(b.judgeName, "zh-Hans-CN"));

      const submittedIds = new Set((ballots ?? []).map((b) => b.judge_id));
      const pendingJudges = eligibleJudges.filter((j) => !submittedIds.has(j.id));

      rows.sort(
        (a, b) => b.recommend - a.recommend || a.name.localeCompare(b.name, "zh-Hans-CN"),
      );

      const groupNameById = new Map((groups ?? []).map((g) => [g.id as string, g.name as string]));
      const groupOfCandidate = new Map(
        scopedCandidates.map((c) => [c.id, (c as { group_id?: string | null }).group_id ?? null]),
      );
      const summary = rows.map((r, index) => ({
        rank: index + 1,
        name: r.name,
        group: groupNameById.get(groupOfCandidate.get(r.id) ?? "") ?? "—",
        recommend: r.recommend,
      }));

      return {
        rows,
        summary,
        submitted: submittedJudges.length,
        judgeCount: eligibleJudges.length,
        submittedJudges,
        candidateOrder,
        pendingJudges,
        quota: rule?.max_recommend ?? 0,
        poolIds: scopedCandidates.map((c) => c.id),
      };
    },
  });

  // 已签署选票上的签名图片：只在提交或签署情况变化时重新读取。
  const signatureOn = signatureEnabled(school);
  const signatureOptions = {
    queryKey: ["result-signatures", sessionId, submittedIdsLive ?? "", signatureOn],
    queryFn: async () => {
      if (!result) throw new Error("计票结果尚未加载");
      // 学校关闭手写签名自动带入：页面、打印、PDF、Word 和新归档的签字处一律留空。
      if (!signatureOn) return [];
      return fetchBallotSignatures(result.submittedJudges.map((j) => j.ballotId));
    },
  };
  const ballotSignatures = useQuery({ ...signatureOptions, enabled: !!result });
  const signers = useMemo(() => {
    const byBallot = new Map((ballotSignatures.data ?? []).map((s) => [s.id, s.signature_data]));
    return (result?.submittedJudges ?? []).flatMap((j) => {
      const signature = byBallot.get(j.ballotId);
      return signature ? [{ name: j.judgeName, signature }] : [];
    });
  }, [ballotSignatures.data, result?.submittedJudges]);

  const detailOptions = {
    queryKey: ["result-details", sessionId, submittedIdsLive ?? "", signatureOn],
    queryFn: async (): Promise<JudgeSheetData[]> => {
      if (!result) throw new Error("计票结果尚未加载");
      const signed = new Map((await queryClient.fetchQuery(signatureOptions)).map((s) => [s.id, s]));
      const items = await fetchAllBallotItems(supabase, result.submittedJudges.map(j => j.ballotId));
      const choices = new Map<string, Map<string, JudgeSheetRow["choice"]>>();
      for (const item of items) {
        let ballot = choices.get(item.ballot_id);
        if (!ballot) { ballot = new Map(); choices.set(item.ballot_id, ballot); }
        ballot.set(item.candidate_id, item.choice as JudgeSheetRow["choice"]);
      }
      return result.submittedJudges.map(j => ({
        judgeId: j.judgeId, judgeName: j.judgeName, judgeUnit: j.judgeUnit, submittedAt: j.submittedAt,
        ...(signed.has(j.ballotId) ? { signedAt: signed.get(j.ballotId)?.signed_at ?? null, signature: signed.get(j.ballotId)?.signature_data ?? null } : {}),
        rows: result.candidateOrder.map(c => ({ ...c, choice: choices.get(j.ballotId)?.get(c.id) ?? null })),
      }));
    },
  };
  const details = useQuery({ ...detailOptions, enabled: !!result && (showSheets || showPrintLayout) });
  const sheets = details.data ?? [];

  async function buildCurrentArchiveInput(): Promise<MeetingArchiveInput> {
    if (!current || !result) throw new Error("请先选择已加载结果的投票场次");
    const archiveSheets = await queryClient.fetchQuery(detailOptions);
    const chain = roundChain(sessions ?? [], current.id);
    const candidateIds = new Set<string>(result.poolIds);
    for (const round of chain) {
      (round.candidate_ids ?? []).forEach((id) => candidateIds.add(id));
      (round.passed_candidate_ids ?? []).forEach((id) => candidateIds.add(id));
    }
    let candidateNames = new Map<string, string>(result.rows.map((row) => [row.id, row.name]));
    if (candidateIds.size > 0) {
      const { data, error } = await supabase.from("candidates").select("id, full_name").in("id", [...candidateIds]);
      if (error) throw error;
      candidateNames = new Map((data ?? []).map((candidate) => [candidate.id, candidate.full_name]));
      for (const row of result.rows) if (!candidateNames.has(row.id)) candidateNames.set(row.id, row.name);
    }
    const { data: roundBallots, error: ballotError } = await supabase
      .from("ballots")
      .select("id, session_id")
      .in("session_id", chain.map((round) => round.id));
    if (ballotError) throw ballotError;
    const items = await fetchAllBallotItems(supabase, (roundBallots ?? []).map((ballot) => ballot.id));
    const rounds = buildRoundArchive({
      sessions: chain,
      currentId: current.id,
      currentPoolIds: result.poolIds,
      candidateNames,
      ballots: roundBallots ?? [],
      items,
    });
    return {
      schoolName: school?.name ?? "",
      sessionTitle: current.title,
      generatedAt: new Date().toISOString(),
      judgeCount: result.judgeCount,
      submitted: result.submitted,
      labels: voteLabels(school),
      summary: result.summary,
      resultRows: structuredClone(result.rows),
      sheets: archiveSheets,
      rounds,
      config: structuredClone(config),
    };
  }

  async function loadArchiveInput(archive: ArchiveRow): Promise<MeetingArchiveInput> {
    const snapshot = normalizeArchiveSnapshot(archive.snapshot);
    if (!snapshot) throw new Error("归档快照格式不完整，无法导出");
    return archiveInputFromSnapshot(archive.title, snapshot, config);
  }

  async function saveConfig() {
    if (!schoolId) return;
    if (!config.columns.some((column) => column.visible)) {
      toast.error("请至少显示一个结果字段");
      return;
    }
    if (
      (config.judgeSheet.footerText.trim() || config.judgeSheet.showPageNumber) &&
      config.judgeSheet.signatureBottom < 12
    ) {
      toast.error("签字线距页面底部至少需 12 毫米，以免与页脚或页码重叠");
      return;
    }
    setSavingConfig(true);
    const { error } = await supabase
      .from("schools")
      .update({ result_sheet_config: JSON.parse(JSON.stringify(config)) })
      .eq("id", schoolId);
    setSavingConfig(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["school", schoolId] });
    toast.success("全校确认单模板已保存");
  }

  function exportWord() {
    if (!current || !result) return;
    const html = resultSheetHtml({
      config,
      schoolName: school?.name ?? "",
      sessionTitle: current.title,
      judgeCount: result.judgeCount,
      submitted: result.submitted,
      rows: result.rows,
      signers,
    });
    downloadBlob(wordDocumentBlob(html), `${current.title}-确认单.doc`);
  }

  function printJudgeSheets(sheets: JudgeSheetData[]) {
    if (!current || sheets.length === 0) return;
    const html = judgeBallotSheetHtml(
      school?.name ?? "",
      current.title,
      sheets,
      voteLabels(school),
      config.judgeSheet,
      config,
    );
    const win = window.open("", "_blank", "width=900,height=700");
    if (!win) {
      toast.error("浏览器阻止了打印窗口，请允许弹出窗口后重试");
      return;
    }
    win.document.write(html);
    win.document.close();
    win.focus();
    win.print();
  }

  function printSummaryTable() {
    if (!current || !result) return;
    const labels = voteLabels(school);
    const rowsHtml = result.summary
      .map(
        (r) =>
          `<tr><td>${r.rank}</td><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.group)}</td><td>${r.recommend}</td></tr>`,
      )
      .join("");
    const body = `${documentWatermarkHtml(config, { school: school?.name ?? "", session: current.title })}<div class="document-content"><h1>${escapeHtml(school?.name ?? "")}</h1>
<p class="sub">${escapeHtml(current.title)} · 投票结果总表（按${escapeHtml(labels.recommend)}票数从高到低排序）</p>
<table><thead><tr><th style="width:64px">序号</th><th>姓名</th><th>学科</th><th style="width:120px">${escapeHtml(labels.recommend)}票数</th></tr></thead><tbody>${rowsHtml}</tbody></table>
<p class="foot">应到评委 ${result.judgeCount} 人 · 已提交 ${result.submitted} 人<br />打印日期：${new Date().toLocaleDateString("zh-CN")} &nbsp;&nbsp;&nbsp; 签字：________________</p>${sealPlaceholderHtml(config)}</div>`;
    if (!openPrintWindow(printDocumentHtml({ title: `${current.title} 投票结果总表`, body, extraCss: DOCUMENT_SECURITY_CSS }))) {
      toast.error("浏览器阻止了打印窗口，请允许弹出窗口后重试");
    }
  }

  async function archiveCurrent() {
    if (!current || !result || !schoolId) return;
    const labels = voteLabels(school);
    let categoryName: string | undefined;
    let groupName: string | undefined;
    if (current.category_id) {
      const { data } = await supabase
        .from("review_categories")
        .select("name")
        .eq("id", current.category_id)
        .maybeSingle();
      categoryName = data?.name ?? undefined;
    }
    if (current.group_id) {
      const { data } = await supabase
        .from("subject_groups")
        .select("name")
        .eq("id", current.group_id)
        .maybeSingle();
      groupName = data?.name ?? undefined;
    }
    setArchiving(true);
    try {
    const archiveInput = await buildCurrentArchiveInput();
    const snapshot: ArchiveSnapshot = {
      schoolName: archiveInput.schoolName,
      labels,
      judgeCount: archiveInput.judgeCount,
      submitted: archiveInput.submitted,
      categoryName,
      groupName,
      summary: archiveInput.summary,
      resultRows: archiveInput.resultRows,
      rounds: archiveInput.rounds,
      documentConfig: archiveInput.config,
      savedAt: archiveInput.generatedAt,
      sheets: archiveInput.sheets.map((s) => ({
        judgeId: s.judgeId,
        judgeName: s.judgeName,
        judgeUnit: s.judgeUnit ?? null,
        submittedAt: s.submittedAt,
        ...(s.signedAt && s.signature ? { signedAt: s.signedAt, signature: s.signature } : {}),
        rows: s.rows.map((r) => ({ id: r.id, name: r.name, unit: r.unit, title: r.title, choice: r.choice })),
      })),
    };
    const { error } = await supabase.from("vote_archives").insert({
      school_id: schoolId,
      session_id: current.id,
      title: current.title,
      category_id: current.category_id,
      group_id: current.group_id,
      snapshot: snapshot as never,
      archived_by: session?.userId ?? null,
    });
    setArchiving(false);
    if (error) {
      toast.error("归档失败：" + error.message);
      return;
    }
    toast.success("已归档，可在页面底部「归档记录」随时查看");
    queryClient.invalidateQueries({ queryKey: ["vote-archives", schoolId ?? "all"] });
    } catch { toast.error("确认单读取失败，未完成归档，请重试"); }
    finally { setArchiving(false); }
  }

  function removeArchive(id: string, title: string) {
    setArchiveDelete({ id, title });
  }

  async function confirmRemoveArchive(password: string) {
    if (!archiveDelete) return;
    await deleteArchiveFn({ data: { archiveId: archiveDelete.id, password } });
    toast.success(`已删除「${archiveDelete.title}」的归档记录`);
    setArchiveDelete(null);
    queryClient.invalidateQueries({ queryKey: ["vote-archives", schoolId ?? "all"] });
  }

  function printArchive(title: string, snap: ArchiveSnapshot) {
    const archiveConfig = normalizeResultSheetConfig(snap.documentConfig ?? config);
    const L = snap.labels ?? voteLabels(school);
    const label = (c: string | null) =>
      c === "recommend" ? L.recommend : c === "not_recommend" ? L.not_recommend : c === "abstain" ? "弃权" : "—";
    const summary = snap.summary
      .map((r) => `<tr><td>${r.rank}</td><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.group)}</td><td>${r.recommend}</td></tr>`)
      .join("");
    const sheets = snap.sheets
      .map(
        (s) => `<div style="page-break-before:always"><h2>评委个人投票确认单 · ${escapeHtml(s.judgeName)}</h2>
<p class="sub">${escapeHtml(s.judgeUnit ?? "")} · 提交时间 ${escapeHtml(s.submittedAt ? new Date(s.submittedAt).toLocaleString("zh-CN") : "—")}</p>
<table><thead><tr><th style="width:64px">序号</th><th>姓名</th><th>表决</th></tr></thead><tbody>${s.rows
          .map((r, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(r.name)}</td><td>${escapeHtml(label(r.choice))}</td></tr>`)
          .join("")}</tbody></table><p class="foot">评委签字：${(s.signedAt && signatureImgHtml(s.signature, s.judgeName, 150, 36)) || "________________"} &nbsp;&nbsp; 日期：${s.signedAt && isSignatureImage(s.signature) ? escapeHtml(formatDate(s.signedAt)) : "____________"}</p></div>`,
      )
      .join("");
    const body = `${documentWatermarkHtml(archiveConfig, { school: snap.schoolName, session: title })}<div class="document-content"><h1>${escapeHtml(snap.schoolName)}</h1>
<p class="sub">${escapeHtml(title)} · 归档投票结果（应到评委 ${snap.judgeCount} 人 · 已提交 ${snap.submitted} 人）</p>
<table><thead><tr><th style="width:64px">序号</th><th>姓名</th><th>学科</th><th style="width:120px">${escapeHtml(L.recommend)}票数</th></tr></thead><tbody>${summary}</tbody></table>
<p class="foot">主任委员签字：________________ &nbsp;&nbsp; 委员签字：________________________________</p>${sealPlaceholderHtml(archiveConfig)}${sheets}</div>`;
    if (!openPrintWindow(printDocumentHtml({ title: `${title} 归档`, body, extraCss: DOCUMENT_SECURITY_CSS }))) {
      toast.error("浏览器阻止了打印窗口，请允许弹出窗口后重试");
    }
  }


  const chartData = (result?.rows ?? []).map((r) => ({ name: r.name, 推荐: r.recommend }));
  const previewSheet =
    sheets.find((sheet) => sheet.judgeId === previewJudgeId) ?? sheets[0] ?? null;

  return (
    <>
      <div className="no-print">
        <PageTitle
          title="投票结果"
          description="查看得票情况，并配置全校统一使用的结果确认单。"
        />
        <Panel className="mb-10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Select value={sessionId} onValueChange={setSessionId}>
              <SelectTrigger className="w-full rounded-none sm:w-80">
                <SelectValue placeholder="选择投票场次" />
              </SelectTrigger>
              <SelectContent className="rounded-none">
                {(sessions ?? []).length === 0 ? (
                  <div className="px-3 py-4 text-center text-[12px] leading-6 text-muted-foreground">
                    暂无投票场次
                    <br />
                    请先在「投票场次」页创建
                  </div>
                ) : (
                  (sessions ?? []).map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.title}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" asChild><Link to="/admin/monitor" search={{ session: sessionId }}><Monitor /> 会场投屏</Link></Button>
              <Button type="button" variant="outline" className="rounded-none" onClick={() => setShowConfig((open) => !open)}><Settings2 /> {showConfig ? "收起确认单配置" : "配置确认单"}</Button>
            </div>
          </div>
        </Panel>

        {showConfig ? (
          <Panel className="mb-10">
            <ResultSheetConfigEditor
              value={config}
              onChange={setConfig}
              onSave={saveConfig}
              saving={savingConfig}
            />
          </Panel>
        ) : null}
      </div>

      {resultError && <p role="alert" className="text-destructive">计票读取失败，请重新选择场次或稍后重试；选票未受影响。</p>}
      {current && !result && resultLoading ? (
        <Panel>
          <ListSkeleton rows={6} />
        </Panel>
      ) : null}

      {current && result ? (
        <>
          <div className="no-print mb-10 grid gap-6 lg:grid-cols-[1fr_280px]">
            <Panel>
              <div className="mb-8 text-[12px] tracking-[0.16em] text-muted-foreground">
                应到评委 {result.judgeCount} 人 · 已提交 {result.submitted} 人 · 未提交{" "}
                {result.pendingJudges.length} 人
              </div>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 8, bottom: 8, left: -20 }}>
                    <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 11 }}
                      stroke="hsl(var(--muted-foreground))"
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11 }}
                      stroke="hsl(var(--muted-foreground))"
                    />
                    <Tooltip cursor={{ fill: "transparent" }} />
                    <Bar dataKey="推荐" fill="currentColor" className="text-primary" barSize={22}>
                      {chartData.map((d) => (
                        <Cell key={d.name} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-12">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="text-[12px] tracking-[0.16em]">
                    本组投票结果总表（按{voteLabels(school).recommend}票数从高到低）
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className="no-print rounded-none"
                    onClick={printSummaryTable}
                  >
                    <Printer /> 打印总表
                  </Button>
                </div>
                <table className="mt-6 w-full border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-muted/50 tracking-[0.1em]">
                      <th className="w-16 border border-border px-3 py-2 font-normal">序号</th>
                      <th className="border border-border px-3 py-2 text-left font-normal">姓名</th>
                      <th className="border border-border px-3 py-2 text-left font-normal">学科</th>
                      <th className="w-32 border border-border px-3 py-2 font-normal">
                        {voteLabels(school).recommend}票数
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.summary.map((r) => (
                      <tr key={r.rank}>
                        <td className="border border-border px-3 py-2 text-center text-muted-foreground">
                          {r.rank}
                        </td>
                        <td className="border border-border px-3 py-2 tracking-[0.06em]">
                          {r.name}
                        </td>
                        <td className="border border-border px-3 py-2 text-muted-foreground">
                          {r.group}
                        </td>
                        <td className="border border-border px-3 py-2 text-center">{r.recommend}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>

            <Panel>
              <div className="text-[12px] tracking-[0.16em]">提交情况（每 10 秒自动刷新）</div>
              <div className="mt-6 text-[11px] tracking-[0.14em] text-muted-foreground">
                未提交 {result.pendingJudges.length} 人
              </div>
              <ul className="mt-3 space-y-2 text-[12px]">
                {result.pendingJudges.length === 0 ? (
                  <li className="text-muted-foreground">全部评委已提交</li>
                ) : (
                  result.pendingJudges.map((judge) => (
                    <li key={judge.id} className="hairline-b pb-2 tracking-[0.1em]">
                      {judge.full_name}
                      {judge.unit ? (
                        <span className="ml-2 text-muted-foreground">{judge.unit}</span>
                      ) : null}
                    </li>
                  ))
                )}
              </ul>
              <div className="mt-8 text-[11px] tracking-[0.14em] text-muted-foreground">
                已提交 {result.submittedJudges.length} 人
              </div>
              {result.submittedJudges.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
                <label className="flex items-center gap-2"><Checkbox aria-label="全选已提交评委" disabled={!returnAllowed} checked={result.submittedJudges.every(j => selectedBallots.includes(j.ballotId))} onCheckedChange={v => setSelectedBallots(v === true ? result.submittedJudges.map(j => j.ballotId) : [])} />全选</label>
                <Button size="sm" variant="outline" disabled={!returnAllowed || !selectedBallots.some(id => result.submittedJudges.some(j => j.ballotId === id))} onClick={() => { setReturnReason(""); setReturnTarget(result.submittedJudges.filter(j => selectedBallots.includes(j.ballotId)).map(j => ({ id: j.ballotId, name: j.judgeName }))); }}>批量退回选票</Button>
              </div>}
              {!returnAllowed && <p className="mt-3 text-xs text-muted-foreground">退回仅适用于进行中、未归档且未建立下一轮的场次；已结束场次请先重新开放。</p>}
              <ul className="mt-3 space-y-2 text-[12px]">
                {result.submittedJudges.map((sheet) => (
                  <li key={sheet.ballotId} className="flex items-center justify-between gap-3 border-b border-border pb-2 tracking-[0.1em]">
                    <label className="flex min-w-0 items-center gap-2"><Checkbox aria-label={`选择退回 ${sheet.judgeName}`} disabled={!returnAllowed} checked={selectedBallots.includes(sheet.ballotId)} onCheckedChange={v => setSelectedBallots(ids => v === true ? [...new Set([...ids, sheet.ballotId])] : ids.filter(id => id !== sheet.ballotId))} />{sheet.judgeName}</label>
                    <Button variant="ghost" size="sm" disabled={!returnAllowed} onClick={() => { setReturnReason(""); setReturnTarget([{ id: sheet.ballotId, name: sheet.judgeName }]); }}>退回重投</Button>
                  </li>
                ))}
              </ul>
              {!!returnedBallots?.length && <div className="mt-6 border-t border-border pt-4 text-xs"><p>退回记录（最近 100 条）</p><ul className="mt-3 space-y-3">{returnedBallots.map(r => <li key={r.id}>{result.submittedJudges.find(j => j.judgeId === r.judge_id)?.judgeName ?? result.pendingJudges.find(j => j.id === r.judge_id)?.full_name ?? "评委"} · 第 {r.revision} 次退回<br /><span className="text-muted-foreground">{r.reason} · {new Date(r.returned_at).toLocaleString("zh-CN")}</span></li>)}</ul></div>}
            </Panel>
          </div>

          <div className="no-print mb-12">
            <Panel>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="text-[12px] tracking-[0.16em]">
                  评委投票情况确认单（{result.submittedJudges.length} 份）
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <Button type="button" variant="outline" className="rounded-none" onClick={() => setShowPrintLayout((open) => !open)}>
                    <Eye /> {showPrintLayout ? "收起打印预览" : "打印版式设置与预览"}
                  </Button>
                  <Button
                    variant="outline"
                    className="rounded-none"
                    disabled={details.isFetching || result.submittedJudges.length === 0}
                    onClick={async () => {
                      const win = window.open("", "_blank", "width=900,height=700");
                      if (!win) { toast.error("请允许弹出打印窗口"); return; }
                      win.document.body.textContent = "正在读取确认单…";
                      try {
                        const loaded = await queryClient.fetchQuery(detailOptions);
                        win.document.open(); win.document.write(judgeBallotSheetHtml(school?.name ?? "", current.title, loaded, voteLabels(school), config.judgeSheet, config));
                        win.document.close(); win.focus(); win.print();
                      } catch { win.close(); toast.error("读取确认单失败，请重试"); }
                    }}
                  >
                    <Printer /> 打印全部评委确认单
                  </Button>
                </div>
              </div>
              {showPrintLayout && previewSheet ? (
                <div className="mt-8 grid gap-8 border-t pt-8 xl:grid-cols-[minmax(320px,0.8fr)_minmax(480px,1.2fr)]">
                  <div>
                    <JudgeSheetPrintEditor
                      value={config.judgeSheet}
                      onChange={(judgeSheet) => setConfig((currentConfig) => ({ ...currentConfig, judgeSheet }))}
                      onSave={saveConfig}
                      saving={savingConfig}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                      <div>
                        <div className="text-[12px] tracking-[0.16em]">最终打印效果</div>
                        <p className="mt-2 text-[10px] text-muted-foreground">预览与打印使用相同的每页人数、页眉、页脚及签字线设置。</p>
                      </div>
                      <Select value={previewSheet.judgeId} onValueChange={setPreviewJudgeId}>
                        <SelectTrigger className="w-48 rounded-none" aria-label="选择预览评委"><SelectValue /></SelectTrigger>
                        <SelectContent className="rounded-none">
                          {sheets.map((sheet) => <SelectItem key={sheet.judgeId} value={sheet.judgeId}>{sheet.judgeName}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <JudgeBallotSheetPreview
                      schoolName={school?.name ?? ""}
                      sessionTitle={current.title}
                      data={previewSheet}
                      labels={voteLabels(school)}
                      config={config.judgeSheet}
                      security={config}
                    />
                  </div>
                </div>
              ) : null}
              <Button variant="outline" className="mt-6" onClick={() => setShowSheets(v => !v)} disabled={result.submittedJudges.length === 0}>
                <Eye /> {showSheets ? "收起评委确认单" : "查看评委确认单"}
              </Button>
              {(showSheets || showPrintLayout) && details.isLoading && <ListSkeleton rows={3} />}
              {details.isError && <p role="alert" className="mt-4 text-sm text-destructive">确认单读取失败，请重新展开或重试。</p>}
              {result.submittedJudges.length === 0 ? (
                <p className="mt-6 text-[12px] text-muted-foreground">暂无评委提交。</p>
              ) : (
                <div className="mt-8 space-y-8">
                  {showSheets && sheets.map((sheet) => (
                    <div key={sheet.judgeId}>
                      <JudgeBallotSheet
                        schoolName={school?.name ?? ""}
                        sessionTitle={current.title}
                        data={sheet}
                        labels={voteLabels(school)}
                        security={config}
                      />
                      <div className="mt-3">
                        <Button
                          variant="outline"
                          className="rounded-none"
                          onClick={() => printJudgeSheets([sheet])}
                        >
                          <Printer /> 打印本人确认单
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          <RoundPanel
            current={current}
            sessions={sessions ?? []}
            rows={result.rows}
            poolIds={result.poolIds}
            quota={result.quota}
            schoolName={school?.name ?? ""}
            recommendLabel={voteLabels(school).recommend}
            onCreated={(id) => setSessionId(id)}
          />

          <ResultSheet
            config={config}
            schoolName={school?.name ?? ""}
            sessionTitle={current.title}
            judgeCount={result.judgeCount}
            submitted={result.submitted}
            rows={result.rows}
            signers={signers}
          />

          <div className="no-print mt-8 border-t pt-6">
            <MeetingArchiveExport
              key={`current-${current.id}`}
              loadInput={buildCurrentArchiveInput}
              disabled={current.status !== "closed"}
              disabledHint="请先在「投票场次」页结束本场，再生成正式评审档案"
            />
          </div>

          <div className="no-print mt-8 flex flex-wrap gap-4">
            <Button
              onClick={() => window.print()}
              className="h-10 rounded-none px-8 text-[12px] tracking-[0.2em]"
            >
              <Printer /> 打印 / 存为 PDF
            </Button>
            <Button
              variant="outline"
              onClick={exportWord}
              className="h-10 rounded-none px-8 text-[12px] tracking-[0.2em]"
            >
              <Download /> 导出 Word
            </Button>
            <Button
              variant="outline"
              onClick={archiveCurrent}
              disabled={archiving || current.status !== "closed"}
              title={current.status !== "closed" ? "请先在「投票场次」页结束本场后再归档" : undefined}
              className="h-10 rounded-none px-8 text-[12px] tracking-[0.2em]"
            >
              <Archive /> {current.status === "closed" ? "归档本场结果" : "结束场次后可归档"}
            </Button>
          </div>
        </>
      ) : null}

      <div className="no-print mt-12">
        <Panel>
          <div className="mb-6 text-[12px] tracking-[0.16em]">归档记录</div>
          {(archives ?? []).length === 0 ? (
            <p className="text-[12px] text-muted-foreground">暂无归档。场次结束后，在结果页点「归档本场结果」即可永久保存。</p>
          ) : (
            <>
              <div className="mb-6 flex flex-wrap items-end gap-3">
                <div>
                  <label className="mb-1 block text-[10px] tracking-[0.16em] text-muted-foreground">高校</label>
                  <Select value={filterSchool} onValueChange={setFilterSchool}>
                    <SelectTrigger className="w-48 rounded-none">
                      <SelectValue placeholder="全部高校" />
                    </SelectTrigger>
                    <SelectContent className="rounded-none">
                      {filterOptions.schools.map(([id, name]) => (
                        <SelectItem key={id} value={id}>{name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] tracking-[0.16em] text-muted-foreground">评审类别</label>
                  <Select value={filterCategory} onValueChange={setFilterCategory}>
                    <SelectTrigger className="w-44 rounded-none">
                      <SelectValue placeholder="全部类别" />
                    </SelectTrigger>
                    <SelectContent className="rounded-none">
                      {filterOptions.categories.map(([id, name]) => (
                        <SelectItem key={id} value={id}>{name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] tracking-[0.16em] text-muted-foreground">学科组</label>
                  <Select value={filterGroup} onValueChange={setFilterGroup}>
                    <SelectTrigger className="w-44 rounded-none">
                      <SelectValue placeholder="全部学科组" />
                    </SelectTrigger>
                    <SelectContent className="rounded-none">
                      {filterOptions.groups.map(([id, name]) => (
                        <SelectItem key={id} value={id}>{name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] tracking-[0.16em] text-muted-foreground">归档时间从</label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="h-9 rounded-none border border-input bg-transparent px-3 text-[12px]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] tracking-[0.16em] text-muted-foreground">至</label>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="h-9 rounded-none border border-input bg-transparent px-3 text-[12px]"
                  />
                </div>
                {hasArchiveFilter ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="rounded-none"
                    onClick={() => {
                      setFilterSchool("");
                      setFilterCategory("");
                      setFilterGroup("");
                      setDateFrom("");
                      setDateTo("");
                    }}
                  >
                    清除筛选
                  </Button>
                ) : null}
                <div className="ml-auto text-[11px] tracking-[0.1em] text-muted-foreground">
                  共 {filteredArchives.length} 条
                  {hasArchiveFilter ? ` / ${archiveRows.length} 条` : ""}
                </div>
              </div>
              {filteredArchives.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">没有符合筛选条件的归档记录，请调整筛选条件。</p>
              ) : (
                <div className="overflow-x-auto"><table className="w-full min-w-[1080px] border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-muted/50">
                      <th className="border border-border px-3 py-2 text-left font-normal">场次</th>
                      <th className="border border-border px-3 py-2 text-left font-normal">高校</th>
                      <th className="border border-border px-3 py-2 text-left font-normal">评审类别</th>
                      <th className="border border-border px-3 py-2 text-left font-normal">学科组</th>
                      <th className="border border-border px-3 py-2 text-left font-normal">归档时间</th>
                      <th className="border border-border px-3 py-2 font-normal">评委提交</th>
                      <th className="w-80 border border-border px-3 py-2 font-normal">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredArchives.map((a) => (
                      <tr key={a.id}>
                        <td className="border border-border px-3 py-2">{a.title}</td>
                        <td className="border border-border px-3 py-2 text-muted-foreground">{a.schoolName}</td>
                        <td className="border border-border px-3 py-2 text-muted-foreground">{a.categoryName ?? "—"}</td>
                        <td className="border border-border px-3 py-2 text-muted-foreground">{a.groupName ?? "—"}</td>
                        <td className="border border-border px-3 py-2">{new Date(a.created_at).toLocaleString("zh-CN")}</td>
                        <td className="border border-border px-3 py-2 text-center">{a.snap?.submitted ?? "—"}/{a.snap?.judgeCount ?? "—"}</td>
                        <td className="border border-border px-3 py-2">
                          <div className="flex flex-col items-start gap-3">
                            <MeetingArchiveExport key={a.id} compact loadInput={() => loadArchiveInput(a)} />
                            <div className="flex flex-wrap gap-2">
                              <Button size="sm" variant="outline" className="rounded-none" disabled={!a.snap} onClick={() => a.snap && printArchive(a.title, a.snap)}>
                                <Printer /> 查看/打印
                              </Button>
                              <Button size="sm" variant="ghost" className="rounded-none text-destructive" onClick={() => removeArchive(a.id, a.title)}>
                                删除
                              </Button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              )}
            </>
          )}
        </Panel>
      </div>
      <PasswordConfirmDialog open={returnTarget.length > 0} onOpenChange={open => { if (!open) setReturnTarget([]); }} title={`退回 ${returnTarget.length} 位评委选票`} subject={returnTarget.map(j => j.name).join("、")} passwordLabel="请输入您的管理员登录密码以确认退回" confirmLabel="核验密码并退回" archiveHint="退回会立即撤销原票计数；原选择与签名留痕保存，评委须重新提交并重新授权签名。已打印或下载的材料请作废并重新生成。" onConfirm={async password => { await returnMutation.mutateAsync({ data: { sessionId, ballotIds: returnTarget.map(j => j.id), reason: returnReason, password } }); }}>
        <label className="block space-y-2">退回原因<Textarea aria-label="退回原因" maxLength={500} value={returnReason} onChange={e => setReturnReason(e.target.value)} placeholder="例如：评委反馈个别对象表态有误，请重新核对" /></label>
        <p>本次仅退回以上评委，其他评委选票不变；原表决选项将保留供本人修改。</p>
      </PasswordConfirmDialog>
      {confirmDialog}
      <PasswordConfirmDialog
        open={!!archiveDelete}
        onOpenChange={(o) => {
          if (!o) setArchiveDelete(null);
        }}
        title="永久删除投票结果归档"
        subject={archiveDelete?.title}
        onConfirm={confirmRemoveArchive}
        archiveHint="归档记录是本场投票结果（总表与每位评委确认单）的长期存档，建议保留以备复核。如只是不想看到原场次，请到「投票场次」把场次归档，可随时从归档区取回。"
      >
        <p className="text-destructive">
          删除后该场次的结果总表与评委个人确认单存档将永久清除，无法恢复。
        </p>
      </PasswordConfirmDialog>
    </>
  );
}
