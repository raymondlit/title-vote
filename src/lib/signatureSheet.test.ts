import { describe, expect, it } from "vitest";
import {
  buildSignatureSheetHtml,
  buildSignatureSheetRows,
  paginateSignatureSheet,
  signatureSheetXlsxRows,
} from "./signatureSheet";
import type { SignatureJudge } from "./signatureImport";

const makeJudges = (count: number): SignatureJudge[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `j-${i + 1}`,
    full_name: `评委${i + 1}`,
    username: `u${i + 1}`,
    unit: i % 2 === 0 ? `学院${i + 1}` : null,
  }));

describe("signatureSheet", () => {
  it("preserves configured judge order and numbers sequentially", () => {
    const judges: SignatureJudge[] = [
      { id: "b", full_name: " 张三 ", username: "u2", unit: " 计算机学院 " },
      { id: "a", full_name: "李四", username: "u1", unit: null },
      { id: "c", full_name: "王五", username: "u3", unit: "" },
    ];
    expect(buildSignatureSheetRows(judges)).toEqual([
      { no: 1, full_name: "张三", unit: "计算机学院" },
      { no: 2, full_name: "李四", unit: "" },
      { no: 3, full_name: "王五", unit: "" },
    ]);
  });

  it("paginates 12 rows on first page and 13 rows on subsequent pages", () => {
    expect(paginateSignatureSheet([]).map((p) => p.length)).toEqual([0]);
    expect(paginateSignatureSheet(buildSignatureSheetRows(makeJudges(12))).map((p) => p.length)).toEqual([12]);
    expect(paginateSignatureSheet(buildSignatureSheetRows(makeJudges(13))).map((p) => p.length)).toEqual([12, 1]);
    expect(paginateSignatureSheet(buildSignatureSheetRows(makeJudges(25))).map((p) => p.length)).toEqual([12, 13]);
    expect(paginateSignatureSheet(buildSignatureSheetRows(makeJudges(26))).map((p) => p.length)).toEqual([12, 13, 1]);
  });

  it("builds standard four-column xlsx rows in order", () => {
    const rows = signatureSheetXlsxRows(makeJudges(2));
    expect(rows).toEqual([
      ["序号", "姓名", "单位", "签名"],
      ["1", "评委1", "学院1", ""],
      ["2", "评委2", "", ""],
    ]);
  });

  it("escapes html and includes standard headers in printable document", () => {
    const html = buildSignatureSheetHtml(
      [{ id: "1", full_name: "张<三>", username: "u1", unit: "A&B学院" }],
      "演示<高校>",
    );
    expect(html).toContain("演示&lt;高校&gt;评委签到表");
    expect(html).toContain("<th>序号</th><th>姓名</th><th>单位</th><th>签名</th>");
    expect(html).toContain("张&lt;三&gt;");
    expect(html).toContain("A&amp;B学院");
  });
});