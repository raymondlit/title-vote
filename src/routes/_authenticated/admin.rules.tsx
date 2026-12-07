import { categoriesQueryOptions, groupsQueryOptions } from "@/lib/metadata";
import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Shell, PageTitle, Panel } from "@/components/Shell";
import { ADMIN_NAV } from "@/components/adminNav";
import { useSession, useSchool } from "@/lib/session";
import { voteLabels } from "@/lib/voteLabels";
import { validRuleCounts } from "@/lib/ruleInput";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/_authenticated/admin/rules")({
  head: () => ({
    meta: [
      { title: "投票规则 — 职称评审推荐投票平台" },
      { name: "description", content: "设定投票选项名称、每项评审的推荐上限与是否必须逐项表态。" },
      { property: "og:title", content: "投票规则 — 职称评审推荐投票平台" },
      {
        property: "og:description",
        content: "设定投票选项名称、每项评审的推荐上限与是否必须逐项表态。",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: RulesPage,
});

function RulesPage() {
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const [categoryId, setCategoryId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [total, setTotal] = useState("30");
  const [maxRecommend, setMaxRecommend] = useState("11");
  const [allowAbstain] = useState(false);
  const [requireAll, setRequireAll] = useState(true);

  const { data: school } = useSchool(session?.schoolId);
  const [labelRecommend, setLabelRecommend] = useState("推荐");
  const [labelNotRecommend, setLabelNotRecommend] = useState("不推荐");
  const [enableAbstain, setEnableAbstain] = useState(false);
  const [labelAbstain, setLabelAbstain] = useState("弃权");
  const [savingLabels, setSavingLabels] = useState(false);

  useEffect(() => {
    if (!school) return;
    const l = voteLabels(school);
    setLabelRecommend(l.recommend);
    setLabelNotRecommend(l.not_recommend);
    setLabelAbstain(l.abstain);
    setEnableAbstain(!!school.enable_abstain);
  }, [school]);

  async function saveLabels() {
    if (!session?.schoolId) return;
    const a = labelRecommend.trim();
    const b = labelNotRecommend.trim();
    const c = labelAbstain.trim();
    if (!a || !b || (enableAbstain && !c)) {
      toast.error("选项名称不能为空");
      return;
    }
    setSavingLabels(true);
    const { error } = await supabase
      .from("schools")
      .update({ vote_label_recommend: a, vote_label_not_recommend: b, enable_abstain: enableAbstain, vote_label_abstain: c || "弃权" })
      .eq("id", session.schoolId);
    setSavingLabels(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["school", session.schoolId] });
    toast.success("投票选项名称已保存");
  }

  const categories = useQuery({ ...categoriesQueryOptions(session?.schoolId), enabled: !!session?.schoolId });
  const groups = useQuery({ ...groupsQueryOptions(session?.schoolId), enabled: !!session?.schoolId });
  const rules = useQuery({
    queryKey: ["voting_rules"],
    queryFn: async () => {
      const { data } = await supabase.from("voting_rules").select("*").order("created_at");
      return data ?? [];
    },
  });

  async function addRule() {
    if (!session?.schoolId) return;
    const totalCount = Number(total);
    const max = Number(maxRecommend);
    if (!validRuleCounts(total, maxRecommend)) {
      toast.error("参评总数须为正整数，推荐上限须为 1 至参评总数之间的整数");
      return;
    }
    const { error } = await supabase.from("voting_rules").insert({
      school_id: session.schoolId,
      category_id: categoryId || null,
      group_id: groupId || null,
      total_count: totalCount,
      max_recommend: max,
      allow_abstain: allowAbstain,
      require_all: requireAll,
    });
    if (error) toast.error(error.message);
    else {
      toast.success("规则已保存");
      queryClient.invalidateQueries({ queryKey: ["voting_rules"] });
    }
  }

  const nameOf = (list: { id: string; name: string }[] | undefined, id: string | null) =>
    id ? (list?.find((x) => x.id === id)?.name ?? "—") : "全部";

  return (
    <Shell nav={ADMIN_NAV}>
      <PageTitle
        title="投票规则"
        description="例如参评 30 人、最多推荐 11 人。评委端超出上限时将无法提交并给出提示。"
      />

      <div className="space-y-10">
        <Panel>
          <h2 className="mb-2 text-[12px] tracking-[0.2em] text-muted-foreground">投票选项名称</h2>
          <p className="mb-6 text-[11px] leading-loose tracking-[0.1em] text-muted-foreground">
            评委端默认两个表决选项，名称可按本校习惯修改（如「同意 / 不同意」），确认单与结果统计同步更新。勾选第三个选项后，评委可选择弃权，推荐人数不超过规定名额即可提交；不勾选时推荐人数须等于名额。
          </p>
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-2">
              <Label className="text-[11px] tracking-[0.2em] text-muted-foreground">
                选项一（计入推荐名额）
              </Label>
              <Input
                value={labelRecommend}
                onChange={(e) => setLabelRecommend(e.target.value)}
                maxLength={10}
                className="h-10 rounded-none border-0 border-b px-0 text-[13px]"
              />
            </div>
            <div className="space-y-2">
              <Label className="text-[11px] tracking-[0.2em] text-muted-foreground">选项二</Label>
              <Input
                value={labelNotRecommend}
                onChange={(e) => setLabelNotRecommend(e.target.value)}
                maxLength={10}
                className="h-10 rounded-none border-0 border-b px-0 text-[13px]"
              />
            </div>
            <div className="space-y-2 md:col-span-2">
              <label className="flex items-center gap-2 text-[12px] tracking-[0.12em]">
                <input type="checkbox" checked={enableAbstain} onChange={(e) => setEnableAbstain(e.target.checked)} />
                启用选项三（弃权，不计入推荐名额）
              </label>
              {enableAbstain ? (
                <Input
                  aria-label="选项三名称"
                  value={labelAbstain}
                  onChange={(e) => setLabelAbstain(e.target.value)}
                  maxLength={10}
                  className="h-10 rounded-none border-0 border-b px-0 text-[13px] md:max-w-[calc(50%-0.75rem)]"
                />
              ) : null}
            </div>
          </div>
          <Button
            onClick={saveLabels}
            disabled={savingLabels}
            className="mt-8 h-10 rounded-none px-8 text-[12px] tracking-[0.2em]"
          >
            保存选项名称
          </Button>
        </Panel>

        <Panel>
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-2">
              <Label className="text-[11px] tracking-[0.2em] text-muted-foreground">
                适用评审类别
              </Label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="h-10 w-full border-0 border-b bg-transparent text-[13px] focus:outline-none"
              >
                <option value="">全部类别</option>
                {(categories.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label className="text-[11px] tracking-[0.2em] text-muted-foreground">
                适用学科小组
              </Label>
              <select
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                className="h-10 w-full border-0 border-b bg-transparent text-[13px] focus:outline-none"
              >
                <option value="">全部小组</option>
                {(groups.data ?? []).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label className="text-[11px] tracking-[0.2em] text-muted-foreground">参评总数</Label>
              <Input
                value={total}
                onChange={(e) => setTotal(e.target.value)}
                inputMode="numeric"
                className="rounded-none border-0 border-b bg-transparent px-0 shadow-none focus-visible:ring-0"
              />
            </div>
            <div className="space-y-2">
              <Label className="text-[11px] tracking-[0.2em] text-muted-foreground">
                最多推荐人数
              </Label>
              <Input
                value={maxRecommend}
                onChange={(e) => setMaxRecommend(e.target.value)}
                inputMode="numeric"
                className="rounded-none border-0 border-b bg-transparent px-0 shadow-none focus-visible:ring-0"
              />
            </div>
          </div>

          <div className="mt-8 flex flex-wrap gap-8 text-[12px] tracking-[0.12em]">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={requireAll}
                onChange={(e) => setRequireAll(e.target.checked)}
              />
              必须对每位对象作出选择
            </label>
          </div>

          <Button
            onClick={addRule}
            className="mt-8 h-10 rounded-none px-8 text-[12px] tracking-[0.2em]"
          >
            保存规则
          </Button>
        </Panel>

        <Panel>
          <h2 className="mb-6 text-[12px] tracking-[0.2em] text-muted-foreground">已设规则</h2>
          <div className="space-y-3">
            {(rules.data ?? []).map((r) => (
              <div
                key={r.id}
                className="hairline-t flex flex-wrap items-center gap-6 pt-3 text-[12px] tracking-[0.1em]"
              >
                <span className="w-24">{nameOf(categories.data, r.category_id)}</span>
                <span className="w-32">{nameOf(groups.data, r.group_id)}</span>
                <span className="text-muted-foreground">
                  参评 {r.total_count} 人 · 最多推荐 {r.max_recommend} 人
                </span>
                <span className="text-muted-foreground">
                  {r.require_all ? "须逐项表态" : "可留空"}
                </span>
                <button
                  className="ml-auto text-[11px] text-muted-foreground hover:text-destructive"
                  onClick={async () => {
                    await supabase.from("voting_rules").delete().eq("id", r.id);
                    queryClient.invalidateQueries({ queryKey: ["voting_rules"] });
                  }}
                >
                  删除
                </button>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </Shell>
  );
}
