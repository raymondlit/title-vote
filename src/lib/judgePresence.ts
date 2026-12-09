import { useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";

export type PresenceStage = "browsing" | "filled";
export type JudgeStatus = "offline" | "browsing" | "filled" | "submitted";
export const PRESENCE_HEARTBEAT_MS = 20_000;
/** A heartbeat older than this means the judge closed the page or lost the connection. */
export const PRESENCE_STALE_MS = 60_000;

export const judgeStatusLabel: Record<JudgeStatus, string> = {
  offline: "未登录", browsing: "已就绪", filled: "已填完", submitted: "已完成提交",
};
export const judgeStatusHint: Record<JudgeStatus, string> = {
  offline: "未打开投票页", browsing: "浏览名单中", filled: "待确认提交", submitted: "选票已入库",
};

export function judgeStatus(submitted: boolean, presence: { stage: string; last_seen_at: string } | undefined, now: number): JudgeStatus {
  if (submitted) return "submitted";
  if (!presence || now - new Date(presence.last_seen_at).getTime() > PRESENCE_STALE_MS) return "offline";
  return presence.stage === "filled" ? "filled" : "browsing";
}

/** Reports only the judge's stage, never choices, while the voting page is open and visible. */
export function useJudgePresence(sessionId: string, judgeId: string | null | undefined, stage: PresenceStage | null) {
  const latest = useRef(stage);
  latest.current = stage;
  useEffect(() => {
    if (!judgeId || !stage) return;
    const send = () => {
      const s = latest.current;
      if (!s || document.visibilityState !== "visible") return;
      void supabase.from("judge_presence").upsert({ session_id: sessionId, judge_id: judgeId, stage: s, last_seen_at: new Date().toISOString() }).then(() => undefined, () => undefined);
    };
    send();
    const timer = window.setInterval(send, PRESENCE_HEARTBEAT_MS);
    document.addEventListener("visibilitychange", send);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", send); };
  }, [sessionId, judgeId, stage]);
}
