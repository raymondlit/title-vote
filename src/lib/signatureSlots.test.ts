import { describe, expect, it } from "vitest";
import { signatureSlotCount, signatureSlotRows } from "./signatureSlots";

describe("signature slots", () => {
  it("29 submitted minus chair and supervisor gives 27 slots", () => {
    expect(signatureSlotCount(29, 29, 2)).toBe(27);
  });
  it("falls back to roster size before submissions", () => {
    expect(signatureSlotCount(0, 33, 2)).toBe(31);
  });
  it("lays out five per row", () => {
    const rows = signatureSlotRows(27);
    expect(rows.length).toBe(6);
    expect(rows.map((r) => r.length)).toEqual([5, 5, 5, 5, 5, 2]);
  });
});
