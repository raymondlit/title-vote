import {
  applyDocumentSecurityTokens,
  DEFAULT_DOCUMENT_SECURITY,
  type DocumentSecurityConfig,
  type DocumentSecurityTokens,
} from "@/lib/documentSecurity";

export function DocumentWatermark({
  config,
  tokens,
}: {
  config: DocumentSecurityConfig;
  tokens: DocumentSecurityTokens;
}) {
  if (!config.showWatermark || !config.watermarkText.trim()) return null;
  const text = applyDocumentSecurityTokens(config.watermarkText, tokens);
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-[8%] z-0 flex select-none flex-col items-center justify-around overflow-hidden text-center text-lg tracking-[0.16em] text-muted-foreground opacity-[0.07]"
    >
      {Array.from({ length: 5 }, (_, index) => (
        <span key={index} className="-rotate-24 whitespace-nowrap leading-loose">{text}</span>
      ))}
    </div>
  );
}

export function SealPlaceholder({ config }: { config: DocumentSecurityConfig }) {
  if (!config.showSeal) return null;
  return (
    <div className="ml-auto flex h-24 w-36 flex-col items-center justify-center gap-2 border border-dashed border-muted-foreground/60 text-center text-[11px] leading-5 text-muted-foreground">
      <span>{config.sealLabel.trim() || DEFAULT_DOCUMENT_SECURITY.sealLabel}</span>
      <span className="text-[9px] tracking-[0.14em]">盖章预留</span>
    </div>
  );
}
