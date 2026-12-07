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
