import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { parsePoolQuota, poolSessionScope, type PoolCandidate } from "@/lib/poolSession";

type Named = { id: string; name: string };

export function PoolSessionDialog({
  open, onOpenChange, schoolId, candidates, categories, groups,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  schoolId: string | null;
  candidates: (PoolCandidate & { full_name: string })[];
  categories: Named[];
  groups: Named[];
}) {
  const queryClient = useQueryClient();
  const scope = poolSessionScope(candidates);
  const catName = categories.find((c) => c.id === scope.categoryId)?.name ?? "";
  const grpName = groups.find((g) => g.id === scope.groupId)?.name ?? "";
  const [title, setTitle] = useState("");
  const [voter, setVoter] = useState<"all" | "committee" | "group">("all");
  const [quota, setQuota] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(`${catName || "评审"}推荐（${candidates.length}人）`);
    setVoter("all");
    setQuota("");
  }, [open, catName, candidates.length]);

  async function create() {
    if (!schoolId || candidates.length === 0) return;
    const q = parsePoolQuota(quota, candidates.length);
    if (!q.ok) { toast.error(q.error); return; }
    if (!title.trim()) { toast.error("请填写投票名称"); return; }
    setBusy(true);
    const { error } = await supabase.from("vote_sessions").insert({
      school_id: schoolId,
      title: title.trim(),
      category_id: scope.categoryId,
      group_id: voter === "group" ? scope.groupId : null,
      voter_scope: voter,
      candidate_ids: scope.candidateIds,
      max_recommend: q.value,
    });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success(`已为所选 ${candidates.length} 人创建投票场次，请到「投票场次」开启`);
    queryClient.invalidateQueries({ queryKey: ["admin-sessions"] });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>为所选 {candidates.length} 人创建投票场次</DialogTitle></DialogHeader>
        <div className="space-y-4 text-sm">
          <p className="text-muted-foreground">
            评审类别：{catName || (scope.categoryId === null && candidates.length ? "跨类别 / 未分类" : "—")}
            。评委端仅显示这 {candidates.length} 人，未勾选的人员不参加本场。
          </p>
          <p className="max-h-24 overflow-auto text-xs text-muted-foreground">
            {candidates.map((c) => c.full_name).join("、")}
          </p>
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">投票名称</span>
            <input className="w-full border-b border-border bg-transparent py-1 outline-hidden" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">参与评委</span>
            <select className="w-full border-b border-border bg-transparent py-1" value={voter} onChange={(e) => setVoter(e.target.value as typeof voter)}>
              <option value="all">全体评委</option>
              <option value="committee">大评审委员会</option>
              {scope.groupId && <option value="group">学科组评委（{grpName}）</option>}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">推荐名额（留空则沿用投票规则）</span>
            <input className="w-full border-b border-border bg-transparent py-1 outline-hidden" inputMode="numeric" value={quota} onChange={(e) => setQuota(e.target.value)} placeholder={`1–${candidates.length}`} />
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={create} disabled={busy}>{busy ? "创建中…" : "立即创建"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
