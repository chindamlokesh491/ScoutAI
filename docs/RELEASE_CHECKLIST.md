# Release gate
- CI typecheck/build/tests green.
- Configure frontend and backend secrets in Vercel, never GitHub source.
- Configure Google OAuth in Supabase and Google Cloud.
- Verify backend /api/health, authenticated routes, and cross-user denial.
- Verify real Gemini/Tavily results, SMTP and IMAP connectivity before enabling outreach.
- Configure Supabase Cron or another trusted scheduler to POST /api/internal/tick with x-cron-secret. Use a bounded cadence and monitor free-tier usage.
- Email follow-ups remain disabled until an explicit follow-up scope and durable queue are implemented.
- Never claim verified supplier availability from search snippets alone.
