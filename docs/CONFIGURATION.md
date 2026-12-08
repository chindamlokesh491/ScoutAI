# Configuration checklist (after code validation)
Frontend Vercel: VITE_SUPABASE_URL=https://pggaaiqxqdhvgrrljgpc.supabase.co, VITE_SUPABASE_ANON_KEY, VITE_API_URL.
Backend: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, FRONTEND_URL, GEMINI_API_KEY, GEMINI_MODEL, TAVILY_API_KEY, SMTP_USER, SMTP_PASS, IMAP_USER, IMAP_PASS, CRON_SECRET.
Google OAuth client credentials belong in Supabase Auth provider settings, not the browser.
Worker: POST /api/internal/tick with x-cron-secret. Verify hosting permits SMTP and IMAP before enabling. No paid upgrades.
The scheduler is not yet provisioned. Reply matching requires an exact outbound reference; ambiguous messages are not imported.
