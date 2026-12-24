# DryRun — Technical Debugging & Interview Rehearsal Platform

Sprint 1A foundation containing the monorepo root, normalized Supabase PostgreSQL schema and seed tasks, shared TypeScript/Zod contracts (`packages/shared`), and hardened FastAPI backend (`services/api`).

`apps/web` and `apps/mobile` are intentionally deferred to a later sprint.

## Repository Layout

```text
dryrun/
├── package.json                          # npm workspaces root (packages/*, apps/*)
├── .env.example                          # Monorepo env template
├── supabase/
│   ├── migrations/001_initial_schema.sql # Tables, constraints, trigger, indexes, RLS
│   └── seed.sql                          # 3 placement-grade Node.js + SQLite tasks
├── packages/
│   └── shared/                           # @dryrun/shared (strict TS + Zod + DryRunApiClient)
└── services/
    └── api/                              # Hardened FastAPI service (JWT, rate limiter, DTOs)
```

## Security Model

- **Database-level defense in depth**: Row Level Security (RLS) is enabled on all 5 tables (`profiles`, `tasks`, `attempts`, `hint_logs`, `proof_records`). Sensitive columns on `public.tasks` (`test_code`, `spot_bug_line`, `spot_correct_option_id`, `hints_json`) are revoked from `anon` and `authenticated` roles so direct client queries cannot leak answer keys or hidden assertions.
- **API service layer**: `services/api` connects server-side with `service_role` credentials (via `SupabaseTaskStore`), projects only public fields through `TaskPublic`, validates JWTs (`HS256` / `ES256`, strict `alg` allowlist, `exp`/`sub`/`aud`/`iss` checks), enforces bounded LRU/TTL rate limiting without blindly trusting `X-Forwarded-For`, and returns standardized error envelopes without leaking stack traces or DB internals.
- **Strict shared contracts**: `packages/shared` mirrors backend DTOs 1:1 with strict Zod schemas (`TaskPublicSchema` rejects unexpected hidden fields) and a `DryRunApiClient` that checks `res.ok` before parsing responses.

## Local Setup

### Prerequisites

- Node.js `>= 20` and npm `>= 10`
- Python `>= 3.11`
- Supabase CLI (optional, for applying migrations locally)

### 1. Environment Configuration

Copy the example environment files and populate your Supabase credentials (never commit `.env`):

**Windows (PowerShell):**
```powershell
Copy-Item .env.example .env
Copy-Item services\api\.env.example services\api\.env
```

**macOS / Linux:**
```bash
cp .env.example .env
cp services/api/.env.example services/api/.env
```

### 2. Supabase Schema & Seed

Apply `supabase/migrations/001_initial_schema.sql` followed by `supabase/seed.sql` using either the Supabase SQL Editor or the Supabase CLI:

```bash
supabase db push
# Or run manually against a local/remote Postgres instance:
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/001_initial_schema.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/seed.sql
```

### 3. Shared TypeScript Package (`packages/shared`)

```powershell
npm install
npx --workspace=@dryrun/shared tsc --noEmit
npm run build --workspace=@dryrun/shared
```

### 4. FastAPI Backend (`services/api`)

**Windows (PowerShell):**
```powershell
cd services\api
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pytest -v
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

**macOS / Linux:**
```bash
cd services/api
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/pytest -v
.venv/bin/uvicorn app.main:app --reload --port 8000
```

## API Endpoints (Sprint 1A)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Service status and active environment mode |
| `GET` | `/v1/tasks` | Public | Active tasks filtered by optional `mode` and `stack` (answer keys stripped) |
| `GET` | `/v1/tasks/{slug}` | Public | Single active task details (answer keys stripped) |
| `POST` | `/v1/attempts` | Bearer JWT | Create an attempt for an active task |
| `POST` | `/v1/attempts/{attempt_id}/spot` | Bearer JWT | Deterministic evaluation for `spot-the-bug` drills |
| `POST` | `/v1/attempts/{attempt_id}/hints` | Bearer JWT | Sequential hint delivery (`1 -> 2 -> 3`) without skipping |
