import { describe, expect, it } from "vitest";
import { normalizePassword, isTransientLoginError, loginRetryDelay } from "./loginInput";
import { directSessionId } from "./judgeSessions";

describe("登录输入兼容", () => {
  it("全角字母数字转半角并去掉首尾空格", () => {
    expect(normalizePassword(" ａｂ１２ｃｄ３４\u200B ")).toBe("ab12cd34");
  });
  it("网络瞬断可重试，密码错误不可重试", () => {
    expect(isTransientLoginError({ name: "AuthRetryableFetchError", message: "Failed to fetch" })).toBe(true);
    expect(isTransientLoginError({ status: 400, message: "Invalid login credentials" })).toBe(false);
  });
  it("限流后扩大错峰窗口而不拖慢首次登录", () => {
    expect(loginRetryDelay(0, true, 0)).toBe(1500);
    expect(loginRetryDelay(0, true, 1)).toBe(3500);
    expect(loginRetryDelay(2, true, 0)).toBe(6000);
    expect(loginRetryDelay(2, true, 1)).toBe(14000);
    expect(loginRetryDelay(0, false, 0)).toBe(700);
    expect(loginRetryDelay(2, false, 1)).toBe(2700);
  });
});

describe("评委登录直达", () => {
  it("仅一场进行中且未提交时直达", () => {
    expect(directSessionId([{ id: "a", status: "open" }, { id: "b", status: "closed" }], new Set())).toBe("a");
  });
  it("已提交或多场进行中时进入列表", () => {
    expect(directSessionId([{ id: "a", status: "open" }], new Set(["a"]))).toBeNull();
    expect(directSessionId([{ id: "a", status: "open" }, { id: "b", status: "open" }], new Set())).toBeNull();
  });
});
