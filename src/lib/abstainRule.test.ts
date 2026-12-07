import { describe, expect, it } from "vitest";
import { quotaStatus } from "./voteRules";
import { abstainEnabled } from "./voteLabels";
import { voteKeyboardAction } from "./voteNav";

describe("可选弃权规则", () => {
  it("未开启弃权：推荐人数须等于名额", () => {
    expect(quotaStatus(9, 10, false)).toBe("under");
    expect(quotaStatus(10, 10, false)).toBeNull();
    expect(quotaStatus(11, 10, false)).toBe("over");
  });
  it("开启弃权：推荐人数小于等于名额即可提交", () => {
    expect(quotaStatus(0, 10, true)).toBeNull();
    expect(quotaStatus(10, 10, true)).toBeNull();
    expect(quotaStatus(11, 10, true)).toBe("over");
  });
  it("学校勾选第三个选项才显示弃权", () => {
    expect(abstainEnabled({ enable_abstain: false }, { allow_abstain: false })).toBe(false);
    expect(abstainEnabled({ enable_abstain: true }, null)).toBe(true);
  });
  it("键盘 3 对应弃权", () => {
    expect(voteKeyboardAction("3")).toBe("abstain");
  });
});
