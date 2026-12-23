ALTER TABLE public.schools ADD COLUMN enable_judge_signature boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.ballots_bind_signature()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_sig text;
  v_enabled boolean;
BEGIN
  IF NEW.signed_at IS NULL THEN
    NEW.signature_data := NULL;
    RETURN NEW;
  END IF;
  -- 学校关闭手写签名自动带入时，选票照常提交但不签署（排队中的选票不因开关变化被拒）。
  SELECT sc.enable_judge_signature INTO v_enabled
    FROM judges j JOIN schools sc ON sc.id = j.school_id WHERE j.id = NEW.judge_id;
  IF v_enabled IS NOT TRUE THEN
    NEW.signed_at := NULL;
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
$function$;

CREATE OR REPLACE FUNCTION public.ballots_sign_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_sig text;
  v_enabled boolean;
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
  SELECT sc.enable_judge_signature INTO v_enabled
    FROM judges j JOIN schools sc ON sc.id = j.school_id WHERE j.id = NEW.judge_id;
  IF v_enabled IS NOT TRUE THEN
    RAISE EXCEPTION '本校未启用手写签名自动带入，请打印确认单后手写签字';
  END IF;
  SELECT s.signature_data INTO v_sig FROM judge_signatures s WHERE s.judge_id = NEW.judge_id;
  IF v_sig IS NULL THEN
    RAISE EXCEPTION '尚未绑定您的手写签名，无法签署，请联系管理员';
  END IF;
  NEW.signature_data := v_sig;
  NEW.signed_at := now();
  RETURN NEW;
END;
$function$;