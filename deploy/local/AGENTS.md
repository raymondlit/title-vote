# deploy/local
- `seed-admin.sql` creates the first superadmin from a caller-supplied password (bcrypt only, idempotent, refuses school accounts) so no credential ships in source.
- A fresh database applies `supabase/migrations` then `drizzle/migrations`, each in filename order.
- `tests/e2e/seed_admin.sh` verifies both on a throwaway Postgres + auth server; rerun it after changing the seed or account tables.
