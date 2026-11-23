# Supabase (hosted PostgreSQL)

Supabase is used only as the database (D-040). The API in `backend/` is the only client.

| | |
|---|---|
| Project | `paradise-car-rental`, ref `zrhgiodmzyteqvfwmtii`, Mumbai (`ap-south-1`), free plan |
| Dashboard | https://supabase.com/dashboard/project/zrhgiodmzyteqvfwmtii |
| Connection | session pooler `aws-0-ap-south-1.pooler.supabase.com:5432`, user `postgres.zrhgiodmzyteqvfwmtii` |
| Settings | `backend/.env.supabase` (git-ignored): `DATABASE_URL`, `DATABASE_SSL=true`, `DATABASE_SSL_CA=./certs/supabase-ca.crt` |

## Everyday commands (run in `backend/`)

```sh
# Apply new migrations to Supabase
node --env-file=.env --env-file=.env.supabase src/db/migrate.ts
# Starter cities and cars (no admin; leave BOOTSTRAP_* empty)
BOOTSTRAP_ADMIN_EMAIL= BOOTSTRAP_ADMIN_PHONE= BOOTSTRAP_ADMIN_PASSWORD= node --env-file=.env --env-file=.env.supabase src/db/seed.ts
# Run the API against Supabase on another port
PORT=4100 JOBS_ENABLED=false node --env-file=.env --env-file=.env.supabase src/server.ts
```

The later `--env-file` wins, so `.env.supabase` overrides the local database settings.

## Rules

- **Never run `npm test` against Supabase.** The tests drop and recreate the `public` schema. They use `.env.test` (local `paradise_test`).
- **Use port 5432 (session mode), not 6543 (transaction mode).** The migration runner needs a session-level advisory lock.
- **Keep migration `012_supabase_lockdown.sql`.** Without it, Supabase's public `anon` key can read and write every table through `https://<ref>.supabase.co/rest/v1/…`. To check, a request with the anon key must answer `permission denied` (42501).
- **Supabase CLI:** `supabase login` (once per Mac); `supabase projects list`. Don't use `supabase db push` or `supabase db reset`; our migrations are the source of truth.
- **The free plan pauses** the project after about a week without use. Restore it from the dashboard.
- **On Render (DEPLOY-01),** set `DATABASE_URL`, `DATABASE_SSL=true` and `DATABASE_SSL_CA` (the PEM text with `\n` escapes, or the path `./certs/supabase-ca.crt`) as secret environment variables.

## Supabase MCP server (for Claude Code)

- **Config:** `.mcp.json` at the repo root (project scope) points at `https://mcp.supabase.com/mcp?project_ref=zrhgiodmzyteqvfwmtii&features=…`. It holds no secret.
- **Sign-in:** each person signs in once from a regular terminal: `claude` → `/mcp` → supabase → Authenticate.
- **Database changes still go through our migrations,** not the MCP's SQL or migration tools. Otherwise the migration list in `backend/src/db/migrations` and the real database drift apart.
- **Optional:** add `&read_only=true` to the URL to allow only reads.
