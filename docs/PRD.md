# ScoutAI — Product Requirements (MVP)
**Tagline:** Set your requirements. We'll find the best matches.
**Budget:** ₹0 free-tier only. **Goal:** public hackathon demo with a genuine agentic workflow.

## User experience
1. Google-only login using Supabase Auth.
2. Dashboard; create a request with completely user-chosen free-text requirements.
3. Agent Workspace shows goal → plan → actual tool calls and observations → approval → result. Agent errors, retries, pauses, uncertainties and partial results are visible.
4. Listings tab shows discovered providers, source evidence, verification status, public contacts, outreach, responses, quotes, and ranking.
5. User gives one-time explicit approval of recipients and email drafts. Agents send inquiry emails using Nodemailer/Gmail SMTP, detect replies using ImapFlow/Gmail IMAP, extract quotes using Gemini and update listings without manual email handling. Followups allowed only within explicitly approved scope (future milestone).
6. WhatsApp is click-to-chat with prefilled message, not automatic.
7. No purchase/payment commitment.

## Architecture
React/Vite/TS/Tailwind, Node/Express/TS, Supabase PostgreSQL/Auth and RLS, Gemini and LangGraph.js for planning, Tavily for research, Nodemailer and ImapFlow for email. Server-held API keys. Vercel for frontend; a compatible backend and scheduled worker required for autonomous processing.

## Acceptance
A real user signs in, creates an arbitrary request, AI extracts requirements, a plan appears, Tavily discovers source-backed listings, real agent/tool observations appear, an email draft requires approval before send, at least one approved email is actually delivered, a real reply is processed into a listing, errors fail cleanly, and state survives restart. No false claims of message delivery, quote verification, or API access.

## Critical constraints
- Public email presence is not consent to mass messaging. Limit and review outreach.
- Research results are discovery evidence, not verified supplier availability.
- Scope automation to bounded operations and free-tier quotas.
- Idempotent sends, durable inbox sync, RLS, and strict data separation.
- No raw model reasoning or credentials in trace.
