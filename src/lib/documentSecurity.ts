export type DocumentSecurityTokens = {
  school: string;
  session: string;
};

export type DocumentSecurityConfig = {
  showWatermark: boolean;
  watermarkText: string;
  showSeal: boolean;
  sealLabel: string;
};

export const DEFAULT_DOCUMENT_SECURITY: DocumentSecurityConfig = {
  showWatermark: false,
  watermarkText: "{{school}} · 内部归档",
  showSeal: false,
  sealLabel: "评审委员会（盖章）",
};

export function normalizeDocumentSecurity(value: unknown): DocumentSecurityConfig {
  const raw = value && typeof value === "object" && !Array.isArray(value)
    ? value as Partial<DocumentSecurityConfig>
    : {};
  return {
    showWatermark: raw.showWatermark === true,
    watermarkText: typeof raw.watermarkText === "string"
      ? raw.watermarkText
      : DEFAULT_DOCUMENT_SECURITY.watermarkText,
    showSeal: raw.showSeal === true,
    sealLabel: typeof raw.sealLabel === "string" ? raw.sealLabel : DEFAULT_DOCUMENT_SECURITY.sealLabel,
  };
}

export function applyDocumentSecurityTokens(text: string, tokens: DocumentSecurityTokens) {
  return text.replaceAll("{{school}}", tokens.school).replaceAll("{{session}}", tokens.session);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    if (character === "&") return "&amp;";
    if (character === "<") return "&lt;";
    if (character === ">") return "&gt;";
    if (character === '"') return "&quot;";
    return "&#039;";
  });
}

export const DOCUMENT_SECURITY_CSS = `
.document-watermark{position:fixed;inset:22mm 12mm;z-index:0;pointer-events:none;display:flex;flex-direction:column;justify-content:space-around;align-items:center;overflow:hidden;color:#777;opacity:.075;font-family:"Noto Sans SC","Microsoft YaHei",sans-serif;font-size:18px;letter-spacing:.16em;line-height:2;text-align:center;}
.document-watermark span{display:block;transform:rotate(-24deg);white-space:nowrap;}
.document-content{position:relative;z-index:1;}
.seal-placeholder{box-sizing:border-box;width:42mm;height:30mm;margin:10mm 0 0 auto;border:1px dashed #999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3mm;color:#777;font-size:11px;line-height:1.5;text-align:center;page-break-inside:avoid;}
.seal-placeholder small{font-size:9px;color:#999;letter-spacing:.12em;}
@media print{.document-watermark{print-color-adjust:exact;-webkit-print-color-adjust:exact;}.seal-placeholder{print-color-adjust:exact;-webkit-print-color-adjust:exact;}}
`;

export function documentWatermarkHtml(config: DocumentSecurityConfig, tokens: DocumentSecurityTokens) {
  if (!config.showWatermark || !config.watermarkText.trim()) return "";
  const text = escapeHtml(applyDocumentSecurityTokens(config.watermarkText, tokens));
  return `<div class="document-watermark" aria-hidden="true">${Array.from({ length: 5 }, () => `<span>${text}</span>`).join("")}</div>`;
}

export function sealPlaceholderHtml(config: DocumentSecurityConfig) {
  if (!config.showSeal) return "";
  const label = config.sealLabel.trim() || DEFAULT_DOCUMENT_SECURITY.sealLabel;
  return `<div class="seal-placeholder"><span>${escapeHtml(label)}</span><small>盖章预留</small></div>`;
}
