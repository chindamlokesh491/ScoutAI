-- Run after migrations and after adding scoutai_worker_origin and scoutai_worker_secret in Vault.
-- This script stores no credentials in the cron definition.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.schedule('scoutai-worker', '* * * * *', $job$
  with settings as (
    select
      max(decrypted_secret) filter (where name = 'scoutai_worker_origin') as origin,
      max(decrypted_secret) filter (where name = 'scoutai_worker_secret') as secret
    from vault.decrypted_secrets
    where name in ('scoutai_worker_origin', 'scoutai_worker_secret')
  )
  select net.http_post(
    url := rtrim(settings.origin, '/') || '/api/internal/tick',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', settings.secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 100000
  )
  from settings
  where rtrim(settings.origin, '/') ~ '^https://[a-zA-Z0-9-]+[.]vercel[.]app$'
    and length(settings.secret) >= 32
    and not exists (
      select 1 from public.scout_worker_state where name = 'tick' and expires_at > now()
    )
    and (
      exists (select 1 from public.agent_runs where status = 'running' and next_attempt_at <= now())
      or exists (select 1 from public.outreach_messages where status in ('queued', 'sending'))
      or exists (select 1 from public.supplier_responses where status in ('received', 'processing') and next_attempt_at <= now())
      or (
        extract(minute from now())::integer % 5 = 0 and (
          exists (select 1 from public.agent_runs where status = 'awaiting_responses')
          or exists (select 1 from public.outreach_messages
            where status in ('sent', 'delivery_unknown') and coalesce(sent_at, claimed_at) > now() - interval '14 days')
        )
      )
    );
$job$);
