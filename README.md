# ScoutAI

ScoutAI turns a free-text sourcing goal into a category-by-category research plan. It records sources and public contacts, asks for approval of each inquiry, and compares supplier replies against the requirements that can be substantiated.

## What you can do

1. Sign in with Google and describe a product, service, property, or multi-provider event.
2. Follow the saved LangGraph plan, Tavily searches, source checks, and recovery events in the workspace. Use **Stop agents** to pause the run and hold queued emails, or **Resume agents** to continue.
3. Review a recipient and the exact initial email. You can also authorize one clarification about that inquiry.
4. Reopen the request from History or watch the Messages page. Supabase Cron advances the work even when the browser is closed.
5. Compare confirmed quotes and relevant supplier leads by category. Listings prioritize source evidence for the requested offering, specs, and location. WhatsApp links open a chat for manual contact.

## Local development

Use Node.js 22, npm and a Supabase project. Apply the SQL files in `supabase/migrations/` in order, then configure Google OAuth and the two environment files as described in the [deployment and credentials guide](docs/CONFIGURATION.md).

```sh
npm ci
npm run dev -w backend
npm run dev -w frontend
```

Open [localhost:5173](http://localhost:5173). For a local worker tick, use the protected API endpoint with the `x-cron-secret` header. The frontend can also advance a single research stage during development.

## Verification

```sh
npm run typecheck
npm run build
npm test
npx playwright install chromium
npx playwright test
```

The automated suite covers API authentication boundaries, real PostgreSQL transactions and RLS, process recovery, email thread rules and the built sign-in page. The authenticated browser test needs a configured deployment and an intentionally supplied Google browser session. See the [release checklist](docs/RELEASE_CHECKLIST.md).

## Deployment

Deploy the Vite app and Express API as separate Vercel projects and configure the Supabase scheduler once the API is reachable. See the [configuration guide](docs/CONFIGURATION.md), [architecture](docs/ARCHITECTURE.md), [release checklist](docs/RELEASE_CHECKLIST.md), and [demo plan](docs/DEMO.md).

## Repository layout

- `frontend/` contains the React, Vite and Tailwind application.
- `backend/` contains Express, Gemini, LangGraph.js, Tavily, Nodemailer and ImapFlow.
- `supabase/` contains PostgreSQL migrations and the opt-in scheduler SQL.
- `docs/` contains product requirements, operator setup and release checks.
