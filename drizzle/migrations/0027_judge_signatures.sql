-- 评委手写签名：单独成表，访问规则比评委名单更严格
CREATE TABLE public.judge_signatures (
  judge_id uuid PRIMARY KEY REFERENCES public.judges(id) ON DELETE CASCADE,
  signature_data text NOT NULL,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT judge_signatures_png CHECK (
    length(signature_data) <= 300000
    AND signature_data ~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$'
  )
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.judge_signatures TO authenticated;
GRANT ALL ON public.judge_signatures TO service_role;
ALTER TABLE public.judge_signatures ENABLE ROW LEVEL SECURITY;

CREATE POLICY judge_signatures_read ON public.judge_signatures FOR SELECT TO authenticated
USING (
  judge_id IN (SELECT j.id FROM public.judges j WHERE j.profile_id = (SELECT auth.uid()))
  OR judge_id IN (
    SELECT j.id FROM public.judges j
     WHERE (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'superadmin'))
        OR ((SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'admin'))
            AND j.school_id = (SELECT p.school_id FROM public.profiles p WHERE p.id = (SELECT auth.uid())))
  )
);
CREATE POLICY judge_signatures_admin_insert ON public.judge_signatures FOR INSERT TO authenticated
WITH CHECK (judge_id IN (
    SELECT j.id FROM public.judges j
     WHERE (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'superadmin'))
        OR ((SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'admin'))
            AND j.school_id = (SELECT p.school_id FROM public.profiles p WHERE p.id = (SELECT auth.uid())))
  ));
CREATE POLICY judge_signatures_admin_update ON public.judge_signatures FOR UPDATE TO authenticated
USING (judge_id IN (
    SELECT j.id FROM public.judges j
     WHERE (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'superadmin'))
        OR ((SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'admin'))
            AND j.school_id = (SELECT p.school_id FROM public.profiles p WHERE p.id = (SELECT auth.uid())))
  )) WITH CHECK (judge_id IN (
    SELECT j.id FROM public.judges j
     WHERE (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'superadmin'))
        OR ((SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'admin'))
            AND j.school_id = (SELECT p.school_id FROM public.profiles p WHERE p.id = (SELECT auth.uid())))
  ));
CREATE POLICY judge_signatures_admin_delete ON public.judge_signatures FOR DELETE TO authenticated
USING (judge_id IN (
    SELECT j.id FROM public.judges j
     WHERE (SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'superadmin'))
        OR ((SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role = 'admin'))
            AND j.school_id = (SELECT p.school_id FROM public.profiles p WHERE p.id = (SELECT auth.uid())))
  ));

CREATE TRIGGER judge_signatures_updated_at BEFORE UPDATE ON public.judge_signatures
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 选票上的签署时间与签名快照
ALTER TABLE public.ballots
  ADD COLUMN signed_at timestamptz,
  ADD COLUMN signature_data text;

-- 快照只取自已绑定的签名，不信任调用方传入的图片
CREATE FUNCTION public.ballots_bind_signature() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  v_sig text;
BEGIN
  IF NEW.signed_at IS NULL THEN
    NEW.signature_data := NULL;
    RETURN NEW;
  END IF;
  SELECT s.signature_data INTO v_sig FROM judge_signatures s WHERE s.judge_id = NEW.judge_id;
  IF v_sig IS NULL THEN
    RAISE EXCEPTION '尚未绑定您的手写签名，无法签署，请联系管理员';
  END IF;
  NEW.signature_data := v_sig;
  NEW.signed_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ballots_bind_signature() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ballots_bind_signature BEFORE INSERT ON public.ballots
FOR EACH ROW EXECUTE FUNCTION public.ballots_bind_signature();

-- 原子提交增加可选的签署参数（默认不签署，旧调用方式不变）
DROP FUNCTION public.submit_ballot(uuid, jsonb);
CREATE FUNCTION public.submit_ballot(_session_id uuid, _choices jsonb, _sign boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_judge record;
  v_session record;
  v_label text;
  v_valid uuid[];
  v_pool_size int;
  v_total int;
  v_distinct int;
  v_invalid int;
  v_recommends int;
  v_abstains int;
  v_rule record;
  v_has_rule boolean := false;
  v_max int;
  v_allow_abstain boolean;
  v_require_all boolean;
  v_ballot_id uuid;
  v_submitted_at timestamptz;
  v_school_abstain boolean;
  v_signed_at timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION '请先登录';
  END IF;
  IF _choices IS NULL OR jsonb_typeof(_choices) <> 'array' THEN
    RAISE EXCEPTION '提交内容格式有误';
  END IF;
  IF jsonb_array_length(_choices) > 500 THEN
    RAISE EXCEPTION '提交的评审对象过多';
  END IF;

  SELECT j.id, j.school_id, j.group_id, j.is_committee_member
    INTO v_judge
    FROM judges j WHERE j.profile_id = auth.uid()
    ORDER BY j.created_at LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION '当前账号不是评委';
  END IF;

  SELECT s.id, s.school_id, s.category_id, s.group_id, s.status, s.voter_scope,
         s.candidate_ids, s.max_recommend, s.archived_at
    INTO v_session
    FROM vote_sessions s WHERE s.id = _session_id;
  IF NOT FOUND OR v_session.school_id IS DISTINCT FROM v_judge.school_id OR v_session.archived_at IS NOT NULL THEN
    RAISE EXCEPTION '投票不存在';
  END IF;

  SELECT COALESCE(NULLIF(btrim(sc.vote_label_recommend), ''), '推荐'), COALESCE(sc.enable_abstain, false)
    INTO v_label, v_school_abstain FROM schools sc WHERE sc.id = v_session.school_id;
  v_school_abstain := COALESCE(v_school_abstain, false);
  v_label := COALESCE(v_label, '推荐');

  IF v_session.status <> 'open' THEN
    RAISE EXCEPTION '该场投票尚未开始或已结束';
  END IF;

  IF v_session.voter_scope = 'committee' THEN
    IF NOT COALESCE(v_judge.is_committee_member, false) THEN
      RAISE EXCEPTION '您不是大评审委员会成员，无法参加本场投票';
    END IF;
  ELSIF v_session.group_id IS NOT NULL
        AND v_session.voter_scope <> 'all'
        AND v_session.group_id IS DISTINCT FROM v_judge.group_id THEN
    RAISE EXCEPTION '您不在本场投票的评委范围内';
  END IF;

  IF EXISTS (SELECT 1 FROM ballots b WHERE b.session_id = v_session.id AND b.judge_id = v_judge.id) THEN
    RAISE EXCEPTION '您已提交过本场投票，不能重复提交';
  END IF;

  IF v_session.candidate_ids IS NOT NULL THEN
    SELECT COALESCE(array_agg(c.id), '{}') INTO v_valid
      FROM candidates c
     WHERE c.school_id = v_session.school_id AND c.id = ANY (v_session.candidate_ids);
  ELSE
    SELECT COALESCE(array_agg(c.id), '{}') INTO v_valid
      FROM candidates c
     WHERE c.school_id = v_session.school_id
       AND (v_session.category_id IS NULL OR c.category_id = v_session.category_id)
       AND (v_session.group_id IS NULL OR c.group_id = v_session.group_id)
       AND (
         v_session.voter_scope IS DISTINCT FROM 'committee'
         OR EXISTS (
           SELECT 1 FROM offline_group_results o
            WHERE o.school_id = v_session.school_id
              AND o.is_recommended
              AND o.candidate_id = c.id
              AND (v_session.category_id IS NULL OR o.category_id = v_session.category_id)
         )
       );
  END IF;
  v_pool_size := COALESCE(array_length(v_valid, 1), 0);

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(_choices) e
     WHERE COALESCE(e->>'choice', '') NOT IN ('recommend', 'not_recommend', 'abstain')
  ) THEN
    RAISE EXCEPTION '表决选项无效';
  END IF;

  SELECT count(*),
         count(DISTINCT (e->>'candidateId')),
         count(*) FILTER (
           WHERE CASE
             WHEN COALESCE(e->>'candidateId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               THEN NOT ((e->>'candidateId')::uuid = ANY (v_valid))
             ELSE true
           END
         ),
         count(*) FILTER (WHERE e->>'choice' = 'recommend'),
         count(*) FILTER (WHERE e->>'choice' = 'abstain')
    INTO v_total, v_distinct, v_invalid, v_recommends, v_abstains
    FROM jsonb_array_elements(_choices) e;

  IF v_invalid > 0 THEN
    RAISE EXCEPTION '提交的评审对象不在本场投票范围内';
  END IF;
  IF v_distinct <> v_total THEN
    RAISE EXCEPTION '同一评审对象重复提交';
  END IF;

  SELECT r.max_recommend, r.allow_abstain, r.require_all
    INTO v_rule
    FROM voting_rules r
   WHERE r.school_id = v_session.school_id
     AND (
       (v_session.category_id IS NOT NULL AND v_session.group_id IS NOT NULL
         AND r.category_id = v_session.category_id AND r.group_id = v_session.group_id)
       OR (v_session.category_id IS NOT NULL AND r.category_id = v_session.category_id AND r.group_id IS NULL)
       OR (v_session.group_id IS NOT NULL AND r.category_id IS NULL AND r.group_id = v_session.group_id)
       OR (r.category_id IS NULL AND r.group_id IS NULL)
     )
   ORDER BY CASE
       WHEN r.category_id IS NOT NULL AND r.group_id IS NOT NULL THEN 1
       WHEN r.category_id IS NOT NULL THEN 2
       WHEN r.group_id IS NOT NULL THEN 3
       ELSE 4 END,
     r.created_at
   LIMIT 1;
  v_has_rule := FOUND;

  IF v_session.max_recommend IS NOT NULL THEN
    v_max := v_session.max_recommend;
    v_allow_abstain := v_school_abstain OR (v_has_rule AND v_rule.allow_abstain);
    v_require_all := CASE WHEN v_has_rule THEN v_rule.require_all ELSE true END;
    v_has_rule := true;
  ELSIF v_has_rule THEN
    v_max := v_rule.max_recommend;
    v_allow_abstain := v_school_abstain OR v_rule.allow_abstain;
    v_require_all := v_rule.require_all;
  END IF;

  IF v_has_rule THEN
    IF v_max > 0 AND (v_recommends > v_max OR (NOT v_allow_abstain AND v_recommends < v_max)) THEN
      IF v_recommends > v_max THEN
        RAISE EXCEPTION '本轮%名额 % 人，已选 % 人，超出 % 人，无法提交，请调整后再试',
          v_label, v_max, v_recommends, v_recommends - v_max;
      ELSE
        RAISE EXCEPTION '本轮须% % 人，当前仅 % 人，还差 % 人，无法提交',
          v_label, v_max, v_recommends, v_max - v_recommends;
      END IF;
    END IF;
  END IF;
  IF NOT COALESCE(v_allow_abstain, v_school_abstain) AND v_abstains > 0 THEN
    RAISE EXCEPTION '本场投票不允许弃权';
  END IF;
  IF v_has_rule THEN
    IF v_require_all AND v_distinct <> v_pool_size THEN
      RAISE EXCEPTION '本场投票要求对每位评审对象表态';
    END IF;
  END IF;

  BEGIN
    INSERT INTO ballots (session_id, judge_id, signed_at)
    VALUES (v_session.id, v_judge.id, CASE WHEN COALESCE(_sign, false) THEN now() END)
    RETURNING id, submitted_at, signed_at INTO v_ballot_id, v_submitted_at, v_signed_at;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION '您已提交过本场投票，不能重复提交';
  END;

  IF v_total > 0 THEN
    INSERT INTO ballot_items (ballot_id, candidate_id, choice)
    SELECT v_ballot_id, (e->>'candidateId')::uuid, (e->>'choice')::vote_choice
      FROM jsonb_array_elements(_choices) e;
  END IF;

  RETURN jsonb_build_object('ballotId', v_ballot_id, 'submittedAt', v_submitted_at, 'signedAt', v_signed_at);
END;
$function$;
REVOKE ALL ON FUNCTION public.submit_ballot(uuid, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_ballot(uuid, jsonb, boolean) TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
