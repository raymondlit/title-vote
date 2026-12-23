import { describe, expect, it } from "vitest";
import { pngSize, signatureImgHtml, signatureSlotCount, signatureSlotFill, signatureSlotRows, signersFromSheets } from "./signatureSlots";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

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

  it("fills slots with signed judges in list order and leaves the rest for hand signing", () => {
    const a = { name: "甲", signature: PNG };
    const b = { name: "乙", signature: PNG };
    expect(signatureSlotFill(4, [a, b])).toEqual([a, b, null, null]);
  });
  it("never drops a signature when more judges signed than there are slots", () => {
    const signers = Array.from({ length: 29 }, (_, i) => ({ name: `评委${i}`, signature: PNG }));
    expect(signatureSlotFill(27, signers)).toHaveLength(29);
  });
  it("shows only judges who signed themselves with a valid bound image", () => {
    expect(signersFromSheets([
      { judgeName: "甲", signedAt: "2026-12-23T03:00:00Z", signature: PNG },
      { judgeName: "乙", signedAt: null, signature: PNG },
      { judgeName: "丙", signedAt: "2026-12-23T03:00:00Z", signature: 'x" onerror="alert(1)' },
      { judgeName: "丁" },
    ])).toEqual([{ name: "甲", signature: PNG }]);
  });
  it("writes scaled dimensions and refuses anything that is not a PNG data URL", () => {
    expect(pngSize(PNG)).toEqual({ width: 1, height: 1 });
    expect(signatureImgHtml(PNG, '甲"<', 110, 34)).toContain('width="34" height="34"');
    expect(signatureImgHtml(PNG, '甲"<', 110, 34)).not.toContain('甲"<');
    expect(signatureImgHtml('javascript:alert(1)', "甲", 110, 34)).toBe("");
  });
});
