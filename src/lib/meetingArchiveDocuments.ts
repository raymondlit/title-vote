import { normalizeResultSheetConfig, resultSheetHtml } from "@/components/ResultSheet";
import { judgeBallotSheetHtml } from "@/components/JudgeBallotSheet";
import {
  DOCUMENT_SECURITY_CSS,
  documentWatermarkHtml,
  sealPlaceholderHtml,
} from "@/lib/documentSecurity";
import {
  resultRowsFromLegacySnapshot,
  sheetsFromArchive,
  type ArchiveSnapshot,
  type MeetingArchiveInput,
  type RoundArchiveEntry,
} from "@/lib/meetingArchive";
import { escapeHtml, printDocumentHtml } from "@/lib/print";
import { signersFromSheets } from "@/lib/signatureSlots";

export const ARCHIVE_FILES = {
  summary: "01-评审结果汇总排名表",
  confirmation: "02-全体委员签字确认单",
  ballots: "03-各评委个人独立表决单",
  rounds: "04-各轮次淘汰晋级流转记录",
} as const;

export function safeArchiveName(value: string) {
  const cleaned = value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim();
  return (cleaned || "评审会议").slice(0, 80);
}

export function archiveZipFilename(input: Pick<MeetingArchiveInput, "schoolName" | "sessionTitle">) {
  return `${safeArchiveName(input.schoolName)}-${safeArchiveName(input.sessionTitle)}-全套评审档案.zip`;
}

function generatedAtText(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN");
}

export function summaryDocumentHtml(input: MeetingArchiveInput) {
  const tokens = { school: input.schoolName, session: input.sessionTitle };
  const rows = input.summary.map((row) => `<tr><td>${row.rank}</td><td>${escapeHtml(row.name)}</td><td>${escapeHtml(row.group)}</td><td>${row.recommend}</td></tr>`).join("");
  const body = `${documentWatermarkHtml(input.config, tokens)}<div class="document-content">
<h1>${escapeHtml(input.schoolName)}</h1>
<h2>${escapeHtml(input.sessionTitle)} · 评审结果汇总排名表</h2>
<p class="sub">应到评委 ${input.judgeCount} 人 · 实际提交 ${input.submitted} 人 · 按${escapeHtml(input.labels.recommend)}票数从高到低排序</p>
<table><thead><tr><th>序号</th><th>姓名</th><th>学科组</th><th>${escapeHtml(input.labels.recommend)}票数</th></tr></thead><tbody>${rows || '<tr><td colspan="4">暂无评审对象</td></tr>'}</tbody></table>
<p class="foot">主任委员签字：________________　日期：____________</p>${sealPlaceholderHtml(input.config)}
<p class="foot">导出时间：${escapeHtml(generatedAtText(input.generatedAt))}</p></div>`;
  return printDocumentHtml({
    title: `${input.sessionTitle} 评审结果汇总排名表`,
    body,
    extraCss: `${DOCUMENT_SECURITY_CSS}h2{text-align:center;font-size:15px;font-weight:400;letter-spacing:.12em;}th:nth-child(1){width:14mm}th:nth-child(4){width:28mm}`,
  });
}

function roundStatus(round: RoundArchiveEntry) {
  if (round.status !== "closed") return "投票未结束";
  return round.confirmed ? "已确认" : "待确认通过名单";
}

export function roundsDocumentHtml(input: MeetingArchiveInput) {
  const tokens = { school: input.schoolName, session: input.sessionTitle };
  const rows = input.rounds.map((round) => {
    const passed = round.confirmed
      ? round.passed.map((person) => `${escapeHtml(person.name)}（${person.votes}票）`).join("、") || "无"
      : "—";
    const notPassed = round.confirmed
      ? round.notPassed.map((person) => escapeHtml(person.name)).join("、") || "无"
      : "—";
    return `<tr><td>第 ${round.round} 轮</td><td>${round.poolSize}</td><td>${round.quota ?? "按规则"}</td><td>${roundStatus(round)}</td><td>${passed}</td><td>${notPassed}</td></tr>`;
  }).join("");
  const body = `${documentWatermarkHtml(input.config, tokens)}<div class="document-content">
<h1>${escapeHtml(input.schoolName)}</h1>
<h2>${escapeHtml(input.sessionTitle)} · 各轮次淘汰/晋级流转记录</h2>
<p class="sub">按轮次记录参评人数、推荐名额、通过及未通过人员；未确认名单不作推断。</p>
<table><thead><tr><th>轮次</th><th>参评</th><th>名额</th><th>状态</th><th>通过名单（${escapeHtml(input.labels.recommend)}票数）</th><th>本轮未通过人员</th></tr></thead><tbody>${rows || '<tr><td colspan="6">此旧归档未保存轮次流转记录</td></tr>'}</tbody></table>
<p class="foot">累计已确认通过 ${input.rounds.reduce((total, round) => total + round.passed.length, 0)} 人<br>主任委员签字：________________　日期：____________</p>${sealPlaceholderHtml(input.config)}
<p class="foot">导出时间：${escapeHtml(generatedAtText(input.generatedAt))}</p></div>`;
  return printDocumentHtml({
    title: `${input.sessionTitle} 各轮次淘汰晋级流转记录`,
    body,
    extraCss: `${DOCUMENT_SECURITY_CSS}h2{text-align:center;font-size:15px;font-weight:400;letter-spacing:.1em;}table{font-size:10px;}th,td{padding:5px;}`,
    landscape: true,
  });
}

export { wordDocumentBlob } from "@/lib/wordDocument";

export function meetingArchiveManifest(input: MeetingArchiveInput, filenames: string[]) {
  const legacyRoundNote = input.rounds.length === 0
    ? "\n注意：此历史归档未保存轮次流转记录，相应文档仅保留说明，未推断或补造数据。"
    : "";
  const legacyResultNote = input.summary.length > 0 && input.resultRows.length === 0
    ? "\n注意：此历史归档存在同名人员且缺少完整结果行，无法可靠区分各选项票数；签字确认表未填造这些数值。"
    : "";
  return [
    "评审会议全套档案清单",
    "====================",
    `高校：${input.schoolName}`,
    `场次：${input.sessionTitle}`,
    `导出时间：${generatedAtText(input.generatedAt)}`,
    `应到评委：${input.judgeCount} 人`,
    `实际提交：${input.submitted} 人`,
    `结果排名：${input.summary.length} 人`,
    `个人表决单：${input.sheets.length} 份`,
    `评委在线签署：${signersFromSheets(input.sheets).length} 人（其余评委请在纸质材料上手签）`,
    `轮次记录：${input.rounds.length} 轮`,
    `内部归档水印：${input.config.showWatermark ? input.config.watermarkText : "未启用"}`,
    `盖章预留位：${input.config.showSeal ? input.config.sealLabel : "未启用"}`,
    "",
    "文件清单：",
    ...filenames.map((filename, index) => `${String(index + 1).padStart(2, "0")}. ${filename}`),
    "",
    "说明：PDF 用于固定版式保存与打印；Word 文档用于按需编辑。四类材料均使用同一份结果快照。",
    legacyRoundNote,
    legacyResultNote,
  ].filter(Boolean).join("\n");
}

export function archiveInputFromSnapshot(
  title: string,
  snapshot: ArchiveSnapshot,
  fallbackConfig: Parameters<typeof normalizeResultSheetConfig>[0],
  generatedAt = new Date().toISOString(),
): MeetingArchiveInput {
  return {
    schoolName: snapshot.schoolName,
    sessionTitle: title,
    generatedAt,
    judgeCount: snapshot.judgeCount,
    submitted: snapshot.submitted,
    labels: snapshot.labels,
    summary: snapshot.summary,
    resultRows: resultRowsFromLegacySnapshot(snapshot),
    sheets: sheetsFromArchive(snapshot),
    rounds: snapshot.rounds ?? [],
    config: normalizeResultSheetConfig(snapshot.documentConfig ?? fallbackConfig),
  };
}

export function resultConfirmationWordHtml(input: MeetingArchiveInput) {
  return resultSheetHtml({
    config: input.config,
    schoolName: input.schoolName,
    sessionTitle: input.sessionTitle,
    judgeCount: input.judgeCount,
    submitted: input.submitted,
    rows: input.resultRows,
    signers: signersFromSheets(input.sheets),
  });
}

export function judgeBallotsWordHtml(input: MeetingArchiveInput) {
  return judgeBallotSheetHtml(
    input.schoolName,
    input.sessionTitle,
    input.sheets,
    input.labels,
    input.config.judgeSheet,
    input.config,
  );
}
