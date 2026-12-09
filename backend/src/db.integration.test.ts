import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const owner = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const key = '10000000-0000-4000-8000-000000000003';
const noMatch = '10000000-0000-4000-8000-000000000004';
const migrations = new URL('../../supabase/migrations/', import.meta.url);
let database: PGlite;

async function query<T extends Record<string, unknown>>(sql: string, params?: unknown[]) {
  return (await database.query<T>(sql, params)).rows;
}

beforeAll(async () => {
  database = await PGlite.create({ extensions: { pgcrypto } });
  await database.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    grant usage on schema auth to authenticated;
  `);
  for (const file of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    const sql = await readFile(new URL(file, migrations), 'utf8');
    await database.exec(sql);
  }
  await query('insert into auth.users values ($1), ($2)', [owner, other]);
});
afterAll(async () => { await database?.close(); });

describe('ScoutAI PostgreSQL migrations', () => {
  it('isolates tables with RLS and reserves RPCs and writes for the service', async () => {
    const [request] = await query('select id from scout_start($1, $2, $3, null)', [owner, 'Source suitable providers for a workspace', key]);
    const [retry] = await query('select id from scout_start($1, $2, $3, null)', [owner, 'Source suitable providers for a workspace', key]);
    expect(retry.id).toBe(request.id);
    await expect(query('select * from scout_start($1,$2,$3,null)', [owner, 'Different existing idempotency key', key])).rejects.toMatchObject({ code: 'PT409' });
    await database.exec('set role authenticated');
    try {
      await query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
      expect(await query('select id from requests where id=$1', [request.id])).toHaveLength(1);
      await query("select set_config('request.jwt.claim.sub',$1,false)", [other]);
      expect(await query('select id from requests where id=$1', [request.id])).toHaveLength(0);
      expect(await query('select id from agent_runs where request_id=$1', [request.id])).toHaveLength(0);
      expect(await query('select id from agent_events where request_id=$1', [request.id])).toHaveLength(0);
      await expect(query('select scout_claim_run(null)')).rejects.toMatchObject({ code: '42501' });
      await expect(query('select scout_pause($1,$2)', [request.id, owner])).rejects.toMatchObject({ code: '42501' });
      await expect(query("update requests set status='completed'")).rejects.toMatchObject({ code: '42501' });
    } finally { await database.exec('reset role'); }
  });

  it('fences stale workflow owners, atomically approves and outboxes, and bounds a reply thread', async () => {
    const [request] = await query('select id from scout_start($1,$2,null,null)', [owner, 'Find public provider evidence']);
    const [claim] = await query('select * from scout_claim_run($1)', [request.id]);
    expect((await query('select * from scout_claim_run($1)', [request.id]))[0].id).toBeNull();
    await query("update agent_runs set locked_at = now() - interval '4 minutes' where id=$1", [claim.id]);
    const [recovery] = await query('select * from scout_claim_run($1)', [request.id]);
    const finish = "select scout_finish_stage($1,$2,'approval','awaiting_approval',$3,'[]') as saved";
    expect((await query(finish,[claim.id, claim.lease_token, '{}']))[0].saved).toBe(false);
    const [listing] = await query(
      "insert into listings (request_id,name,source_url) values ($1,'Test record','https://provider.invalid') returning id", [request.id]);
    const drafts = { drafts: [{ listing_id: listing.id, recipient: 'inbox@provider.invalid', subject: 'Inquiry', body: 'Please share pricing' }] };
    expect((await query(finish,[claim.id, recovery.lease_token, JSON.stringify(drafts)]))[0].saved).toBe(true);
    const [draft] = await query('select id from outreach_approvals where request_id=$1', [request.id]);
    expect((await query("select id from scout_claim_message(20,'example.invalid')"))[0].id).toBeNull();
    expect((await query("select id from scout_decide($1,$2,'approved',true)", [draft.id, other]))[0].id).toBeNull();
    const decision = "select status from scout_decide($1,$2,'approved',true)";
    expect((await query(decision, [draft.id, owner]))[0].status).toBe('approved');
    expect((await query(decision, [draft.id, owner]))[0].status).toBe('approved');
    expect(await query('select id from outreach_messages where approval_id=$1', [draft.id])).toHaveLength(1);
    await expect(query("select scout_decide($1,$2,'rejected',false)", [draft.id, owner])).rejects.toMatchObject({ code: 'PT409' });
    const [send] = await query("select id,external_message_id from scout_claim_message(20,'example.invalid')");
    expect(send.external_message_id).toContain(String(send.id));
    expect((await query("select id from scout_claim_message(20,'example.invalid')"))[0].id).toBeNull();
    await query("update outreach_messages set claimed_at=now()-interval '4 minutes' where id=$1", [send.id]);
    expect((await query('select scout_recover_sends() as recovered'))[0].recovered).toBe(1);
    expect((await query("select id from scout_claim_message(20,'example.invalid')"))[0].id).toBeNull();
    const receive = "select scout_receive($1,$2,$3,$4,'Please clarify the timeframe',now()) as matched";
    const messageId = String(send.external_message_id);
    const supplier = 'inbox@provider.invalid';
    expect((await query(receive, ['wrong@provider.invalid', messageId, [messageId], noMatch]))[0].matched).toBe(false);
    expect((await query(receive, [supplier, messageId, [messageId + '.near-miss'], noMatch]))[0].matched).toBe(false);
    const incoming = '<supplier-initial@example.invalid>';
    expect((await query(receive, [supplier, messageId, [messageId], incoming]))[0].matched).toBe(true);
    expect((await query(receive, [supplier, messageId, [messageId], incoming]))[0].matched).toBe(false);
    const [reply] = await query('select id,lease_token from scout_claim_reply()');
    const finishReply = "select scout_finish_reply($1,$2,'{}','{\"status\":\"needs_review\",\"score\":20}','delivery',null,0,false) as saved";
    expect((await query(finishReply, [reply.id, reply.lease_token]))[0].saved).toBe(true);
    expect((await query(finishReply, [reply.id, reply.lease_token]))[0].saved).toBe(false);
    const [followup] = await query("select * from scout_claim_message(20,'example.invalid')");
    expect(followup).toMatchObject({ sequence: 1, parent_message_id: messageId, recipient: supplier });
    await query("select scout_finish_message($1,'sent',null)", [followup.id]);
    const followId = String(followup.external_message_id);
    expect((await query(receive, [supplier, followId, [messageId, followId], '<reply-two@example.invalid>']))[0].matched).toBe(true);
    const [secondReply] = await query('select id,lease_token from scout_claim_reply()');
    await query(finishReply, [secondReply.id, secondReply.lease_token]);
    expect(await query('select id from outreach_messages where approval_id=$1', [draft.id])).toHaveLength(2);
    await query("update agent_runs set stage='responses',status='awaiting_responses' where request_id=$1", [request.id]);
    expect((await query('select scout_close_windows() as closed'))[0].closed).toBe(1);
    expect((await query('select stage from agent_runs where request_id=$1', [request.id]))[0].stage).toBe('ranking');
  });

  it('pauses an owned run, fences its old lease, and holds outreach until resumed', async () => {
    const [request] = await query('select id from scout_start($1,$2,null,null)', [owner, 'Source hardware for the test workspace']);
    const [listing] = await query(
      "insert into listings (request_id,name,source_url) values ($1,'Saved lead','https://supplier.invalid') returning id", [request.id]);
    await query("update agent_runs set stage='research', research_index=2 where request_id=$1", [request.id]);
    const claimRun = 'select * from scout_claim_run($1)';
    const pause = 'select id,stage,status,research_index from scout_pause($1,$2)';
    const resume = 'select status from scout_resume($1,$2)';
    const finish = "select scout_finish_stage($1,$2,$3,$4,$5,'[]') as saved";
    const [running] = await query(claimRun, [request.id]);
    expect((await query(pause, [request.id, other]))[0].id).toBeNull();
    expect((await query(pause, [request.id, owner]))[0]).toMatchObject({
      id: running.id, stage: 'research', status: 'paused', research_index: 2,
    });
    expect((await query(pause, [request.id, owner]))[0].status).toBe('paused');
    expect(await query("select id from agent_events where request_id=$1 and summary='User stopped the workflow'", [request.id])).toHaveLength(1);
    expect((await query(claimRun, [request.id]))[0].id).toBeNull();
    expect((await query(finish, [running.id, running.lease_token, 'verification', 'running', '{}']))[0].saved).toBe(false);
    expect((await query('select status from requests where id=$1', [request.id]))[0].status).toBe('paused');
    expect((await query(resume, [request.id, owner]))[0].status).toBe('running');

    const [resumed] = await query(claimRun, [request.id]);
    expect(resumed).toMatchObject({ stage: 'research', research_index: 2 });
    expect(resumed.lease_token).not.toBe(running.lease_token);
    const supplier = 'sales@supplier.invalid';
    const drafts = { drafts: [{ listing_id: listing.id, recipient: supplier, subject: 'Inquiry', body: 'Please share pricing' }] };
    expect((await query(finish, [resumed.id, resumed.lease_token, 'approval', 'awaiting_approval', JSON.stringify(drafts)]))[0].saved).toBe(true);
    const [draft] = await query('select id from outreach_approvals where request_id=$1', [request.id]);
    await query(pause, [request.id, owner]);
    const approve = "select status from scout_decide($1,$2,'approved',false)";
    await expect(query(approve, [draft.id, owner])).rejects.toMatchObject({ code: 'PT409' });
    expect((await query(resume, [request.id, owner]))[0].status).toBe('awaiting_approval');
    expect((await query(approve, [draft.id, owner]))[0].status).toBe('approved');

    const [outreach] = await query(claimRun, [request.id]);
    expect((await query(finish, [outreach.id, outreach.lease_token, 'responses', 'awaiting_responses', '{}']))[0].saved).toBe(true);
    await query(pause, [request.id, owner]);
    const claimMessage = "select id,external_message_id from scout_claim_message(20,'example.invalid')";
    expect((await query(claimMessage))[0].id).toBeNull();
    expect((await query("select status from outreach_messages where request_id=$1", [request.id]))[0].status).toBe('queued');
    expect((await query(resume, [request.id, owner]))[0].status).toBe('awaiting_responses');
    const [message] = await query(claimMessage);
    expect(message.id).toBeTruthy();
    await query("select scout_finish_message($1,'sent',null)", [message.id]);

    await query(pause, [request.id, owner]);
    const thread = String(message.external_message_id);
    const received = "select scout_receive($1,$2,$3,'<paused-reply@example.invalid>','In stock',now()) as saved";
    expect((await query(received, [supplier, thread, [thread]]))[0].saved).toBe(true);
    expect((await query('select id from scout_claim_reply()'))[0].id).toBeNull();
    await query(resume, [request.id, owner]);
    expect((await query('select request_id from scout_claim_reply()'))[0].request_id).toBe(request.id);
  });

  it('enforces budget and worker leases inside PostgreSQL', async () => {
    expect((await query("select scout_use_tool('test-provider',2,2) as wait"))[0].wait).toBe(0);
    expect((await query("select scout_use_tool('test-provider',2,2) as wait"))[0].wait).toBe(0);
    expect((await query("select scout_use_tool('test-provider',2,2) as wait"))[0].wait).toBeGreaterThan(0);
    expect((await query('select scout_acquire_worker() as token'))[0].token).toBeTruthy();
    expect((await query('select scout_acquire_worker() as token'))[0].token).toBeNull();
  });
});
