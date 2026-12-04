ALTER POLICY ballots_admin_read ON public.ballots USING (
  session_id IN (
    SELECT s.id FROM public.vote_sessions s WHERE
      (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'superadmin'))
      OR (
        (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'admin'))
        AND s.school_id = (SELECT p.school_id FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
      )
  )
);
ALTER POLICY bi_admin_read ON public.ballot_items USING (
  ballot_id IN (
    SELECT b.id FROM public.ballots b JOIN public.vote_sessions s ON s.id = b.session_id WHERE
      (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'superadmin'))
      OR (
        (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'admin'))
        AND s.school_id = (SELECT p.school_id FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
      )
  )
);
COMMENT ON POLICY ballots_admin_read ON public.ballots IS 'Uncorrelated visible session membership retaining the original session dependency for both school admins and superadmins.';
COMMENT ON POLICY bi_admin_read ON public.ballot_items IS 'Uncorrelated visible ballot/session membership retaining the original nested RLS visibility for all admin roles.';