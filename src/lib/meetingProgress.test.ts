import { describe, expect, it } from "vitest";
import { meetingProgress, schoolLoginAddress } from "./meetingProgress";
const judges = [
  { id: "a", full_name: "甲", group_id: "g1", is_committee_member: true },
  { id: "b", full_name: "乙", group_id: "g2", is_committee_member: false },
  { id: "c", full_name: "丙", group_id: "g1", is_committee_member: true },
];
describe("会场提交进度", () => {
  it("全体评委去重计票且忽略非本场评委", () => {
    expect(meetingProgress(judges, { voter_scope: "all", group_id: "g1" }, ["a", "a", "x"])).toMatchObject({ total: 3, done: 1, pending: 2, percent: 33 });
  });
  it("学科组只统计该组评委", () => {
    expect(meetingProgress(judges, { voter_scope: "group", group_id: "g1" }, ["b", "c"])).toMatchObject({ total: 2, done: 1, pending: 1 });
  });
  it("委员会仅统计已加入委员", () => {
    expect(meetingProgress(judges, { voter_scope: "committee", group_id: null }, ["a", "b", "c"])).toMatchObject({ total: 2, done: 2, percent: 100 });
  });
  it("无评委不误报完成", () => {
    expect(meetingProgress([], { voter_scope: "all", group_id: null }, [])).toMatchObject({ total: 0, percent: 0 });
  });
});
describe("应急凭条网址", () => {
  it("二维码仅携带学校网址不带密码或账号参数", () => {
    expect(schoolLoginAddress("https://titlevote.com/admin?password=secret", "test")).toBe("https://titlevote.com/school/test");
  });
  it("缺少学校标识时拒绝生成", () => { expect(() => schoolLoginAddress("https://titlevote.com", "")).toThrow(); });
});