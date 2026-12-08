import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Copy, Printer, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { getJudgePasswordBook } from "@/lib/admin.functions";
import { schoolLoginAddress } from "@/lib/meetingProgress";
import { escapeHtml, openPrintWindow, printDocumentHtml } from "@/lib/print";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";

export function JudgeCredentialSlip({ judgeId, schoolName, slug, onClose }: { judgeId: string; schoolName: string; slug: string; onClose: () => void }) {
  const readBook = useServerFn(getJudgePasswordBook);
  const [entry, setEntry] = useState<{ full_name: string; username: string; password: string | null } | null>(null);
  const [qr, setQr] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setEntry(null); setError(""); setQr("");
    async function load() {
      try {
        const address = schoolLoginAddress(window.location.origin, slug);
        const [result, QRCode] = await Promise.all([readBook({ data: { judgeIds: [judgeId] } }), import("qrcode")]);
        const person = result.entries[0];
        if (!person) throw new Error("评委不存在或无权读取凭条");
        const image = await QRCode.toDataURL(address, { width: 240, margin: 2, errorCorrectionLevel: "M" });
        if (active) { setEntry(person); setUrl(address); setQr(image); }
      } catch (e) { if (active) setError(e instanceof Error ? e.message : "读取失败，请重试"); }
    }
    void load();
    return () => { active = false; };
  }, [judgeId, slug, attempt, readBook]);
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); toast.success("已复制"); }
    catch { toast.error("无法复制，请手动选择文字"); }
  }
  function print() {
    if (!entry || !qr) return;
    const body = `<h1>${escapeHtml(schoolName)}</h1><h2>${escapeHtml(entry.full_name)} · 评审登录凭条</h2><p>登录名：${escapeHtml(entry.username)}</p><p>密码：${escapeHtml(entry.password ?? "未记录，请联系管理员")}</p><p>评审登录网址：${escapeHtml(url)}</p><img width="180" height="180" src="${qr}" alt="学校登录二维码" />`;
    if (!openPrintWindow(printDocumentHtml({ title: "评委个人登录凭条", body }))) toast.error("请允许打印窗口后重试");
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-auto">
      <DialogTitle>评委个人应急凭条</DialogTitle>
      <DialogDescription>{schoolName}</DialogDescription>
      {error ? <div role="alert" className="space-y-3"><p className="text-destructive">{error}</p><Button variant="outline" onClick={() => setAttempt(n => n + 1)}><RotateCw /> 重试</Button></div> : !entry ? <p role="status">正在读取凭条…</p> : <>
        <h3 className="text-xl">{entry.full_name}</h3>
        <dl className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><dt className="text-muted-foreground">登录名</dt><dd className="flex items-center gap-2"><span className="break-all font-mono">{entry.username}</span><Button variant="ghost" size="icon" title="复制登录名" aria-label="复制登录名" onClick={() => void copy(entry.username)}><Copy /></Button></dd></div>
          <div className="flex flex-wrap items-center justify-between gap-2"><dt className="text-muted-foreground">密码</dt><dd className="flex items-center gap-2"><span className="font-mono text-lg">{entry.password ?? "未记录"}</span><Button variant="ghost" size="icon" title="复制密码" aria-label="复制密码" disabled={!entry.password} onClick={() => { if (entry.password) void copy(entry.password); }}><Copy /></Button></dd></div>
        </dl>
        {!entry.password && <p className="text-sm text-destructive">密码未记录或已由评委修改，请联系管理员处理。</p>}
        <img src={qr} alt="学校评审登录二维码" width={240} height={240} className="mx-auto" />
        <p className="break-all text-center text-sm text-muted-foreground">{url}</p>
        <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={() => void copy(url)}><Copy /> 复制网址</Button><Button onClick={print}><Printer /> 打印单人凭条</Button></div>
      </>}
    </DialogContent>
  </Dialog>;
}