export type SignatureJudge = { id: string; full_name: string; username: string | null; unit: string | null };
export type TableLayout = { top: number; bottom: number; left: number; right: number; nameLeft: number; nameRight: number; rows: number };
export type SignatureDraft = { key: string; page: number; row: number; name: string; judgeId: string; image: string; confirmed: boolean };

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

/** Find contiguous ruled lines and use their centre, not each ink pixel. */
export function lineCenters(counts: number[], threshold: number): number[] {
  const result: number[] = [];
  let start = -1;
  for (let i = 0; i <= counts.length; i++) {
    if ((counts[i] ?? 0) >= threshold) { if (start < 0) start = i; }
    else if (start >= 0) { result.push(Math.round((start + i - 1) / 2)); start = -1; }
  }
  return result;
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