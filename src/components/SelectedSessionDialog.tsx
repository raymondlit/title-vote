import { useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { selectedSessionPayload, type SelectedCandidate } from "@/lib/selectedSession";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { JudgeListPreview } from "@/components/JudgeListPreview";
import type { Tables } from "@/integrations/supabase/types";

export function SelectedSessionDialog({ schoolId, schoolName, categoryName, candidates, onClose, onCreated }: {
  schoolId: string; schoolName: string; categoryName: string; candidates: SelectedCandidate[];
  onClose: () => void; onCreated: () => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState(`${schoolName}${new Date().getFullYear()}年${categoryName}职称评审推荐`);
  const [quota, setQuota] = useState("");
  const [pool, setPool] = useState(candidates);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [created, setCreated] = useState<Tables<"vote_sessions"> | null>(null);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState("");

  async function create() {
    if (inFlight.current || created) return;
    setError("");
    try {
      const ids = pool.map((c) => c.id);
      selectedSessionPayload(schoolId, title, quota, ids, pool);
      inFlight.current = true;
      setBusy(true);
      const { data: fresh, error: readError } = await supabase.from("candidates")
        .select("id, school_id, category_id, full_name").eq("school_id", schoolId).in("id", ids);
      if (readError) throw readError;
      const payload = selectedSessionPayload(schoolId, title, quota, ids, fresh ?? []);
      if (payload.category_id !== pool[0]?.category_id) throw new Error("所选人员的评审类别已变化，请重新勾选");
      const { data, error: writeError } = await supabase.from("vote_sessions").insert(payload).select("*").single();
      if (writeError) throw writeError;
      if (!data) throw new Error("未收到场次创建结果，请前往场次管理核对");
      setCreated(data);
      onCreated();
      for (const key of ["admin-sessions", "result-sessions", "vote-sessions"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      toast.success(`已为所选 ${ids.length} 人创建未开始场次`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "创建失败，请稍后重试");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <>
    <Dialog open={!preview} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-none sm:max-w-xl" onEscapeKeyDown={(e) => { if (busy) e.preventDefault(); }} onPointerDownOutside={(e) => { if (busy) e.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle className="font-normal tracking-normal">{created ? "场次已创建" : `为所选 ${pool.length} 人发起投票场次`}</DialogTitle>
          <DialogDescription>{created ? "场次尚未开启，可先核对名单，再前往场次管理开启投票。" : "仅所选人员参评，全体评委参与；不会自动开启投票。"}</DialogDescription>
        </DialogHeader>
        {created ? <div className="space-y-2 py-4 text-sm">
          <p className="break-words">{created.title}</p>
          <p className="text-muted-foreground">{categoryName} · 参评 {created.candidate_ids?.length ?? 0} 人 · 推荐名额 {created.max_recommend} 人</p>
        </div> : <form id="selected-session-form" className="space-y-5" onSubmit={(e) => { e.preventDefault(); void create(); }}>
          <div className="text-sm text-muted-foreground">评审类别：<span className="text-foreground">{categoryName}</span></div>
          <div className="space-y-2"><Label htmlFor="selected-session-title">场次名称</Label><Input id="selected-session-title" value={title} onChange={(e) => { setTitle(e.target.value); setError(""); }} disabled={busy} /></div>
          <div className="space-y-2"><Label htmlFor="selected-session-quota">本场推荐名额</Label><div className="flex items-center gap-3 text-sm"><span>参评 {pool.length} 人，推荐</span><Input id="selected-session-quota" inputMode="numeric" value={quota} onChange={(e) => { setQuota(e.target.value); setError(""); }} disabled={busy} className="w-24" /><span>人</span></div></div>
          <div className="space-y-2"><p className="text-sm">参评名单（{pool.length} 人）</p><div className="flex max-h-48 flex-wrap gap-2 overflow-y-auto">
            {pool.map((c) => <span key={c.id} className="inline-flex max-w-full items-center gap-1 border px-2 py-1 text-sm"><span className="break-words">{c.full_name}</span><Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label={`移除${c.full_name}`} title={`移除${c.full_name}`} disabled={busy} onClick={() => { setPool((rows) => rows.filter((row) => row.id !== c.id)); setError(""); }}><X className="h-3 w-3" /></Button></span>)}
          </div></div>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        </form>}
        <DialogFooter className="flex-wrap gap-2">
          {created ? <><Button variant="outline" onClick={onClose}>留在本页</Button><Button variant="outline" onClick={() => setPreview(true)}>预览评委端名单</Button><Button onClick={() => { void navigate({ to: "/admin/sessions" }); }}>前往场次管理</Button></> : <><Button variant="outline" onClick={onClose} disabled={busy}>取消</Button><Button type="submit" form="selected-session-form" disabled={busy || pool.length === 0}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}{busy ? "正在创建…" : "确认创建场次"}</Button></>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {preview && created ? <JudgeListPreview session={created} onClose={() => setPreview(false)} /> : null}
  </>;
}