CREATE TABLE public.ballot_returns (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
 session_id uuid NOT NULL REFERENCES public.vote_sessions(id) ON DELETE CASCADE,
 judge_id uuid NOT NULL REFERENCES public.judges(id) ON DELETE CASCADE,
 revision integer NOT NULL CHECK(revision > 0),
 original_ballot jsonb NOT NULL,
 choices jsonb NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 returned_by uuid NOT NULL,
 returned_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(session_id, judge_id, revision)
);
CREATE INDEX ballot_returns_school_idx ON public.ballot_returns(school_id);
CREATE INDEX ballot_returns_judge_idx ON public.ballot_returns(judge_id);
GRANT SELECT ON public.ballot_returns TO authenticated;
GRANT ALL ON public.ballot_returns TO service_role;
ALTER TABLE public.ballot_returns ENABLE ROW LEVEL SECURITY;
CREATE POLICY returns_admin_read ON public.ballot_returns FOR SELECT TO authenticated USING (public.is_school_admin(school_id) OR public.is_superadmin());
CREATE POLICY returns_own_read ON public.ballot_returns FOR SELECT TO authenticated USING(public.is_my_judge(judge_id));
DO $migration$
DECLARE def text;
BEGIN
 SELECT pg_get_functiondef('public.submit_ballot(uuid,jsonb,boolean)'::regprocedure) INTO def;
 def := replace(def, '_sign boolean DEFAULT false)', '_sign boolean, _revision integer)');
 def := replace(def, E'BEGIN\n', E'BEGIN\n  PERFORM pg_advisory_xact_lock(hashtextextended(_session_id::text || auth.uid()::text, 0));\n  IF _revision IS DISTINCT FROM (SELECT COALESCE(max(r.revision),0) FROM public.ballot_returns r JOIN public.judges j ON j.id=r.judge_id WHERE r.session_id=_session_id AND j.profile_id=auth.uid()) THEN\n    RAISE EXCEPTION ''选票已退回，请解除旧选票锁定并重新核对提交'';\n  END IF;\n  PERFORM set_config(''app.ballot_revision'', _revision::text, true);\n');
 EXECUTE def;
END $migration$;
REVOKE ALL ON FUNCTION public.submit_ballot(uuid,jsonb,boolean,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.submit_ballot(uuid,jsonb,boolean,integer) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.submit_ballot(_session_id uuid,_choices jsonb,_sign boolean DEFAULT false) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=public AS $$ SELECT public.submit_ballot(_session_id,_choices,_sign,0); $$;
CREATE FUNCTION public.ballot_return_revision_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE rev integer;
BEGIN
 SELECT COALESCE(max(revision),0) INTO rev FROM public.ballot_returns WHERE session_id=NEW.session_id AND judge_id=NEW.judge_id;
 IF rev>0 AND current_setting('app.ballot_revision',true) IS DISTINCT FROM rev::text THEN RAISE EXCEPTION '选票已退回，请重新核对提交'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ballots_return_revision BEFORE INSERT ON public.ballots FOR EACH ROW EXECUTE FUNCTION public.ballot_return_revision_guard();
CREATE FUNCTION public.return_ballots(_school_id uuid,_session_id uuid,_ballot_ids uuid[],_actor uuid,_reason text) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE s record; b record; j record; n integer := 0; rev integer; cs jsonb;
BEGIN
 IF length(btrim(_reason)) NOT BETWEEN 1 AND 500 OR cardinality(_ballot_ids) NOT BETWEEN 1 AND 500 OR (SELECT count(DISTINCT x) FROM unnest(_ballot_ids) x)<>cardinality(_ballot_ids) THEN RAISE EXCEPTION '请选择选票并填写退回原因'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_actor AND role='superadmin') AND NOT EXISTS(SELECT 1 FROM public.user_roles r JOIN public.profiles p ON p.id=r.user_id WHERE r.user_id=_actor AND r.role='admin' AND p.school_id=_school_id) THEN RAISE EXCEPTION '没有权限退回选票'; END IF;
 SELECT * INTO s FROM public.vote_sessions WHERE id=_session_id AND school_id=_school_id FOR UPDATE;
 IF NOT FOUND OR s.status<>'open' OR s.archived_at IS NOT NULL THEN RAISE EXCEPTION '仅进行中且未归档的场次可退回，请先重新开放场次'; END IF;
 IF EXISTS(SELECT 1 FROM public.vote_archives WHERE session_id=s.id) OR EXISTS(SELECT 1 FROM public.vote_sessions WHERE parent_session_id=s.id) THEN RAISE EXCEPTION '已有归档材料或下一轮场次，不能退回本轮选票'; END IF;
 FOR j IN SELECT id,profile_id FROM public.judges WHERE id IN (SELECT judge_id FROM public.ballots WHERE session_id=s.id AND id=ANY(_ballot_ids)) ORDER BY id LOOP
   PERFORM pg_advisory_xact_lock(hashtextextended(s.id::text || j.profile_id::text,0));
 END LOOP;
 IF (SELECT count(*) FROM public.ballots WHERE session_id=s.id AND id=ANY(_ballot_ids))<>cardinality(_ballot_ids) THEN RAISE EXCEPTION '部分选票已变化，请刷新名单后重新选择'; END IF;
 FOR b IN SELECT * FROM public.ballots WHERE session_id=s.id AND id=ANY(_ballot_ids) ORDER BY judge_id FOR UPDATE LOOP
  SELECT COALESCE(max(revision),0)+1 INTO rev FROM public.ballot_returns WHERE session_id=s.id AND judge_id=b.judge_id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('candidateId',candidate_id,'choice',choice) ORDER BY candidate_id),'[]'::jsonb) INTO cs FROM public.ballot_items WHERE ballot_id=b.id;
  INSERT INTO public.ballot_returns(school_id,session_id,judge_id,revision,original_ballot,choices,reason,returned_by) VALUES(s.school_id,s.id,b.judge_id,rev,to_jsonb(b),cs,btrim(_reason),_actor);
  DELETE FROM public.ballots WHERE id=b.id;
  DELETE FROM public.judge_presence WHERE session_id=s.id AND judge_id=b.judge_id;
  n:=n+1;
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.return_ballots(uuid,uuid,uuid[],uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.return_ballots(uuid,uuid,uuid[],uuid,text) TO service_role;