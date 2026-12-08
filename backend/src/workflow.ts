import { StateGraph, Annotation, START, END } from '@langchain/langgraph';
import { admin, db, row } from './db.js';
import { analyze, planRequest, searchTasks, type Constraints } from './ai.js';
import { research, verifyCandidates, type Candidate } from './research.js';
import { config } from './config.js';
import { ToolError } from './retry.js';

const stages = ['analysis', 'planning', 'research', 'verification', 'approval', 'outreach', 'responses', 'ranking'] as const;
type Stage = typeof stages[number];
export type Run = {
  id: string; request_id: string; stage: Stage; status: string; lease_token: string;
  attempts: number; research_index: number; research_successes: number;
};
type SourcingRequest = {
  id: string; title: string; original_prompt: string; requirements: unknown; plan: unknown;
};
type Observation = {
  agent: string; summary: string; tool?: string; type?: string; status?: string; details?: object;
};
type Outcome = {
  stage: Stage | 'completed'; status: string; result?: object; events: Observation[];
};

const State = Annotation.Root({
  run: Annotation<Run>,
  request: Annotation<SourcingRequest>,
  outcome: Annotation<Outcome>,
});

const outcomes = (stage: Outcome['stage'], status: string, events: Observation[], result?: object) => ({
  outcome: { stage, status, events, result },
});
const running = (stage: Stage, observation: Observation, result?: object) =>
  outcomes(stage, 'running', [observation], result);

async function listingsFor(requestId: string): Promise<Candidate[]> {
  return (await db(admin.from('listings')
    .select('id,name,workstream,website,email,phone,source_url,evidence,match_score,status')
    .eq('request_id', requestId).order('created_at').order('id'))) ?? [];
}

const workflow = new StateGraph(State)
  .addNode('analysis', async ({ request }) => {
    const requirements = await analyze(request.original_prompt);
    return running('planning', {
      agent: 'Requirement Agent', tool: 'gemini.generateContent', summary: 'Extracted requirements from the sourcing goal',
      details: { category: requirements.category, mandatory: requirements.mandatory, location: requirements.location },
    }, { requirements });
  })
  .addNode('planning', async ({ request }) => {
    const requirements = request.requirements as Awaited<ReturnType<typeof analyze>>;
    const plan = await planRequest(requirements, request.original_prompt, config.MAX_SEARCH_CALLS_PER_REQUEST);
    return running('research', {
      agent: 'Planning Agent', tool: 'gemini.generateContent', summary: 'Planned searches by provider category',
      details: { categories: plan.map(({ category, objective, queries }) => ({ category, objective, queries })) },
    }, { plan });
  })
  .addNode('research', async ({ run, request }) => {
    const tasks = searchTasks(request.plan, request.requirements).slice(0, config.MAX_SEARCH_CALLS_PER_REQUEST);
    const task = tasks[run.research_index];
    if (!task) {
      if (!tasks.length) return running('planning', {
        agent: 'Planning Agent', type: 'recovery', summary: 'Regenerating an unavailable search plan',
      });
      return running('verification', { agent: 'Research Agent', summary: 'Search plan processed' });
    }
    const nextIndex = run.research_index + 1;
    let found: Awaited<ReturnType<typeof research>>;
    try {
      found = await research(task);
    } catch (error) {
      if (!(error instanceof ToolError) || error.deferred || run.attempts < 2 ||
          (nextIndex === tasks.length && run.research_successes === 0)) throw error;
      return running(nextIndex < tasks.length ? 'research' : 'verification', {
        agent: 'Research Agent', tool: 'tavily.search', status: 'failed', summary: error.message,
        details: { query: task.query, category: task.workstream.category, prior_results_preserved: true },
      }, { research_index: nextIndex });
    }
    return running(nextIndex < tasks.length ? 'research' : 'verification', {
      agent: 'Research Agent', tool: 'tavily.search', summary: 'Searched for ' + task.workstream.category,
      details: { query: task.query, returned: found.resultCount, sources: found.listings.map(lead => lead.source_url) },
    }, { listings: found.listings, research_index: nextIndex, research_successes: run.research_successes + 1 });
  })
  .addNode('verification', async ({ run, request }) => {
    const listings = await listingsFor(request.id);
    const result = await verifyCandidates(listings, run.attempts < 2);
    const tool = result.urls.length ? 'tavily.extract' : undefined;
    return running('approval', {
      agent: 'Verification Agent', tool, status: result.failure ? 'failed' : 'succeeded',
      summary: result.failure || 'Checked source pages for published supplier contacts',
      details: { source_urls: result.urls, pages_retrieved: result.checked,
        contacts_found: result.verification.filter(item => item.email).length, availability: 'unconfirmed' },
    }, { verification: result.verification });
  })
  .addNode('approval', async ({ request }) => {
    const listings = await listingsFor(request.id);
    const drafted = new Set<string>();
    const tasks = searchTasks(request.plan, request.requirements);
    const drafts = [];
    for (const listing of listings) {
      const recipient = listing.email?.trim().toLowerCase();
      if (!recipient || !listing.evidence?.contact_source || drafted.has(recipient)) continue;
      drafted.add(recipient);
      const workstream = tasks.find(task => task.workstream.category === listing.workstream)?.workstream;
      const objective = workstream ? [
        workstream.objective,
        ...workstream.mandatory,
        ...(workstream.quantity != null ? ['Quantity needed: ' + workstream.quantity] : []),
        ...(workstream.delivery_days != null ? ['Fulfillment window: ' + workstream.delivery_days + ' days'] : []),
      ].join('\n') : request.original_prompt;
      drafts.push({
        listing_id: listing.id, recipient,
        subject: ('Sourcing inquiry: ' + (listing.workstream || request.title)).replace(/[\r\n]/g, ' ').slice(0, 220),
        body: 'Hello,\n\nI am ScoutAI, an automated sourcing assistant researching providers for a buyer.\n\n' +
          objective + '\n\nCould you share availability, a price and its currency and basis, the fulfillment timeframe, and relevant terms?\n\nThank you,\nScoutAI Sourcing Assistant',
      });
      if (drafts.length >= config.MAX_EMAILS_PER_REQUEST) break;
    }
    return outcomes(drafts.length ? 'approval' : 'ranking', drafts.length ? 'awaiting_approval' : 'running', [{
      agent: 'Outreach Agent', type: 'approval', summary: 'Prepared ' + drafts.length + ' inquiry drafts for review',
      details: { draft_count: drafts.length, verified_contact_required: true },
    }], { drafts });
  })
  .addNode('outreach', () => running('responses', {
    agent: 'Outreach Agent', type: 'state', summary: 'Approved inquiries are available to the delivery worker',
  }))
  .addNode('responses', () => outcomes('responses', 'awaiting_responses', [{
    agent: 'Response Agent', type: 'state', summary: 'Waiting for emails and supplier replies',
  }]))
  .addNode('ranking', async ({ request }) => {
    const listings = await listingsFor(request.id);
    const counts = Object.fromEntries(['confirmed_match', 'needs_review', 'requirement_mismatch']
      .map(status => [status, listings.filter(item => item.status === status).length]));
    const categories = [...new Set(searchTasks(request.plan, request.requirements).map(task => task.workstream.category))];
    const coverage = categories.map(category => {
      const candidates = listings.filter(listing => listing.workstream === category);
      const best = candidates.filter(listing => listing.status !== 'requirement_mismatch').sort((a, b) =>
        Number(b.status === 'confirmed_match') - Number(a.status === 'confirmed_match') ||
        (b.match_score ?? -1) - (a.match_score ?? -1))[0];
      return { category, candidates: candidates.length, best_evidence: best?.name ?? null, status: best?.status ?? 'unknown' };
    });
    return outcomes('completed', 'completed', [{
      agent: 'Ranking Agent', tool: 'deterministic.score', summary: 'Compared the available supplier evidence',
      details: { total: listings.length, ...counts, coverage, ...(categories.length > 1 && { combined_budget: 'unverified' }) },
    }]);
  })
  .addConditionalEdges(START, ({ run }) => run.stage, [...stages])
  .addEdge('analysis', END).addEdge('planning', END).addEdge('research', END).addEdge('verification', END)
  .addEdge('approval', END).addEdge('outreach', END).addEdge('responses', END).addEdge('ranking', END)
  .compile();

export async function advanceRun(requestId: string | null = null) {
  const run: Run | null = await row<Run>(admin.rpc('scout_claim_run', { p_request: requestId }));
  if (!run?.id) return null;
  try {
    const request = await db(admin.from('requests').select('id,title,original_prompt,requirements,plan')
      .eq('id', run.request_id).single());
    if (!request) throw new Error('Request unavailable');
    const { outcome } = await workflow.invoke({ run, request });
    const saved = await db(admin.rpc('scout_finish_stage', {
      p_id: run.id, p_token: run.lease_token, p_stage: outcome.stage, p_status: outcome.status,
      p_result: outcome.result ?? {}, p_events: outcome.events,
    }));
    return saved ? { stage: outcome.stage, status: outcome.status } : null;
  } catch (error) {
    const tool = error instanceof ToolError ? error : null;
    const message = tool?.message ?? 'The workflow could not save this stage';
    const status = await db(admin.rpc('scout_fail_run', {
      p_id: run.id, p_token: run.lease_token, p_message: message, p_delay: tool?.delay ?? 60,
      p_tool: tool?.provider === 'Gemini' ? 'gemini.generateContent' : tool?.provider === 'Tavily' ? 'tavily' : null,
      p_deferred: tool?.deferred ?? false,
    }));
    return { stage: run.stage, status, error: message };
  }
}

export function constraintsFor(request: Pick<SourcingRequest, 'requirements' | 'plan'>, workstream: string | null): Constraints {
  const global = (request.requirements ?? { mandatory: [], optional: [] }) as Constraints;
  if (!workstream) return { ...global, mandatory: global.mandatory ?? [], optional: global.optional ?? [] };
  return searchTasks(request.plan, request.requirements).find(task => task.workstream.category === workstream)?.workstream ??
    { ...global, mandatory: global.mandatory ?? [], optional: global.optional ?? [] };
}
