#!/usr/bin/env bash
# 在一次性空白数据库 + 本机登录服务上验证：全部结构脚本可按序执行，初始管理员脚本可创建、登录、改密并拒绝错误输入。
# 用法（root 沙箱）：bash tests/e2e/seed_admin.sh   需要 nix；所有数据在 /tmp/seedtest，结束后自动清理。
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd); W=/tmp/seedtest; PORT=55432
PGBIN=$(nix shell nixpkgs#postgresql -c bash -c 'dirname $(command -v initdb)')
AUTH=$(nix shell nixpkgs#gotrue-supabase -c bash -c 'command -v auth')
export PATH=$PGBIN:$PATH; unset PGUSER PGPASSWORD PGDATABASE PGSSLMODE PGHOST PGPORT
asuser(){ if [ "$(id -u)" = 0 ]; then su nobody -s /bin/bash -c "PATH=$PATH $*"; else bash -c "$*"; fi; }
cleanup(){ pkill -f "auth serve" 2>/dev/null || true; asuser "pg_ctl -D $W/data -m fast -w stop" >/dev/null 2>&1 || true; rm -rf "$W"; }
trap cleanup EXIT; cleanup; mkdir -p $W; [ "$(id -u)" = 0 ] && chown nobody $W
asuser "initdb -D $W/data -U postgres --auth=trust -E UTF8" >/dev/null
asuser "pg_ctl -D $W/data -o '-k $W -p $PORT -c listen_addresses=127.0.0.1' -l $W/pg.log -w start" >/dev/null
export PGHOST=127.0.0.1 PGPORT=$PORT PGUSER=postgres
psql -d postgres -q -v ON_ERROR_STOP=1 <<'S' 2>/dev/null
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE supabase_auth_admin LOGIN SUPERUSER; CREATE ROLE supabase_admin SUPERUSER; CREATE ROLE dashboard_user; CREATE ROLE authenticator LOGIN;
CREATE SCHEMA auth AUTHORIZATION supabase_auth_admin; CREATE SCHEMA extensions; CREATE SCHEMA storage; CREATE SCHEMA realtime;
ALTER ROLE supabase_auth_admin SET search_path = auth;
CREATE EXTENSION pgcrypto SCHEMA extensions; CREATE PUBLICATION supabase_realtime;
GRANT USAGE ON SCHEMA auth, extensions TO anon, authenticated, service_role;
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean DEFAULT false, file_size_limit bigint, allowed_mime_types text[], owner uuid, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id), name text, owner uuid, metadata jsonb, created_at timestamptz DEFAULT now());
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
S
export GOTRUE_DB_DRIVER=postgres GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin@127.0.0.1:$PORT/postgres?sslmode=disable"
export GOTRUE_JWT_SECRET=$(head -c 24 /dev/urandom | base64) GOTRUE_SITE_URL=http://localhost:3000 API_EXTERNAL_URL=http://localhost:9999
export GOTRUE_API_HOST=127.0.0.1 PORT=9999 GOTRUE_DISABLE_SIGNUP=true GOTRUE_JWT_AUD=authenticated
$AUTH migrate >/dev/null 2>&1; nohup $AUTH serve >$W/auth.log 2>&1 &
for _ in $(seq 20); do curl -sf http://127.0.0.1:9999/health >/dev/null && break; sleep 1; done
for f in "$REPO"/supabase/migrations/*.sql "$REPO"/drizzle/migrations/*.sql; do
  psql -d postgres -v ON_ERROR_STOP=1 -q -1 -f "$f" >/dev/null 2>$W/err || { echo "结构脚本失败: $f"; cat $W/err; exit 1; }
done
SEED="$REPO/deploy/local/seed-admin.sql"; P1="T$(head -c 9 /dev/urandom | base64 | tr '+/' 'ab')#1"; P2="U$(head -c 9 /dev/urandom | base64 | tr '+/' 'ab')'\$2"
seed(){ psql -d postgres -q "$@" -f "$SEED" >$W/out 2>&1; }
login(){ curl -s -o /dev/null -w '%{http_code}' -X POST 'http://127.0.0.1:9999/token?grant_type=password' -H 'content-type: application/json' --data "$(python3 -c 'import json,sys;print(json.dumps({"email":sys.argv[1],"password":sys.argv[2]}))' "$1" "$2")"; }
expect(){ [ "$2" = "$3" ] || { echo "未通过: $1（期望 $3，实际 $2）"; cat $W/out 2>/dev/null; exit 1; }; echo "通过: $1"; }
q(){ psql -d postgres -Atc "$1"; }
seed && r=0 || r=$?; expect "未填密码被拒绝" "$r" 3
seed -v password=abc && r=0 || r=$?; expect "过短密码被拒绝" "$r" 3
seed -v password='密码１２３４５６７８' && r=0 || r=$?; expect "全角或中文密码被拒绝" "$r" 3
seed -v account='Ad min!' -v password="$P1" && r=0 || r=$?; expect "非法账号被拒绝" "$r" 3
expect "失败时不留下任何账号" "$(q 'select count(*) from auth.users')" 0
seed -v account=admin -v password="$P1"; expect "创建后可登录" "$(login admin@vote.local "$P1")" 200
expect "错误密码不能登录" "$(login admin@vote.local "wrong-$P1")" 400
expect "账号为超级管理员且不属于任何高校" "$(q "select r.role||'/'||(p.school_id is null) from public.user_roles r join public.profiles p on p.id=r.user_id")" "superadmin/true"
seed -v account=ADMIN -v password="$P2"; expect "重复执行不产生重复账号" "$(q 'select count(*) from auth.users')/$(q 'select count(*) from public.user_roles')" "1/1"
expect "改密后旧密码失效" "$(login admin@vote.local "$P1")" 400; expect "改密后新密码可登录" "$(login admin@vote.local "$P2")" 200
psql -d postgres -q -v ON_ERROR_STOP=1 <<'S'
insert into public.schools(name,slug) values('测试高校','t1');
insert into auth.users(instance_id,id,aud,role,email) values('00000000-0000-0000-0000-000000000000','11111111-1111-1111-1111-111111111111','authenticated','authenticated','t1_ab12@vote.local');
insert into public.profiles(id,school_id,full_name,username) select '11111111-1111-1111-1111-111111111111',id,'校管','t1_ab12' from public.schools;
insert into public.user_roles(user_id,role) values('11111111-1111-1111-1111-111111111111','admin');
S
seed -v account=t1_ab12 -v password="$P1" && r=0 || r=$?; expect "高校管理员账号不能被改为超级管理员" "$r" 3
expect "被拒绝的账号角色与密码不变" "$(q "select string_agg(role::text,',') from public.user_roles where user_id='11111111-1111-1111-1111-111111111111'")/$(q "select encrypted_password is null from auth.users where id='11111111-1111-1111-1111-111111111111'")" "admin/t"
seed -v account=boss@example.com -v password="$P1" -v full_name='张主任'; expect "邮箱账号与自定义姓名" "$(login boss@example.com "$P1")/$(q "select full_name from public.profiles where username='boss'")" "200/张主任"
echo "全部通过"
