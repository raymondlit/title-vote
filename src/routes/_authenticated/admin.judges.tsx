import { groupsQueryOptions } from "@/lib/metadata";
import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Shell, PageTitle, Panel } from "@/components/Shell";
import { ADMIN_NAV } from "@/components/adminNav";
import { Button } from "@/components/ui/button";
import { COMMITTEE_ROLE_LABELS } from "@/lib/account";
import {
  parseSheet,
  downloadCsv,
  downloadXlsx,
  templateRowsFor,
  JUDGE_TEMPLATE_FIELDS,
  DEFAULT_TEMPLATE_KEYS,
  type SheetRow,
} from "@/lib/sheet";
import { importJudges, deleteJudge, getJudgePasswordBook, createJudge } from "@/lib/admin.functions";
import { useSession, useSchool } from "@/lib/session";
import { useConfirm } from "@/components/ConfirmDialog";
import { JudgeCredentialSlip } from "@/components/JudgeCredentialSlip";
import { JudgeSignatureImport } from "@/components/JudgeSignatureImport";
import { fetchSignatureStatus, signatureEnabled } from "@/lib/judgeSignature";
import { QrCode } from "lucide-react";

const JUDGE_PAGE_SIZES = [10, 20, 40, 100] as const;

export const Route = createFileRoute("/_authenticated/admin/judges")({
  head: () => ({
    meta: [
      { title: "评委管理 — 职称评审推荐投票平台" },
      { name: "description", content: "导入评委名单、生成登录凭证、设置职务与学科小组。" },
      { property: "og:title", content: "评委管理 — 职称评审推荐投票平台" },
      { property: "og:description", content: "导入评委名单、生成登录凭证、设置职务与学科小组。" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: JudgesPage,
});

function JudgesPage() {
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const session = useSession();
  const school = useSchool(session.data?.schoolId);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const schoolSlug = (school.data as any)?.slug as string | undefined;
  const loginUrl = schoolSlug ? `${origin}/school/${schoolSlug}` : origin;
  const [preview, setPreview] = useState<SheetRow[]>([]);
  const [accounts, setAccounts] = useState<
    { full_name: string; username: string; password: string }[]
  >([]);
  const [busy, setBusy] = useState(false);
  const [enabledKeys, setEnabledKeys] = useState<string[]>(DEFAULT_TEMPLATE_KEYS);
  const [extraCols, setExtraCols] = useState<string[]>([]);
  const [newCol, setNewCol] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [book, setBook] = useState<
    { full_name: string; username: string; password: string | null }[]
  >([]);
  const [showAdd, setShowAdd] = useState(false);
  const [slipJudgeId, setSlipJudgeId] = useState<string | null>(null);
  const [showSignatures, setShowSignatures] = useState(false);
  const [committeeSearch, setCommitteeSearch] = useState("");
  const [committeeGroup, setCommitteeGroup] = useState("");
  const [committeePageSize, setCommitteePageSize] = useState(10);
  const [committeePage, setCommitteePage] = useState(1);
  const [form, setForm] = useState({
    full_name: "",
    staff_no: "",
    unit: "",
    title: "",
    phone: "",
    group_id: "",
    committee_role: "member" as "chair" | "vice_chair" | "member",
  });

  // 载入管理员上次保存的模板设置
  useEffect(() => {
    try {
      const raw = localStorage.getItem("judge_template");
      if (!raw) return;
      const parsed = JSON.parse(raw) as { keys?: string[]; extra?: string[] };
      if (Array.isArray(parsed.keys)) setEnabledKeys(parsed.keys);
      if (Array.isArray(parsed.extra)) setExtraCols(parsed.extra);
    } catch {
      /* 忽略损坏的本地设置 */
    }
  }, []);

  useEffect(() => {
    const stored = Number(localStorage.getItem("judge_list_page_size"));
    if (JUDGE_PAGE_SIZES.some((size) => size === stored)) setPageSize(stored);
  }, []);

  useEffect(() => {
    const stored = Number(localStorage.getItem("committee_list_page_size"));
    if (JUDGE_PAGE_SIZES.some((size) => size === stored)) setCommitteePageSize(stored);
  }, []);

  function persist(keys: string[], extra: string[]) {
    setEnabledKeys(keys);
    setExtraCols(extra);
    localStorage.setItem("judge_template", JSON.stringify({ keys, extra }));
  }

  const templateFields = [
    ...JUDGE_TEMPLATE_FIELDS.filter((f) => f.required || enabledKeys.includes(f.key)).map((f) => ({
      label: f.label,
      sample: f.sample,
    })),
    ...extraCols.map((label) => ({ label })),
  ];
  const templateRows = templateRowsFor(templateFields);


  const importFn = useServerFn(importJudges);
  const deleteFn = useServerFn(deleteJudge);
  const bookFn = useServerFn(getJudgePasswordBook);
  const createFn = useServerFn(createJudge);

  async function doCreate() {
    if (!form.full_name.trim()) {
      toast.error("请填写姓名");
      return;
    }
    setBusy(true);
    try {
      const res = await createFn({
        data: {
          full_name: form.full_name.trim(),
          staff_no: form.staff_no.trim() || null,
          unit: form.unit.trim() || null,
          title: form.title.trim() || null,
          phone: form.phone.trim() || null,
          group_id: form.group_id || null,
          committee_role: form.committee_role,
        },
      });
      setAccounts((prev) => [
        ...prev,
        { full_name: res.full_name, username: res.username, password: res.password },
      ]);
      toast.success(`已新增评委 ${res.full_name}`);
      setForm({
        full_name: "",
        staff_no: "",
        unit: "",
        title: "",
        phone: "",
        group_id: "",
        committee_role: "member",
      });
      setShowAdd(false);
      queryClient.invalidateQueries({ queryKey: ["judges"] });
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  }

  const judges = useQuery({
    queryKey: ["judges"],
    queryFn: async () => {
      const { data } = await supabase.from("judges").select("*").order("created_at");
      return data ?? [];
    },
  });

  const groups = useQuery({ ...groupsQueryOptions(session.data?.schoolId), enabled: !!session.data?.schoolId });

  const judgeList = judges.data ?? [];
  const signatureOn = signatureEnabled(school.data);
  const signatureStatus = useQuery({
    queryKey: ["judge-signature-status", session.data?.userId, judgeList.map((j) => j.id)],
    queryFn: () => fetchSignatureStatus(judgeList.map((j) => j.id)),
    enabled: !!session.data?.isAdmin && judges.isSuccess,
  });
  const signatureIds = new Set((signatureStatus.data ?? []).map((s) => s.judge_id));
  const totalPages = Math.max(1, Math.ceil(judgeList.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * pageSize;
  const visibleJudges = judgeList.slice(pageStart, pageStart + pageSize);
  const visibleJudgeIds = visibleJudges.map((judge) => judge.id);
  const allVisibleSelected =
    visibleJudgeIds.length > 0 && visibleJudgeIds.every((id) => selected.has(id));

  const committeeMembers = judgeList.filter((j) => (j as any).is_committee_member);
  const committeeFiltered = committeeMembers.filter(
    (j) =>
      (!committeeGroup || j.group_id === committeeGroup) &&
      (!committeeSearch.trim() || j.full_name.includes(committeeSearch.trim())),
  );
  const committeeTotalPages = Math.max(1, Math.ceil(committeeFiltered.length / committeePageSize));
  const committeeCurrentPage = Math.min(committeePage, committeeTotalPages);
  const committeeStart = (committeeCurrentPage - 1) * committeePageSize;
  const visibleCommittee = committeeFiltered.slice(
    committeeStart,
    committeeStart + committeePageSize,
  );
  const roleCount = (role: string) =>
    committeeMembers.filter((m) => m.committee_role === role).length;

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  useEffect(() => {
    if (committeePage > committeeTotalPages) setCommitteePage(committeeTotalPages);
  }, [committeePage, committeeTotalPages]);

  function changeCommitteePageSize(value: number) {
    setCommitteePageSize(value);
    setCommitteePage(1);
    localStorage.setItem("committee_list_page_size", String(value));
  }

  function confirmCommittee() {
    if (committeeMembers.length === 0) {
      toast.error("请先在评委名单中勾选「加入委员会」的评委");
      return;
    }
    if (roleCount("chair") === 0) {
      toast.error("请至少指定一位主任委员");
      return;
    }
    toast.success(
      `大评审委员会已确认组建（${committeeMembers.length} 人），可在「投票场次」创建大评审场次`,
    );
  }

  function changePageSize(value: number) {
    setPageSize(value);
    setPage(1);
    localStorage.setItem("judge_list_page_size", String(value));
  }

  function toggleVisible(on: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      visibleJudgeIds.forEach((id) => {
        if (on) next.add(id);
        else next.delete(id);
      });
      return next;
    });
  }

  async function handleFile(file: File) {
    try {
      const rows = await parseSheet(file);
      const valid = rows.filter((r) => r["full_name"]);
      if (valid.length === 0) {
        toast.error("未识别到「姓名」列，请检查表头");
        return;
      }
      setPreview(valid);
      toast.success(`已读取 ${valid.length} 位评委，确认后导入`);
    } catch {
      toast.error("文件解析失败，请上传 Excel 或 CSV");
    }
  }

  async function doImport() {
    setBusy(true);
    try {
      const res = await importFn({
        data: {
          rows: preview.map((r) => ({
            full_name: r["full_name"] ?? "",
            staff_no: r["staff_no"] || null,
            unit: r["unit"] || null,
            title: r["title"] || null,
            phone: r["phone"] || null,
          })),
        },
      });
      setAccounts(res.accounts);
      setPreview([]);
      if (res.failures.length) {
        toast.error(
          `成功 ${res.imported} 位，失败 ${res.failures.length} 位：` +
            res.failures.map((f) => `第${f.row}行 ${f.full_name}`).join("、"),
          { duration: 15000 },
        );
      } else {
        toast.success(`已导入 ${res.imported} 位评委，全部成功`);
      }
      queryClient.invalidateQueries({ queryKey: ["judges"] });
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  }

  async function update(
    id: string,
    patch: {
      committee_role?: "chair" | "vice_chair" | "member";
      group_id?: string | null;
      is_group_leader?: boolean;
      is_committee_member?: boolean;
    },
  ) {
    const { error } = await supabase.from("judges").update(patch).eq("id", id);
    if (error) toast.error(error.message);
    else queryClient.invalidateQueries({ queryKey: ["judges"] });
  }

  function toggleSelect(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function passwordBookHtml(
    entries: { full_name: string; username: string; password: string | null }[],
  ) {
    const esc = (s: string) =>
      s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    const url = esc(loginUrl);
    const rows = entries
      .map(
        (e, i) =>
          `<tbody class="slip"><tr><td>${i + 1}</td><td>${esc(e.full_name)}</td><td>${esc(e.username)}</td><td>${esc(e.password ?? "（未记录）")}</td></tr><tr class="url"><td></td><td colspan="3">评审登录网址：${url}</td></tr></tbody>`,
      )
      .join("");
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>评委密码本</title>
<style>
body{font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;color:#2b2b2b;margin:32px;}
h1{font-size:16px;font-weight:400;letter-spacing:.2em;margin:0 0 24px;}
table{width:100%;border-collapse:collapse;font-size:12px;letter-spacing:.06em;}
th,td{padding:8px 6px;text-align:left;font-weight:400;}
th{border-bottom:1px solid #d9d7d2;}
tbody.slip{break-inside:avoid;page-break-inside:avoid;}
tr.url td{padding-top:0;padding-bottom:12px;border-bottom:1px dashed #9a9893;word-break:break-all;}
@page{margin:16mm;}
</style></head><body>
<h1>评委密码本</h1>
<table><thead><tr><th style="width:48px">序号</th><th style="width:96px">姓名</th><th>用户名</th><th>密码</th></tr></thead>
${rows}</table>
</body></html>`;
  }

  async function batchDelete() {
    const ids = Array.from(selected);
    if (ids.length === 0) {
      toast.error("请先勾选需要删除的评委");
      return;
    }
    const ok = await confirm({
      title: `批量删除 ${ids.length} 位评委`,
      description: "这些评委的登录账号将一并删除，已提交的表决不会被移除，此操作不可恢复。",
      confirmLabel: "确认删除",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    let done = 0;
    let failed = 0;
    for (const id of ids) {
      try {
        await deleteFn({ data: { judgeId: id } });
        done += 1;
      } catch {
        failed += 1;
      }
    }
    setSelected(new Set());
    queryClient.invalidateQueries({ queryKey: ["judges"] });
    setBusy(false);
    if (failed > 0) toast.error(`已删除 ${done} 人，${failed} 人删除失败`);
    else toast.success(`已批量删除 ${done} 位评委`);
  }

  async function printPasswordBook() {
    const ids = Array.from(selected);
    if (ids.length === 0) {
      toast.error("请先勾选需要打印的评委");
      return;
    }
    setBusy(true);
    try {
      const res = await bookFn({ data: { judgeIds: ids } });
      setBook(res.entries);
      const win = window.open("", "_blank", "width=900,height=700");
      if (!win) {
        toast.error("浏览器拦截了打印窗口，请允许弹出窗口后重试");
      } else {
        win.document.write(passwordBookHtml(res.entries));
        win.document.close();
        win.focus();
        setTimeout(() => {
          win.print();
          win.close();
        }, 300);
      }
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  }

  async function exportPasswordBookPdf() {
    const ids = Array.from(selected);
    if (ids.length === 0) {
      toast.error("请先勾选需要导出的评委");
      return;
    }
    setBusy(true);
    try {
      const res = await bookFn({ data: { judgeIds: ids } });
      setBook(res.entries);
      const { buildPasswordBookPdf, downloadBlob } = await import("@/lib/passwordBookPdf");
      const schoolName = (school.data as any)?.name ?? "";
      const blob = await buildPasswordBookPdf(res.entries, { schoolName, loginUrl });
      downloadBlob(blob, `${schoolName}评委密码本_${res.entries.length}人.pdf`);
      toast.success(`已导出 ${res.entries.length} 位评委的密码本 PDF`);
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  }

  async function togglePasswordPolicy(on: boolean) {
    const id = session.data?.schoolId;
    if (!id) return;
    const { error } = await supabase
      .from("schools")
      .update({ allow_judge_password_change: on })
      .eq("id", id);
    if (error) toast.error(error.message);
    else {
      queryClient.invalidateQueries({ queryKey: ["school", id] });
      toast.success(on ? "已允许评委自行修改密码" : "已关闭评委自行修改密码");
    }
  }

  async function savePasswordPolicy(patch: {
    judge_password_length?: number;
    judge_password_charset?: string;
  }) {
    const id = session.data?.schoolId;
    if (!id) return;
    const { error } = await supabase
      .from("schools")
      .update(patch as never)
      .eq("id", id);
    if (error) toast.error(error.message);
    else {
      queryClient.invalidateQueries({ queryKey: ["school", id] });
      toast.success("已更新密码生成规则");
    }
  }


  function exportAccountsDoc() {
    const rows = accounts
      .map(
        (a, i) =>
          `<tr><td>${i + 1}</td><td>${a.full_name}</td><td>${a.username}</td><td>${a.password}</td></tr>`,
      )
      .join("");
    const html = `<html xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"></head><body style="font-family:'Noto Sans SC',SimSun,sans-serif">
<h2 style="font-weight:400;letter-spacing:2px">评委账号密码对照表</h2>
<table border="1" cellspacing="0" cellpadding="6" style="border-collapse:collapse;font-size:12px">
<tr><th>序号</th><th>姓名</th><th>账号</th><th>初始密码</th></tr>${rows}</table>
</body></html>`;
    const blob = new Blob(["\ufeff", html], { type: "application/msword" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "评委账号密码对照表.doc";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Shell nav={ADMIN_NAV}>
      {showSignatures && session.data?.userId && <JudgeSignatureImport judges={judgeList} userId={session.data.userId} schoolName={school.data?.name ?? ""} onClose={() => setShowSignatures(false)} />}
      {slipJudgeId && <JudgeCredentialSlip judgeId={slipJudgeId} schoolName={school.data?.name ?? ""} slug={schoolSlug ?? ""} onClose={() => setSlipJudgeId(null)} />}
      <PageTitle
        title="评委管理"
        description="上传 Excel 或 CSV 名单（需含「姓名」列，可含工号、单位、职称、电话），系统会为每位评委生成账号与一次性密码。"
      />

      <div className="space-y-10">
        <Panel>
          <div className="mb-8">
            <h2 className="mb-4 text-[12px] tracking-[0.2em] text-muted-foreground">
              名单模板栏目（可勾选、可增删）
            </h2>
            <div className="flex flex-wrap gap-x-8 gap-y-3 text-[12px] tracking-[0.1em]">
              {JUDGE_TEMPLATE_FIELDS.map((f) => (
                <label key={f.key} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={f.required}
                    checked={f.required || enabledKeys.includes(f.key)}
                    onChange={(e) =>
                      persist(
                        e.target.checked
                          ? [...enabledKeys, f.key]
                          : enabledKeys.filter((k) => k !== f.key),
                        extraCols,
                      )
                    }
                  />
                  {f.label}
                  {f.required ? <span className="text-muted-foreground">（必填）</span> : null}
                </label>
              ))}
              {extraCols.map((c) => (
                <span key={c} className="flex items-center gap-2">
                  {c}
                  <button
                    className="text-[11px] text-muted-foreground hover:text-destructive"
                    onClick={() =>
                      persist(
                        enabledKeys,
                        extraCols.filter((x) => x !== c),
                      )
                    }
                  >
                    删除
                  </button>
                </span>
              ))}
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-4">
              <input
                value={newCol}
                onChange={(e) => setNewCol(e.target.value)}
                placeholder="新增自定义栏目，如 邮箱"
                className="w-56 border-0 border-b bg-transparent py-1 text-[12px] tracking-[0.1em] focus:outline-none"
              />
              <button
                className="text-[11px] tracking-[0.2em] underline"
                onClick={() => {
                  const name = newCol.trim();
                  if (!name) return;
                  const exists = [
                    ...JUDGE_TEMPLATE_FIELDS.map((f) => f.label),
                    ...extraCols,
                  ].includes(name);
                  if (exists) {
                    toast.error("该栏目已存在");
                    return;
                  }
                  persist(enabledKeys, [...extraCols, name]);
                  setNewCol("");
                }}
              >
                增加栏目
              </button>
              <span className="text-[11px] tracking-[0.16em] text-muted-foreground">
                自定义栏目仅用于线下收集信息，导入时按基础栏目建账号
              </span>
            </div>
          </div>

          <div className="mb-6 flex flex-wrap items-center gap-6 text-[11px] tracking-[0.2em]">
            <button
              className="underline"
              onClick={() => downloadXlsx("评委名单模板.xlsx", templateRows, "评委名单")}
            >
              下载名单模板 XLSX
            </button>
            <button
              className="underline"
              onClick={() => downloadCsv("评委名单模板.csv", templateRows)}
            >
              下载名单模板 CSV
            </button>
            <span className="text-muted-foreground">请保留表头，删除示例行后填写</span>
            <button
              className="underline"
              onClick={() => setShowAdd((v) => !v)}
            >
              {showAdd ? "收起手动新增" : "手动新增评委"}
            </button>
          </div>
          {showAdd ? (
            <div className="mb-8 border border-foreground/20 p-6">
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {(
                  [
                    ["full_name", "姓名（必填）"],
                    ["staff_no", "工号"],
                    ["unit", "单位 / 部门"],
                    ["title", "职称"],
                    ["phone", "电话"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="block">
                    <span className="mb-1 block text-[11px] tracking-[0.16em] text-muted-foreground">
                      {label}
                    </span>
                    <input
                      value={form[key]}
                      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                      className="w-full border-0 border-b bg-transparent py-1 text-[12px] tracking-[0.1em] focus:outline-none"
                    />
                  </label>
                ))}
                <label className="block">
                  <span className="mb-1 block text-[11px] tracking-[0.16em] text-muted-foreground">
                    学科小组
                  </span>
                  <select
                    value={form.group_id}
                    onChange={(e) => setForm({ ...form, group_id: e.target.value })}
                    className="w-full border-0 border-b bg-transparent py-1 text-[12px] focus:outline-none"
                  >
                    <option value="">未分组</option>
                    {(groups.data ?? []).map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] tracking-[0.16em] text-muted-foreground">
                    评委会职务
                  </span>
                  <select
                    value={form.committee_role}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        committee_role: e.target.value as "chair" | "vice_chair" | "member",
                      })
                    }
                    className="w-full border-0 border-b bg-transparent py-1 text-[12px] focus:outline-none"
                  >
                    {Object.entries(COMMITTEE_ROLE_LABELS).map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <Button
                onClick={doCreate}
                disabled={busy}
                className="mt-6 h-10 rounded-none px-8 text-[12px] tracking-[0.2em]"
              >
                新增评委
              </Button>
              <p className="mt-3 text-[11px] tracking-[0.14em] text-muted-foreground">
                提交后自动生成账号与一次性密码，显示在下方对照表中
              </p>
            </div>
          ) : null}
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
            }}
            className="block text-[12px] text-muted-foreground"
          />
          {preview.length > 0 ? (
            <div className="mt-8">
              <div className="mb-4 text-[12px] tracking-[0.16em] text-muted-foreground">
                待导入 {preview.length} 人
              </div>
              <div className="max-h-64 overflow-auto">
                {preview.slice(0, 50).map((r, i) => (
                  <div key={i} className="hairline-t py-2 text-[12px] tracking-[0.1em]">
                    {r["full_name"]}
                    <span className="ml-6 text-muted-foreground">{r["unit"] ?? ""}</span>
                    <span className="ml-6 text-muted-foreground">{r["title"] ?? ""}</span>
                  </div>
                ))}
              </div>
              <Button
                onClick={doImport}
                disabled={busy}
                className="mt-6 h-10 rounded-none px-8 text-[12px] tracking-[0.2em]"
              >
                确认导入
              </Button>
            </div>
          ) : null}

          {accounts.length > 0 ? (
            <div className="mt-8 border border-foreground/30 p-6">
              <p className="no-print text-[12px] tracking-[0.12em]">
                以下账号密码仅显示一次，请立即导出或打印保存。
              </p>
              <div className="print-area mt-6">
                <h3 className="mb-6 text-[14px] tracking-[0.2em]">评委账号密码对照表</h3>
                <table className="w-full border-collapse text-[12px] tracking-[0.1em]">
                  <thead>
                    <tr>
                      <th className="hairline-b py-2 text-left font-normal text-muted-foreground">
                        序号
                      </th>
                      <th className="hairline-b py-2 text-left font-normal text-muted-foreground">
                        姓名
                      </th>
                      <th className="hairline-b py-2 text-left font-normal text-muted-foreground">
                        账号
                      </th>
                      <th className="hairline-b py-2 text-left font-normal text-muted-foreground">
                        初始密码
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {accounts.map((a, i) => (
                      <tr key={a.username}>
                        <td className="hairline-b py-2">{i + 1}</td>
                        <td className="hairline-b py-2">{a.full_name}</td>
                        <td className="hairline-b py-2">{a.username}</td>
                        <td className="hairline-b py-2">{a.password}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="no-print mt-6 flex flex-wrap gap-6 text-[11px] tracking-[0.2em]">
                <button className="underline" onClick={exportAccountsDoc}>
                  导出 DOC
                </button>
                <button className="underline" onClick={() => window.print()}>
                  打印 / 存为 PDF
                </button>
                <button
                  className="underline"
                  onClick={() =>
                    downloadCsv("评委账号.csv", [
                      ["姓名", "账号", "密码"],
                      ...accounts.map((a) => [a.full_name, a.username, a.password]),
                    ])
                  }
                >
                  导出表格
                </button>
                <button
                  className="underline"
                  onClick={() => {
                    navigator.clipboard.writeText(
                      accounts.map((a) => `${a.full_name} ${a.username} ${a.password}`).join("\n"),
                    );
                    toast.success("已复制");
                  }}
                >
                  复制全部
                </button>
                <button className="underline" onClick={() => setAccounts([])}>
                  我已保存
                </button>
              </div>
            </div>
          ) : null}
        </Panel>

        <Panel>
          <div className="no-print mb-6 flex flex-wrap items-center gap-6">
            <h2 className="text-[12px] tracking-[0.2em] text-muted-foreground">
              评委名单（{judgeList.length}）
            </h2>
            {signatureOn ? <Button variant="outline" onClick={() => setShowSignatures(true)} disabled={!session.data?.isAdmin || !judgeList.length}>签到表签名管理</Button> : null}
            <label className="flex items-center gap-2 text-[11px] tracking-[0.16em] text-muted-foreground">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={(e) => toggleVisible(e.target.checked)}
              />
              全选本页
            </label>
            <button
              className="text-[11px] tracking-[0.2em] underline disabled:text-muted-foreground"
              onClick={printPasswordBook}
              disabled={busy || selected.size === 0}
            >
              打印密码本（已选 {selected.size} 人）
            </button>
            <button
              className="text-[11px] tracking-[0.2em] underline disabled:text-muted-foreground"
              onClick={exportPasswordBookPdf}
              disabled={busy || selected.size === 0}
            >
              导出密码本 PDF
            </button>
            <button
              className="text-[11px] tracking-[0.2em] text-destructive underline disabled:text-muted-foreground"
              onClick={batchDelete}
              disabled={busy || selected.size === 0}
            >
              批量删除（已选 {selected.size} 人）
            </button>
            <label className="ml-auto flex items-center gap-2 text-[11px] tracking-[0.16em] text-muted-foreground">
              <input
                type="checkbox"
                checked={!!school.data?.allow_judge_password_change}
                onChange={(e) => togglePasswordPolicy(e.target.checked)}
              />
              允许评委自行修改密码
            </label>
            <span className="text-[11px] tracking-[0.16em] text-muted-foreground">密码：8 位数字+字母</span>

            <label className="flex items-center gap-2 text-[11px] tracking-[0.16em] text-muted-foreground">
              每页
              <select
                aria-label="每页显示评委数量"
                value={pageSize}
                onChange={(event) => changePageSize(Number(event.target.value))}
                className="border-0 border-b bg-transparent px-1 py-1 text-[11px] text-foreground focus:outline-none"
              >
                {JUDGE_PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>{size}</option>
                ))}
              </select>
              人
            </label>
          </div>
          <div className="no-print space-y-4">
            {visibleJudges.map((j) => (
              <div
                key={j.id}
                className="hairline-t flex flex-wrap items-center gap-6 pt-4 text-[12px] tracking-[0.1em]"
              >
                <input
                  type="checkbox"
                  checked={selected.has(j.id)}
                  onChange={(e) => toggleSelect(j.id, e.target.checked)}
                />
                <span className="w-20">{j.full_name}</span>
                <span className="w-40 text-muted-foreground">{j.unit ?? "—"}</span>
                <span className="w-32 text-muted-foreground">{j.username}</span>
                {signatureOn ? <span className="text-xs text-muted-foreground">{signatureStatus.isError ? "签名状态读取失败" : signatureStatus.isPending ? "签名状态读取中" : signatureIds.has(j.id) ? "签名已绑定" : "未绑定签名"}</span> : null}
                <Button variant="outline" size="sm" disabled={!schoolSlug} onClick={() => setSlipJudgeId(j.id)} aria-label={`查看${j.full_name}的应急凭条`}><QrCode /> 应急凭条</Button>
                <select
                  value={j.committee_role}
                  onChange={(e) =>
                    update(j.id, {
                      committee_role: e.target.value as "chair" | "vice_chair" | "member",
                    })
                  }
                  className="border-0 border-b bg-transparent py-1 text-[12px] focus:outline-none"
                >
                  {Object.entries(COMMITTEE_ROLE_LABELS).map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
                <select
                  value={j.group_id ?? ""}
                  onChange={(e) => update(j.id, { group_id: e.target.value || null })}
                  className="border-0 border-b bg-transparent py-1 text-[12px] focus:outline-none"
                >
                  <option value="">未分组</option>
                  {(groups.data ?? []).map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-2 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={j.is_group_leader}
                    onChange={(e) => update(j.id, { is_group_leader: e.target.checked })}
                  />
                  组长
                </label>
                <label className="flex items-center gap-2 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={!!(j as any).is_committee_member}
                    onChange={(e) => update(j.id, { is_committee_member: e.target.checked })}
                  />
                  加入委员会
                </label>
                <button
                  className="ml-auto text-[11px] tracking-[0.16em] text-muted-foreground hover:text-destructive"
                  onClick={async () => {
                    const ok = await confirm({
                      title: `删除评委「${j.full_name}」`,
                      description: "该评委的登录账号将一并删除，此操作不可恢复。",
                      confirmLabel: "确认删除",
                      destructive: true,
                    });
                    if (!ok) return;
                    try {
                      await deleteFn({ data: { judgeId: j.id } });
                      toast.success("已删除");
                      queryClient.invalidateQueries({ queryKey: ["judges"] });
                    } catch (e) {
                      toast.error((e as Error).message);
                    }
                  }}
                >
                删除
                </button>
              </div>
            ))}
          </div>

          {judgeList.length > 0 ? (
            <div className="no-print mt-8 flex flex-wrap items-center justify-between gap-4 border-t pt-5 text-[11px] tracking-[0.12em] text-muted-foreground">
              <span>
                显示第 {pageStart + 1}–{Math.min(pageStart + pageSize, judgeList.length)} 人，共 {judgeList.length} 人
              </span>
              <div className="flex items-center gap-4">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-none px-4 text-[11px]"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                >
                  上一页
                </Button>
                <span className="tabular-nums">第 {currentPage} / {totalPages} 页</span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-none px-4 text-[11px]"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
                >
                  下一页
                </Button>
              </div>
            </div>
          ) : null}

          {book.length > 0 ? (
            <div className="no-print mt-10">
              <div className="mb-6 flex items-center gap-6">
                <h3 className="text-[14px] tracking-[0.2em]">评委密码本预览</h3>
                <button
                  className="text-[11px] tracking-[0.2em] underline"
                  onClick={() => setBook([])}
                >
                  关闭
                </button>
              </div>
              <table className="w-full border-collapse text-[12px] tracking-[0.1em]">
                <thead>
                  <tr>
                    <th className="hairline-b py-2 text-left font-normal">序号</th>
                    <th className="hairline-b py-2 text-left font-normal">姓名</th>
                    <th className="hairline-b py-2 text-left font-normal">用户名</th>
                    <th className="hairline-b py-2 text-left font-normal">密码</th>
                  </tr>
                </thead>
                <tbody>
                  {book.flatMap((e, i) => [
                    <tr key={e.username}>
                      <td className="py-2">{i + 1}</td>
                      <td className="py-2">{e.full_name}</td>
                      <td className="py-2">{e.username}</td>
                      <td className="py-2">{e.password ?? "（未记录）"}</td>
                    </tr>,
                    <tr key={`${e.username}-url`}>
                      <td className="border-b border-dashed border-border pb-3" />
                      <td
                        colSpan={3}
                        className="break-all border-b border-dashed border-border pb-3 text-muted-foreground"
                      >
                        评审登录网址：{loginUrl}
                      </td>
                    </tr>,
                  ])}
                </tbody>
              </table>
            </div>
          ) : null}
        </Panel>

        <Panel>
          <h2 className="mb-2 text-[12px] tracking-[0.2em] text-muted-foreground">
            大评审委员会（{committeeMembers.length}）
          </h2>
          <p className="mb-6 text-[11px] leading-loose tracking-[0.12em] text-muted-foreground">
            在上方评委名单中勾选「加入委员会」后，该评委会出现在下方名册，可在此指定职务或移出。学科组线下推荐完成后，由大评审委员会对推荐通过人员进行线上投票。
          </p>
          <div className="mb-5 flex flex-wrap items-center gap-6 text-[11px] tracking-[0.16em] text-muted-foreground">
            <input
              value={committeeSearch}
              onChange={(e) => {
                setCommitteeSearch(e.target.value);
                setCommitteePage(1);
              }}
              placeholder="搜索姓名"
              className="w-40 border-0 border-b bg-transparent py-1 text-[12px] text-foreground focus:outline-none"
            />
            <select
              aria-label="按学科小组筛选委员会成员"
              value={committeeGroup}
              onChange={(e) => {
                setCommitteeGroup(e.target.value);
                setCommitteePage(1);
              }}
              className="border-0 border-b bg-transparent py-1 text-[11px] text-foreground focus:outline-none"
            >
              <option value="">全部学科小组</option>
              {(groups.data ?? []).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <span>
              主任 {roleCount("chair")} · 副主任 {roleCount("vice_chair")} · 委员{" "}
              {roleCount("member")}
            </span>
            <label className="ml-auto flex items-center gap-2">
              每页
              <select
                aria-label="每页显示委员会成员数量"
                value={committeePageSize}
                onChange={(event) => changeCommitteePageSize(Number(event.target.value))}
                className="border-0 border-b bg-transparent px-1 py-1 text-[11px] text-foreground focus:outline-none"
              >
                {JUDGE_PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
              人
            </label>
          </div>
          {committeeFiltered.length === 0 ? (
            <p className="text-[11px] tracking-[0.12em] text-muted-foreground">
              尚无委员会成员，请先在上方评委名单中勾选「加入委员会」。
            </p>
          ) : (
            <div className="space-y-3">
              {visibleCommittee.map((j) => (
                <div
                  key={j.id}
                  className="hairline-t flex flex-wrap items-center gap-6 pt-3 text-[12px] tracking-[0.1em]"
                >
                  <span className="w-20">{j.full_name}</span>
                  <span className="w-40 text-muted-foreground">{j.unit ?? "—"}</span>
                  <span className="w-32 text-muted-foreground">
                    {(groups.data ?? []).find((g) => g.id === j.group_id)?.name ?? "未分组"}
                  </span>
                  <select
                    aria-label="委员会职务"
                    value={j.committee_role}
                    onChange={(e) =>
                      update(j.id, {
                        committee_role: e.target.value as "chair" | "vice_chair" | "member",
                      })
                    }
                    className="border-0 border-b bg-transparent py-1 text-[12px] focus:outline-none"
                  >
                    {Object.entries(COMMITTEE_ROLE_LABELS).map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <button
                    className="ml-auto text-[11px] tracking-[0.16em] text-muted-foreground hover:text-destructive"
                    onClick={async () => {
                      const ok = await confirm({
                        title: `将「${j.full_name}」移出大评审委员会`,
                        description: "移出后该评委不再参与大评审场次投票，评委身份保留。",
                        confirmLabel: "确认移出",
                        destructive: true,
                      });
                      if (!ok) return;
                      await update(j.id, { is_committee_member: false });
                      toast.success("已移出委员会");
                    }}
                  >
                    移出
                  </button>
                </div>
              ))}
            </div>
          )}
          {committeeFiltered.length > 0 ? (
            <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t pt-5 text-[11px] tracking-[0.12em] text-muted-foreground">
              <span>
                显示第 {committeeStart + 1}–
                {Math.min(committeeStart + committeePageSize, committeeFiltered.length)} 人，共{" "}
                {committeeFiltered.length} 人
              </span>
              <div className="flex items-center gap-4">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-none px-4 text-[11px]"
                  disabled={committeeCurrentPage <= 1}
                  onClick={() => setCommitteePage((value) => Math.max(1, value - 1))}
                >
                  上一页
                </Button>
                <span className="tabular-nums">
                  第 {committeeCurrentPage} / {committeeTotalPages} 页
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-none px-4 text-[11px]"
                  disabled={committeeCurrentPage >= committeeTotalPages}
                  onClick={() =>
                    setCommitteePage((value) => Math.min(committeeTotalPages, value + 1))
                  }
                >
                  下一页
                </Button>
              </div>
            </div>
          ) : null}
          <div className="mt-8 flex flex-wrap items-center gap-6">
            <Button
              onClick={confirmCommittee}
              className="h-10 rounded-none px-8 text-[12px] tracking-[0.2em]"
            >
              确认组建大评审委员会
            </Button>
            <span className="text-[11px] tracking-[0.12em] text-muted-foreground">
              确认后即可在「投票场次」创建大评审场次，仅委员会成员可投票。
            </span>
          </div>
        </Panel>
      </div>
      {dialog}
    </Shell>
  );
}
