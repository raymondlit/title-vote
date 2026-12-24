/**
 * 评委签到表生成：严格按管理端评委顺序输出标准四列表格（序号、姓名、单位、签名）。
 * PDF 网格线与 signatureScan.ts 的自动定位规则一致（5 条竖线、N+2 条横线、表外无长横线），
 * 打印签字后扫描回传可直接自动识别裁切。
 */
import { A4, MARGIN, FOOTER_H, downloadBlob } from "@/lib/passwordBookPdf";
import { wordDocumentBlob } from "@/lib/wordDocument";
import { downloadXlsx } from "@/lib/sheet";
import type { SignatureJudge } from "@/lib/signatureImport";

export type SignatureSheetRow = { no: number; full_name: string; unit: string };

export const SHEET_TITLE_H = 22;
export const SHEET_HEAD_H = 11;
export const SHEET_ROW_H = 18;

const FONT = `"Noto Sans SC","PingFang SC","Microsoft YaHei","Hiragino Sans GB",sans-serif`;
const PX = 200 / 25.4;
const COL_WIDTHS = [18, 38, 62, 64] as const; // 合计 182mm = A4.w - MARGIN * 2

export function buildSignatureSheetRows(judges: SignatureJudge[]): SignatureSheetRow[] {
  return judges.map((judge, index) => ({
    no: index + 1,
    full_name: judge.full_name.trim(),
    unit: (judge.unit ?? "").trim(),
  }));
}

/** 首页留出标题区（12 行），续页无大标题（13 行），确保每行 18mm 便于手写签字 */
export function paginateSignatureSheet(rows: SignatureSheetRow[]): SignatureSheetRow[][] {
  const usable = A4.h - MARGIN * 2 - FOOTER_H - SHEET_HEAD_H;
  const firstCap = Math.max(1, Math.floor((usable - SHEET_TITLE_H) / SHEET_ROW_H));
  const restCap = Math.max(1, Math.floor(usable / SHEET_ROW_H));
  const pages: SignatureSheetRow[][] = [];
  let index = 0;
  while (index < rows.length) {
    const cap = pages.length === 0 ? firstCap : restCap;
    pages.push(rows.slice(index, index + cap));
    index += cap;
  }
  return pages.length ? pages : [[]];
}

function sheetTitle(schoolName: string): string {
  const clean = schoolName.trim();
  return clean ? `${clean}评委签到表` : "评委签到表";
}

function clipText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let out = text;
  while (out && ctx.measureText(`${out}…`).width > maxW) out = out.slice(0, -1);
  return `${out}…`;
}

function drawSignatureSheetPage(
  rows: SignatureSheetRow[],
  opts: { title: string; total: number; first: boolean; pageNo: number; pageCount: number },
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(A4.w * PX);
  canvas.height = Math.round(A4.h * PX);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法生成签到表画布");
  ctx.scale(PX, PX);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, A4.w, A4.h);

  const left = MARGIN;
  const right = A4.w - MARGIN;
  let y = MARGIN;

  if (opts.first) {
    ctx.textAlign = "center";
    ctx.fillStyle = "#111111";
    ctx.font = `600 5.6px ${FONT}`;
    ctx.fillText(opts.title, A4.w / 2, y + 7);
    ctx.fillStyle = "#555555";
    ctx.font = `400 3.1px ${FONT}`;
    ctx.fillText(`共 ${opts.total} 位评委 · 请在本人姓名右侧签名栏内使用黑色签字笔工整签字，勿超出边框`, A4.w / 2, y + 14.5);
    ctx.textAlign = "left";
    y += SHEET_TITLE_H;
  }

  const tableTop = y;
  const tableBottom = tableTop + SHEET_HEAD_H + rows.length * SHEET_ROW_H;
  const xs = [left];
  for (const w of COL_WIDTHS) xs.push((xs.at(-1) ?? left) + w);

  // 绘制完整网格线（深色实线，确保扫描回传后自动定位 5 条竖线与全部行边界）
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 0.4;
  const drawLine = (x1: number, y1: number, x2: number, y2: number) => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };

  drawLine(left, tableTop, right, tableTop);
  drawLine(left, tableTop + SHEET_HEAD_H, right, tableTop + SHEET_HEAD_H);
  for (let i = 1; i <= rows.length; i++) {
    const ry = tableTop + SHEET_HEAD_H + i * SHEET_ROW_H;
    drawLine(left, ry, right, ry);
  }
  for (const x of xs) drawLine(x, tableTop, x, tableBottom);

  // 表头文字
  const headers = ["序号", "姓名", "单位", "签名"];
  ctx.fillStyle = "#111111";
  ctx.font = `600 3.8px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  headers.forEach((label, idx) => {
    const cx = ((xs[idx] ?? left) + (xs[idx + 1] ?? right)) / 2;
    ctx.fillText(label, cx, tableTop + SHEET_HEAD_H / 2);
  });

  // 数据行
  rows.forEach((row, idx) => {
    const cy = tableTop + SHEET_HEAD_H + idx * SHEET_ROW_H + SHEET_ROW_H / 2;
    ctx.fillStyle = "#222222";
    ctx.font = `400 3.6px ${FONT}`;
    ctx.textAlign = "center";
    ctx.fillText(String(row.no), ((xs[0] ?? left) + (xs[1] ?? left)) / 2, cy);

    ctx.fillStyle = "#000000";
    ctx.font = `500 4.2px ${FONT}`;
    ctx.fillText(clipText(ctx, row.full_name, COL_WIDTHS[1] - 4), ((xs[1] ?? left) + (xs[2] ?? left)) / 2, cy);

    ctx.fillStyle = "#333333";
    ctx.font = `400 3.4px ${FONT}`;
    ctx.textAlign = "left";
    ctx.fillText(clipText(ctx, row.unit || "—", COL_WIDTHS[2] - 6), (xs[2] ?? left) + 3, cy);
  });

  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#777777";
  ctx.font = `400 2.8px ${FONT}`;
  ctx.textAlign = "center";
  ctx.fillText(`第 ${opts.pageNo} 页 / 共 ${opts.pageCount} 页`, A4.w / 2, A4.h - MARGIN + 2);
  return canvas;
}

export async function buildSignatureSheetPdf(judges: SignatureJudge[], schoolName: string): Promise<Blob> {
  if (document.fonts?.ready) await document.fonts.ready;
  const { jsPDF } = await import("jspdf");
  const rows = buildSignatureSheetRows(judges);
  const pages = paginateSignatureSheet(rows);
  const title = sheetTitle(schoolName);
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
  pages.forEach((pageRows, idx) => {
    if (idx > 0) doc.addPage();
    const canvas = drawSignatureSheetPage(pageRows, {
      title,
      total: rows.length,
      first: idx === 0,
      pageNo: idx + 1,
      pageCount: pages.length,
    });
    doc.addImage(canvas.toDataURL("image/png"), "PNG", 0, 0, A4.w, A4.h, undefined, "FAST");
  });
  doc.setProperties({ title });
  return doc.output("blob");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function buildSignatureSheetHtml(judges: SignatureJudge[], schoolName: string): string {
  const rows = buildSignatureSheetRows(judges);
  const title = escapeHtml(sheetTitle(schoolName));
  const body = rows
    .map(
      (r) =>
        `<tr><td class="c">${r.no}</td><td class="c name">${escapeHtml(r.full_name)}</td><td>${escapeHtml(r.unit || "—")}</td><td></td></tr>`,
    )
    .join("");
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title><style>@page{size:A4 portrait;margin:14mm}body{font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;color:#111;margin:0}h1{text-align:center;font-size:18pt;font-weight:600;margin:0 0 6pt}p.sub{text-align:center;font-size:10pt;color:#555;margin:0 0 14pt}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #111;padding:4pt 6pt;font-size:11pt;vertical-align:middle}thead{display:table-header-group}th{height:11mm;text-align:center;font-weight:600}tbody td{height:18mm}td.c{text-align:center}td.name{font-size:12pt;font-weight:500}tr{page-break-inside:avoid}</style></head><body><h1>${title}</h1><p class="sub">共 ${rows.length} 位评委 · 请在本人姓名右侧签名栏内使用黑色签字笔工整签字，勿超出边框</p><table><colgroup><col style="width:10%"><col style="width:21%"><col style="width:34%"><col style="width:35%"></colgroup><thead><tr><th>序号</th><th>姓名</th><th>单位</th><th>签名</th></tr></thead><tbody>${body}</tbody></table></body></html>`;
}

export function signatureSheetXlsxRows(judges: SignatureJudge[]): string[][] {
  return [
    ["序号", "姓名", "单位", "签名"],
    ...buildSignatureSheetRows(judges).map((r) => [String(r.no), r.full_name, r.unit, ""]),
  ];
}

export async function downloadSignatureSheetPdf(judges: SignatureJudge[], schoolName: string) {
  const blob = await buildSignatureSheetPdf(judges, schoolName);
  downloadBlob(blob, `${sheetTitle(schoolName)}.pdf`);
}

export function downloadSignatureSheetWord(judges: SignatureJudge[], schoolName: string) {
  downloadBlob(wordDocumentBlob(buildSignatureSheetHtml(judges, schoolName)), `${sheetTitle(schoolName)}.doc`);
}

export async function downloadSignatureSheetXlsx(judges: SignatureJudge[], schoolName: string) {
  await downloadXlsx(`${sheetTitle(schoolName)}.xlsx`, signatureSheetXlsxRows(judges), "评委签到表");
}

export function printSignatureSheet(judges: SignatureJudge[], schoolName: string): boolean {
  const win = window.open("", "_blank");
  if (!win) return false;
  win.document.open();
  win.document.write(buildSignatureSheetHtml(judges, schoolName));
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 150);
  return true;
}