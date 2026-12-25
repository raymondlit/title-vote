export type SignatureJudge = { id: string; full_name: string; username: string | null; unit: string | null };
export type TableLayout = { top: number; bottom: number; left: number; right: number; nameLeft: number; nameRight: number; rows: number };
export type SignatureDraft = { key: string; page: number; row: number; name: string; judgeId: string; image: string; confirmed: boolean };
export type LineBand = { start: number; end: number; center: number };
export type SignatureGrid = { columns: LineBand[]; rows: LineBand[] };
/** Percentage bounds describe the exact pixels used by preview and extraction. */
export type SignatureFrame = { left: number; right: number; top: number; bottom: number };
export type SignatureEdge = keyof SignatureFrame;

export function signatureFrame(width: number, height: number, layout: TableLayout, boundaries: number[] | null, grid: SignatureGrid | null, row: number, column = 3): SignatureFrame {
  const top = boundaries?.[row] ?? layout.top + (layout.bottom-layout.top)*row/layout.rows;
  const bottom = boundaries?.[row+1] ?? layout.top + (layout.bottom-layout.top)*(row+1)/layout.rows;
  const detected = grid ? innerCellBounds(grid, row, column) : null;
  const leftEdge = detected?.left ?? Math.round(width * (column === 1 ? layout.nameLeft : layout.left) / 100);
  const rightEdge = detected ? detected.right + 1 : Math.round(width * (column === 1 ? layout.nameRight : layout.right) / 100);
  const topEdge = detected?.top ?? Math.round(height * top / 100);
  const bottomEdge = detected ? detected.bottom + 1 : Math.round(height * bottom / 100);
  const inset = detected ? Math.min(6, Math.max(2, Math.round(Math.min(rightEdge-leftEdge, bottomEdge-topEdge)*0.02))) : Math.max(3, Math.round(width/350));
  return { left: (leftEdge+inset)/width*100, right: Math.max(leftEdge+inset+1,rightEdge-inset)/width*100, top: (topEdge+inset)/height*100, bottom: Math.max(topEdge+inset+1,bottomEdge-inset)/height*100 };
}

export function moveSignatureEdge(frames: SignatureFrame[], row: number, edge: SignatureEdge, value: number, wholeColumn = false): SignatureFrame[] {
  if (!Number.isFinite(value)) return frames;
  return frames.map((frame, i) => {
    if (i !== row && !(wholeColumn && (edge === "left" || edge === "right"))) return frame;
    const min = edge === "right" ? frame.left+0.2 : edge === "bottom" ? frame.top+0.2 : 0;
    const max = edge === "left" ? frame.right-0.2 : edge === "top" ? frame.bottom-0.2 : 100;
    return { ...frame, [edge]: Math.max(min, Math.min(max, value)) };
  });
}

export function normalizeSignatureName(name: string): string {
  return name.normalize("NFKC").replace(/[\s·・]/g, "").trim();
}

/** Only unique exact printed-name matches are proposed; handwriting is never identity proof. */
export function matchSignatureJudge(name: string, judges: SignatureJudge[]): string {
  const normalized = normalizeSignatureName(name);
  if (!normalized) return "";
  const matches = judges.filter((j) => normalizeSignatureName(j.full_name) === normalized);
  return matches.length === 1 ? matches[0]!.id : "";
}

export function layoutProblem(layout: TableLayout): string | null {
  const { top, bottom, left, right, nameLeft, nameRight, rows } = layout;
  if (![top, bottom, left, right, nameLeft, nameRight].every((n) => Number.isFinite(n) && n >= 0 && n <= 100)) return "位置须为 0–100 的百分比";
  if (bottom <= top || right <= left || nameRight <= nameLeft || nameRight > left) return "请检查签名列、姓名列和名单上下边界";
  if (!Number.isInteger(rows) || rows < 1 || rows > 100) return "本页人数须为 1–100 的整数（不含表头）";
  return null;
}

export function signatureDraftProblem(rows: SignatureDraft[], judges: SignatureJudge[]): string | null {
  if (!rows.length) return "请先勾选已核对的签名";
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row.confirmed || !row.image || !judges.some((j) => j.id === row.judgeId)) return "请逐行核对签名并选择本校评委账号";
    if (ids.has(row.judgeId)) return "同一评委不能绑定两张签名，请取消重复行";
    ids.add(row.judgeId);
  }
  return null;
}

/** Find contiguous ruled lines and retain their full width, not just their centre. */
export function lineBands(counts: number[], threshold: number): LineBand[] {
  const result: LineBand[] = [];
  let start = -1;
  for (let i = 0; i <= counts.length; i++) {
    if ((counts[i] ?? 0) >= threshold) { if (start < 0) start = i; }
    else if (start >= 0) {
      const end = i - 1;
      result.push({ start, end, center: Math.round((start + end) / 2) });
      start = -1;
    }
  }
  return result;
}

export function lineCenters(counts: number[], threshold: number): number[] {
  return lineBands(counts, threshold).map((line) => line.center);
}

/** Return the inside of a detected cell, excluding both complete grid lines. */
export function innerCellBounds(grid: SignatureGrid, row: number, column: number): { left: number; right: number; top: number; bottom: number } | null {
  const leftLine = grid.columns[column];
  const rightLine = grid.columns[column + 1];
  const topLine = grid.rows[row + 1];
  const bottomLine = grid.rows[row + 2];
  if (!leftLine || !rightLine || !topLine || !bottomLine) return null;
  const bounds = { left: leftLine.end + 1, right: rightLine.start - 1, top: topLine.end + 1, bottom: bottomLine.start - 1 };
  return bounds.right >= bounds.left && bounds.bottom >= bounds.top ? bounds : null;
}

/** Remove paper colour; keep antialiasing, requiring actual ink before binding. */
export function transparentSignature(rgba: Uint8ClampedArray): { pixels: Uint8ClampedArray; ink: number } {
  const pixels = new Uint8ClampedArray(rgba.length);
  let ink = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const shade = ((rgba[i] ?? 255) + (rgba[i + 1] ?? 255) + (rgba[i + 2] ?? 255)) / 3;
    const alpha = shade >= 215 ? 0 : Math.round((215 - shade) / 215 * 255);
    pixels[i + 3] = alpha;
    if (alpha > 60) ink++;
  }
  return { pixels, ink };
}
/**
 * Remove only long, thin ruled lines at a cell edge (or spanning almost the
 * whole cell). Ordinary short handwriting strokes are left untouched.
 */
export function removeRuledLines(pixels: Uint8ClampedArray, width: number, height: number): { pixels: Uint8ClampedArray; ink: number; removed: number } {
  const output = new Uint8ClampedArray(pixels);
  if (width < 1 || height < 1 || pixels.length !== width * height * 4) return { pixels: output, ink: 0, removed: 0 };
  const horizontalCounts = new Array<number>(height).fill(0);
  const verticalCounts = new Array<number>(width).fill(0);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if ((pixels[(y * width + x) * 4 + 3] ?? 0) > 30) {
      horizontalCounts[y] = (horizontalCounts[y] ?? 0) + 1;
      verticalCounts[x] = (verticalCounts[x] ?? 0) + 1;
    }
  }
  const horizontal = lineBands(horizontalCounts, Math.max(8, Math.ceil(width * 0.55)));
  const vertical = lineBands(verticalCounts, Math.max(8, Math.ceil(height * 0.55)));
  let removed = 0;
  const clear = (x: number, y: number) => {
    const index = (y * width + x) * 4 + 3;
    if ((output[index] ?? 0) > 0) { output[index] = 0; removed++; }
  };
  for (const band of horizontal) {
    if (band.end - band.start + 1 > Math.max(8, Math.round(height * 0.25))) continue;
    const edge = Math.max(2, Math.round(height * 0.08));
    let peak = 0;
    for (let y = band.start; y <= band.end; y++) peak = Math.max(peak, horizontalCounts[y] ?? 0);
    if (band.start > edge && band.end < height - 1 - edge && peak < width * 0.9) continue;
    for (let y = Math.max(0, band.start - 1); y <= Math.min(height - 1, band.end + 1); y++) for (let x = 0; x < width; x++) clear(x, y);
  }
  for (const band of vertical) {
    if (band.end - band.start + 1 > Math.max(8, Math.round(width * 0.25))) continue;
    const edge = Math.max(2, Math.round(width * 0.08));
    let peak = 0;
    for (let x = band.start; x <= band.end; x++) peak = Math.max(peak, verticalCounts[x] ?? 0);
    if (band.start > edge && band.end < width - 1 - edge && peak < height * 0.9) continue;
    for (let x = Math.max(0, band.start - 1); x <= Math.min(width - 1, band.end + 1); x++) for (let y = 0; y < height; y++) clear(x, y);
  }
  let ink = 0;
  for (let i = 3; i < output.length; i += 4) if ((output[i] ?? 0) > 60) ink++;
  return { pixels: output, ink, removed };
}
