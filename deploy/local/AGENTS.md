# deploy/local
- `seed-admin.sql` creates the first superadmin from a caller-supplied password (bcrypt only, idempotent, refuses school accounts) so no credential ships in source.
- A fresh database applies `supabase/migrations` then `drizzle/migrations`, each in filename order.
- `tests/e2e/seed_admin.sh` verifies both on a throwaway Postgres + auth server; rerun it after changing the seed or account tables.
- `build.mjs` builds with `NITRO_PRESET=node-server` in a child process and assembles `dist/`; `vite.config.ts` stays untouched so the hosted build keeps its own target. Backend URL and anon key are compiled in, so `start.mjs` refuses a config that differs from `build-info.json`.
- `config.local` (git-ignored via `*.local`) is the only place local secrets live; `env.mjs` must stay dependency-free because it ships inside the package.
- `BACKEND_INTERNAL_URL` is runtime-only and becomes the server's `SUPABASE_URL`; browsers keep the compiled-in `BACKEND_URL`, so server code must read `process.env`, never the `VITE_` value, to reach the backend.
- HTTPS is opt-in and runtime-only: `start.mjs` moves the app to a loopback port and fronts it on `PORT` and `HTTPS_PORT`; with `HTTPS=off` the app binds `PORT` directly, unchanged. `cert.mjs` hand-encodes X.509 with `node:crypto` (no dependency, ships in the package), keeps the root in `certs.local/` and reissues only the ≤398-day server certificate when addresses change; check with `node --test deploy/local/cert.test.mjs`.
