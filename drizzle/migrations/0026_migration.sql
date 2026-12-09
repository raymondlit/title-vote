CREATE TABLE public.judge_presence (
  session_id uuid NOT NULL REFERENCES public.vote_sessions(id) ON DELETE CASCADE,
  judge_id uuid NOT NULL REFERENCES public.judges(id) ON DELETE CASCADE,
  stage text NOT NULL CHECK (stage IN ('browsing','filled')),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, judge_id)
);
CREATE INDEX judge_presence_judge_idx ON public.judge_presence(judge_id);
GRANT SELECT, INSERT, UPDATE ON public.judge_presence TO authenticated;
GRANT ALL ON public.judge_presence TO service_role;
ALTER TABLE public.judge_presence ENABLE ROW LEVEL SECURITY;

CREATE POLICY presence_self_read ON public.judge_presence FOR SELECT TO authenticated
  USING (judge_id IN (SELECT j.id FROM public.judges j WHERE j.profile_id = (SELECT auth.uid())));
CREATE POLICY presence_self_insert ON public.judge_presence FOR INSERT TO authenticated
  WITH CHECK (
    judge_id IN (SELECT j.id FROM public.judges j WHERE j.profile_id = (SELECT auth.uid()))
    AND session_id IN (SELECT s.id FROM public.vote_sessions s JOIN public.judges j ON j.school_id = s.school_id
      WHERE j.id = judge_presence.judge_id AND s.archived_at IS NULL)
  );
CREATE POLICY presence_self_update ON public.judge_presence FOR UPDATE TO authenticated
  USING (judge_id IN (SELECT j.id FROM public.judges j WHERE j.profile_id = (SELECT auth.uid())))
  WITH CHECK (judge_id IN (SELECT j.id FROM public.judges j WHERE j.profile_id = (SELECT auth.uid())));
CREATE POLICY presence_admin_read ON public.judge_presence FOR SELECT TO authenticated
  USING (session_id IN (SELECT s.id FROM public.vote_sessions s
    WHERE (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'superadmin'))
       OR ((SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'admin'))
           AND s.school_id = (SELECT p.school_id FROM public.profiles p WHERE p.id = (SELECT auth.uid())))));