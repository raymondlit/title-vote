export type MeetingJudge = { id: string; full_name: string; group_id: string | null; is_committee_member: boolean | null };
export function meetingProgress(judges: MeetingJudge[], scope: { voter_scope: string | null; group_id: string | null }, submittedIds: string[]) {
  const submitted = new Set(submittedIds);
  const seats = judges.filter(j => scope.voter_scope === "committee" ? !!j.is_committee_member : scope.voter_scope === "all" || !scope.group_id || j.group_id === scope.group_id)
    .map(j => ({ id: j.id, name: j.full_name, submitted: submitted.has(j.id) }));
  const done = seats.filter(j => j.submitted).length;
  return { seats, total: seats.length, done, pending: seats.length - done, percent: seats.length ? Math.round(done / seats.length * 100) : 0 };
}

// QR codes contain only a school's public login address, never credentials.
export function schoolLoginAddress(origin: string, slug: string) {
  const base = new URL(origin);
  if (!["http:", "https:"].includes(base.protocol) || !slug.trim()) throw new Error("学校登录地址尚未就绪");
  return `${base.origin}/school/${encodeURIComponent(slug)}`;
}