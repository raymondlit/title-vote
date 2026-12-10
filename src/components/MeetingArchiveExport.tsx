import { useState } from "react";
import { Download, LoaderCircle, PackageCheck, PackageOpen } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { deliverFile } from "@/lib/download";
import { archiveZipFilename } from "@/lib/meetingArchiveDocuments";
import { buildMeetingArchiveZip } from "@/lib/meetingArchiveZip";
import type { MeetingArchiveInput } from "@/lib/meetingArchive";

export function MeetingArchiveExport({
  loadInput,
  disabled = false,
  disabledHint,
  compact = false,
}: {
  loadInput: () => Promise<MeetingArchiveInput>;
  disabled?: boolean;
  disabledHint?: string;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [packet, setPacket] = useState<{ blob: Blob; filename: string } | null>(null);

  async function generate() {
    setBusy(true);
    setPacket(null);
    setProgress("正在读取同一场次的结果与个人表决单…");
    try {
      const input = await loadInput();
      const blob = await buildMeetingArchiveZip(input, (message) => setProgress(message));
      setPacket({ blob, filename: archiveZipFilename(input) });
      setProgress(`已生成：4 类材料、8 份 PDF/Word 文档及 1 份清单（${(blob.size / 1024 / 1024).toFixed(2)} MB）`);
      toast.success("全套评审档案已生成，请点击下载保存");
    } catch (error) {
      setProgress("");
      toast.error(`档案生成失败：${error instanceof Error ? error.message : "请稍后重试"}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={compact ? "inline-flex flex-col items-start gap-2" : "space-y-3"}>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={packet ? "outline" : "default"}
          size={compact ? "sm" : "default"}
          className="rounded-none"
          disabled={disabled || busy}
          title={disabled ? disabledHint : undefined}
          onClick={() => void generate()}
        >
          {busy ? <LoaderCircle className="animate-spin" /> : packet ? <PackageOpen /> : <PackageCheck />}
          {busy ? "正在生成…" : packet ? "重新生成" : compact ? "生成 ZIP" : "生成全套档案 ZIP"}
        </Button>
        {packet ? (
          <Button
            type="button"
            size={compact ? "sm" : "default"}
            className="rounded-none"
            onClick={() => void deliverFile(packet.blob, packet.filename).catch(() => toast.error("下载失败，请重试"))}
          >
            <Download /> {compact ? "下载 ZIP" : "下载全套档案 ZIP"}
          </Button>
        ) : null}
      </div>
      {progress ? <p role="status" className="max-w-xl text-[11px] leading-5 text-muted-foreground">{progress}</p> : null}
      {!compact && !progress ? (
        <p className="max-w-2xl text-[11px] leading-5 text-muted-foreground">
          包含结果汇总排名、委员签字确认单、个人表决单和轮次流转记录；每类同时提供 PDF 与 Word。生成完成后需再点击下载，触屏设备可保存到文件。
        </p>
      ) : null}
    </div>
  );
}
