import { describe, expect, it } from "vitest";
import { selectedSessionPayload } from "./selectedSession";
import { scopeToRoundPool, effectiveRoundRule } from "./rounds";

const roster = Array.from({ length: 53 }, (_, i) => ({ id: `c${i}`, school_id: "school", category_id: "intermediate", full_name: `候选${i}` }));
const ids = roster.slice(0, 20).map((c) => c.id);
const payload = (quota = "8", selected = ids, rows = roster) => selectedSessionPayload("school", "中级推荐", quota, selected, rows);

describe("所选人员直发场次", () => {
  it("53名中级人员中勾选20人，固定池仅含20人", () => {
    const session = payload();
    expect(session.candidate_ids).toEqual(ids);
    expect(scopeToRoundPool(roster, session)).toHaveLength(20);
    expect(session.category_id).toBe("intermediate");
  });
  it("场次8人名额覆盖类别原有名额", () => {
    expect(effectiveRoundRule({ category_id: "intermediate", group_id: null, total_count: 53, max_recommend: 30, allow_abstain: false, require_all: true }, payload(), 20)?.max_recommend).toBe(8);
  });
  it("只创建未开始首轮，由管理员另行开启", () => {
    expect(payload()).toMatchObject({ status: "draft", round_number: 1, group_id: null, voter_scope: "all" });
  });
  it.each(["", "0", "21", "1.5"])("拒绝无效名额 %s", (quota) => expect(() => payload(quota)).toThrow("推荐名额"));
  it("剔除一人后固定池和名额上限同步缩小", () => {
    expect(payload("19", ids.slice(1)).candidate_ids).toHaveLength(19);
    expect(() => payload("20", ids.slice(1))).toThrow("推荐名额");
  });
  it("候选人已删除时拒绝创建，不静默缩小或扩大名单", () => expect(() => payload("8", ids, roster.slice(1))).toThrow("名单已变化"));
  it("候选人已改类或不属本校时要求重选", () => {
    expect(() => payload("8", ids, roster.map((c) => c.id === "c0" ? { ...c, category_id: "other" } : c))).toThrow("同一评审类别");
    expect(() => payload("8", ids, roster.map((c) => c.id === "c0" ? { ...c, school_id: "other" } : c))).toThrow("名单已变化");
  });
});