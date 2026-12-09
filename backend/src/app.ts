import { createHash, timingSafeEqual } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { z, ZodError } from 'zod';
import { admin, auth, db, HttpError, row, userDb } from './db.js';
import { config } from './config.js';
import { checkMailbox, mailReady } from './email.js';
import { advanceRun } from './workflow.js';
import { tick } from './worker.js';

type AuthRequest = Request & { userId: string; dataClient: ReturnType<typeof userDb> };
export const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin: config.FRONTEND_URL.split(',').map(url => url.trim()), credentials: false }));
app.use(express.json({ limit: '100kb' }));
app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'ScoutAI API' }));

const hash = (value: string) => createHash('sha256').update(value).digest();
function requireWorker(req: Request, res: Response, next: NextFunction) {
  const supplied = req.get('x-cron-secret');
  if (!config.CRON_SECRET || !supplied || !timingSafeEqual(hash(config.CRON_SECRET), hash(supplied))) {
    throw new HttpError(401, 'Unauthorized worker');
  }
  res.set('Cache-Control', 'no-store');
  next();
}
app.post('/api/internal/tick', requireWorker, async (_req, res) => { res.json(await tick()); });
app.post('/api/internal/mail-check', requireWorker, async (_req, res) => { res.json(await checkMailbox()); });

const routes = express.Router();
routes.use(async (req, res, next) => {
  const token = /^Bearer ([\w.-]+)$/i.exec(req.get('authorization') ?? '')?.[1];
  if (!token) throw new HttpError(401, 'Sign in required');
  const { data, error } = await auth.auth.getUser(token);
  if (error?.status && error.status >= 500) throw new HttpError(503, 'Sign-in service unavailable');
  if (error || !data.user) throw new HttpError(401, 'Session expired');
  const authenticated = req as AuthRequest;
  authenticated.userId = data.user.id;
  authenticated.dataClient = userDb(token);
  res.set('Cache-Control', 'no-store');
  next();
});
const route = (handler: (req: AuthRequest, res: Response) => Promise<void>) =>
  (req: Request, res: Response) => handler(req as AuthRequest, res);
const uuid = z.uuid();
const requestColumns = 'id,title,original_prompt,category,requirements,plan,status,created_at,updated_at';
const runColumns = 'id,request_id,stage,status,last_error,next_attempt_at';

async function ownedRequest(req: AuthRequest) {
  const id = uuid.parse(req.params.id);
  const request = await db(req.dataClient.from('requests').select(requestColumns).eq('id', id).maybeSingle());
  if (!request) throw new HttpError(404, 'Request not found');
  return request;
}

routes.post('/requests', route(async (req, res) => {
  const { prompt, idempotencyKey } = z.object({
    prompt: z.string().trim().min(12).max(5000), idempotencyKey: uuid.optional(),
  }).parse(req.body);
  const request = await row<{ id: string }>(admin.rpc('scout_start', {
    p_user: req.userId, p_prompt: prompt, p_key: idempotencyKey ?? null, p_request: null,
  }));
  if (!request?.id) throw new Error('Request was not created');
  res.status(201).json({ request });
}));

routes.get('/requests', route(async (req, res) => {
  const requests = await db(req.dataClient.from('requests').select(requestColumns)
    .order('created_at', { ascending: false }).limit(100));
  res.json({ requests });
}));

routes.get('/requests/:id', route(async (req, res) => {
  const request = await ownedRequest(req);
  const client = req.dataClient;
  const [run, events, listings, approvals] = await Promise.all([
    db(client.from('agent_runs').select(runColumns).eq('request_id', request.id).maybeSingle()),
    db(client.from('agent_events').select('*').eq('request_id', request.id).order('created_at', { ascending: false }).limit(150)),
    db(client.from('listings').select('*').eq('request_id', request.id).order('created_at', { ascending: false })),
    db(client.from('outreach_approvals').select('*').eq('request_id', request.id).order('created_at', { ascending: false })),
  ]);
  res.json({ request, run, events, listings, approvals });
}));

routes.post('/requests/:id/start', route(async (req, res) => {
  const request = await ownedRequest(req);
  await db(admin.rpc('scout_start', { p_user: req.userId, p_prompt: null, p_key: null, p_request: request.id }));
  const run = await db(req.dataClient.from('agent_runs').select(runColumns).eq('request_id', request.id).maybeSingle());
  res.json({ run });
}));

routes.post('/requests/:id/advance', route(async (req, res) => {
  const request = await ownedRequest(req);
  res.json({ result: await advanceRun(request.id) });
}));

routes.post('/requests/:id/pause', route(async (req, res) => {
  const request = await ownedRequest(req);
  const run = await row<{ id: string; status: string }>(admin.rpc('scout_pause', { p_request: request.id, p_user: req.userId }));
  if (!run?.id) throw new HttpError(409, 'This request cannot be stopped');
  res.json({ run: { id: run.id, status: run.status } });
}));

routes.post('/requests/:id/resume', route(async (req, res) => {
  const request = await ownedRequest(req);
  const run = await row<{ id: string }>(admin.rpc('scout_resume', { p_request: request.id, p_user: req.userId }));
  if (!run?.id) throw new HttpError(409, 'This request is no longer paused');
  res.json({ run });
}));

routes.get('/listings', route(async (req, res) => {
  const listings = await db(req.dataClient.from('listings')
    .select('*,request:requests(title,original_prompt,category,requirements,plan)')
    .order('created_at', { ascending: false }).limit(200));
  res.json({ listings });
}));

routes.get('/approvals', route(async (req, res) => {
  const approvals = await db(req.dataClient.from('outreach_approvals').select('*').order('created_at', { ascending: false }).limit(200));
  res.json({ approvals });
}));

async function decide(req: AuthRequest, res: Response, status: 'approved' | 'rejected') {
  const id = uuid.parse(req.params.id);
  const { allowFollowup } = z.object({ allowFollowup: z.boolean().default(false) }).parse(req.body ?? {});
  const approval = await row<{ id: string }>(admin.rpc('scout_decide', {
    p_id: id, p_user: req.userId, p_status: status, p_followup: status === 'approved' && allowFollowup,
  }));
  if (!approval?.id) throw new HttpError(404, 'Approval not found');
  res.json({ approval });
}
routes.post('/approvals/:id/approve', route((req, res) => decide(req, res, 'approved')));
routes.post('/approvals/:id/reject', route((req, res) => decide(req, res, 'rejected')));

routes.get('/messages', route(async (req, res) => {
  const requestId = req.query.requestId == null ? undefined : uuid.parse(req.query.requestId);
  let out = req.dataClient.from('outreach_messages').select('id,request_id,listing_id,recipient,subject,body,status,sequence,sent_at,last_error,created_at');
  let inc = req.dataClient.from('supplier_responses').select('id,request_id,listing_id,outreach_id,body,status,received_at,created_at,last_error');
  if (requestId) {
    out = out.eq('request_id', requestId);
    inc = inc.eq('request_id', requestId);
  }
  const [outgoing, incoming] = await Promise.all([
    db(out.order('created_at', { ascending: false }).limit(100)),
    db(inc.order('created_at', { ascending: false }).limit(100)),
  ]);
  res.json({ outgoing, incoming });
}));

routes.get('/settings', route(async (_req, res) => {
  const worker = await db(admin.from('scout_worker_state').select('cursor_data').eq('name', 'tick').maybeSingle());
  res.json({
    researchConfigured: Boolean(config.GEMINI_API_KEY && config.TAVILY_API_KEY),
    mailConfigured: mailReady(),
    workerConfigured: Boolean(config.CRON_SECRET),
    lastTick: worker?.cursor_data?.last_tick_at ?? null,
  });
}));

app.use('/api', routes);
app.use((_req, res) => { res.status(404).json({ error: 'Endpoint not found' }); });
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof ZodError) {
    res.status(400).json({ error: 'Validation failed', issues: error.issues.map(issue => ({ path: issue.path, message: issue.message })) });
    return;
  }
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const parserStatus = (error as { status?: number })?.status;
  if (parserStatus === 400 || parserStatus === 413) {
    res.status(parserStatus).json({ error: parserStatus === 400 ? 'Invalid JSON body' : 'Request body too large' });
    return;
  }
  console.error('[ScoutAI API]', error instanceof Error ? error.message : 'Unhandled failure');
  res.status(500).json({ error: 'An internal error occurred. Please retry.' });
});
