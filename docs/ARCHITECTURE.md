# Architecture

## Monorepo
- `frontend/` React + Vite SPA on Vercel.
- `backend/` Express REST API and protected worker endpoint, deploy as separate Node service.
- `supabase/migrations/` PostgreSQL schema and RLS.

## Identity
Supabase OAuth Google login issues an access JWT. Frontend sends Bearer token. Backend validates it via Supabase Auth `getUser(token)` and scopes every API query to the authenticated user.

## Data consistency
Requests own agent runs, events, listings, approvals, messages and replies. All foreign keys cascade to their parent request. Public data API tables have RLS and only owner SELECT policies. All writes flow through backend authorization.
Queued outbound email uses atomic update to `sending` before transport. SMTP uncertainty enters `delivery_unknown` (never blindly resend). IMAP ingests messages with unique external IDs.

## Agent execution
Persisted stages analysis → planning → research → verification → approval → outreach → responses → ranking → completed.
LangGraph is the orchestration primitive; each stage persists its actual observations. Worker endpoint `POST /api/internal/tick` requires `x-cron-secret`.
Request stage is advanced by API or scheduled worker; long waits do not hold open HTTP requests.
A single lock claim per agent run minimizes concurrent advances.

## Important limitations of initial foundation
- Agent is a staged orchestrator (LangGraph execution node); detailed conditional branches and vendor-specific tools are future milestones.
- Research records snippets/URLs rather than independently proving live inventory.
- Initial scoring is preliminary evidence-only, not a vendor-confirmed quote rank.
- Incoming replies are parsed and extracted; safe self-directed follow-up conversations are not yet implemented.
- No scheduler is provisioned yet; a compatible backend scheduler must call the protected worker, ideally every few minutes. Vercel Hobby cron frequency may be too limited for timely inbox processing.
- Backend SMTP and IMAP need verified network connectivity; a Vercel serverless function should not be assumed suitable for long-lived IMAP connections.
