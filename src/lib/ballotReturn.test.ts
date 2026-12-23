import { describe, expect, it } from "vitest";
import { returnedChoices } from "./ballotReturn";

describe("退回后保留原表决选项", () => {
  it("保留推荐、不推荐与弃权供本人修改，不恢复原签名授权", () => {
    const input = [
      { candidateId: "a", choice: "recommend", sign: true },
      { candidateId: "b", choice: "not_recommend" },
      { candidateId: "c", choice: "abstain" },
    ];
    expect(returnedChoices(input)).toEqual({ a: "recommend", b: "not_recommend", c: "abstain" });
    expect(input[0]?.choice).toBe("recommend");
  });
  it("不把无效历史数据恢复为有效表态", () => {
    expect(returnedChoices([null, { candidateId: "a", choice: "invalid" }])).toEqual({});
    expect(returnedChoices(null)).toEqual({});
  });
});