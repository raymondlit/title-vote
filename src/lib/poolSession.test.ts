import { describe, expect, it } from "vitest";
import { parsePoolQuota, poolSessionScope } from "./poolSession";

describe("poolSessionScope", () => {
  it("只带入勾选的人，并在一致时锁定类别", () => {
    const s = poolSessionScope([
      { id: "a", category_id: "mid", group_id: "g1" },
      { id: "b", category_id: "mid", group_id: "g2" },
    ]);
    expect(s).toEqual({ categoryId: "mid", groupId: null, candidateIds: ["a", "b"] });
  });
  it("跨类别时不锁定类别", () => {
    expect(poolSessionScope([
      { id: "a", category_id: "mid", group_id: null },
      { id: "b", category_id: "high", group_id: null },
    ]).categoryId).toBeNull();
  });
});

describe("parsePoolQuota", () => {
  it("留空沿用规则", () => expect(parsePoolQuota("", 20)).toEqual({ ok: true, value: null }));
  it("接受 1..人数", () => expect(parsePoolQuota("10", 20)).toEqual({ ok: true, value: 10 }));
  it("拒绝超过人数或小数", () => {
    expect(parsePoolQuota("21", 20).ok).toBe(false);
    expect(parsePoolQuota("2.5", 20).ok).toBe(false);
  });
});
