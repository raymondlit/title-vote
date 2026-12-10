import type { MeetingArchiveInput } from "@/lib/meetingArchive";
import {
  ARCHIVE_FILES,
  judgeBallotsWordHtml,
  meetingArchiveManifest,
  resultConfirmationWordHtml,
  roundsDocumentHtml,
  summaryDocumentHtml,
  wordDocumentBlob,
} from "@/lib/meetingArchiveDocuments";
import {
  buildJudgeBallotsPdf,
  buildResultConfirmationPdf,
  buildRoundsPdf,
  buildSummaryPdf,
} from "@/lib/meetingArchivePdf";

export type ArchiveExportProgress = (message: string, completed: number, total: number) => void;

export async function buildMeetingArchiveZip(
  input: MeetingArchiveInput,
  onProgress?: ArchiveExportProgress,
) {
  if (document.fonts?.ready) await document.fonts.ready;
  const tasks: { path: string; label: string; create: () => Promise<Blob> }[] = [
    { path: `01-结果汇总/${ARCHIVE_FILES.summary}.pdf`, label: "正在排版结果汇总 PDF", create: () => buildSummaryPdf(input) },
    { path: `01-结果汇总/${ARCHIVE_FILES.summary}.doc`, label: "正在生成结果汇总 Word", create: async () => wordDocumentBlob(summaryDocumentHtml(input)) },
    { path: `02-签字确认/${ARCHIVE_FILES.confirmation}.pdf`, label: "正在排版委员签字确认单 PDF", create: () => buildResultConfirmationPdf(input) },
    { path: `02-签字确认/${ARCHIVE_FILES.confirmation}.doc`, label: "正在生成委员签字确认单 Word", create: async () => wordDocumentBlob(resultConfirmationWordHtml(input)) },
    { path: `03-个人表决/${ARCHIVE_FILES.ballots}.pdf`, label: `正在排版 ${input.sheets.length} 份个人表决单 PDF`, create: () => buildJudgeBallotsPdf(input) },
    { path: `03-个人表决/${ARCHIVE_FILES.ballots}.doc`, label: "正在生成个人表决单 Word", create: async () => wordDocumentBlob(judgeBallotsWordHtml(input)) },
    { path: `04-轮次流转/${ARCHIVE_FILES.rounds}.pdf`, label: "正在排版轮次流转记录 PDF", create: () => buildRoundsPdf(input) },
    { path: `04-轮次流转/${ARCHIVE_FILES.rounds}.doc`, label: "正在生成轮次流转记录 Word", create: async () => wordDocumentBlob(roundsDocumentHtml(input)) },
  ];
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const filenames: string[] = [];
  let completed = 0;
  for (const task of tasks) {
    onProgress?.(task.label, completed, tasks.length);
    const blob = await task.create();
    if (blob.size === 0) throw new Error(`${task.label}未生成有效文件`);
    zip.file(task.path, blob);
    filenames.push(task.path);
    completed += 1;
    onProgress?.(`已完成 ${completed}/${tasks.length} 份文档`, completed, tasks.length);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  zip.file("00-档案清单.txt", `\ufeff${meetingArchiveManifest(input, filenames)}`);
  onProgress?.("正在打包 ZIP", tasks.length, tasks.length);
  return zip.generateAsync({ type: "blob", compression: "STORE" });
}
