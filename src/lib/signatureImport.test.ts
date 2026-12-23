import { describe, expect, it } from "vitest";
import { layoutProblem, lineCenters, matchSignatureJudge, signatureDraftProblem, transparentSignature } from "./signatureImport";

const judges = [{ id: "a", full_name: "张三", username: "j01", unit: "学院" }, { id: "b", full_name: "李四", username: "j02", unit: null }];
const layout = { top: 10, bottom: 90, left: 60, right: 95, nameLeft: 12, nameRight: 30, rows: 3 };
describe("签到签名导入", () => {
  it("只提出唯一姓名匹配，不按名单位置猜测", () => {
    expect(matchSignatureJudge(" 李 四\n", judges)).toBe("b");
    expect(matchSignatureJudge("张二", judges)).toBe("");
  });
  it("同名评委须人工选账号", () => expect(matchSignatureJudge("张三", [...judges, { ...judges[0]!, id: "c" }])).toBe(""));
  it("必须逐行核对且不能绑定同一账号两次", () => {
    const row = { key: "1", page: 1, row: 1, name: "张三", judgeId: "a", image: "png", confirmed: true };
    expect(signatureDraftProblem([row], judges)).toBeNull();
    expect(signatureDraftProblem([{ ...row, confirmed: false }], judges)).not.toBeNull();
    expect(signatureDraftProblem([row, { ...row, key: "2" }], judges)).toContain("同一评委");
    expect(signatureDraftProblem([{ ...row, judgeId: "outside" }], judges)).not.toBeNull();
  });
  it("人数不包含表头，拒绝分数和反向边界", () => {
    expect(layoutProblem(layout)).toBeNull();
    expect(layoutProblem({ ...layout, rows: 2.5 })).not.toBeNull();
    expect(layoutProblem({ ...layout, top: 95 })).not.toBeNull();
  });
  it("纸张变透明，黑色手迹保留，空签名不可绑定", () => {
    const result = transparentSignature(new Uint8ClampedArray([255,255,255,255,0,0,0,255]));
    expect(Array.from(result.pixels)).toEqual([0,0,0,0,0,0,0,255]);
    expect(result.ink).toBe(1);
    expect(transparentSignature(new Uint8ClampedArray([255,255,255,255])).ink).toBe(0);
  });
  it("合并表格粗线而不是生成重复行", () => expect(lineCenters([0,9,10,0,0,9,9,9,0],8)).toEqual([2,6]));
});