import type { DraftChoice } from "./voteDraft";

/** Restore choices only, never the prior ballot's signing authorisation. */
export function returnedChoices(value: unknown): Record<string, DraftChoice> {
  const restored: Record<string, DraftChoice> = {};
  if (!Array.isArray(value)) return restored;
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const { candidateId, choice } = item as Record<string, unknown>;
    if (typeof candidateId === "string" && (choice === "recommend" || choice === "not_recommend" || choice === "abstain")) restored[candidateId] = choice;
  }
  return restored;
}