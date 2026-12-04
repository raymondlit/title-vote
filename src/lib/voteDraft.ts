export type DraftChoice = "recommend" | "not_recommend" | "abstain";
export type DraftSaveResult = { status: "saved"; savedAt: string } | { status: "empty" } | { status: "error" };

/** Coalesce rapid choices, but flush the latest immutable snapshot before leaving. */
export function createDraftSaver(write: (choices: Record<string, DraftChoice>) => void) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latest: Record<string, DraftChoice> | null = null;
  const cancel = () => { if (timer !== null) clearTimeout(timer); timer = null; latest = null; };
  const flush = () => {
    const choices = latest;
    cancel();
    if (choices !== null) write(choices);
  };
  return {
    schedule(choices: Record<string, DraftChoice>) {
      cancel();
      latest = choices;
      timer = setTimeout(flush, 300);
    },
    flush,
    cancel,
  };
}

/** Never report durability until the browser write succeeds. */
export function saveVoteDraft(storage: Pick<Storage, "setItem" | "removeItem">, key: string, choices: Record<string, DraftChoice>): DraftSaveResult {
  try {
    if (Object.keys(choices).length === 0) {
      storage.removeItem(key);
      return { status: "empty" };
    }
    const savedAt = new Date().toISOString();
    storage.setItem(key, JSON.stringify({ choices, savedAt }));
    return { status: "saved", savedAt };
  } catch {
    return { status: "error" };
  }
}