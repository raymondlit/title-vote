import { describe, expect, it } from "vitest";
import { hasCandidateNotes, loadJudgeCandidates, orderJudgeCandidates } from "./judgeOrder";

const c = (id: string, group: string | null, sort: number, votes: number | null = null) => ({
  id,
  full_name: id,
  group_id: group,
  sort_order: sort,
  agree_votes: votes,
  total_votes: null,
});

describe("orderJudgeCandidates", () => {
  it("单组时按管理员设定顺序", () => {
    const out = orderJudgeCandidates([c("乙", "g", 2), c("甲", "g", 3), c("丙", "g", 1)], new Map());
    expect(out.map((x) => x.id)).toEqual(["丙", "乙", "甲"]);
  });

  it("推荐票数优先，票数相同按设定顺序", () => {
    const out = orderJudgeCandidates([c("a", "g", 1, 3), c("b", "g", 2, 5), c("d", "g", 3, 3)], new Map());
    expect(out.map((x) => x.id)).toEqual(["b", "a", "d"]);
  });

  it("多组时按组名分组，未分组排最后", () => {
    const names = new Map([["x", "数学组"], ["y", "化学组"]]);
    const out = orderJudgeCandidates([c("1", null, 1), c("2", "x", 2), c("3", "y", 3)], names);
    expect(out.map((x) => x.id)).toEqual(["3", "2", "1"]);
  });
});


describe("round candidate details", () => {
  it("shows notes when any round member has a nonblank note", () => {
    expect(hasCandidateNotes([{ notes: null }, { notes: "破格推荐" }])).toBe(true);
  });
  it("hides notes when all round notes are blank", () => {
    expect(hasCandidateNotes([{ notes: null }, { notes: "" }, { notes: "  \n " }])).toBe(false);
    expect(hasCandidateNotes([])).toBe(false);
  });
  it("maps each candidate's review category rather than the session category", async () => {
    const tables: Record<string, unknown[]> = {
      candidates: [
        { ...c("甲", null, 1), unit: null, current_title: null, category_id: "professor", notes: "  破格推荐  " },
        { ...c("乙", null, 2), unit: null, current_title: null, category_id: "associate", notes: " " },
      ],
      review_categories: [{ id: "professor", name: "正高级" }, { id: "associate", name: "副高级" }],
      subject_groups: [], offline_group_results: [],
    };
    type Query = {
      select: () => Query;
      eq: () => Query;
      in: () => Query;
      order: () => Query;
      then: (resolve: (value: { data: unknown[]; error: null }) => unknown) => Promise<unknown>;
    };
    const client = { from: (table: string) => {
      const query: Query = { select: () => query, eq: () => query, in: () => query, order: () => query,
        then: (resolve: (value: { data: unknown[]; error: null }) => unknown) => Promise.resolve(resolve({ data: tables[table] ?? [], error: null })),
      };
      return query;
    } };
    const { candidates } = await loadJudgeCandidates(client, { school_id: "school", category_id: "professor", group_id: null, voter_scope: "all", candidate_ids: ["甲", "乙"] });
    expect(candidates.map(candidate => candidate.category_name)).toEqual(["正高级", "副高级"]);
    expect(candidates.map(candidate => candidate.notes)).toEqual(["破格推荐", null]);
  });
});
