import { useRef, useState, type PointerEvent } from "react";
import { moveSignatureEdge, type SignatureEdge, type SignatureFrame } from "@/lib/signatureImport";

const EDGES: { edge: SignatureEdge; label: string }[] = [{ edge: "left", label: "左边" }, { edge: "right", label: "右边" }, { edge: "top", label: "上边" }, { edge: "bottom", label: "下边" }];

export function SignatureCropOverlay({ preview, width, height, frames, disabled, wholeColumn, onChange }: { preview: string; width: number; height: number; frames: SignatureFrame[]; disabled: boolean; wholeColumn: boolean; onChange: (frames: SignatureFrame[]) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; row: number; edge: SignatureEdge; frames: SignatureFrame[]; rect: DOMRect; wholeColumn: boolean; startX: number; startY: number; startValue: number } | null>(null);
  const [selected, setSelected] = useState(0);
  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId || disabled) return;
    const horizontal = active.edge === "left" || active.edge === "right";
    const value = active.startValue + (horizontal ? (event.clientX-active.startX)/active.rect.width*100 : (event.clientY-active.startY)/active.rect.height*100);
    onChange(moveSignatureEdge(active.frames,active.row,active.edge,value,active.wholeColumn));
  }
  return <div ref={container} className="relative self-start select-none bg-background" aria-label="原表裁切预览" data-testid="signature-crop-preview">
    <img src={preview} alt="签到表原图" width={width} height={height} draggable={false} className="block h-auto w-full" />
    {frames.map((frame,i) => <div key={i} data-testid={`signature-frame-${i+1}`} className={`absolute border-2 border-primary ${selected === i ? "bg-primary/20" : "bg-primary/5"}`} style={{ left: `${frame.left}%`, top: `${frame.top}%`, width: `${frame.right-frame.left}%`, height: `${frame.bottom-frame.top}%` }}>
      <button type="button" aria-label={`选择第${i+1}行签名框`} aria-pressed={selected === i} disabled={disabled} onClick={() => setSelected(i)} className="absolute left-2 top-2 z-10 bg-background/90 px-1 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-ring">{i+1}</button>
      {EDGES.map(({ edge,label }) => {
        const horizontal = edge === "left" || edge === "right";
        return <button key={edge} type="button" aria-label={`第${i+1}行签名框${label}`} disabled={disabled} title="拖动对齐，方向键微调（Shift 加速）" className="absolute z-20 flex items-center justify-center touch-none focus-visible:outline-2 focus-visible:outline-ring" style={horizontal ? { left: edge === "left" ? 0 : "100%", top: "50%", width: 24, height: "70%", minHeight: 24, transform: "translate(-50%,-50%)", cursor: "ew-resize" } : { left: edge === "top" ? "30%" : "70%", top: edge === "top" ? 0 : "100%", width: "35%", height: 24, transform: "translate(-50%,-50%)", cursor: "ns-resize" }}
          onPointerDown={(event) => {
            if (event.button !== 0 || !container.current) return;
            event.preventDefault(); event.stopPropagation(); setSelected(i);
            drag.current = { pointer: event.pointerId, row: i, edge, frames, rect: container.current.getBoundingClientRect(), wholeColumn, startX: event.clientX, startY: event.clientY, startValue: frame[edge] };
            event.currentTarget.setPointerCapture(event.pointerId);
          }} onPointerMove={move} onPointerUp={(event) => { move(event); drag.current = null; if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }} onPointerCancel={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }}
          onKeyDown={(event) => {
            const direction = horizontal ? ({ ArrowLeft: -1, ArrowRight: 1 } as Record<string,number>)[event.key] : ({ ArrowUp: -1, ArrowDown: 1 } as Record<string,number>)[event.key];
            if (!direction) return;
            event.preventDefault(); event.stopPropagation(); setSelected(i);
            onChange(moveSignatureEdge(frames,i,edge,frame[edge]+direction*(event.shiftKey ? 1 : 0.1),wholeColumn));
          }}><span className={`block border border-background bg-primary ${horizontal ? "h-5 w-2" : "h-2 w-5"}`} /></button>;
      })}
    </div>)}
  </div>;
}