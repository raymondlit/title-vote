import { describe, expect, it } from "vitest";
import { DEFAULT_RESULT_SHEET_CONFIG, normalizeResultSheetConfig } from "@/components/ResultSheet";
import { applyDocumentSecurityTokens, normalizeDocumentSecurity } from "@/lib/documentSecurity";
import {
  buildRoundArchive,
  normalizeArchiveSnapshot,
  resultRowsFromLegacySnapshot,
  sheetsFromArchive,
  type ArchiveSnapshot,
  type MeetingArchiveInput,
} from "@/lib/meetingArchive";
import {
  archiveInputFromSnapshot,
  archiveZipFilename,
  meetingArchiveManifest,
  safeArchiveName,
} from "@/lib/meetingArchiveDocuments";
import { DEFAULT_VOTE_LABELS } from "@/lib/voteLabels";

const baseSnapshot: ArchiveSnapshot = {
  schoolName: "示例大学",
  labels: DEFAULT_VOTE_LABELS,
  judgeCount: 2,
  submitted: 2,
  summary: [{ rank: 1, name: "张老师", group: "理科", recommend: 2 }],
  sheets: [
    { judgeName: "评委甲", judgeUnit: null, submittedAt: null, rows: [{ name: "张老师", choice: "recommend" }] },
    { judgeName: "评委乙", judgeUnit: null, submittedAt: null, rows: [{ name: "张老师", choice: "recommend" }] },
  ],
};

function input(overrides: Partial<MeetingArchiveInput> = {}): MeetingArchiveInput {
  return {
    schoolName: "示例大学",
    sessionTitle: "2026年度高级职称评审",
    generatedAt: "2026-12-10T00:00:00.000Z",
    judgeCount: 2,
    submitted: 2,
    labels: DEFAULT_VOTE_LABELS,
    summary: baseSnapshot.summary,
    resultRows: [{ id: "a", name: "张老师", unit: null, title: null, recommend: 2, not_recommend: 0, abstain: 0 }],
    sheets: [],
    rounds: [],
    config: structuredClone(DEFAULT_RESULT_SHEET_CONFIG),
    ...overrides,
  };
}

describe("文档安全配置", () => {
  it("旧模板默认不启用水印与盖章位", () => {
    const config = normalizeResultSheetConfig({ version: 1, columns: [] });
    expect(config.showWatermark).toBe(false);
    expect(config.showSeal).toBe(false);
  });

  it("保存并重新读取后保留水印与盖章配置", () => {
    const config = normalizeResultSheetConfig(JSON.parse(JSON.stringify({
      ...DEFAULT_RESULT_SHEET_CONFIG,
      showWatermark: true,
      watermarkText: "{{school}} · {{session}} · 内部归档",
      showSeal: true,
      sealLabel: "学校人事处（盖章）",
    })));
    expect(config.showWatermark).toBe(true);
    expect(config.watermarkText).toBe("{{school}} · {{session}} · 内部归档");
    expect(config.showSeal).toBe(true);
    expect(config.sealLabel).toBe("学校人事处（盖章）");
  });

  it("安全变量只替换学校和场次", () => {
    const normalized = normalizeDocumentSecurity({ showWatermark: true, watermarkText: "{{school}}/{{session}}" });
    expect(applyDocumentSecurityTokens(normalized.watermarkText, { school: "甲校", session: "第2轮" })).toBe("甲校/第2轮");
  });
});

describe("轮次归档", () => {
  it("按真实选票统计两轮通过票数并列出每轮未通过人员", () => {
    const sessions = [
      { id: "s1", title: "第1轮", status: "closed", round_number: 1, parent_session_id: null, candidate_ids: ["a", "b", "c"], passed_candidate_ids: ["a"], max_recommend: 1 },
      { id: "s2", title: "第2轮", status: "closed", round_number: 2, parent_session_id: "s1", candidate_ids: ["b", "c"], passed_candidate_ids: ["b"], max_recommend: 1 },
    ];
    const rounds = buildRoundArchive({
      sessions,
      currentId: "s2",
      currentPoolIds: ["b", "c"],
      candidateNames: new Map([["a", "甲"], ["b", "乙"], ["c", "丙"]]),
      ballots: [{ id: "ballot1", session_id: "s1" }, { id: "ballot2", session_id: "s2" }],
      items: [
        { ballot_id: "ballot1", candidate_id: "a", choice: "recommend" },
        { ballot_id: "ballot1", candidate_id: "b", choice: "not_recommend" },
        { ballot_id: "ballot2", candidate_id: "b", choice: "recommend" },
        { ballot_id: "ballot2", candidate_id: "c", choice: "abstain" },
      ],
    });
    expect(rounds.map((round) => round.round)).toEqual([1, 2]);
    expect(rounds[0]?.passed).toEqual([{ id: "a", name: "甲", votes: 1 }]);
    expect(rounds[0]?.notPassed.map((person) => person.name)).toEqual(["乙", "丙"]);
    expect(rounds[1]?.passed).toEqual([{ id: "b", name: "乙", votes: 1 }]);
    expect(rounds[1]?.notPassed.map((person) => person.name)).toEqual(["丙"]);
  });

  it("未确认通过名单时不推断未通过人员", () => {
    const [round] = buildRoundArchive({
      sessions: [{ id: "s1", title: "第1轮", status: "closed", candidate_ids: ["a"], passed_candidate_ids: null }],
      currentId: "s1",
      currentPoolIds: ["a"],
      candidateNames: new Map([["a", "甲"]]),
      ballots: [],
      items: [],
    });
    expect(round?.confirmed).toBe(false);
    expect(round?.notPassed).toEqual([]);
  });
});

describe("历史归档兼容与清单", () => {
  it("新归档完整保留个人表决单的身份、单位、职称与选项", () => {
    const snapshot: ArchiveSnapshot = {
      ...baseSnapshot,
      sheets: [{
        judgeId: "judge-1", judgeName: "评委甲", judgeUnit: "评审组", submittedAt: "2026-12-10T00:00:00Z",
        rows: [{ id: "candidate-1", name: "张老师", unit: "计算机学院", title: "副教授", choice: "recommend" }],
      }],
    };
    expect(sheetsFromArchive(snapshot)).toEqual([{
      judgeId: "judge-1", judgeName: "评委甲", judgeUnit: "评审组", submittedAt: "2026-12-10T00:00:00Z",
      rows: [{ id: "candidate-1", name: "张老师", unit: "计算机学院", title: "副教授", choice: "recommend" }],
    }]);
  });

  it("归档保留本人已签署评委的签名与签署时间，未签署或图片不合格的留空", () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const sheet = { judgeUnit: null, submittedAt: "2026-12-10T00:00:00Z", rows: [] };
    const restored = sheetsFromArchive({
      ...baseSnapshot,
      sheets: [
        { ...sheet, judgeName: "已签", signedAt: "2026-12-10T00:05:00Z", signature: png },
        { ...sheet, judgeName: "未签", signedAt: null, signature: png },
        { ...sheet, judgeName: "坏图", signedAt: "2026-12-10T00:05:00Z", signature: "<script>" },
      ],
    });
    expect(restored[0]).toMatchObject({ signedAt: "2026-12-10T00:05:00Z", signature: png });
    expect(restored[1]).not.toHaveProperty("signature");
    expect(restored[2]).not.toHaveProperty("signature");
  });

  it("旧归档在姓名唯一时从个人表决单核算三个选项", () => {
    const rows = resultRowsFromLegacySnapshot(baseSnapshot);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "张老师", recommend: 2, not_recommend: 0, abstain: 0 });
  });

  it("旧归档存在同名人员时拒绝猜测归属", () => {
    const duplicate = { ...baseSnapshot, summary: [
      { rank: 1, name: "同名", group: "一组", recommend: 1 },
      { rank: 2, name: "同名", group: "二组", recommend: 0 },
    ] };
    expect(resultRowsFromLegacySnapshot(duplicate)).toEqual([]);
  });

  it("归档导出优先使用归档时保存的模板", () => {
    const snapshot = normalizeArchiveSnapshot({
      ...baseSnapshot,
      documentConfig: { ...DEFAULT_RESULT_SHEET_CONFIG, showSeal: true, sealLabel: "归档时委员会" },
    });
    expect(snapshot).not.toBeNull();
    const restored = archiveInputFromSnapshot("第1轮", snapshot!, { showSeal: false });
    expect(restored.config.showSeal).toBe(true);
    expect(restored.config.sealLabel).toBe("归档时委员会");
  });

  it("清单列出8份文档，并明确旧归档轮次缺失", () => {
    const files = ["a.pdf", "a.doc", "b.pdf", "b.doc", "c.pdf", "c.doc", "d.pdf", "d.doc"];
    const manifest = meetingArchiveManifest(input(), files);
    expect(manifest).toContain("个人表决单：0 份");
    expect(manifest).toContain("08. d.doc");
    expect(manifest).toContain("未推断或补造数据");
  });

  it("ZIP 文件名移除文件系统保留字符", () => {
    expect(safeArchiveName('甲/校:2026*评审?')).toBe("甲_校_2026_评审_");
    expect(archiveZipFilename(input())).toBe("示例大学-2026年度高级职称评审-全套评审档案.zip");
  });
});
