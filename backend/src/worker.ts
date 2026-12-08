import { admin, db, row } from './db.js';
import { extractReply } from './ai.js';
import { processOutbox, syncInbox } from './email.js';
import { quoteScore } from './ranking.js';
import { ToolError } from './retry.js';
import { advanceRun, constraintsFor } from './workflow.js';

type Reply = {
  id: string; listing_id: string; request_id: string; lease_token: string; body: string;
};

async function processReply() {
  const reply: Reply | null = await row<Reply>(admin.rpc('scout_claim_reply'));
  if (!reply?.id) return { status: 'idle' };
  let outcome;
  try {
    const [request, listing] = await Promise.all([
      db(admin.from('requests').select('requirements,plan,original_prompt').eq('id', reply.request_id).single()),
      db(admin.from('listings').select('workstream,evidence').eq('id', reply.listing_id).single()),
    ]);
    if (!request || !listing) throw new Error('Reply context unavailable');
    const target = constraintsFor(request, listing.workstream);
    const quote = await extractReply(reply.body, request.original_prompt, target);
    const { followup, ...rank } = quoteScore(quote, target, listing.evidence?.page_retrieved ? 50 : 0);
    outcome = { p_quote: quote, p_rank: rank, p_followup: followup, p_error: null, p_delay: 0, p_deferred: false };
  } catch (error) {
    const tool = error instanceof ToolError ? error : undefined;
    outcome = { p_quote: null, p_rank: null, p_followup: null,
      p_error: tool?.message ?? 'Could not load quotation context', p_delay: tool?.delay ?? 60, p_deferred: tool?.deferred ?? false };
  }
  await db(admin.rpc('scout_finish_reply', { p_id: reply.id, p_token: reply.lease_token, ...outcome }));
  return { status: outcome.p_error ? 'extraction_deferred_or_failed' : 'processed' };
}

export async function tick() {
  const token: string | null = await db(admin.rpc('scout_acquire_worker'));
  if (!token) return { status: 'busy' };
  try {
    const completed = await Promise.allSettled([
      advanceRun(),
      (async () => {
        const recovered = await db(admin.rpc('scout_recover_sends'));
        return { recovered, ...await processOutbox() };
      })(),
      syncInbox(),
    ]);
    const [run, outbox, inbox] = completed.map(result =>
      result.status === 'fulfilled' ? result.value : { status: 'operation_failed' });
    const replies = await processReply();
    const closed = await db(admin.rpc('scout_close_windows'));
    await db(admin.from('scout_worker_state').update({
      cursor_data: { last_tick_at: new Date().toISOString(), run: Boolean(run), outbox, inbox, replies },
    }).eq('name', 'tick').eq('token', token));
    return { status: 'processed', run, outbox, inbox, replies, closed };
  } finally {
    await db(admin.from('scout_worker_state').update({ expires_at: new Date().toISOString() })
      .eq('name', 'tick').eq('token', token));
  }
}
