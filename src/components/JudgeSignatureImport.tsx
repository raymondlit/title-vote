import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchSignatures, fetchSignatureStatus, removeSignature, saveSignatures } from "@/lib/judgeSignature";
import { innerCellBounds, layoutProblem, signatureDraftProblem, type SignatureDraft, type SignatureGrid, type SignatureJudge, type TableLayout } from "@/lib/signatureImport";
import { downloadSignatureSheetPdf, downloadSignatureSheetWord, downloadSignatureSheetXlsx, printSignatureSheet } from "@/lib/signatureSheet";
import type { ScanPage, openSignatureFile } from "@/lib/signatureScan";
import { useConfirm } from "@/components/ConfirmDialog";

const DEFAULT_LAYOUT: TableLayout = { top: 20, bottom: 90, left: 60, right: 95, nameLeft: 15, nameRight: 35, rows: 10 };
const POSITION_FIELDS = [{ key: "top", label: "首位签名上边界" }, { key: "bottom", label: "末位签名下边界" }, { key: "nameLeft", label: "姓名列左边界" }, { key: "nameRight", label: "姓名列右边界" }, { key: "left", label: "签名列左边界" }, { key: "right", label: "签名列右边界" }] as const;

function previewFrame(page: ScanPage, layout: TableLayout, boundaries: number[] | null, grid: SignatureGrid | null, index: number) {
  const top = boundaries?.[index] ?? layout.top + (layout.bottom-layout.top)*index/layout.rows;
  const bottom = boundaries?.[index+1] ?? layout.top + (layout.bottom-layout.top)*(index+1)/layout.rows;
  const fallback = { left: layout.left, width: layout.right-layout.left, top, height: bottom-top };
  const cell = grid ? innerCellBounds(grid, index, 3) : null;
  if (!cell) return fallback;
  return { left: cell.left/page.canvas.width*100, width: (cell.right-cell.left+1)/page.canvas.width*100, top: cell.top/page.canvas.height*100, height: (cell.bottom-cell.top+1)/page.canvas.height*100 };
}

export function JudgeSignatureImport({ judges, userId, schoolName = "", onClose }: { judges: SignatureJudge[]; userId: string; schoolName?: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const documentRef = useRef<Awaited<ReturnType<typeof openSignatureFile>> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const [page, setPage] = useState<ScanPage | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [fileName, setFileName] = useState("");
  const [layout, setLayout] = useState(DEFAULT_LAYOUT);
  const [boundaries, setBoundaries] = useState<number[] | null>(null);
  const [grid, setGrid] = useState<SignatureGrid | null>(null);
  const [rows, setRows] = useState<SignatureDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [ocrWarning, setOcrWarning] = useState(false);
  const [existingImage, setExistingImage] = useState<{ id: string; data: string } | null>(null);
  const statusKey = ["judge-signature-status", userId, judges.map((j) => j.id)];
  const status = useQuery({ queryKey: statusKey, queryFn: () => fetchSignatureStatus(judges.map((j) => j.id)) });
  const boundIds = new Set((status.data ?? []).map((s) => s.judge_id));
  const checked = rows.filter((r) => r.confirmed);
  const saveProblem = signatureDraftProblem(checked, judges);
  const isLocked = busy;

  useEffect(() => () => { abortRef.current?.abort(); documentRef.current?.destroy(); }, []);

  async function showPage(number: number, doc = documentRef.current) {
    if (!doc) return;
    const scan = await import("@/lib/signatureScan");
    const next = await doc.getPage(number);
    const found = scan.detectSignatureLayout(next.canvas);
    setPage(next); setPageNumber(number);
    setLayout(found?.layout ?? DEFAULT_LAYOUT); setBoundaries(found?.boundaries ?? null); setGrid(found?.grid ?? null);
    setProgress(found ? `已按表格线内缘定位，本页 ${found.layout.rows} 人；裁切时会自动去除残留横线、竖线。` : "未能可靠定位表格，请调整边界和本页人数后裁切。照片请先转正，避免歪斜。" );
  }

  async function openFile(file: File) {
    if (lock.current) return;
    if (rows.length && !await confirm({ title: "更换签到表", description: "当前尚未保存的核对结果将清空，已绑定签名不受影响。", confirmLabel: "更换" })) return;
    lock.current = true; setBusy(true); setError(""); setProgress("正在打开签到表…");
    try {
      const scan = await import("@/lib/signatureScan");
      const doc = await scan.openSignatureFile(file);
      try { await showPage(1, doc); } catch (e) { doc.destroy(); throw e; }
      documentRef.current?.destroy(); documentRef.current = doc;
      setPageCount(doc.count); setFileName(file.name); setRows([]); setOcrWarning(false);
    } catch (e) { setError(e instanceof Error ? e.message : "无法打开签到表，请检查文件"); }
    finally { lock.current = false; setBusy(false); }
  }

  async function changePage(number: number) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try { await showPage(number); } catch { setError("本页打开失败，请重试"); }
    finally { lock.current = false; setBusy(false); }
  }

  async function extract() {
    if (!page || lock.current) return;
    const issue = layoutProblem(layout); if (issue) { setError(issue); return; }
    if (rows.some((r) => r.page === pageNumber) && !await confirm({ title: "重新裁切本页", description: "本页未保存的匹配与核对将重置，其他页不变。", confirmLabel: "重新裁切" })) return;
    lock.current = true; setBusy(true); setError("");
    const controller = new AbortController(); abortRef.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 120_000);
    try {
      const scan = await import("@/lib/signatureScan");
      const result = await scan.scanSignatureRows(page,pageNumber,layout,judges,boundaries,setProgress,controller.signal,grid);
      setRows((previous) => [...previous.filter((r) => r.page !== pageNumber), ...result.rows].sort((a,b) => a.page-b.page || a.row-b.row));
      setOcrWarning(result.ocrFailed);
      setProgress(`已裁切本页 ${result.rows.length} 行。请逐人核对姓名、账号和手迹，再勾选确认。`);
    } catch (e) { setError(controller.signal.aborted ? "识别已取消或超时，可调整范围后重试" : e instanceof Error ? e.message : "裁切失败，请重试"); }
    finally { window.clearTimeout(timer); abortRef.current = null; lock.current = false; setBusy(false); }
  }

  const save = useMutation({ mutationFn: async () => {
    if (status.isError || !status.data) throw new Error("签名状态未加载，请先重试");
    const issue = signatureDraftProblem(checked,judges); if (issue) throw new Error(issue);
    const overwrite = checked.filter((r) => boundIds.has(r.judgeId));
    if (overwrite.length && !await confirm({ title: "更换已绑定签名", description: `${overwrite.length} 位评委已有签名，本次将更换。历史已提交选票的签名不变。`, confirmLabel: "确认更换" })) return false;
    await saveSignatures(checked.map((r) => ({ judgeId:r.judgeId, signatureData:r.image })),userId);
    return true;
  }, onSuccess: async (saved) => {
    if (!saved) return;
    setExistingImage(null);
    setRows((previous) => previous.filter((r) => !checked.some((c) => c.key === r.key)));
    await queryClient.invalidateQueries({ queryKey:["judge-signature-status"] });
    toast.success(`已绑定 ${checked.length} 位评委签名`);
  }, onError: (e) => setError(e instanceof Error ? e.message : "绑定失败，核对结果已保留，请重试") });

  const view = useMutation({ mutationFn: async (id: string) => {
    const data = await fetchSignatures([id]);
    if (!data[0]) throw new Error("签名不存在，请刷新状态");
    return { id, data:data[0].signature_data };
  }, onSuccess: setExistingImage, onError: () => setError("签名读取失败，请重试") });
  const remove = useMutation({ mutationFn: async (id: string) => {
    if (!await confirm({ title:"解除签名绑定", description:"该评委暂时不能授权使用此签名，历史选票签名不变。", confirmLabel:"解除绑定" })) return false;
    await removeSignature(id); return true;
  }, onSuccess: async (removed) => { if (removed) { setExistingImage(null); await queryClient.invalidateQueries({ queryKey:["judge-signature-status"] }); toast.success("签名绑定已解除"); } }, onError: () => setError("解除失败，请重试") });
  const writing = save.isPending || remove.isPending;
  const disabled = isLocked || writing;
  function patchRow(key: string, patch: Partial<SignatureDraft>) { setRows((previous) => previous.map((r) => r.key === key ? { ...r,...patch } : r)); }

  async function exportSheet(kind: "pdf" | "word" | "xlsx" | "print") {
    if (!judges.length || exporting) return;
    setError("");
    if (kind === "print") {
      if (!printSignatureSheet(judges, schoolName)) toast.error("浏览器拦截了打印窗口，请允许弹窗或改用下载 PDF");
      return;
    }
    if (kind === "word") { downloadSignatureSheetWord(judges, schoolName); toast.success("评委签到表 Word 已下载"); return; }
    setExporting(true);
    try {
      if (kind === "pdf") { await downloadSignatureSheetPdf(judges, schoolName); toast.success("评委签到表 PDF 已下载"); }
      else { await downloadSignatureSheetXlsx(judges, schoolName); toast.success("评委签到表 Excel 已下载"); }
    } catch (e) { setError(e instanceof Error ? e.message : "签到表生成失败，请重试"); }
    finally { setExporting(false); }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !disabled) onClose(); }}>
    <DialogContent className="max-h-[92dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-none sm:max-w-6xl" onPointerDownOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => { if (disabled) e.preventDefault(); }}>
      <DialogHeader><DialogTitle>签到表签名管理</DialogTitle><DialogDescription>先按当前评委顺序下载标准四列签到表（序号、姓名、单位、签名）供现场手签，再上传扫描件自动裁切并核对绑定。原表在浏览器本地处理，仅经确认的签名保存到评委账号。</DialogDescription></DialogHeader>
      {dialog}
      <div className="space-y-6 text-sm">
        <section className="space-y-3 border p-4">
          <div className="space-y-1">
            <h3 className="font-medium">第一步：评委签到表下载</h3>
            <p className="text-xs text-muted-foreground">按当前设置的评委顺序与姓名生成（共 {judges.length} 位评委），统一表头为「序号、姓名、单位、签名」。下载 PDF 打印签字后，扫描回传可直接自动定位裁切。</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => void exportSheet("pdf")} disabled={!judges.length || exporting}>{exporting ? "正在生成…" : "下载签到表 PDF"}</Button>
            <Button variant="outline" onClick={() => void exportSheet("print")} disabled={!judges.length || exporting}>直接打印签到表</Button>
            <Button variant="outline" onClick={() => void exportSheet("word")} disabled={!judges.length || exporting}>下载 Word</Button>
            <Button variant="outline" onClick={() => void exportSheet("xlsx")} disabled={!judges.length || exporting}>下载 Excel</Button>
          </div>
        </section>
        <section className="space-y-3 border-t pt-5">
          <h3 className="font-medium">第二步：上传已签签到表并识别核对</h3>
          <label className="block space-y-2"><span>上传签到表（PDF / JPG / PNG，最多 20MB、20 页）</span><Input aria-label="上传签到表" type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={disabled} onChange={(e) => { const file=e.target.files?.[0]; e.target.value=""; if (file) void openFile(file); }} /></label>
        </section>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {progress && <p role="status" className="text-muted-foreground">{progress}</p>}
        {page && <>
          <div className="flex flex-wrap items-center gap-4"><span className="min-w-0 break-all">{fileName}</span><label>查看页码 <select aria-label="签到表页码" disabled={disabled} value={pageNumber} onChange={(e) => void changePage(Number(e.target.value))} className="border bg-background p-2">{Array.from({length:pageCount},(_,i) => <option key={i} value={i+1}>{i+1} / {pageCount}</option>)}</select></label></div>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
            <div className="relative self-start overflow-hidden border bg-background" aria-label="原表裁切预览">
              <img src={page.preview} alt="签到表原图" width={page.canvas.width} height={page.canvas.height} className="h-auto w-full" />
              {!layoutProblem(layout) && Array.from({length:layout.rows},(_,i) => {
                const frame = previewFrame(page, layout, boundaries, grid, i);
                return <div key={i} className="pointer-events-none absolute border border-primary bg-primary/10" style={{left:`${frame.left}%`,width:`${frame.width}%`,top:`${frame.top}%`,height:`${frame.height}%`}}><span className="bg-background/90 px-1 text-xs text-foreground">{i+1}</span></div>;
              })}
            </div>
            <div className="space-y-3"><h3 className="font-medium">校准裁切范围</h3><p className="text-xs text-muted-foreground">边界为相对原图的百分比；不含表头。识别出的不等高行可直接裁切，修改范围后按人数均分。</p>
              <label className="block">本页人数（不含表头）<Input aria-label="本页人数（不含表头）" type="number" min={1} max={100} value={layout.rows} disabled={disabled} onChange={(e) => { setLayout({...layout,rows:Number(e.target.value)}); setBoundaries(null); setGrid(null); }} /></label>
              {POSITION_FIELDS.map(({key,label}) => <label key={key} className="block text-xs">{label}（%）<Input aria-label={label} type="number" min={0} max={100} step={0.1} value={Math.round(layout[key]*10)/10} disabled={disabled} onChange={(e) => { setLayout({...layout,[key]:Number(e.target.value)}); setBoundaries(null); setGrid(null); }} /></label>)}
              <Button onClick={() => void extract()} disabled={disabled}>识别并裁切本页签名</Button>
              {busy && abortRef.current && <Button variant="outline" onClick={() => abortRef.current?.abort()}>取消识别</Button>}
            </div>
          </div>
        </>}
        {ocrWarning && <p className="text-muted-foreground">姓名自动识别暂不可用，签名已裁切。请根据原图手动选择对应账号，不能按行号直接绑定。</p>}
        {rows.length>0 && <section className="space-y-3"><h3 className="font-medium">待核对签名（{rows.length} 行，已核对 {checked.length} 行）</h3><p className="text-xs text-muted-foreground">自动匹配仅供参考；同名或无法识别的姓名须手动选择。空签名不能保存，可重新校准裁切。未勾选行不会绑定。</p>
          {rows.map((r) => <div key={r.key} data-testid={`signature-row-${r.page}-${r.row}`} className="grid gap-3 border p-4 sm:grid-cols-[120px_160px_minmax(0,1fr)_auto] sm:items-center">
            <div><p>第 {r.page} 页 · 第 {r.row} 行</p><p className="break-all text-xs text-muted-foreground">识别姓名：{r.name || "未识别"}</p></div>
            <div className="flex h-16 items-center justify-center border bg-background">{r.image ? <img src={r.image} alt={`第${r.page}页第${r.row}行签名`} width={150} height={60} className="max-h-14 w-auto max-w-full object-contain dark:invert" /> : <span className="text-xs text-destructive">未检测到签名笔迹</span>}</div>
            <label className="min-w-0 text-xs">匹配评委账号<select aria-label={`第${r.page}页第${r.row}行评委账号`} value={r.judgeId} disabled={disabled} className="mt-1 block w-full min-w-0 border bg-background p-2" onChange={(e) => patchRow(r.key,{judgeId:e.target.value,confirmed:false})}><option value="">请选择评委（须核对姓名与账号）</option>{judges.map((j) => <option key={j.id} value={j.id}>{j.full_name} · {j.username ?? "无账号"} · {j.unit ?? "未填单位"}{boundIds.has(j.id) ? "（已有签名）" : ""}</option>)}</select></label>
            <label className="flex items-center gap-2"><input type="checkbox" aria-label={`确认第${r.page}页第${r.row}行签名匹配`} checked={r.confirmed} disabled={disabled || !r.image || !r.judgeId} onChange={(e) => patchRow(r.key,{confirmed:e.target.checked})} />已逐人核对</label>
          </div>)}
          {checked.length>0 && saveProblem && <p role="alert" className="text-destructive">{saveProblem}</p>}
          <Button onClick={() => { setError(""); save.mutate(); }} disabled={disabled || !!saveProblem || !status.data || status.isError}>{save.isPending ? "正在绑定…" : `确认绑定已核对的 ${checked.length} 位评委`}</Button>
        </section>}
        <section className="space-y-3 border-t pt-5"><h3 className="font-medium">已绑定签名（{boundIds.size} 人）</h3>
          {status.isError && <p role="alert">签名状态加载失败。<Button variant="outline" onClick={() => void status.refetch()}>重试签名状态</Button></p>}
          {status.isPending && <p>正在读取签名状态…</p>}
          <div className="flex flex-wrap gap-3">{judges.filter((j) => boundIds.has(j.id)).map((j) => <Button key={j.id} variant="outline" disabled={disabled || view.isPending} onClick={() => view.mutate(j.id)}>查看{j.full_name}的签名</Button>)}</div>
          {existingImage && <div className="flex flex-wrap items-center gap-4 border p-4"><span>{judges.find((j) => j.id===existingImage.id)?.full_name}</span><img src={existingImage.data} alt="已绑定的手写签名" width={180} height={60} className="h-16 w-44 object-contain dark:invert" /><Button variant="outline" disabled={disabled} onClick={() => remove.mutate(existingImage.id)}>解除此签名绑定</Button></div>}
        </section>
        <div className="flex justify-end"><Button variant="outline" disabled={disabled} onClick={onClose}>关闭核对工作台</Button></div>
      </div>
    </DialogContent>
  </Dialog>;
}