-- Durable, service-role-only operations. Keep the original schema migration immutable.
alter table public.requests add column client_key uuid;
create unique index requests_client_key on public.requests (user_id, client_key) where client_key is not null;

alter table public.agent_runs
  add column lease_token uuid,
  add column attempts integer not null default 0,
  add column next_attempt_at timestamptz not null default now(),
  add column research_index integer not null default 0,
  add column research_successes integer not null default 0;
create index scout_runs_ready on public.agent_runs (next_attempt_at, created_at) where status = 'running';
create index scout_events_request_time on public.agent_events (request_id, created_at desc);

alter table public.listings
  add column provider_key text,
  add column workstream text,
  add column evidence jsonb not null default '{}',
  add column latest_response_at timestamptz;
create unique index scout_listings_provider on public.listings (request_id, provider_key);
alter table public.outreach_approvals add column allow_followup boolean not null default false;
alter table public.outreach_messages
  drop constraint outreach_messages_approval_id_key,
  add column sequence integer not null default 0 check (sequence between 0 and 1),
  add column parent_message_id text,
  add column claimed_at timestamptz,
  add unique (approval_id, sequence);
create index scout_messages_thread on public.outreach_messages (lower(recipient), external_message_id)
  where status in ('sent', 'sending', 'delivery_unknown');
alter table public.supplier_responses
  add column lease_token uuid,
  add column claimed_at timestamptz,
  add column attempts integer not null default 0,
  add column next_attempt_at timestamptz not null default now(),
  add column received_at timestamptz;

alter table public.agent_runs add unique (id, request_id);
alter table public.listings add unique (id, request_id);
alter table public.outreach_approvals add unique (id, listing_id, request_id);
alter table public.outreach_messages add unique (id, listing_id, request_id);
alter table public.agent_events add foreign key (run_id, request_id)
  references public.agent_runs (id, request_id) on delete cascade;
alter table public.outreach_approvals add foreign key (listing_id, request_id)
  references public.listings (id, request_id) on delete cascade;
alter table public.outreach_messages add foreign key (approval_id, listing_id, request_id)
  references public.outreach_approvals (id, listing_id, request_id) on delete cascade;
alter table public.supplier_responses add foreign key (outreach_id, listing_id, request_id)
  references public.outreach_messages (id, listing_id, request_id) on delete cascade;

create table public.scout_worker_state (
  name text primary key,
  token uuid,
  expires_at timestamptz not null default now(),
  cursor_data jsonb not null default '{}'
);
create table public.scout_tool_usage (
  provider text primary key,
  day date not null,
  day_calls integer not null,
  minute timestamptz not null,
  minute_calls integer not null,
  blocked_until timestamptz
);
alter table public.scout_worker_state enable row level security;
alter table public.scout_tool_usage enable row level security;
revoke all on public.scout_worker_state, public.scout_tool_usage from public, anon, authenticated;
grant select, insert, update, delete on public.scout_worker_state, public.scout_tool_usage to service_role;
revoke all on public.requests, public.agent_runs, public.agent_events, public.listings,
  public.outreach_approvals, public.outreach_messages, public.supplier_responses from public, anon, authenticated;
grant select on public.requests, public.agent_runs, public.agent_events, public.listings,
  public.outreach_approvals, public.outreach_messages, public.supplier_responses to authenticated;
grant select, insert, update, delete on public.requests, public.agent_runs, public.agent_events, public.listings,
  public.outreach_approvals, public.outreach_messages, public.supplier_responses to service_role;

create function public.scout_start(p_user uuid, p_prompt text, p_key uuid, p_request uuid)
returns public.requests language plpgsql set search_path = '' as $$
declare r public.requests; run_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  if p_request is not null then
    select * into r from public.requests where id = p_request and user_id = p_user for update;
    if not found then return null; end if;
  else
    if p_key is not null then
      select * into r from public.requests where user_id = p_user and client_key = p_key;
      if found then
        if r.original_prompt <> p_prompt then raise sqlstate 'PT409' using message = 'Request key already used'; end if;
        return r;
      end if;
    end if;
    if (select count(*) from public.requests where user_id = p_user and created_at > now() - interval '1 day') >= 12 then
      raise sqlstate 'PT429' using message = 'Daily request limit reached';
    end if;
    insert into public.requests (user_id, title, original_prompt, status, client_key)
      values (p_user, left(p_prompt, 80), p_prompt, 'running', p_key) returning * into r;
  end if;
  insert into public.agent_runs (request_id) values (r.id)
    on conflict (request_id) do nothing returning id into run_id;
  if run_id is not null then
    update public.requests set status = 'running', updated_at = now() where id = r.id returning * into r;
    insert into public.agent_events (request_id, run_id, agent_name, summary, event_type)
      values (r.id, run_id, 'Orchestrator', 'Goal accepted and queued', 'state');
  end if;
  return r;
end $$;

create function public.scout_claim_run(p_request uuid)
returns public.agent_runs language sql set search_path = '' as $$
  update public.agent_runs
    set locked_at = now(), lease_token = gen_random_uuid(), updated_at = now()
    where id = (
      select id from public.agent_runs
      where status = 'running' and next_attempt_at <= now()
        and (locked_at is null or locked_at < now() - interval '3 minutes')
        and (p_request is null or request_id = p_request)
      order by next_attempt_at, created_at for update skip locked limit 1
    ) returning *;
$$;

create function public.scout_finish_stage(p_id uuid, p_token uuid, p_stage text, p_status text, p_result jsonb, p_events jsonb)
returns boolean language plpgsql set search_path = '' as $$
declare a public.agent_runs; item jsonb;
begin
  select * into a from public.agent_runs where id = p_id and lease_token = p_token for update;
  if not found then return false; end if;
  if p_result ? 'requirements' then
    update public.requests set requirements = p_result->'requirements',
      title = p_result->'requirements'->>'title', category = p_result->'requirements'->>'category'
      where id = a.request_id;
  end if;
  if p_result ? 'plan' then update public.requests set plan = p_result->'plan' where id = a.request_id; end if;
  for item in select value from jsonb_array_elements(coalesce(p_result->'listings', '[]')) loop
    insert into public.listings (request_id, provider_key, workstream, name, website, email, phone, source_url, description, evidence)
      values (a.request_id, item->>'provider_key', item->>'workstream', item->>'name', item->>'website',
        item->>'email', item->>'phone', item->>'source_url', item->>'description', item->'evidence')
      on conflict do nothing;
  end loop;
  for item in select value from jsonb_array_elements(coalesce(p_result->'verification', '[]')) loop
    update public.listings set status = item->>'status', evidence = item->'evidence',
      email = item->>'email', match_score = (item->>'match_score')::integer
      where id = (item->>'id')::uuid and request_id = a.request_id and status in ('discovered', 'evidence_checked');
  end loop;
  for item in select value from jsonb_array_elements(coalesce(p_result->'drafts', '[]')) loop
    insert into public.outreach_approvals (request_id, listing_id, recipient, subject, body)
      values (a.request_id, (item->>'listing_id')::uuid, item->>'recipient', item->>'subject', item->>'body')
      on conflict (request_id, listing_id) do nothing;
  end loop;
  if p_status = 'awaiting_approval' and not exists (
    select 1 from public.outreach_approvals where request_id = a.request_id and status = 'pending'
  ) then
    p_status := 'running';
    p_stage := case when exists (select 1 from public.outreach_messages where request_id = a.request_id)
      then 'outreach' else 'ranking' end;
  end if;
  for item in select value from jsonb_array_elements(p_events) loop
    insert into public.agent_events (run_id, request_id, agent_name, summary, tool_name, status, event_type, details)
    values (a.id, a.request_id, item->>'agent', item->>'summary', item->>'tool',
      coalesce(item->>'status', 'succeeded'), coalesce(item->>'type', 'observation'), coalesce(item->'details', '{}'));
  end loop;
  update public.agent_runs set stage = p_stage, status = p_status, last_error = null,
    research_index = coalesce((p_result->>'research_index')::integer, research_index),
    research_successes = coalesce((p_result->>'research_successes')::integer, research_successes),
    attempts = 0, next_attempt_at = now(), updated_at = now(), locked_at = null, lease_token = null where id = a.id;
  update public.requests set status = p_status, updated_at = now() where id = a.request_id;
  return true;
end $$;

create function public.scout_fail_run(p_id uuid, p_token uuid, p_message text, p_delay integer, p_tool text, p_deferred boolean)
returns text language plpgsql set search_path = '' as $$
declare a public.agent_runs; new_status text;
begin
  select * into a from public.agent_runs where id = p_id and lease_token = p_token for update;
  if not found then return 'lease_expired'; end if;
  new_status := case when p_deferred or (p_delay > 0 and a.attempts < 2) then 'running' else 'paused' end;
  update public.agent_runs set status = new_status, last_error = p_message, lease_token = null,
    locked_at = null, attempts = attempts + (not p_deferred)::integer,
    next_attempt_at = now() + make_interval(secs => greatest(p_delay, 0)), updated_at = now() where id = a.id;
  update public.requests set status = new_status, updated_at = now() where id = a.request_id;
  insert into public.agent_events (run_id, request_id, agent_name, tool_name, event_type, summary, status, details)
  values (a.id, a.request_id, 'Orchestrator', p_tool, case when p_deferred then 'quota' else 'recovery' end, p_message,
    case when p_deferred then 'deferred' else 'failed' end,
    jsonb_build_object('stage', a.stage, 'retry_scheduled', new_status = 'running', 'delay_seconds', p_delay));
  return new_status;
end $$;

create function public.scout_resume(p_request uuid, p_user uuid)
returns public.agent_runs language plpgsql set search_path = '' as $$
declare a public.agent_runs;
begin
  update public.agent_runs set status = 'running', attempts = 0, next_attempt_at = now(),
    last_error = null, locked_at = null, lease_token = null, updated_at = now()
    where request_id = p_request and status = 'paused'
      and exists (select 1 from public.requests where id = p_request and user_id = p_user) returning * into a;
  if a.id is null then return null; end if;
  update public.requests set status = 'running', updated_at = now() where id = p_request;
  insert into public.agent_events (run_id, request_id, agent_name, event_type, summary)
    values (a.id, p_request, 'Orchestrator', 'recovery', 'User resumed the workflow');
  return a;
end $$;

create function public.scout_decide(p_id uuid, p_user uuid, p_status text, p_followup boolean)
returns public.outreach_approvals language plpgsql set search_path = '' as $$
declare draft public.outreach_approvals; a public.agent_runs; next_stage text;
begin
  select d.* into draft from public.outreach_approvals d join public.requests r on r.id = d.request_id
    where d.id = p_id and r.user_id = p_user;
  if not found then return null; end if;
  select * into a from public.agent_runs where request_id = draft.request_id for update;
  select * into draft from public.outreach_approvals where id = p_id for update;
  if draft.status = p_status and draft.allow_followup = (p_status = 'approved' and p_followup) then return draft; end if;
  if draft.status <> 'pending' or a.status is distinct from 'awaiting_approval' then
    raise sqlstate 'PT409' using message = 'Approval is no longer pending';
  end if;
  update public.outreach_approvals set status = p_status, decided_at = now(),
    allow_followup = (p_status = 'approved' and p_followup)
    where id = p_id returning * into draft;
  if p_status = 'approved' then
    insert into public.outreach_messages (approval_id, request_id, listing_id, recipient, subject, body)
      values (draft.id, draft.request_id, draft.listing_id, draft.recipient, draft.subject, draft.body);
    update public.listings set status = 'awaiting_outreach' where id = draft.listing_id;
  end if;
  insert into public.agent_events (run_id, request_id, agent_name, event_type, summary, details)
    values (a.id, a.request_id, 'Outreach Agent', 'approval', 'Outreach decision recorded',
      jsonb_build_object('approval_id', draft.id, 'decision', p_status, 'followup_allowed', draft.allow_followup));
  if not exists (select 1 from public.outreach_approvals where request_id = draft.request_id and status = 'pending') then
    next_stage := case when exists (select 1 from public.outreach_messages where request_id = a.request_id)
      then 'outreach' else 'ranking' end;
    update public.agent_runs set stage = next_stage, status = 'running', next_attempt_at = now(), last_error = null where id = a.id;
    update public.requests set status = 'running', updated_at = now() where id = a.request_id;
  end if;
  return draft;
end $$;

create function public.scout_claim_message(p_daily integer, p_domain text)
returns public.outreach_messages language plpgsql set search_path = '' as $$
declare m public.outreach_messages;
begin
  perform pg_advisory_xact_lock(hashtextextended('scoutai smtp', 0));
  if (select count(*) from public.outreach_messages where claimed_at >= date_trunc('day', now(), 'UTC')) >= p_daily then
    return null;
  end if;
  update public.outreach_messages set status = 'sending', claimed_at = now(),
    external_message_id = '<scoutai-' || id || '@' || p_domain || '>'
    where id = (select o.id from public.outreach_messages o join public.outreach_approvals a on a.id = o.approval_id
      where o.status = 'queued' and a.status = 'approved' and (o.sequence = 0 or a.allow_followup)
      order by o.created_at for update of o skip locked limit 1) returning * into m;
  return m;
end $$;

create function public.scout_finish_message(p_id uuid, p_state text, p_error text)
returns boolean language plpgsql set search_path = '' as $$
declare m public.outreach_messages;
begin
  if p_state not in ('sent', 'delivery_unknown', 'failed') then raise exception 'Invalid outcome'; end if;
  update public.outreach_messages set status = p_state, sent_at = case when p_state = 'sent' then now() end,
    last_error = p_error where id = p_id and status = 'sending' returning * into m;
  if not found then return false; end if;
  update public.listings set status = case when p_state = 'sent' then 'contacted' else p_state end
    where id = m.listing_id and status in ('awaiting_outreach', 'contacted');
  insert into public.agent_events (run_id, request_id, agent_name, tool_name, status, event_type, summary, details)
    select id, request_id, 'Outreach Agent', 'smtp', case when p_state = 'sent' then 'succeeded' else 'failed' end,
      'observation', case when p_state = 'sent' then 'SMTP relay accepted the email' else coalesce(p_error, p_state) end,
      jsonb_build_object('message_id', p_id, 'sequence', m.sequence, 'outcome', p_state)
    from public.agent_runs where request_id = m.request_id;
  return true;
end $$;

create function public.scout_recover_sends() returns integer language plpgsql set search_path = '' as $$
declare message_id uuid; recovered integer := 0;
begin
  for message_id in select id from public.outreach_messages where status = 'sending'
    and coalesce(claimed_at, created_at) < now() - interval '3 minutes' for update skip locked loop
    if public.scout_finish_message(message_id, 'delivery_unknown', 'Worker stopped before recording the SMTP outcome') then
      recovered := recovered + 1;
    end if;
  end loop;
  return recovered;
end $$;

create function public.scout_claim_reply()
returns public.supplier_responses language sql set search_path = '' as $$
  update public.supplier_responses set status = 'processing', lease_token = gen_random_uuid(),
    claimed_at = now()
    where id = (
      select id from public.supplier_responses where next_attempt_at <= now()
        and (status = 'received' or (status = 'processing' and coalesce(claimed_at, created_at) < now() - interval '3 minutes'))
      order by coalesce(received_at, created_at), created_at for update skip locked limit 1
    ) returning *;
$$;

create function public.scout_receive(p_sender text, p_parent text, p_refs text[], p_external text, p_body text, p_received timestamptz)
returns boolean language plpgsql set search_path = '' as $$
declare m public.outreach_messages; reply_id uuid;
begin
  if (select count(distinct approval_id) from public.outreach_messages
      where lower(recipient) = p_sender and external_message_id = any(p_refs)
        and status in ('sent', 'sending', 'delivery_unknown')) > 1 then return false; end if;
  select * into m from public.outreach_messages
    where lower(recipient) = p_sender and external_message_id = any(p_refs)
      and status in ('sent', 'sending', 'delivery_unknown')
    order by (external_message_id = p_parent) desc nulls last, sequence desc limit 1 for update;
  if not found then return false; end if;
  insert into public.supplier_responses (outreach_id, request_id, listing_id, external_message_id, body, received_at)
    values (m.id, m.request_id, m.listing_id, p_external, p_body, least(p_received, now()))
    on conflict (external_message_id) do nothing returning id into reply_id;
  if reply_id is null then return false; end if;
  if m.status <> 'sent' then
    update public.outreach_messages set status = 'sent', sent_at = coalesce(m.claimed_at, now()), last_error = null where id = m.id;
  end if;
  insert into public.agent_events (run_id, request_id, agent_name, tool_name, summary, details)
    select id, request_id, 'Response Agent', 'imapflow', 'Imported a supplier reply matched by sender and thread',
      jsonb_build_object('response_id', reply_id, 'message_id', m.id)
    from public.agent_runs where request_id = m.request_id;
  return true;
end $$;

create function public.scout_finish_reply(p_id uuid, p_token uuid, p_quote jsonb, p_rank jsonb, p_followup text, p_error text, p_delay integer, p_deferred boolean)
returns boolean language plpgsql set search_path = '' as $$
declare r public.supplier_responses; m public.outreach_messages; a public.agent_runs; reply_time timestamptz;
  updated_listing uuid; queued uuid; retrying boolean;
begin
  select * into r from public.supplier_responses where id = p_id and lease_token = p_token for update;
  if not found then return false; end if;
  select * into a from public.agent_runs where request_id = r.request_id for update;
  if p_error is not null then
    retrying := p_deferred or (p_delay > 0 and r.attempts < 2);
    update public.supplier_responses set status = case when retrying then 'received' else 'failed' end,
      attempts = attempts + (not p_deferred)::integer, lease_token = null, claimed_at = null,
      next_attempt_at = now() + make_interval(secs => greatest(p_delay, 0)), last_error = p_error where id = r.id;
    insert into public.agent_events (run_id, request_id, agent_name, tool_name, event_type, status, summary, details)
      values (a.id, r.request_id, 'Response Agent', 'gemini.generateContent', 'recovery',
        case when p_deferred then 'deferred' else 'failed' end, p_error, jsonb_build_object('retry_scheduled', retrying));
    return true;
  end if;
  reply_time := coalesce(r.received_at, r.created_at);
  update public.listings set quote = p_quote || p_rank, status = p_rank->>'status',
    match_score = (p_rank->>'score')::integer, latest_response_at = reply_time
    where id = r.listing_id and (latest_response_at is null or latest_response_at <= reply_time) returning id into updated_listing;
  if updated_listing is not null and p_followup in ('availability', 'price', 'delivery', 'requirements')
    and a.stage in ('outreach', 'responses') and reply_time > now() - interval '2 days' then
    select * into m from public.outreach_messages where id = r.outreach_id and sequence = 0 and status = 'sent';
    if found then
      insert into public.outreach_messages (approval_id, request_id, listing_id, recipient, subject, body, sequence, parent_message_id)
        select m.approval_id, m.request_id, m.listing_id, m.recipient, left('Re: ' || m.subject, 240),
          'Hello,' || chr(10) || chr(10) || 'Thank you for your reply. ' ||
          case p_followup
            when 'availability' then 'Could you confirm availability for the original inquiry?'
            when 'price' then 'Could you confirm the amount, currency and whether the price is per unit or the total?'
            when 'delivery' then 'Could you confirm the delivery or fulfillment timeframe?'
            when 'requirements' then 'Could you confirm whether you can meet the original requirements?'
          end || chr(10) || chr(10) || 'Thank you,' || chr(10) || 'ScoutAI Sourcing Assistant',
          1, m.external_message_id
        from public.outreach_approvals where id = m.approval_id and status = 'approved' and allow_followup
        on conflict (approval_id, sequence) do nothing returning id into queued;
    end if;
  end if;
  update public.supplier_responses set status = 'processed', extracted_data = p_quote, claimed_at = null,
    lease_token = null, last_error = null where id = r.id;
  insert into public.agent_events (run_id, request_id, agent_name, tool_name, summary, details)
    values (a.id, r.request_id, 'Response Agent', 'gemini.generateContent', 'Evaluated quotation evidence',
      jsonb_build_object('response_id', r.id, 'outcome', p_rank->>'status', 'score', p_rank->'score',
        'listing_updated', updated_listing is not null, 'followup_queued', queued is not null));
  return true;
end $$;

create function public.scout_close_windows()
returns integer language plpgsql set search_path = '' as $$
declare a public.agent_runs; advanced integer := 0;
begin
  for a in select * from public.agent_runs r where status = 'awaiting_responses'
    and not exists (
      select 1 from public.outreach_messages m where m.request_id = r.request_id and
        (m.status in ('queued', 'sending') or
         (m.status in ('sent', 'delivery_unknown') and coalesce(m.sent_at, m.claimed_at, m.created_at) > now() - interval '2 days'
          and not exists (select 1 from public.supplier_responses s where s.outreach_id = m.id and s.status = 'processed')))
    ) and not exists (
      select 1 from public.supplier_responses s where s.request_id = r.request_id and s.status in ('received', 'processing')
    )
    order by r.updated_at for update skip locked limit 20 loop
    update public.agent_runs set stage = 'ranking', status = 'running', next_attempt_at = now() where id = a.id;
    update public.requests set status = 'running', updated_at = now() where id = a.request_id;
    insert into public.agent_events (run_id, request_id, agent_name, event_type, summary)
      values (a.id, a.request_id, 'Response Agent', 'state', 'Reply window closed or supplier responses processed');
    advanced := advanced + 1;
  end loop;
  return advanced;
end $$;

create function public.scout_use_tool(p_provider text, p_minute integer, p_day integer)
returns integer language plpgsql set search_path = '' as $$
declare u public.scout_tool_usage; current_day date := (now() at time zone 'UTC')::date;
  current_minute timestamptz := date_trunc('minute', now());
begin
  insert into public.scout_tool_usage (provider, day, day_calls, minute, minute_calls)
    values (p_provider, current_day, 0, current_minute, 0) on conflict do nothing;
  select * into u from public.scout_tool_usage where provider = p_provider for update;
  if u.blocked_until > now() then return ceil(extract(epoch from u.blocked_until - now())); end if;
  if u.day = current_day and u.day_calls >= p_day then
    return greatest(1, ceil(extract(epoch from ((current_day + 1)::timestamp at time zone 'UTC') - now())));
  end if;
  if u.minute = current_minute and u.minute_calls >= p_minute then return 60; end if;
  update public.scout_tool_usage set day = current_day, minute = current_minute,
    day_calls = case when u.day = current_day then u.day_calls + 1 else 1 end,
    minute_calls = case when u.minute = current_minute then u.minute_calls + 1 else 1 end
    where provider = p_provider;
  return 0;
end $$;

create function public.scout_acquire_worker()
returns uuid language sql set search_path = '' as $$
  insert into public.scout_worker_state (name, token, expires_at) values ('tick', gen_random_uuid(), now() + interval '2 minutes')
  on conflict (name) do update set token = excluded.token, expires_at = excluded.expires_at
  where scout_worker_state.expires_at <= now() returning token;
$$;

do $$
declare proc regprocedure;
begin
  for proc in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'scout\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', proc);
    execute format('grant execute on function %s to service_role', proc);
  end loop;
end $$;
