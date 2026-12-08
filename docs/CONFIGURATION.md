# Deployment and credentials

Use Vercel Hobby for the non-commercial hackathon deployment, Supabase Free, a Gemini key from a project without billing, Tavily Free, and a dedicated Gmail mailbox. All credentials go in the service dashboards or local ignored environment files. Store private production keys only in the backend Vercel project's Production environment.

## 1. Supabase and Google sign-in

- Open the [ScoutAI Supabase project](https://supabase.com/dashboard/project/pggaaiqxqdhvgrrljgpc). The existing project has both migrations applied. For a fresh project, apply the SQL migrations in order using the linked Supabase CLI or the managed migration interface. Confirm the versions with `supabase migration list --linked`.
- In [Google Auth Platform](https://console.cloud.google.com/auth/overview), configure the audience and create a **Web application** OAuth client. Under **Authorized JavaScript origins**, add `https://scoutai-web-chindamlokesh491-5605.vercel.app` and `http://localhost:5173` for local testing. Under **Authorized redirect URIs**, add `https://pggaaiqxqdhvgrrljgpc.supabase.co/auth/v1/callback`.
- In Supabase **Authentication → Sign In / Providers → Google**, enable Google and copy the Google **Client ID** and **Client Secret** there. For test mode, add each demo Google account as an allowed test user. For public login, configure the Google external audience and publishing status.
- In Supabase **Authentication → URL Configuration**, set the Site URL to `https://scoutai-web-chindamlokesh491-5605.vercel.app`. Allow that exact origin and your local origin `http://localhost:5173` as additional redirect URLs when using both.

## 2. Configure the backend on Vercel

Use a project named **scoutai-api**, root directory `backend`, framework **Other**, Node 22.x, and the standard npm workspace lockfile. Allow source files outside the root directory so Vercel can read the workspace lockfile. Keep the git ignored build override until both projects are configured and CI has passed.

| Variable | Production value |
| --- | --- |
| `SUPABASE_URL` | `https://pggaaiqxqdhvgrrljgpc.supabase.co` |
| `SUPABASE_ANON_KEY` | Supabase **Settings → API Keys**, publishable key or legacy anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase **Settings → API Keys**, secret key or legacy service_role key |
| `FRONTEND_URL` | `https://scoutai-web-chindamlokesh491-5605.vercel.app` |
| `GEMINI_API_KEY` | [Google AI Studio API keys](https://aistudio.google.com/api-keys), from a project without billing |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite`, or another model available on your [Gemini free tier](https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite) |
| `TAVILY_API_KEY` | [Tavily dashboard](https://app.tavily.com/home), Free tier |
| `SMTP_USER`, `IMAP_USER` | The same dedicated Gmail mailbox address |
| `SMTP_PASS`, `IMAP_PASS` | One [Google app password](https://myaccount.google.com/apppasswords) from that mailbox after enabling 2-Step Verification |
| `CRON_SECRET` | A new cryptographically random secret of at least 32 characters, shared only between Vercel and Supabase Vault |

Optional settings and defaults are listed in [the backend environment template](../backend/.env.example). Gmail defaults are `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `IMAP_HOST=imap.gmail.com`, and `IMAP_PORT=993`. Vercel permits outgoing SMTP except on port 25. Confirm deployment-specific Gmail SMTP and IMAP access with the mailbox check before allowing supplier outreach. [Vercel SMTP documentation](https://vercel.com/kb/guide/serverless-functions-and-smtp)

## 3. Configure the frontend on Vercel

Use **scoutai-web**, root directory `frontend`, framework **Vite**, and Node 22.x.

| Variable | Production value |
| --- | --- |
| `VITE_SUPABASE_URL` | `https://pggaaiqxqdhvgrrljgpc.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | The same public Supabase publishable or legacy anon key |
| `VITE_API_URL` | The production `scoutai-api` HTTPS origin followed by `/api` |

After CI is green, save the backend values and deploy the reviewed commit to the backend first. Remove the always-skip override under **Settings → Git → Ignored Build Step** as part of that deployment. Copy the assigned backend production origin and confirm its `GET /api/health` returns 200. Then set `VITE_API_URL` and the other frontend values, remove the frontend's build-skip override, and deploy the same commit to the frontend. This takes one production deployment per project.

## 4. Enable the scheduler

In Supabase **Vault**, add two secrets. Set `scoutai_worker_origin` to the backend production HTTPS origin without `/api`. Set `scoutai_worker_secret` to the same value as backend `CRON_SECRET`. The existing ScoutAI project already has the job registered. For a fresh project, run [setup_scheduler.sql](../supabase/setup_scheduler.sql) in Supabase SQL Editor. It registers a minute schedule with a database check for pending work and polls the mailbox every five minutes when the worker has only mail to check.

For a connectivity check, call `POST /api/internal/mail-check` from an HTTP client with header `x-cron-secret`. The check authenticates with SMTP and opens IMAP without sending a message. Use the Settings page and Supabase Cron's run history to confirm the background worker has connected. If a call times out, query `id, status_code, timed_out, created` from `net._http_response` and inspect the Vercel function logs.

For local development, copy the frontend and backend `.env.example` files to `.env` in the same directories. If Vercel cannot reach the mailbox, the same worker supports a zero-subscription fallback on an existing always-on computer. Run `npm run worker -w backend` with its ignored backend `.env`, schedule the command through the OS, and disable the hosted scheduler to keep one mail poller active.

See [Supabase Cron](https://supabase.com/docs/guides/cron/quickstart), [Supabase Vault](https://supabase.com/docs/guides/database/vault), and [Google OAuth for Supabase](https://supabase.com/docs/guides/auth/social-login/auth-google).
