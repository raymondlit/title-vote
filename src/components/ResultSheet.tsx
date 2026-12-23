import { SIGNATURE_SLOTS_PER_ROW, signatureImgHtml, signatureSlotCount, signatureSlotFill, signatureSlotRows, type SheetSigner } from "@/lib/signatureSlots";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { DocumentWatermark, SealPlaceholder } from "@/components/DocumentSecurity";
import {
  DEFAULT_DOCUMENT_SECURITY,
  DOCUMENT_SECURITY_CSS,
  documentWatermarkHtml,
  normalizeDocumentSecurity,
  sealPlaceholderHtml,
  type DocumentSecurityConfig,
} from "@/lib/documentSecurity";
import {
  DEFAULT_JUDGE_SHEET_PRINT_CONFIG,
  normalizeJudgeSheetPrintConfig,
  type JudgeSheetPrintConfig,
} from "@/components/JudgeBallotSheet";

export type ResultColumnKey =
  | "index"
  | "name"
  | "unit"
  | "title"
  | "recommend"
  | "not_recommend"
  | "abstain";

export type ResultSheetColumn = {
  key: ResultColumnKey;
  label: string;
  visible: boolean;
};

export type ResultSheetSignature = {
  id: string;
  label: string;
  lines: number;
  showDate: boolean;
  /** Independent short lines, one per judge, five per row. */
  slots?: boolean;
  /** Signers excluded from the slot count (e.g. chair and supervisor). */
  slotOffset?: number;
};

export type ResultSheetConfig = DocumentSecurityConfig & {
  version: 1;
  schoolTitle: string;
  documentTitle: string;
  summaryTemplate: string;
  description: string;
  columns: ResultSheetColumn[];
  signatures: ResultSheetSignature[];
  orientation: "portrait" | "landscape";
  fontSize: "small" | "medium" | "large";
  density: "compact" | "comfortable";
  footer: string;
  judgeSheet: JudgeSheetPrintConfig;
};

export type ResultSheetRow = {
  id: string;
  name: string;
  unit: string | null;
  title: string | null;
  recommend: number;
  not_recommend: number;
  abstain: number;
};

export const DEFAULT_RESULT_SHEET_CONFIG: ResultSheetConfig = {
  ...DEFAULT_DOCUMENT_SECURITY,
  version: 1,
  schoolTitle: "{{school}}",
  documentTitle: "{{session}} 投票结果确认单",
  summaryTemplate: "应到评委 {{judgeCount}} 人，实际提交 {{submitted}} 人。",
  description: "",
  columns: [
    { key: "index", label: "序号", visible: true },
    { key: "name", label: "姓名", visible: true },
    { key: "unit", label: "单位", visible: true },
    { key: "title", label: "现职称", visible: true },
    { key: "recommend", label: "推荐", visible: true },
    { key: "not_recommend", label: "不推荐", visible: true },
    { key: "abstain", label: "弃权", visible: true },
  ],
  signatures: [
    { id: "chair", label: "主任委员签字", lines: 1, showDate: true },
    { id: "members", label: "其他委员签字", lines: 3, showDate: false, slots: true, slotOffset: 2 },
    { id: "supervisor", label: "监票人签字", lines: 1, showDate: true },
  ],
  orientation: "portrait",
  fontSize: "medium",
  density: "comfortable",
  footer: "",
  judgeSheet: DEFAULT_JUDGE_SHEET_PRINT_CONFIG,
};

const COLUMN_KEYS = new Set(DEFAULT_RESULT_SHEET_CONFIG.columns.map((column) => column.key));

export function normalizeResultSheetConfig(value: unknown): ResultSheetConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return structuredClone(DEFAULT_RESULT_SHEET_CONFIG);
  }
  const raw = value as Partial<ResultSheetConfig>;
  const suppliedColumns = Array.isArray(raw.columns)
    ? raw.columns.filter(
        (column): column is ResultSheetColumn =>
          !!column &&
          typeof column === "object" &&
          COLUMN_KEYS.has(column.key) &&
          typeof column.label === "string" &&
          typeof column.visible === "boolean",
      )
    : [];
  const used = new Set(suppliedColumns.map((column) => column.key));
  const columns = [
    ...suppliedColumns,
    ...DEFAULT_RESULT_SHEET_CONFIG.columns.filter((column) => !used.has(column.key)),
  ];
  const signatures = Array.isArray(raw.signatures)
    ? raw.signatures
        .filter(
          (signature): signature is ResultSheetSignature =>
            !!signature &&
            typeof signature === "object" &&
            typeof signature.id === "string" &&
            typeof signature.label === "string" &&
            typeof signature.lines === "number" &&
            typeof signature.showDate === "boolean",
        )
        .map((signature) => {
          const slots = typeof signature.slots === "boolean" ? signature.slots : signature.id === "members";
          const next: ResultSheetSignature = { ...signature, lines: Math.min(6, Math.max(1, signature.lines)), slots };
          if (slots) next.slotOffset = Math.max(0, Math.floor(typeof signature.slotOffset === "number" ? signature.slotOffset : 2));
          return next;
        })
    : DEFAULT_RESULT_SHEET_CONFIG.signatures;

  return {
    version: 1,
    schoolTitle: typeof raw.schoolTitle === "string" ? raw.schoolTitle : DEFAULT_RESULT_SHEET_CONFIG.schoolTitle,
    documentTitle:
      typeof raw.documentTitle === "string" ? raw.documentTitle : DEFAULT_RESULT_SHEET_CONFIG.documentTitle,
    summaryTemplate:
      typeof raw.summaryTemplate === "string"
        ? raw.summaryTemplate
        : DEFAULT_RESULT_SHEET_CONFIG.summaryTemplate,
    description: typeof raw.description === "string" ? raw.description : "",
    columns,
    signatures,
    orientation: raw.orientation === "landscape" ? "landscape" : "portrait",
    fontSize: raw.fontSize === "small" || raw.fontSize === "large" ? raw.fontSize : "medium",
    density: raw.density === "compact" ? "compact" : "comfortable",
    footer: typeof raw.footer === "string" ? raw.footer : "",
    judgeSheet: normalizeJudgeSheetPrintConfig(raw.judgeSheet),
    ...normalizeDocumentSecurity(raw),
  };
}

export function applyResultSheetTokens(
  text: string,
  values: { school: string; session: string; judgeCount: number; submitted: number },
) {
  return text
    .replaceAll("{{school}}", values.school)
    .replaceAll("{{session}}", values.session)
    .replaceAll("{{judgeCount}}", String(values.judgeCount))
    .replaceAll("{{submitted}}", String(values.submitted));
}

export function resultCell(row: ResultSheetRow, index: number, key: ResultColumnKey): ReactNode {
  if (key === "index") return index + 1;
  if (key === "name") return row.name;
  if (key === "unit") return row.unit ?? "—";
  if (key === "title") return row.title ?? "—";
  return row[key];
}

type ResultSheetProps = {
  config: ResultSheetConfig;
  schoolName: string;
  sessionTitle: string;
  judgeCount: number;
  submitted: number;
  rows: ResultSheetRow[];
  /** 已在线签署的评委，按名单顺序填入第一组独立签字格。 */
  signers?: SheetSigner[];
};

export function ResultSheet({
  config,
  schoolName,
  sessionTitle,
  judgeCount,
  submitted,
  rows,
  signers = [],
}: ResultSheetProps) {
  const signerBlockId = config.signatures.find((signature) => signature.slots)?.id;
  const tokens = { school: schoolName, session: sessionTitle, judgeCount, submitted };
  const columns = config.columns.filter((column) => column.visible);
  const textSize = config.fontSize === "small" ? "text-[11px]" : config.fontSize === "large" ? "text-[14px]" : "text-[12px]";
  const cellSpace = config.density === "compact" ? "py-2" : "py-3";

  return (
    <article
      className={cn(
        "result-sheet print-area relative mx-auto overflow-hidden border bg-card p-6 sm:p-10",
        config.orientation === "landscape" ? "max-w-6xl" : "max-w-4xl",
        textSize,
      )}
    >
      <style>{`@media print { @page { size: A4 ${config.orientation}; margin: 14mm; } }`}</style>
      <DocumentWatermark config={config} tokens={{ school: schoolName, session: sessionTitle }} />
      <header className="relative mb-8 text-center">
        <div className="text-[15px] tracking-[0.2em]">
          {applyResultSheetTokens(config.schoolTitle, tokens)}
        </div>
        <h2 className="mt-3 text-[13px] tracking-[0.16em]">
          {applyResultSheetTokens(config.documentTitle, tokens)}
        </h2>
        {config.summaryTemplate ? (
          <p className="mt-3 text-[11px] tracking-[0.16em] text-muted-foreground">
            {applyResultSheetTokens(config.summaryTemplate, tokens)}
          </p>
        ) : null}
        {config.description ? (
          <p className="mt-4 whitespace-pre-wrap text-left leading-7 text-muted-foreground">
            {applyResultSheetTokens(config.description, tokens)}
          </p>
        ) : null}
      </header>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px]">
          <thead>
            <tr className="hairline-b text-left tracking-[0.14em] text-muted-foreground">
              {columns.map((column) => (
                <th key={column.key} className={cn(cellSpace, "font-normal")}>
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.id} className="hairline-b">
                {columns.map((column) => (
                  <td key={column.key} className={cn(cellSpace, column.key === "name" ? "tracking-[0.1em]" : "text-muted-foreground")}>
                    {resultCell(row, index, column.key)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="mt-14 space-y-9 tracking-[0.12em]">
        {config.signatures.map((signature) => (
          signature.slots ? (
            <div key={signature.id} className="break-inside-avoid">
              <div>{signature.label}：</div>
              {(() => {
                const fill = signatureSlotFill(
                  signatureSlotCount(submitted, judgeCount, signature.slotOffset ?? 0),
                  signature.id === signerBlockId ? signers : [],
                );
                return signatureSlotRows(fill.length).map((row, r) => (
                  <div key={r} className="mt-7 grid grid-cols-5 gap-x-5" data-testid="signature-slot-row">
                    {row.map((slot) => {
                      const signer = fill[slot];
                      return (
                        <span key={slot} className="flex h-6 items-end justify-center border-b border-foreground/60">
                          {signer ? <img src={signer.signature} alt={`${signer.name}的手写签名`} title={signer.name} className="max-h-10 max-w-full bg-white object-contain" /> : null}
                        </span>
                      );
                    })}
                  </div>
                ));
              })()}
            </div>
          ) : (
          <div key={signature.id} className="break-inside-avoid">
            {Array.from({ length: signature.lines }, (_, index) => (
              <div key={index} className={cn("flex items-end gap-2", index > 0 && "mt-7")}>
                <span className={cn("shrink-0", index > 0 && "invisible")}>{signature.label}：</span>
                <span className="h-6 min-w-0 flex-1 border-b border-foreground/60" />
                {signature.showDate && index === 0 ? (
                  <>
                    <span className="ml-4 shrink-0">日期：</span>
                    <span className="h-6 w-28 shrink-0 border-b border-foreground/60" />
                  </>
                ) : null}
              </div>
            ))}
          </div>
          )
        ))}
      </section>

      <div className="relative mt-8"><SealPlaceholder config={config} /></div>

      {config.footer ? (
        <footer className="mt-12 border-t pt-4 text-center text-[10px] leading-6 text-muted-foreground">
          {applyResultSheetTokens(config.footer, tokens)}
        </footer>
      ) : null}
    </article>
  );
}

function escapeHtml(value: string | number) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function resultSheetHtml(props: ResultSheetProps) {
  const { config, schoolName, sessionTitle, judgeCount, submitted, rows } = props;
  const tokens = { school: schoolName, session: sessionTitle, judgeCount, submitted };
  const columns = config.columns.filter((column) => column.visible);
  const fontSize = config.fontSize === "small" ? 10 : config.fontSize === "large" ? 13 : 11;
  const padding = config.density === "compact" ? 5 : 8;
  const rowHtml = rows
    .map(
      (row, index) =>
        `<tr>${columns.map((column) => `<td>${escapeHtml(String(resultCell(row, index, column.key) ?? ""))}</td>`).join("")}</tr>`,
    )
    .join("");
  const signerBlockId = config.signatures.find((signature) => signature.slots)?.id;
  const signatureHtml = config.signatures
    .map((signature) => {
      if (signature.slots) {
        const fill = signatureSlotFill(
          signatureSlotCount(props.submitted, props.judgeCount, signature.slotOffset ?? 0),
          signature.id === signerBlockId ? (props.signers ?? []) : [],
        );
        const rows = signatureSlotRows(fill.length)
          .map((row) => `<tr>${Array.from({ length: SIGNATURE_SLOTS_PER_ROW }, (_, k) => {
            const slot = row[k];
            if (slot === undefined) return '<td class="slot"></td>';
            const signer = fill[slot];
            return `<td class="slot">${(signer && signatureImgHtml(signer.signature, signer.name, 110, 34)) || "&nbsp;"}</td>`;
          }).join("")}</tr>`)
          .join("");
        return `<div class="signature-block"><div>${escapeHtml(signature.label)}：</div><table class="slots">${rows}</table></div>`;
      }
      const lines = Array.from({ length: signature.lines }, (_, index) => {
        const label = index === 0 ? `${escapeHtml(signature.label)}：` : "&nbsp;";
        const date = signature.showDate && index === 0 ? '<span class="date">日期：________________</span>' : "";
        return `<div class="signature-line"><span class="label">${label}</span><span class="line"></span>${date}</div>`;
      }).join("");
      return `<div class="signature-block">${lines}</div>`;
    })
    .join("");

  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${escapeHtml(applyResultSheetTokens(config.documentTitle, tokens))}</title><style>${DOCUMENT_SECURITY_CSS}@page{size:A4 ${config.orientation};margin:14mm}body{font-family:SimSun,serif;font-size:${fontSize}px;color:#30302d}h2,h3{text-align:center;font-weight:normal;letter-spacing:2px}p{line-height:1.8}table{border-collapse:collapse;width:100%;margin-top:24px}th,td{border:1px solid #888;padding:${padding}px;text-align:left}th{font-weight:normal}.description{white-space:pre-wrap}.signatures{margin-top:48px}.signature-block{margin-top:28px;page-break-inside:avoid}.signature-line{display:flex;align-items:flex-end;margin-top:22px}.label{display:inline-block;width:110px}.line{display:inline-block;border-bottom:1px solid #555;min-width:300px;width:60%;height:20px}.date{margin-left:24px}table.slots{margin-top:6px;border-collapse:separate;border-spacing:14px 22px;table-layout:fixed}table.slots td{border:none;padding:0;height:20px;text-align:center;vertical-align:bottom}table.slots td.slot:not(:empty){border-bottom:1px solid #555}.footer{border-top:1px solid #aaa;margin-top:42px;padding-top:12px;text-align:center;color:#666}</style></head><body>${documentWatermarkHtml(config, tokens)}<div class="document-content"><h2>${escapeHtml(applyResultSheetTokens(config.schoolTitle, tokens))}</h2><h3>${escapeHtml(applyResultSheetTokens(config.documentTitle, tokens))}</h3>${config.summaryTemplate ? `<p style="text-align:center">${escapeHtml(applyResultSheetTokens(config.summaryTemplate, tokens))}</p>` : ""}${config.description ? `<p class="description">${escapeHtml(applyResultSheetTokens(config.description, tokens))}</p>` : ""}<table><tr>${columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join("")}</tr>${rowHtml}</table><div class="signatures">${signatureHtml}</div>${config.footer ? `<div class="footer">${escapeHtml(applyResultSheetTokens(config.footer, tokens))}</div>` : ""}${sealPlaceholderHtml(config)}</div></body></html>`;
}