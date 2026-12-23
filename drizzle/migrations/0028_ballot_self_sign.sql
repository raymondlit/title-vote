-- 评委只能改“签署时间”一列，其余列对登录用户不可写
REVOKE UPDATE ON public.ballots FROM authenticated, anon;
GRANT UPDATE (signed_at) ON public.ballots TO authenticated;

CREATE POLICY ballots_self_sign ON public.ballots FOR UPDATE TO authenticated
USING (
  signed_at IS NULL
  AND judge_id IN (SELECT j.id FROM public.judges j WHERE j.profile_id = (SELECT auth.uid()))
  AND session_id IN (SELECT s.id FROM public.vote_sessions s WHERE s.archived_at IS NULL)
)
WITH CHECK (
  judge_id IN (SELECT j.id FROM public.judges j WHERE j.profile_id = (SELECT auth.uid()))
);

-- 已提交选票只允许从“未签署”变为“已签署”，快照仍只取自已绑定的签名
CREATE FUNCTION public.ballots_sign_update() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  v_sig text;
BEGIN
  IF (to_jsonb(NEW) - 'signed_at' - 'signature_data') IS DISTINCT FROM (to_jsonb(OLD) - 'signed_at' - 'signature_data') THEN
    RAISE EXCEPTION '已提交的选票不可更改';
  END IF;
  IF OLD.signed_at IS NOT NULL THEN
    IF NEW.signed_at IS DISTINCT FROM OLD.signed_at OR NEW.signature_data IS DISTINCT FROM OLD.signature_data THEN
      RAISE EXCEPTION '选票已签署，不可更改或撤销';
    END IF;
    RETURN NEW;
  END IF;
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
REVOKE ALL ON FUNCTION public.ballots_sign_update() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ballots_sign_update BEFORE UPDATE ON public.ballots
FOR EACH ROW EXECUTE FUNCTION public.ballots_sign_update();
NOTIFY pgrst, 'reload schema';