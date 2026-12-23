import { describe, expect, it } from "vitest";
import { SIGNATURE_MAX_CHARS, SIGNATURE_PREFIX, signatureEnabled, signatureProblem } from "./judgeSignature";

describe("signatureProblem", () => {
  it("接受透明 PNG 的 data URL", () => {
    expect(signatureProblem(`${SIGNATURE_PREFIX}iVBORw0KGgo=`)).toBeNull();
  });
  it("拒绝空值", () => {
    expect(signatureProblem("")).toBe("签名图片为空");
    expect(signatureProblem(null)).toBe("签名图片为空");
  });
  it("拒绝非 PNG 图片", () => {
    expect(signatureProblem("data:image/jpeg;base64,AAAA")).toBe("签名须为 PNG 图片");
  });
  it("拒绝夹带其他内容的图片数据", () => {
    expect(signatureProblem(`${SIGNATURE_PREFIX}AAAA"><script>`)).toBe("签名图片内容无效");
    expect(signatureProblem(SIGNATURE_PREFIX)).toBe("签名图片内容无效");
  });
  it("拒绝超过数据库上限的图片", () => {
    const big = SIGNATURE_PREFIX + "A".repeat(SIGNATURE_MAX_CHARS);
    expect(signatureProblem(big)).toBe("签名图片过大，请缩小后重试");
  });
});

describe("signatureEnabled", () => {
  it("默认开启，只有学校明确关闭时才停用手写签名自动带入", () => {
    expect(signatureEnabled({ enable_judge_signature: true })).toBe(true);
    expect(signatureEnabled({})).toBe(true);
    expect(signatureEnabled(null)).toBe(true);
    expect(signatureEnabled({ enable_judge_signature: false })).toBe(false);
  });
});
