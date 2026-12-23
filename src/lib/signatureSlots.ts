/** Each signer gets an independent short line; A4 fits five per row. */
export const SIGNATURE_SLOTS_PER_ROW = 5;

/** Slots = judges who submitted (or roster size before anyone submits) minus signers listed separately. */
export function signatureSlotCount(submitted: number, judgeCount: number, offset: number): number {
  const base = submitted > 0 ? submitted : judgeCount;
  return Math.max(1, Math.floor(base) - Math.max(0, Math.floor(offset)));
}

export function signatureSlotRows(count: number, perRow = SIGNATURE_SLOTS_PER_ROW): number[][] {
  const rows: number[][] = [];
  for (let i = 0; i < count; i += perRow) {
    rows.push(Array.from({ length: Math.min(perRow, count - i) }, (_, k) => i + k));
  }
  return rows;
}

/** 已在线签署的评委：姓名与固定在其选票上的签名图片。 */
export type SheetSigner = { name: string; signature: string };

const SIGNATURE_IMAGE = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;

/** 只接受与数据库约束一致的 PNG data URL；其余一律当作未签署，绝不写进文档。 */
export function isSignatureImage(value: unknown): value is string {
  return typeof value === "string" && value.length <= 300_000 && SIGNATURE_IMAGE.test(value);
}

export function signersFromSheets(
  sheets: readonly { judgeName: string; signedAt?: string | null; signature?: string | null }[],
): SheetSigner[] {
  return sheets.flatMap((sheet) =>
    sheet.signedAt && isSignatureImage(sheet.signature) ? [{ name: sheet.judgeName, signature: sheet.signature }] : [],
  );
}

/**
 * 已签署评委按名单顺序占用前面的签字格，其余留空供纸质手签。
 * 签名多于签字格时增加签字格，任何人的签名都不会被丢掉。
 */
export function signatureSlotFill(count: number, signers: readonly SheetSigner[]): (SheetSigner | null)[] {
  const total = Math.max(count, signers.length);
  return Array.from({ length: total }, (_, index) => signers[index] ?? null);
}

/** 读取 PNG 自带的宽高，用来给 Word 等不会自动等比缩放的阅读器写明尺寸。 */
export function pngSize(signature: string): { width: number; height: number } | null {
  if (!isSignatureImage(signature)) return null;
  try {
    const head = atob(signature.slice(signature.indexOf(",") + 1).slice(0, 32));
    if (head.length < 24 || head.slice(12, 16) !== "IHDR") return null;
    const read = (at: number) =>
      ((head.charCodeAt(at) << 24) | (head.charCodeAt(at + 1) << 16) | (head.charCodeAt(at + 2) << 8) | head.charCodeAt(at + 3)) >>> 0;
    const width = read(16);
    const height = read(20);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  }
}

/** 等比缩放到不超过给定宽高的 <img>；图片不合格时返回空串。 */
export function signatureImgHtml(signature: unknown, name: string, maxWidth: number, maxHeight: number): string {
  if (!isSignatureImage(signature)) return "";
  const size = pngSize(signature) ?? { width: maxWidth, height: maxHeight };
  const scale = Math.min(maxWidth / size.width, maxHeight / size.height);
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));
  const alt = `${name}的手写签名`.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<img src="${signature}" alt="${alt}" width="${width}" height="${height}" style="width:${width}px;height:${height}px;vertical-align:bottom">`;
}
