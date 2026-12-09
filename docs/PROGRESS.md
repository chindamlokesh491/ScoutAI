# ScoutAI progress

- Gemini requirement analysis and category decomposition, Tavily discovery and source extraction, and a persisted LangGraph execution trace are implemented.
- The PostgreSQL migration adds scoped RPCs, lease fencing, quotas, atomic approvals, one optional follow-up per supplier, and stale-job recovery.
- The UI includes Google sign-in, overview, request creation, workspace, grouped listings, approvals, messages, history, and service settings.
- Request owners can stop and resume active runs. A pause preserves saved progress and holds queued outreach and pending reply evaluation.
- Both Listings views rank direct leads using the request and saved source text. Confirmed quotes appear first. Supplier leads surface the details mentioned in their sources, and known mismatches and research references stay out of the listings.
- The existing Supabase project has both migrations and the conditional Cron job. The Vercel backend project is configured for Node.js 22 and intentional deployment.
- Production release still depends on configured Google OAuth, Gemini, Tavily, the dedicated mail account, and the Vercel and scheduler settings in [the deployment guide](CONFIGURATION.md). Use [the release checklist](RELEASE_CHECKLIST.md) to verify real service behavior.
