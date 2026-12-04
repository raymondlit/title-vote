/** Trailing fixed-window batching: a continuous burst cannot postpone work forever. */
export function createBatchedTask(run: () => void, delay: number) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => { if (timer !== null) clearTimeout(timer); timer = null; };
  return {
    schedule() {
      if (timer !== null) return;
      timer = setTimeout(() => { timer = null; run(); }, delay);
    },
    cancel,
  };
}