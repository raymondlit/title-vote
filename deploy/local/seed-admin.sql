-- 本地化部署：初始超级管理员脚本
-- ------------------------------------------------------------------
-- 用途：在全新的本地数据库里创建第一个可登录的「超级管理员」。
--       登录后即可在系统里新建高校、生成各校管理员，无需再手工改库。
-- 前提：已按顺序执行完 supabase/migrations/ 和 drizzle/migrations/ 下的全部结构脚本。
-- 用法（账号、密码请自行设定，不要使用示例值）：
--   docker cp deploy/local/seed-admin.sql supabase-db:/tmp/seed-admin.sql
--   docker exec supabase-db psql -U postgres -d postgres -v account=admin -v password="请换成您的密码" -f /tmp/seed-admin.sql
-- 参数：
--   account    登录账号，3-32 位小写字母/数字/下划线（默认 admin）；也可填邮箱
--   password   登录密码，8-72 位半角字母、数字或符号，不含空格（必填）
--   full_name  显示姓名（默认 超级管理员）
-- 可重复执行：账号已存在且是超级管理员时，只把密码改成本次填写的值（可用于找回密码）。
-- ------------------------------------------------------------------
\set ON_ERROR_STOP on
\if :{?account}
\else
\set account admin
\endif
\if :{?password}
\else
\set password ''
\endif
\if :{?full_name}
\else
\set full_name 超级管理员
\endif

BEGIN;

SET LOCAL client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
SET LOCAL client_min_messages = notice;
SET LOCAL search_path = public, extensions;

SELECT set_config('seed.account', :'account', true),
       set_config('seed.password', :'password', true),
       set_config('seed.full_name', :'full_name', true) \gset seed_ignored_

DO $seed$
DECLARE
  v_account  text := lower(btrim(current_setting('seed.account')));
  v_password text := current_setting('seed.password');
  v_name     text := btrim(current_setting('seed.full_name'));
  v_email    text;
  v_username text;
  v_uid      uuid;
  v_created  boolean := false;
BEGIN
  IF to_regclass('public.user_roles') IS NULL OR to_regclass('public.profiles') IS NULL
     OR to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION '数据库结构尚未建立：请先按顺序执行 supabase/migrations 和 drizzle/migrations 下的全部脚本';
  END IF;

  IF v_password = '' THEN
    RAISE EXCEPTION '未填写密码：请加上参数 -v password=''您的密码''';
  END IF;
  IF v_password !~ '^[\x21-\x7E]{8,72}$' THEN
    RAISE EXCEPTION '密码须为 8-72 位半角字母、数字或符号，且不能包含空格或中文';
  END IF;
  IF v_name = '' OR char_length(v_name) > 50 THEN
    RAISE EXCEPTION '显示姓名须为 1-50 个字';
  END IF;

  IF position('@' in v_account) > 0 THEN
    IF v_account !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' THEN
      RAISE EXCEPTION '邮箱格式不正确：%', v_account;
    END IF;
    v_email := v_account;
    v_username := split_part(v_account, '@', 1);
  ELSE
    IF v_account !~ '^[a-z0-9_]{3,32}$' THEN
      RAISE EXCEPTION '账号须为 3-32 位小写字母、数字或下划线：%', v_account;
    END IF;
    -- 与登录页一致：不含 @ 的账号按 账号@vote.local 登录
    v_email := v_account || '@vote.local';
    v_username := v_account;
  END IF;

  SELECT id INTO v_uid FROM auth.users WHERE lower(email) = v_email LIMIT 1;

  IF v_uid IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_uid AND role <> 'superadmin')
       OR EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid AND school_id IS NOT NULL) THEN
      RAISE EXCEPTION '账号 % 已是某高校的管理员或评委，不能改为超级管理员，请换一个账号名', v_account;
    END IF;
    UPDATE auth.users
       SET encrypted_password = crypt(v_password, gen_salt('bf', 10)),
           email_confirmed_at = COALESCE(email_confirmed_at, now()),
           updated_at = now()
     WHERE id = v_uid;
  ELSE
    IF EXISTS (SELECT 1 FROM public.profiles WHERE username = v_username) THEN
      RAISE EXCEPTION '用户名 % 已被其他账号占用，请换一个账号名', v_username;
    END IF;
    v_uid := gen_random_uuid();
    v_created := true;
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new
    ) VALUES (
      '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
      v_email, crypt(v_password, gen_salt('bf', 10)), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('full_name', v_name, 'username', v_username),
      now(), now(), '', '', '', ''
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = v_uid AND provider = 'email') THEN
    INSERT INTO auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
    VALUES (
      gen_random_uuid(), v_uid, v_uid::text, 'email',
      jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
      now(), now(), now()
    );
  END IF;

  INSERT INTO public.profiles (id, school_id, full_name, username)
  VALUES (v_uid, NULL, v_name, v_username)
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (v_uid, 'superadmin')
  ON CONFLICT (user_id, role) DO NOTHING;

  IF v_created THEN
    RAISE NOTICE '已创建超级管理员，登录账号：%', v_account;
  ELSE
    RAISE NOTICE '超级管理员 % 已存在，密码已更新为本次填写的值', v_account;
  END IF;
END
$seed$;

COMMIT;
