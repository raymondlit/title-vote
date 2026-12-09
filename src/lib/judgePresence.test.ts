import { describe, expect, it } from "vitest";
import { judgeStatus } from "./judgePresence";

const now = Date.parse("2026-12-09T01:00:00Z");
const ago = (ms: number) => new Date(now - ms).toISOString();
describe("judgeStatus", () => {
  it("submitted wins over any presence", () => expect(judgeStatus(true, undefined, now)).toBe("submitted"));
  it("no heartbeat is not logged in", () => expect(judgeStatus(false, undefined, now)).toBe("offline"));
  it("stale heartbeat is not logged in", () => expect(judgeStatus(false, { stage: "filled", last_seen_at: ago(61_000) }, now)).toBe("offline"));
  it("fresh browsing is ready", () => expect(judgeStatus(false, { stage: "browsing", last_seen_at: ago(5_000) }, now)).toBe("browsing"));
  it("fresh filled awaits confirmation", () => expect(judgeStatus(false, { stage: "filled", last_seen_at: ago(5_000) }, now)).toBe("filled"));
});
