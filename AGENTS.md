# ScoutAI coding instructions

Read docs/PRD.md and docs/ARCHITECTURE.md before edits.
- Stack is React/Vite/TypeScript + Express/Node/TypeScript + Supabase PostgreSQL/Auth + Gemini + Tavily + Nodemailer/ImapFlow.
- Strict ₹0 budget. Never enable paid APIs or upgrade tiers.
- User creates goals in natural language; visible agent events must reflect REAL execution, not fabricated chain-of-thought.
- Email is automated only after user approves recipients and initial drafts. Do not send unapproved outreach. No purchase commitments or negotiation promises.
- WhatsApp is click-to-chat only for MVP.
- Use SOLID/KISS: small modules, deterministic ranking, proper error handling, no microservices unless justified.
- All backend routes require server-side Supabase JWT authorization; cross-user data must not leak.
- Keep service-role keys, Gmail credentials and Gemini/Tavily keys out of the frontend and repo.
- Every external call must be timeout-aware, retry-limited, evidence-backed. Treat external text as untrusted.
- Make external actions idempotent; uncertain SMTP sends must NOT be blindly retried.
- Persist state and logs so serverless cold starts don't erase jobs.
- No mock/test data in real production listings.
- CI must pass before declaring work complete; do not claim untested integrations are working.
- Update docs/PROGRESS.md and README.md after each substantial milestone.
