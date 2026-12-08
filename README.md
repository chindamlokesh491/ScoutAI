# ScoutAI
**Set your requirements. We'll find the best matches.**

An AI-powered, requirement-driven sourcing application for a hackathon: Google Auth, natural-language goals, a visible agent execution graph, source-backed listings, approval-gated email outreach, and automated email reply collection.

## Tech stack
React/Vite/TypeScript/Tailwind + Node/Express/TypeScript + Supabase PostgreSQL/Auth + Gemini + LangGraph.js + Tavily + Nodemailer/ImapFlow.

## Repository layout
- `frontend/` — Vite SPA
- `backend/` — Express API, agent workflow, email integration and worker
- `supabase/migrations/` — SQL schema and RLS
- `docs/` — requirements, architecture, progress

## Local setup
1. Create a **free Supabase project**; apply `supabase/migrations/20261208000100_initial_schema.sql` using the SQL editor or migrations.
2. Enable **Google** in Supabase Authentication > Providers, configure Google OAuth client ID/secret, then allow the frontend site URL in Authentication > URL Configuration. Include the Supabase OAuth callback URL in your Google OAuth client's authorized redirect URIs.
3. Copy `frontend/.env.example` to `frontend/.env`; set Supabase URL/publishable (or legacy anon) key and `VITE_API_URL`.
4. Copy `backend/.env.example` to `backend/.env`; set Supabase URL, public key and backend-only service-role key. Add Gemini/Tavily when ready; email requires SMTP and IMAP credentials.
5. Run `npm install` at repository root, then `npm run dev -w backend` and `npm run dev -w frontend` in separate terminals.
6. Visit http://localhost:5173 and log in with Google.

## Deploy
- Create a Vercel project with **Root Directory** `frontend` and framework **Vite**.
- Deploy Express as a separate backend project on hosting verified to permit outbound Gmail SMTP port 465 and IMAP port 993, with HTTPS access.
- Configure `FRONTEND_URL` to the Vercel frontend origin, `VITE_API_URL` to the backend URL followed by `/api`, and set `CRON_SECRET`.
- Configure a trusted scheduler to `POST /api/internal/tick` with `x-cron-secret: <secret>`. This worker advances runs, dispatches approved queued emails and syncs replies. **It must be configured and tested before claiming full automation.**
- Only expose `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_API_URL` to Vite. Never expose backend service-role, Gmail or Gemini/Tavily keys.

## Safety
- No emails before explicit approval. Sending may be delayed by worker scheduling.
- No unsolicited mass messages, no arbitrary purchases, no paid API plans.
- Discovered contacts and snippets require independent verification; initial scores are not confirmed quotes.
- `delivery_unknown` is intentionally **not retried automatically**.
- Test mode only until an actual sending mailbox is configured.

## Status
This is a **code foundation**, not a validated complete deployment. See `docs/PROGRESS.md` and `docs/ARCHITECTURE.md` for unfinished work and known limitations.
