# ScoutAI progress

- Gemini requirement analysis and category decomposition, Tavily discovery and source extraction, and a persisted LangGraph execution trace are implemented.
- The PostgreSQL migration adds scoped RPCs, lease fencing, quotas, atomic approvals, one optional follow-up per supplier, and stale-job recovery.
- The UI includes Google sign-in, overview, request creation, workspace, grouped listings, approvals, messages, history, and service settings.
- Listings show confirmed quotes first and keep supplier leads visible. Search references and requirement mismatches are collapsed by default, and discovery scores stay out of the listing cards.
- The existing Supabase project has both migrations and the conditional Cron job. The Vercel backend project is configured for Node.js 22 and intentional deployment.
- Production release still depends on configured Google OAuth, Gemini, Tavily, the dedicated mail account, and the Vercel and scheduler settings in [the deployment guide](CONFIGURATION.md). Use [the release checklist](RELEASE_CHECKLIST.md) to verify real service behavior.
