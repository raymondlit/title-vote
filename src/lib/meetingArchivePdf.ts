import { paginateJudgeSheet, sheetSignature, type JudgeSheetData } from "@/components/JudgeBallotSheet";
import { applyResultSheetTokens } from "@/components/ResultSheet";
import { isSignatureImage, signatureSlotCount, signatureSlotFill, signatureSlotRows, signersFromSheets } from "@/lib/signatureSlots";
import { applyDocumentSecurityTokens } from "@/lib/documentSecurity";
import type { MeetingArchiveInput } from "@/lib/meetingArchive";

const A4 = { portrait: { w: 210, h: 297 }, landscape: { w: 297, h: 210 } };
const MARGIN = 14;
const DPI = 144;
const PX = DPI / 25.4;
const FONT = `"Noto Sans SC","PingFang SC","Microsoft YaHei","Hiragino Sans GB",sans-serif`;

type Orientation = keyof typeof A4;
type Context = CanvasRenderingContext2D;
type PdfInstance = import("jspdf").jsPDF;
type Column = { label: string; weight: number; align?: "left" | "center" };
type TableSpec = {
  school: string;
  title: string;
  subtitle: string;
  columns: Column[];
  rows: string[][];
  orientation?: Orientation;
  input: MeetingArchiveInput;
  simpleSignature?: boolean;
  deferSignature?: boolean;
};

function clip(ctx: Context, value: string, maxWidth: number) {
  if (ctx.measureText(value).width <= maxWidth) return value;
  let text = value;
  while (text && ctx.measureText(`${text}…`).width > maxWidth) text = text.slice(0, -1);
  return `${text}…`;
}

function wrapText(ctx: Context, value: string, maxWidth: number) {
  const lines: string[] = [];
  let current = "";
  for (const character of value) {
    if (current && ctx.measureText(current + character).width > maxWidth) {
      lines.push(current);
      current = character;
    } else {
      current += character;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

function line(ctx: Context, x1: number, y1: number, x2: number, y2: number, color = "#888", width = 0.2) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function centered(ctx: Context, text: string, y: number, width: number, size = 4, color = "#222") {
  ctx.fillStyle = color;
  ctx.font = `400 ${size}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.fillText(clip(ctx, text, width - MARGIN * 2), width / 2, y);
}

function drawWatermark(ctx: Context, orientation: Orientation, input: MeetingArchiveInput) {
  if (!input.config.showWatermark || !input.config.watermarkText.trim()) return;
  const { w, h } = A4[orientation];
  const text = applyDocumentSecurityTokens(input.config.watermarkText, {
    school: input.schoolName,
    session: input.sessionTitle,
  });
  ctx.save();
  ctx.fillStyle = "rgba(60,60,60,0.065)";
  ctx.font = `400 5px ${FONT}`;
  ctx.textAlign = "center";
  for (let index = 0; index < 5; index += 1) {
    ctx.save();
    ctx.translate(w / 2, 42 + index * ((h - 84) / 4));
    ctx.rotate(-24 * Math.PI / 180);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

function makeCanvas(orientation: Orientation, input: MeetingArchiveInput) {
  const { w, h } = A4[orientation];
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * PX);
  canvas.height = Math.round(h * PX);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("浏览器无法创建文档画布");
  ctx.scale(PX, PX);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.textBaseline = "alphabetic";
  drawWatermark(ctx, orientation, input);
  return { canvas, ctx, w, h };
}

type SignatureImages = Map<string, HTMLImageElement>;

/** 画进 PDF 前先把签名图片解码好；解不开的图片留空，由纸质手签补上。 */
async function loadSignatureImages(sheets: JudgeSheetData[]): Promise<SignatureImages> {
  const images: SignatureImages = new Map();
  for (const sheet of sheets) {
    const source = sheet.signature;
    if (!sheet.signedAt || !isSignatureImage(source) || images.has(source)) continue;
    const image = new Image();
    image.src = source;
    try {
      await image.decode();
      images.set(source, image);
    } catch {
      // Undecodable image: leave the line blank rather than fail the whole archive.
    }
  }
  return images;
}

/** 等比缩放，水平居中，底边贴在签字线上。 */
function drawSignature(ctx: Context, image: HTMLImageElement | undefined, x: number, bottom: number, maxWidth: number, maxHeight: number) {
  if (!image || !image.naturalWidth || !image.naturalHeight) return;
  const scale = Math.min(maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  ctx.drawImage(image, x + (maxWidth - width) / 2, bottom - height, width, height);
}

function drawSeal(ctx: Context, input: MeetingArchiveInput, right: number, top: number) {
  if (!input.config.showSeal) return;
  const x = right - 42;
  ctx.save();
  ctx.strokeStyle = "#999";
  ctx.lineWidth = 0.25;
  ctx.setLineDash([1.5, 1.2]);
  ctx.strokeRect(x, top, 42, 30);
  ctx.setLineDash([]);
  ctx.fillStyle = "#777";
  ctx.font = `400 3px ${FONT}`;
  ctx.textAlign = "center";
  ctx.fillText(clip(ctx, input.config.sealLabel || "评审委员会（盖章）", 38), x + 21, top + 13);
  ctx.fillStyle = "#999";
  ctx.font = `400 2.6px ${FONT}`;
  ctx.fillText("盖章预留", x + 21, top + 20);
  ctx.restore();
}

class PdfWriter {
  private constructor(private readonly pdf: PdfInstance, readonly orientation: Orientation) {}
  pageNumber = 0;

  static async create(title: string, orientation: Orientation = "portrait") {
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation, compress: true });
    pdf.setProperties({ title });
    return new PdfWriter(pdf, orientation);
  }

  add(canvas: HTMLCanvasElement, showPageNumber = true) {
    if (this.pageNumber > 0) this.pdf.addPage("a4", this.orientation);
    this.pageNumber += 1;
    if (showPageNumber) {
      const ctx = canvas.getContext("2d");
      const { w, h } = A4[this.orientation];
      if (ctx) {
        ctx.fillStyle = "#999";
        ctx.font = `400 2.7px ${FONT}`;
        ctx.textAlign = "center";
        ctx.fillText(`第 ${this.pageNumber} 页`, w / 2, h - 7);
      }
    }
    const { w, h } = A4[this.orientation];
    this.pdf.addImage(canvas.toDataURL("image/jpeg", 0.94), "JPEG", 0, 0, w, h, undefined, "FAST");
  }

  output() {
    return this.pdf.output("blob") as Blob;
  }
}

function tableHead(ctx: Context, columns: Column[], left: number, top: number, width: number) {
  const scale = width / columns.reduce((total, column) => total + column.weight, 0);
  const widths = columns.map((column) => column.weight * scale);
  ctx.fillStyle = "#f2f1ee";
  ctx.fillRect(left, top, width, 9);
  let x = left;
  columns.forEach((column, index) => {
    const columnWidth = widths[index] ?? 0;
    ctx.fillStyle = "#333";
    ctx.font = `500 3px ${FONT}`;
    ctx.textAlign = column.align === "left" ? "left" : "center";
    const textX = column.align === "left" ? x + 2 : x + columnWidth / 2;
    ctx.fillText(clip(ctx, column.label, columnWidth - 4), textX, top + 5.8);
    line(ctx, x, top, x, top + 9);
    x += columnWidth;
  });
  line(ctx, left, top, left + width, top, "#555", 0.3);
  line(ctx, left, top + 9, left + width, top + 9, "#555", 0.3);
  line(ctx, left + width, top, left + width, top + 9);
  return widths;
}

function tableRow(ctx: Context, row: string[], widths: number[], left: number, top: number, columns: Column[], height = 8, wrap = false) {
  let x = left;
  columns.forEach((column, index) => {
    const width = widths[index] ?? 0;
    ctx.fillStyle = "#333";
    ctx.font = `400 3.1px ${FONT}`;
    ctx.textAlign = column.align === "left" ? "left" : "center";
    const textX = column.align === "left" ? x + 2 : x + width / 2;
    if (wrap) {
      wrapText(ctx, row[index] ?? "", width - 4).forEach((text, lineIndex) => {
        ctx.fillText(text, textX, top + 4.5 + lineIndex * 4);
      });
    } else {
      ctx.fillText(clip(ctx, row[index] ?? "", width - 4), textX, top + 5.2);
    }
    line(ctx, x, top, x, top + height);
    x += width;
  });
  line(ctx, left, top + height, left + widths.reduce((a, b) => a + b, 0), top + height);
  line(ctx, left + widths.reduce((a, b) => a + b, 0), top, left + widths.reduce((a, b) => a + b, 0), top + height);
}

type MeasuredRow = { values: string[]; height: number };

function measureRows(rows: string[][], widths: number[], columns: Column[]) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("浏览器无法测量文档文字");
  ctx.font = `400 3.1px ${FONT}`;
  return rows.map((values) => {
    let lineCount = 1;
    columns.forEach((column, index) => {
      const width = widths[index] ?? 0;
      // Match the mm-scaled drawing context without requiring a second rendered page.
      ctx.setTransform(PX, 0, 0, PX, 0, 0);
      ctx.font = `400 3.1px ${FONT}`;
      lineCount = Math.max(lineCount, wrapText(ctx, values[index] ?? "", width - 4).length);
    });
    return { values, height: Math.max(8, lineCount * 4 + 3) };
  });
}

function paginateMeasuredRows(rows: MeasuredRow[], firstAvailable: number, restAvailable: number) {
  if (rows.length === 0) return [[] as MeasuredRow[]];
  const pages: MeasuredRow[][] = [];
  let page: MeasuredRow[] = [];
  let used = 0;
  for (const row of rows) {
    const available = pages.length === 0 ? firstAvailable : restAvailable;
    if (page.length > 0 && used + row.height > available) {
      pages.push(page);
      page = [];
      used = 0;
    }
    page.push(row);
    used += row.height;
  }
  if (page.length > 0) pages.push(page);
  return pages;
}

function drawSimpleSignature(ctx: Context, right: number, top: number) {
  ctx.fillStyle = "#444";
  ctx.font = `400 3.2px ${FONT}`;
  ctx.textAlign = "left";
  ctx.fillText("主任委员签字：", MARGIN, top + 5);
  line(ctx, MARGIN + 30, top + 6, MARGIN + 76, top + 6, "#555");
  ctx.fillText("日期：", right - 60, top + 5);
  line(ctx, right - 47, top + 6, right - 10, top + 6, "#555");
}

function writeSimpleTable(writer: PdfWriter, spec: TableSpec) {
  const orientation = spec.orientation ?? "portrait";
  const { w, h } = A4[orientation];
  const width = w - MARGIN * 2;
  const firstTop = MARGIN + 31;
  const restTop = MARGIN + 15;
  const scale = width / spec.columns.reduce((total, column) => total + column.weight, 0);
  const widths = spec.columns.map((column) => column.weight * scale);
  const measured = measureRows(spec.rows, widths, spec.columns);
  const pages = paginateMeasuredRows(
    measured,
    h - MARGIN - 14 - firstTop - 9,
    h - MARGIN - 14 - restTop - 9,
  );
  pages.forEach((rows, pageIndex) => {
    const { canvas, ctx } = makeCanvas(orientation, spec.input);
    if (pageIndex === 0) {
      centered(ctx, spec.school, MARGIN + 6, w, 5);
      centered(ctx, spec.title, MARGIN + 14, w, 4.2);
      centered(ctx, spec.subtitle, MARGIN + 21, w, 3, "#666");
    } else {
      centered(ctx, `${spec.title}（续）`, MARGIN + 5, w, 3.5, "#666");
    }
    const top = pageIndex === 0 ? firstTop : restTop;
    tableHead(ctx, spec.columns, MARGIN, top, width);
    let rowTop = top + 9;
    rows.forEach((row) => {
      tableRow(ctx, row.values, widths, MARGIN, rowTop, spec.columns, row.height, true);
      rowTop += row.height;
    });
    if (rows.length === 0) {
      ctx.fillStyle = "#777";
      ctx.font = `400 3.2px ${FONT}`;
      ctx.textAlign = "center";
      ctx.fillText("暂无记录", w / 2, top + 23);
    }
    const contentEnd = top + 9 + rows.reduce((total, row) => total + row.height, 0);
    const isLast = pageIndex === pages.length - 1;
    const needsSignature = isLast && !spec.deferSignature && (spec.simpleSignature || spec.input.config.showSeal);
    if (needsSignature && contentEnd + 48 < h - MARGIN - 10) {
      if (spec.simpleSignature) drawSimpleSignature(ctx, w - MARGIN, contentEnd + 10);
      drawSeal(ctx, spec.input, w - MARGIN, contentEnd + (spec.simpleSignature ? 20 : 10));
    }
    writer.add(canvas);
    if (needsSignature && contentEnd + 48 >= h - MARGIN - 10) {
      const signaturePage = makeCanvas(orientation, spec.input);
      centered(signaturePage.ctx, `${spec.title} · 签字盖章页`, MARGIN + 8, w, 4);
      if (spec.simpleSignature) drawSimpleSignature(signaturePage.ctx, w - MARGIN, MARGIN + 24);
      drawSeal(signaturePage.ctx, spec.input, w - MARGIN, MARGIN + 38);
      writer.add(signaturePage.canvas);
    }
  });
}

function resultColumns(input: MeetingArchiveInput): Column[] {
  const definitions: Record<string, Column> = {
    index: { label: "序号", weight: 10 },
    name: { label: "姓名", weight: 24, align: "left" },
    unit: { label: "单位", weight: 42, align: "left" },
    title: { label: "现职称", weight: 24, align: "left" },
    recommend: { label: input.labels.recommend, weight: 16 },
    not_recommend: { label: input.labels.not_recommend, weight: 18 },
    abstain: { label: input.labels.abstain, weight: 14 },
  };
  return input.config.columns.filter((column) => column.visible).map((column) => ({
    ...(definitions[column.key] ?? definitions["name"]!),
    label: column.label,
  }));
}

function resultRows(input: MeetingArchiveInput) {
  const visible = input.config.columns.filter((column) => column.visible);
  return input.resultRows.map((row, index) => visible.map((column) => {
    if (column.key === "index") return String(index + 1);
    if (column.key === "name") return row.name;
    if (column.key === "unit") return row.unit ?? "—";
    if (column.key === "title") return row.title ?? "—";
    return String(row[column.key]);
  }));
}

function writeResultSignatures(writer: PdfWriter, input: MeetingArchiveInput, images: SignatureImages) {
  const signers = signersFromSheets(input.sheets);
  const signerBlockId = input.config.signatures.find((signature) => signature.slots)?.id;
  const orientation = input.config.orientation;
  const { w, h } = A4[orientation];
  const right = w - MARGIN;
  let page = makeCanvas(orientation, input);
  let y = MARGIN + 23;
  centered(page.ctx, input.schoolName, MARGIN + 6, w, 4.8);
  centered(page.ctx, `${input.sessionTitle} · 委员签字确认页`, MARGIN + 14, w, 4);
  const newPage = () => {
    writer.add(page.canvas);
    page = makeCanvas(orientation, input);
    centered(page.ctx, `${input.sessionTitle} · 委员签字确认页（续）`, MARGIN + 8, w, 3.8);
    y = MARGIN + 20;
  };

  for (const signature of input.config.signatures) {
    if (signature.slots) {
      if (y + 15 > h - MARGIN - 12) newPage();
      page.ctx.fillStyle = "#333";
      page.ctx.font = `400 3.3px ${FONT}`;
      page.ctx.textAlign = "left";
      page.ctx.fillText(`${signature.label}：`, MARGIN, y);
      y += 8;
      const fill = signatureSlotFill(
        signatureSlotCount(input.submitted, input.judgeCount, signature.slotOffset ?? 0),
        signature.id === signerBlockId ? signers : [],
      );
      const rows = signatureSlotRows(fill.length);
      for (const row of rows) {
        if (y + 11 > h - MARGIN - 12) {
          newPage();
          page.ctx.fillStyle = "#333";
          page.ctx.font = `400 3.2px ${FONT}`;
          page.ctx.textAlign = "left";
          page.ctx.fillText(`${signature.label}（续）：`, MARGIN, y);
          y += 8;
        }
        const gap = 5;
        const slotWidth = (right - MARGIN - gap * 4) / 5;
        row.forEach((slot, index) => {
          const x = MARGIN + index * (slotWidth + gap);
          line(page.ctx, x, y + 4, x + slotWidth, y + 4, "#555");
          const signer = fill[slot];
          if (signer) drawSignature(page.ctx, images.get(signer.signature), x, y + 4, slotWidth, 9);
        });
        y += 11;
      }
      y += 5;
      continue;
    }
    for (let index = 0; index < signature.lines; index += 1) {
      if (y + 13 > h - MARGIN - 12) newPage();
      page.ctx.fillStyle = "#333";
      page.ctx.font = `400 3.3px ${FONT}`;
      page.ctx.textAlign = "left";
      if (index === 0) page.ctx.fillText(`${signature.label}：`, MARGIN, y + 4);
      const lineStart = MARGIN + 42;
      const dateWidth = signature.showDate && index === 0 ? 48 : 0;
      line(page.ctx, lineStart, y + 5, right - dateWidth, y + 5, "#555");
      if (dateWidth) {
        page.ctx.fillText("日期：", right - 44, y + 4);
        line(page.ctx, right - 31, y + 5, right, y + 5, "#555");
      }
      y += 13;
    }
    y += 5;
  }
  if (input.config.showSeal) {
    if (y + 34 > h - MARGIN - 12) newPage();
    drawSeal(page.ctx, input, right, y + 4);
  }
  writer.add(page.canvas);
}

export async function buildSummaryPdf(input: MeetingArchiveInput) {
  const writer = await PdfWriter.create(`${input.sessionTitle} 评审结果汇总排名表`);
  writeSimpleTable(writer, {
    input,
    school: input.schoolName,
    title: `${input.sessionTitle} · 评审结果汇总排名表`,
    subtitle: `应到评委 ${input.judgeCount} 人 · 实际提交 ${input.submitted} 人 · 按${input.labels.recommend}票数排序`,
    columns: [
      { label: "序号", weight: 10 },
      { label: "姓名", weight: 28, align: "left" },
      { label: "学科组", weight: 42, align: "left" },
      { label: `${input.labels.recommend}票数`, weight: 22 },
    ],
    rows: input.summary.map((row) => [String(row.rank), row.name, row.group, String(row.recommend)]),
    simpleSignature: true,
  });
  return writer.output();
}

export async function buildResultConfirmationPdf(input: MeetingArchiveInput) {
  const writer = await PdfWriter.create(`${input.sessionTitle} 全体委员签字确认单`, input.config.orientation);
  writeSimpleTable(writer, {
    input,
    school: applyResultSheetTokens(input.config.schoolTitle, {
      school: input.schoolName, session: input.sessionTitle, judgeCount: input.judgeCount, submitted: input.submitted,
    }),
    title: applyResultSheetTokens(input.config.documentTitle, {
      school: input.schoolName, session: input.sessionTitle, judgeCount: input.judgeCount, submitted: input.submitted,
    }),
    subtitle: applyResultSheetTokens(input.config.summaryTemplate, {
      school: input.schoolName, session: input.sessionTitle, judgeCount: input.judgeCount, submitted: input.submitted,
    }),
    columns: resultColumns(input),
    rows: resultRows(input),
    orientation: input.config.orientation,
    deferSignature: true,
  });
  writeResultSignatures(writer, input, await loadSignatureImages(input.sheets));
  return writer.output();
}

export async function buildRoundsPdf(input: MeetingArchiveInput) {
  const writer = await PdfWriter.create(`${input.sessionTitle} 各轮次淘汰晋级流转记录`, "landscape");
  const rows = input.rounds.map((round) => [
    `第 ${round.round} 轮`,
    String(round.poolSize),
    String(round.quota ?? "按规则"),
    round.status !== "closed" ? "投票未结束" : round.confirmed ? "已确认" : "待确认",
    round.confirmed ? round.passed.map((person) => `${person.name}（${person.votes}票）`).join("、") || "无" : "—",
    round.confirmed ? round.notPassed.map((person) => person.name).join("、") || "无" : "—",
  ]);
  writeSimpleTable(writer, {
    input,
    school: input.schoolName,
    title: `${input.sessionTitle} · 各轮次淘汰/晋级流转记录`,
    subtitle: "按实际保存的通过名单记录；未确认名单不作推断",
    columns: [
      { label: "轮次", weight: 14 }, { label: "参评", weight: 10 }, { label: "名额", weight: 12 },
      { label: "状态", weight: 18 }, { label: `通过名单（${input.labels.recommend}票数）`, weight: 58, align: "left" },
      { label: "本轮未通过人员", weight: 48, align: "left" },
    ],
    rows: rows.length ? rows : [["—", "—", "—", "—", "此旧归档未保存轮次流转记录", "—"]],
    orientation: "landscape",
    simpleSignature: true,
  });
  return writer.output();
}

function ballotTotals(sheet: JudgeSheetData, input: MeetingArchiveInput) {
  const counts = { recommend: 0, not_recommend: 0, abstain: 0 };
  for (const row of sheet.rows) if (row.choice) counts[row.choice] += 1;
  return `${input.labels.recommend} ${counts.recommend} 人 · ${input.labels.not_recommend} ${counts.not_recommend} 人 · ${input.labels.abstain} ${counts.abstain} 人`;
}

function judgeFooterText(text: string, input: MeetingArchiveInput, sheet: JudgeSheetData) {
  return text.replaceAll("{{school}}", input.schoolName).replaceAll("{{session}}", input.sessionTitle)
    .replaceAll("{{judge}}", sheet.judgeName).replaceAll("{{unit}}", sheet.judgeUnit ?? "");
}

export async function buildJudgeBallotsPdf(input: MeetingArchiveInput) {
  const writer = await PdfWriter.create(`${input.sessionTitle} 各评委个人独立表决单`);
  if (input.sheets.length === 0) {
    writeSimpleTable(writer, {
      input, school: input.schoolName, title: `${input.sessionTitle} · 各评委个人独立表决单`,
      subtitle: "暂无已提交评委", columns: [{ label: "说明", weight: 1 }], rows: [["暂无个人表决单"]],
    });
    return writer.output();
  }
  const images = await loadSignatureImages(input.sheets);
  for (const sheet of input.sheets) {
    const signed = sheetSignature(sheet);
    const pages = paginateJudgeSheet(sheet, input.config.judgeSheet);
    for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
      const page = pages[pageIndex];
      if (!page) continue;
      const { canvas, ctx, w, h } = makeCanvas("portrait", input);
      let y = MARGIN;
      if (input.config.judgeSheet.headerText) {
        centered(ctx, judgeFooterText(input.config.judgeSheet.headerText, input, sheet), y + 4, w, 2.8, "#666");
        y += 8;
      }
      if (pageIndex === 0 || input.config.judgeSheet.repeatPageHeading) {
        if (input.config.judgeSheet.showSchool) centered(ctx, input.schoolName, y + 5, w, 4.5);
        if (input.config.judgeSheet.showSession) centered(ctx, `${input.sessionTitle} · 评委个人表决单`, y + 12, w, 3.8);
        const meta = `${input.config.judgeSheet.showJudge ? `评委：${sheet.judgeName}${sheet.judgeUnit ? ` · ${sheet.judgeUnit}` : ""}` : ""}${input.config.judgeSheet.showSubmittedAt ? `　提交时间：${sheet.submittedAt ? new Date(sheet.submittedAt).toLocaleString("zh-CN") : "—"}` : ""}`;
        if (meta.trim()) centered(ctx, meta, y + 19, w, 2.8, "#666");
        y += 26;
      } else {
        centered(ctx, `${sheet.judgeName} · 个人表决单（续）`, y + 4, w, 3.2, "#666");
        y += 10;
      }
      const columns: Column[] = [
        { label: "序号", weight: 10 }, { label: "姓名", weight: 26, align: "left" },
        { label: "单位", weight: 38, align: "left" }, { label: "现职称", weight: 25, align: "left" },
        { label: "本人表决", weight: 20 },
      ];
      const widths = tableHead(ctx, columns, MARGIN, y, w - MARGIN * 2);
      page.rows.forEach((row, rowIndex) => tableRow(ctx, [String(page.offset + rowIndex + 1), row.name, row.unit ?? "—", row.title ?? "—", row.choice ? input.labels[row.choice] : "—"], widths, MARGIN, y + 9 + rowIndex * 8, columns));
      const contentEnd = y + 9 + page.rows.length * 8;
      const last = pageIndex === pages.length - 1;
      if (last) centered(ctx, ballotTotals(sheet, input), contentEnd + 8, w, 3, "#555");
      const signatureY = h - MARGIN - 13;
      if (input.config.judgeSheet.signatureMode === "every_page" || last) {
        ctx.fillStyle = "#444";
        ctx.font = `400 3.1px ${FONT}`;
        ctx.textAlign = "left";
        ctx.fillText("评委本人签字：", MARGIN, signatureY);
        line(ctx, MARGIN + 31, signatureY + 1, MARGIN + 83, signatureY + 1, "#555");
        ctx.fillText("日期：", w - MARGIN - 55, signatureY);
        line(ctx, w - MARGIN - 42, signatureY + 1, w - MARGIN, signatureY + 1, "#555");
        if (signed) {
          drawSignature(ctx, images.get(signed.image), MARGIN + 31, signatureY + 1, 52, 11);
          ctx.fillText(signed.date, w - MARGIN - 40, signatureY);
        }
      }
      if (last && input.config.showSeal && contentEnd + 43 < signatureY) {
        drawSeal(ctx, input, w - MARGIN, contentEnd + 13);
      }
      const footer = judgeFooterText(input.config.judgeSheet.footerText, input, sheet);
      if (footer) centered(ctx, footer, h - MARGIN - 3, w, 2.5, "#888");
      writer.add(canvas, input.config.judgeSheet.showPageNumber);
      if (last && input.config.showSeal && contentEnd + 43 >= signatureY) {
        const sealPage = makeCanvas("portrait", input);
        centered(sealPage.ctx, `${sheet.judgeName} · 个人表决单盖章页`, MARGIN + 8, w, 4);
        drawSeal(sealPage.ctx, input, w - MARGIN, MARGIN + 24);
        writer.add(sealPage.canvas, input.config.judgeSheet.showPageNumber);
      }
    }
  }
  return writer.output();
}
