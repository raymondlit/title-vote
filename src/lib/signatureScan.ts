import { innerCellBounds, layoutProblem, lineBands, matchSignatureJudge, removeRuledLines, transparentSignature, type SignatureDraft, type SignatureGrid, type SignatureJudge, type TableLayout } from "./signatureImport";
import model from "@/assets/signature-ocr.asset.json";
import ocrWorkerUrl from "tesseract.js/dist/worker.min.js?url";
import ocrCoreUrl from "tesseract.js-core/tesseract-core-lstm.wasm.js?url";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

export type ScanPage = { canvas: HTMLCanvasElement; preview: string };
export type { SignatureGrid } from "./signatureImport";
function canvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement("canvas"); c.width = width; c.height = height; return c;
}
function context(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("浏览器无法处理图片，请换用新版浏览器");
  return ctx;
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("已取消识别"));
  return new Promise((resolve, reject) => {
    const cancel = () => reject(new Error("已取消识别"));
    signal.addEventListener("abort",cancel,{ once:true });
    promise.then(resolve,reject).finally(() => signal.removeEventListener("abort",cancel));
  });
}

export async function openSignatureFile(file: File): Promise<{ count: number; getPage: (page: number) => Promise<ScanPage>; destroy: () => void }> {
  if (file.size > 20 * 1024 * 1024) throw new Error("签到表不能超过 20MB");
  if (/\.pdf$/i.test(file.name)) {
    const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist");
    GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const pdf = await task.promise.catch(async () => { await task.destroy(); throw new Error("无法读取 PDF，请确认文件未加密且未损坏"); });
    if (pdf.numPages > 20) { await task.destroy(); throw new Error("请拆分为每份不超过 20 页的签到表"); }
    return { count: pdf.numPages, destroy: () => { void task.destroy(); }, getPage: async (number) => {
      const page = await pdf.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, 2000 / Math.max(base.width, base.height)) });
      const c = canvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvasContext: context(c), canvas: c, viewport }).promise;
      page.cleanup();
      return { canvas: c, preview: c.toDataURL("image/jpeg", 0.85) };
    } };
  }
  if (!/\.(jpe?g|png)$/i.test(file.name)) throw new Error("请上传 PDF、JPG 或 PNG 签到表");
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("无法读取图片，请重新扫描并保存为 JPG 或 PNG"); });
  const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  const c = canvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  const ctx = context(c); ctx.fillStyle = "white"; ctx.fillRect(0,0,c.width,c.height); ctx.drawImage(bitmap,0,0,c.width,c.height); bitmap.close();
  return { count: 1, destroy: () => { c.width = 0; c.height = 0; }, getPage: async () => ({ canvas: c, preview: c.toDataURL("image/jpeg",0.85) }) };
}

/** Standard ruled four-column tables; tilted/unruled photos require administrator correction. */
export function detectSignatureLayout(c: HTMLCanvasElement): { layout: TableLayout; boundaries: number[]; grid: SignatureGrid } | null {
  const { width, height } = c;
  const data = context(c).getImageData(0,0,width,height).data;
  const horizontal = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4;
    if ((data[p] ?? 255) + (data[p+1] ?? 255) + (data[p+2] ?? 255) < 420) horizontal[y] = (horizontal[y] ?? 0) + 1;
  }
  const horizontalBands = lineBands(horizontal, width * 0.45);
  const lines = horizontalBands.map((line) => line.center);
  if (lines.length < 3 || lines.length > 102) return null;
  const first = lines[0]!; const last = lines.at(-1)!;
  const vertical = new Array<number>(width).fill(0);
  for (let x = 0; x < width; x++) for (let y = first; y <= last; y++) {
    const p = (y * width + x) * 4;
    if ((data[p] ?? 255) + (data[p+1] ?? 255) + (data[p+2] ?? 255) < 420) vertical[x] = (vertical[x] ?? 0) + 1;
  }
  const verticalBands = lineBands(vertical, (last-first) * 0.65);
  const columns = verticalBands.map((line) => line.center);
  if (columns.length !== 5) return null;
  const layout = { top: lines[1]! / height * 100, bottom: last / height * 100, left: columns[3]! / width * 100, right: columns[4]! / width * 100, nameLeft: columns[1]! / width * 100, nameRight: columns[2]! / width * 100, rows: lines.length - 2 };
  return { layout, boundaries: lines.slice(1).map((y) => y / height * 100), grid: { columns: verticalBands, rows: horizontalBands } };
}

function crop(c: HTMLCanvasElement, left: number, right: number, top: number, bottom: number, grid: SignatureGrid | null, row: number, column: number): HTMLCanvasElement {
  let leftEdge = Math.round(c.width * left / 100);
  let rightEdge = Math.round(c.width * right / 100);
  let topEdge = Math.round(c.height * top / 100);
  let bottomEdge = Math.round(c.height * bottom / 100);
  const detected = grid ? innerCellBounds(grid, row, column) : null;
  if (detected) {
    leftEdge = detected.left;
    rightEdge = detected.right + 1;
    topEdge = detected.top;
    bottomEdge = detected.bottom + 1;
  }
  const cellWidth = Math.max(1, rightEdge - leftEdge);
  const cellHeight = Math.max(1, bottomEdge - topEdge);
  const inset = detected
    ? Math.min(6, Math.max(2, Math.round(Math.min(cellWidth, cellHeight) * 0.02)))
    : Math.max(3, Math.round(c.width / 350));
  const x = leftEdge + inset;
  const y = topEdge + inset;
  const w = Math.max(1, cellWidth - inset * 2);
  const h = Math.max(1, cellHeight - inset * 2);
  const out = canvas(w,h); context(out).drawImage(c,x,y,w,h,0,0,w,h); return out;
}

function signatureImage(c: HTMLCanvasElement): string {
  const ctx = context(c);
  const cleaned = removeRuledLines(transparentSignature(ctx.getImageData(0,0,c.width,c.height).data).pixels, c.width, c.height);
  if (cleaned.ink < 12) return "";
  let left=c.width, right=0, top=c.height, bottom=0;
  for (let y=0;y<c.height;y++) for (let x=0;x<c.width;x++) if ((cleaned.pixels[(y*c.width+x)*4+3] ?? 0)>30) { left=Math.min(left,x); right=Math.max(right,x); top=Math.min(top,y); bottom=Math.max(bottom,y); }
  const imageData = ctx.createImageData(c.width,c.height);
  imageData.data.set(cleaned.pixels);
  ctx.putImageData(imageData,0,0);
  const w = right-left+1, h = bottom-top+1, scale = Math.min(1,600/w,200/h);
  const out = canvas(Math.ceil(w*scale)+12,Math.ceil(h*scale)+12);
  context(out).drawImage(c,left,top,w,h,6,6,w*scale,h*scale);
  return out.toDataURL("image/png");
}

export async function scanSignatureRows(page: ScanPage, pageNumber: number, layout: TableLayout, judges: SignatureJudge[], boundaries: number[] | null, onProgress: (text: string) => void, signal: AbortSignal, grid: SignatureGrid | null = null): Promise<{ rows: SignatureDraft[]; ocrFailed: boolean }> {
  const problem = layoutProblem(layout); if (problem) throw new Error(problem);
  let worker: Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>> | null = null;
  let ocrFailed = false;
  const abort = () => { if (worker) void worker.terminate(); };
  signal.addEventListener("abort",abort,{ once:true });
  try {
    onProgress("正在加载本地中文识别工具…");
    try {
      const { createWorker, OEM, PSM } = await import("tesseract.js");
      // v7's Lang-object initialization uses the bytes as a language name.
      // Use a string code and our own same-origin model directory instead.
      let failInitialization: (reason: Error) => void = () => {};
      const initializationFailure = new Promise<never>((_, reject) => { failInitialization = reject; });
      const pending = createWorker("chi_sim", OEM.LSTM_ONLY, { workerPath: new URL(ocrWorkerUrl, window.location.href).href, corePath: new URL(ocrCoreUrl, window.location.href).href, langPath: new URL(".",new URL(model.url,window.location.href)).href, gzip: false, cacheMethod: "none", errorHandler: () => failInitialization(new Error("中文识别工具暂不可用")) });
      void pending.then((loaded) => { if (signal.aborted) void loaded.terminate(); }, () => {});
      worker = await abortable(Promise.race([pending,initializationFailure]),signal);
      if (signal.aborted) throw new Error("已取消识别");
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
    } catch { if (signal.aborted) throw new Error("已取消识别"); ocrFailed = true; }
    const rows: SignatureDraft[] = [];
    for (let i=0;i<layout.rows;i++) {
      if (signal.aborted) throw new Error("已取消识别");
      onProgress(`正在裁切第 ${i+1} / ${layout.rows} 行…`);
      const top = boundaries?.[i] ?? layout.top + (layout.bottom-layout.top)*i/layout.rows;
      const bottom = boundaries?.[i+1] ?? layout.top + (layout.bottom-layout.top)*(i+1)/layout.rows;
      const image = signatureImage(crop(page.canvas,layout.left,layout.right,top,bottom,grid,i,3));
      let name = "";
      if (worker && !ocrFailed) try {
        const result = await abortable(worker.recognize(crop(page.canvas,layout.nameLeft,layout.nameRight,top,bottom,grid,i,1)),signal);
        name = result.data.text.trim();
      } catch { if (signal.aborted) throw new Error("已取消识别"); ocrFailed = true; }
      rows.push({ key: `${pageNumber}-${i}`, page: pageNumber, row: i+1, name, judgeId: matchSignatureJudge(name,judges), image, confirmed: false });
    }
    return { rows, ocrFailed };
  } finally { signal.removeEventListener("abort",abort); if (worker) await worker.terminate(); }
}