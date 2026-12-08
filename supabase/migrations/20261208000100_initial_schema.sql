-- ScoutAI schema: user isolation, persistence, and externally observable execution.
create extension if not exists pgcrypto;
create table public.requests(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 title text not null,
 original_prompt text not null,
 category text,
 requirements jsonb,
 plan jsonb,
 status text not null default 'draft' check(status in('draft','running','awaiting_approval','awaiting_responses','paused','completed','failed','cancelled')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index requests_user_created_idx on public.requests(user_id,created_at desc);
create table public.agent_runs(
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null unique references public.requests(id) on delete cascade,
 stage text not null default 'analysis',
 status text not null default 'running',
 locked_at timestamptz,
 last_error text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table public.agent_events(
 id uuid primary key default gen_random_uuid(),
 run_id uuid not null references public.agent_runs(id) on delete cascade,
 request_id uuid not null references public.requests(id) on delete cascade,
 agent_name text not null,
 event_type text not null default 'observation',
 tool_name text,
 status text not null default 'succeeded',
 summary text not null,
 details jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now()
);
create index agent_events_run_time_idx on public.agent_events(run_id,created_at desc);
create table public.listings(
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references public.requests(id) on delete cascade,
 name text not null,
 website text,
 email text,
 phone text,
 source_url text not null,
 description text,
 status text not null default 'discovered',
 match_score integer check(match_score between 0 and 100),
 quote jsonb,
 created_at timestamptz not null default now(),
 unique(request_id,source_url)
);
create index listings_request_idx on public.listings(request_id);
create table public.outreach_approvals(
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references public.requests(id) on delete cascade,
 listing_id uuid not null references public.listings(id) on delete cascade,
 recipient text not null,
 subject text not null,
 body text not null,
 status text not null default 'pending' check(status in('pending','approved','rejected')),
 decided_at timestamptz,
 created_at timestamptz not null default now(),
 unique(request_id,listing_id)
);
create table public.outreach_messages(
 id uuid primary key default gen_random_uuid(),
 approval_id uuid not null unique references public.outreach_approvals(id) on delete cascade,
 request_id uuid not null references public.requests(id) on delete cascade,
 listing_id uuid not null references public.listings(id) on delete cascade,
 recipient text not null,
 subject text not null,
 body text not null,
 status text not null default 'queued' check(status in('queued','sending','sent','delivery_unknown','failed')),
 external_message_id text,
 last_error text,
 sent_at timestamptz,
 created_at timestamptz not null default now()
);
create index outreach_messages_status_idx on public.outreach_messages(status,created_at);
create table public.supplier_responses(
 id uuid primary key default gen_random_uuid(),
 outreach_id uuid not null references public.outreach_messages(id) on delete cascade,
 request_id uuid not null references public.requests(id) on delete cascade,
 listing_id uuid not null references public.listings(id) on delete cascade,
 external_message_id text not null unique,
 body text not null,
 extracted_data jsonb,
 status text not null default 'received' check(status in('received','processing','processed','failed')),
 last_error text,
 created_at timestamptz not null default now()
);
create index supplier_responses_status_idx on public.supplier_responses(status,created_at);
-- All exposed tables must have row-level security, including tables accessed by privileged server code.
alter table public.requests enable row level security;
alter table public.agent_runs enable row level security;
alter table public.agent_events enable row level security;
alter table public.listings enable row level security;
alter table public.outreach_approvals enable row level security;
alter table public.outreach_messages enable row level security;
alter table public.supplier_responses enable row level security;
create policy "read own requests" on public.requests for select to authenticated using ((select auth.uid())=user_id);
create policy "read own runs" on public.agent_runs for select to authenticated using (exists(select 1 from public.requests r where r.id=request_id and r.user_id=(select auth.uid())));
create policy "read own events" on public.agent_events for select to authenticated using (exists(select 1 from public.requests r where r.id=request_id and r.user_id=(select auth.uid())));
create policy "read own listings" on public.listings for select to authenticated using (exists(select 1 from public.requests r where r.id=request_id and r.user_id=(select auth.uid())));
create policy "read own approvals" on public.outreach_approvals for select to authenticated using (exists(select 1 from public.requests r where r.id=request_id and r.user_id=(select auth.uid())));
create policy "read own messages" on public.outreach_messages for select to authenticated using (exists(select 1 from public.requests r where r.id=request_id and r.user_id=(select auth.uid())));
create policy "read own responses" on public.supplier_responses for select to authenticated using (exists(select 1 from public.requests r where r.id=request_id and r.user_id=(select auth.uid())));
-- Browser clients are read-only on exposed tables; all mutations pass authorization through the API.
