alter table public.agent_runs add column paused_from_status text
  check (paused_from_status in ('running', 'awaiting_approval', 'awaiting_responses'));

create function public.scout_pause(p_request uuid, p_user uuid)
returns public.agent_runs language plpgsql set search_path = '' as $$
declare a public.agent_runs;
begin
  select r.* into a from public.agent_runs r join public.requests q on q.id = r.request_id
    where r.request_id = p_request and q.user_id = p_user
      and r.status in ('running', 'awaiting_approval', 'awaiting_responses', 'paused')
    for update of r;
  if not found then return null; end if;
  if a.status = 'paused' then return a; end if;

  update public.agent_runs set paused_from_status = a.status, status = 'paused',
    locked_at = null, lease_token = null, last_error = null, updated_at = now()
    where id = a.id returning * into a;
  update public.requests set status = 'paused', updated_at = now() where id = p_request;
  insert into public.agent_events (run_id, request_id, agent_name, event_type, summary, details)
    values (a.id, p_request, 'Orchestrator', 'state', 'User stopped the workflow',
      jsonb_build_object('stage', a.stage, 'previous_status', a.paused_from_status));
  return a;
end $$;

revoke all on function public.scout_pause(uuid, uuid) from public, anon, authenticated;
grant execute on function public.scout_pause(uuid, uuid) to service_role;

create or replace function public.scout_resume(p_request uuid, p_user uuid)
returns public.agent_runs language plpgsql set search_path = '' as $$
declare a public.agent_runs;
begin
  update public.agent_runs set status = coalesce(paused_from_status, 'running'),
    attempts = case when paused_from_status is null then 0 else attempts end,
    next_attempt_at = case when paused_from_status is null then now() else greatest(now(), next_attempt_at) end,
    paused_from_status = null, last_error = null, locked_at = null, lease_token = null, updated_at = now()
    where request_id = p_request and status = 'paused'
      and exists (select 1 from public.requests where id = p_request and user_id = p_user) returning * into a;
  if a.id is null then return null; end if;
  update public.requests set status = a.status, updated_at = now() where id = p_request;
  insert into public.agent_events (run_id, request_id, agent_name, event_type, summary)
    values (a.id, p_request, 'Orchestrator', 'recovery', 'User resumed the workflow');
  return a;
end $$;

create or replace function public.scout_claim_message(p_daily integer, p_domain text)
returns public.outreach_messages language plpgsql set search_path = '' as $$
declare m public.outreach_messages;
begin
  perform pg_advisory_xact_lock(hashtextextended('scoutai smtp', 0));
  if (select count(*) from public.outreach_messages where claimed_at >= date_trunc('day', now(), 'UTC')) >= p_daily then
    return null;
  end if;
  update public.outreach_messages set status = 'sending', claimed_at = now(),
    external_message_id = '<scoutai-' || id || '@' || p_domain || '>'
    where id = (
      select o.id from public.outreach_messages o
      join public.outreach_approvals a on a.id = o.approval_id
      join public.agent_runs r on r.request_id = o.request_id
      where o.status = 'queued' and a.status = 'approved' and (o.sequence = 0 or a.allow_followup)
        and r.status <> 'paused'
      order by o.created_at for update of r, o skip locked limit 1
    ) returning * into m;
  return m;
end $$;

create or replace function public.scout_claim_reply()
returns public.supplier_responses language sql set search_path = '' as $$
  update public.supplier_responses set status = 'processing', lease_token = gen_random_uuid(),
    claimed_at = now()
    where id = (
      select s.id from public.supplier_responses s join public.agent_runs r on r.request_id = s.request_id
      where r.status <> 'paused' and s.next_attempt_at <= now()
        and (s.status = 'received' or (s.status = 'processing' and coalesce(s.claimed_at, s.created_at) < now() - interval '3 minutes'))
      order by coalesce(s.received_at, s.created_at), s.created_at for update of r, s skip locked limit 1
    ) returning *;
$$;
