ALTER POLICY ballots_self_read ON public.ballots USING (
  judge_id IN (SELECT j.id FROM public.judges j WHERE j.profile_id = (SELECT auth.uid()))
);
ALTER POLICY ballots_admin_read ON public.ballots USING (
  (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'superadmin'))
  OR (
    (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'admin'))
    AND session_id IN (SELECT s.id FROM public.vote_sessions s WHERE s.school_id = (SELECT p.school_id FROM public.profiles p WHERE p.id = (SELECT auth.uid())))
  )
);
ALTER POLICY bi_self_read ON public.ballot_items USING (
  ballot_id IN (
    SELECT b.id FROM public.ballots b
    WHERE b.judge_id IN (SELECT j.id FROM public.judges j WHERE j.profile_id = (SELECT auth.uid()))
  )
);
ALTER POLICY bi_admin_read ON public.ballot_items USING (
  (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'superadmin'))
  OR (
    (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'admin'))
    AND ballot_id IN (
      SELECT b.id FROM public.ballots b JOIN public.vote_sessions s ON s.id = b.session_id
      WHERE s.school_id = (SELECT p.school_id FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
    )
  )
);
COMMENT ON POLICY bi_self_read ON public.ballot_items IS 'Caller-owned ballot membership computed as an uncorrelated set, retaining nested RLS without per-item correlated permission scans.';
COMMENT ON POLICY bi_admin_read ON public.ballot_items IS 'Existing admin/superadmin visibility with query-constant role gates and school-scoped ballot membership; no change to write policies.';