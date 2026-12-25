import { describe, expect, it } from "vitest";
import { signatureFrame, moveSignatureEdge, innerCellBounds, layoutProblem, lineBands, lineCenters, matchSignatureJudge, removeRuledLines, signatureDraftProblem, transparentSignature } from "./signatureImport";

const judges = [{ id: "a", full_name: "张三", username: "j01", unit: "学院" }, { id: "b", full_name: "李四", username: "j02", unit: null }];
const layout = { top: 10, bottom: 90, left: 60, right: 95, nameLeft: 12, nameRight: 30, rows: 3 };
describe("签到签名导入", () => {
  it("逐格拖动不改其他行，并限制在原图内且不能反转", () => {
    const frames = [{ left: 60, right: 95, top: 10, bottom: 30 }, { left: 60, right: 95, top: 31, bottom: 50 }];
    expect(moveSignatureEdge(frames,0,"left",70)).toEqual([{ ...frames[0],left:70 },frames[1]]);
    expect(moveSignatureEdge(frames,0,"top",45)[0]?.top).toBe(29.8);
    expect(moveSignatureEdge(frames,0,"right",120)[0]?.right).toBe(100);
    expect(moveSignatureEdge(frames,0,"left",70,true)[1]?.left).toBe(70);
    expect(moveSignatureEdge(frames,0,"bottom",25,true)[1]).toEqual(frames[1]);
  });
  it("预览和裁切共用最终内缩范围且保留不等高行", () => {
    const frame = signatureFrame(1000,1000,layout,[10,20,50,90],null,1);
    expect(frame.left).toBeCloseTo(60.3);
    expect(frame.right).toBeCloseTo(94.7);
    expect(frame.top).toBeCloseTo(20.3);
    expect(frame.bottom).toBeCloseTo(49.7);
  });
  it("四条边均可独立校准", () => {
    const frames = [{ left:60,right:95,top:10,bottom:30 }];
    expect(moveSignatureEdge(frames,0,"left",65)[0]?.left).toBe(65);
    expect(moveSignatureEdge(frames,0,"right",90)[0]?.right).toBe(90);
    expect(moveSignatureEdge(frames,0,"top",12)[0]?.top).toBe(12);
    expect(moveSignatureEdge(frames,0,"bottom",28)[0]?.bottom).toBe(28);
  });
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
  it("保留表格线的实际宽度，按内缘裁切", () => {
    expect(lineBands([0,9,10,0,0,9,9,9,0],8)).toEqual([{ start: 1, end: 2, center: 2 }, { start: 5, end: 7, center: 6 }]);
    expect(innerCellBounds({ columns: [{ start: 0, end: 2, center: 1 }, { start: 20, end: 22, center: 21 }, { start: 40, end: 42, center: 41 }, { start: 100, end: 104, center: 102 }, { start: 300, end: 303, center: 301 }], rows: [{ start: 0, end: 2, center: 1 }, { start: 40, end: 42, center: 41 }, { start: 100, end: 103, center: 101 }] }, 0, 3)).toEqual({ left: 105, right: 299, top: 43, bottom: 99 });
  });
  it("自动清除长横线和竖线，但保留普通手写笔画", () => {
    const width = 40, height = 30;
    const source = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < source.length; i += 4) { source[i] = 255; source[i+1] = 255; source[i+2] = 255; source[i+3] = 255; }
    const ink = (x: number, y: number) => { const i = (y*width+x)*4; source[i] = 0; source[i+1] = 0; source[i+2] = 0; };
    for (let x = 0; x < width; x++) { ink(x,3); ink(x,4); }
    for (let y = 0; y < height; y++) { ink(2,y); ink(3,y); }
    for (const [x,y] of [[15,15],[16,15],[17,16],[18,17]] as const) ink(x,y);
    const result = removeRuledLines(transparentSignature(source).pixels, width, height);
    expect(result.pixels[(3*width+20)*4+3]).toBe(0);
    expect(result.pixels[(20*width+2)*4+3]).toBe(0);
    expect(result.pixels[(15*width+15)*4+3]).toBe(255);
    expect(result.ink).toBe(4);
    expect(result.removed).toBeGreaterThan(0);
  });
});
