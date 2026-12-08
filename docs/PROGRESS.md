# ScoutAI progress

- Gemini requirement analysis and category decomposition, Tavily discovery and source extraction, and a persisted LangGraph execution trace are implemented.
- The PostgreSQL migration adds scoped RPCs, lease fencing, quotas, atomic approvals, one optional follow-up per supplier, and stale-job recovery.
- The UI includes Google sign-in, overview, request creation, workspace, grouped listings, approvals, messages, history, and service settings.
- Both Listings views show the score on each visible card and require it to be above 50/100. Confirmed quotes appear first.
- The existing Supabase project has both migrations and the conditional Cron job. The Vercel backend project is configured for Node.js 22 and intentional deployment.
- Production release still depends on configured Google OAuth, Gemini, Tavily, the dedicated mail account, and the Vercel and scheduler settings in [the deployment guide](CONFIGURATION.md). Use [the release checklist](RELEASE_CHECKLIST.md) to verify real service behavior.
