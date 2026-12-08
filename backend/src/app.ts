import express,{type NextFunction,type Request,type Response} from 'express';
import cors from 'cors';import helmet from 'helmet';
import {z,ZodError} from 'zod';
import {admin,HttpError,ownedRequest} from './db.js';
import {config} from './config.js';
import {startRun,advanceRun,resumeRun,event} from './workflow.js';
import {sendApprovedEmail,syncInbox,imapReady,smtpReady} from './email.js';
import {extractReply} from './ai.js';
import {quoteScore} from './ranking.js';
type AuthRequest=Request&{userId:string};
export const app=express();app.disable('x-powered-by');app.use(helmet());app.use(cors({origin:config.FRONTEND_URL.split(',').map(s=>s.trim()),credentials:false}));app.use(express.json({limit:'100kb'}));
app.get('/api/health',(_req,res)=>res.json({ok:true,service:'ScoutAI API'}));
function asyncRoute(fn:(req:AuthRequest,res:Response)=>Promise<unknown>){return (req:Request,res:Response,next:NextFunction)=>Promise.resolve(fn(req as AuthRequest,res)).catch(next);}
async function requireAuth(req:Request,res:Response,next:NextFunction){try{const token=(req.headers.authorization||'').match(/^Bearer (.+)$/)?.[1];if(!token)throw new HttpError(401,'Sign in required');const {data,error}=await admin.auth.getUser(token);if(error||!data.user)throw new HttpError(401,'Session expired');(req as AuthRequest).userId=data.user.id;next();}catch(e){next(e);}}
const reqs=express.Router();reqs.use(requireAuth);
reqs.post('/requests',asyncRoute(async(req,res)=>{const {prompt}=z.object({prompt:z.string().trim().min(12).max(5000)}).parse(req.body);const {data,error}=await admin.from('requests').insert({user_id:req.userId,title:prompt.slice(0,80),original_prompt:prompt,status:'draft'}).select('*').single();if(error)throw error;await startRun(data.id);res.status(201).json({request:data});}));
reqs.get('/requests',asyncRoute(async(req,res)=>{const {data,error}=await admin.from('requests').select('*').eq('user_id',req.userId).order('created_at',{ascending:false}).limit(100);if(error)throw error;res.json({requests:data||[]});}));
reqs.get('/requests/:id',asyncRoute(async(req,res)=>{const request=await ownedRequest(String(req.params.id),req.userId);const [run,events,listings,approvals]=await Promise.all([admin.from('agent_runs').select('*').eq('request_id',request.id).maybeSingle(),admin.from('agent_events').select('*').eq('request_id',request.id).order('created_at',{ascending:false}).limit(150),admin.from('listings').select('*').eq('request_id',request.id).order('created_at',{ascending:false}),admin.from('outreach_approvals').select('*').eq('request_id',request.id).order('created_at',{ascending:false})]);for(const r of [run,events,listings,approvals])if(r.error)throw r.error;res.json({request,run:run.data,events:events.data||[],listings:listings.data||[],approvals:approvals.data||[]});}));
reqs.post('/requests/:id/start',asyncRoute(async(req,res)=>{await ownedRequest(String(req.params.id),req.userId);const run=await startRun(String(req.params.id));res.json({run});}));
reqs.post('/requests/:id/advance',asyncRoute(async(req,res)=>{await ownedRequest(String(req.params.id),req.userId);const {data:run,error}=await admin.from('agent_runs').select('*').eq('request_id',String(req.params.id)).maybeSingle();if(error)throw error;if(!run)throw new HttpError(404,'Run not started');const result=await advanceRun(run);res.json({result});}));
reqs.post('/requests/:id/resume',asyncRoute(async(req,res)=>{await ownedRequest(String(req.params.id),req.userId);const run=await resumeRun(String(req.params.id));res.json({run});}));
reqs.get('/listings',asyncRoute(async(req,res)=>{const {data:requests,error:err}=await admin.from('requests').select('id').eq('user_id',req.userId).limit(100);if(err)throw err;const ids=(requests||[]).map(x=>x.id);if(!ids.length){res.json({listings:[]});return;}const {data,error}=await admin.from('listings').select('*').in('request_id',ids).order('created_at',{ascending:false}).limit(200);if(error)throw error;res.json({listings:data||[]});}));
reqs.get('/approvals',asyncRoute(async(req,res)=>{const {data:requests,error:err}=await admin.from('requests').select('id').eq('user_id',req.userId).limit(100);if(err)throw err;const ids=(requests||[]).map(x=>x.id);if(!ids.length){res.json({approvals:[]});return;}const {data,error}=await admin.from('outreach_approvals').select('*').in('request_id',ids).order('created_at',{ascending:false}).limit(200);if(error)throw error;res.json({approvals:data||[]});}));
async function decide(req:AuthRequest,res:Response,status:'approved'|'rejected'){
 const id=String(req.params.id);
 const {data:approval,error}=await admin.from('outreach_approvals').select('*,requests!inner(user_id)').eq('id',id).eq('requests.user_id',req.userId).single();
 if(error||!approval)throw new HttpError(404,'Approval not found');
 if(approval.status!=='pending')throw new HttpError(409,'Approval has already been decided');
 const {data:updated,error:changeError}=await admin.from('outreach_approvals').update({status,decided_at:new Date().toISOString()}).eq('id',id).eq('status','pending').select('*').single();if(changeError||!updated)throw new HttpError(409,'Approval state changed');
 if(status==='approved'){
  const {error:queueError}=await admin.from('outreach_messages').upsert({approval_id:id,request_id:approval.request_id,listing_id:approval.listing_id,recipient:approval.recipient,subject:approval.subject,body:approval.body,status:'queued'},{onConflict:'approval_id',ignoreDuplicates:true});
  if(queueError)throw queueError;
  await admin.from('listings').update({status:'awaiting_outreach'}).eq('id',approval.listing_id);
 }
 // Once every draft has been decided, resume the agent workflow without another user action.
 const {data:pending,error:pendingError}=await admin.from('outreach_approvals').select('id').eq('request_id',approval.request_id).eq('status','pending').limit(1);
 if(!pendingError && !pending?.length){
  await admin.from('agent_runs').update({stage:'outreach',status:'running',last_error:null}).eq('request_id',approval.request_id).eq('stage','approval').eq('status','awaiting_approval');
  await admin.from('requests').update({status:'running'}).eq('id',approval.request_id);
 }
 res.json({approval:updated});
}
reqs.post('/approvals/:id/approve',asyncRoute((req,res)=>decide(req,res,'approved')));
reqs.post('/approvals/:id/reject',asyncRoute((req,res)=>decide(req,res,'rejected')));
reqs.get('/messages',asyncRoute(async(req,res)=>{const {data:owned,error}=await admin.from('requests').select('id').eq('user_id',req.userId);if(error)throw error;const ids=(owned||[]).map(x=>x.id);if(!ids.length){res.json({outgoing:[],incoming:[]});return;}const [outgoing,incoming]=await Promise.all([admin.from('outreach_messages').select('*').in('request_id',ids).order('created_at',{ascending:false}).limit(100),admin.from('supplier_responses').select('*').in('request_id',ids).order('created_at',{ascending:false}).limit(100)]);if(outgoing.error||incoming.error)throw outgoing.error||incoming.error;res.json({outgoing:outgoing.data,incoming:incoming.data});}));
reqs.post('/requests/:id/sync',asyncRoute(async(req,res)=>{await ownedRequest(String(req.params.id),req.userId);if(!imapReady())throw new HttpError(503,'IMAP is not configured');const result=await syncInbox();await processReplies(5);res.json(result);}));

export async function processOutbox(limit=5){
 const {data,error}=await admin.from('outreach_messages').select('*').eq('status','queued').order('created_at',{ascending:true}).limit(limit);if(error)throw error;
 let sent=0,failed=0;if(!smtpReady())return {sent,failed,blocked:'SMTP not configured'};
 for(const msg of data||[]){
  // Atomic claim prevents concurrent workers from sending the same queued draft.
  const {data:claim,error:claimError}=await admin.from('outreach_messages').update({status:'sending'}).eq('id',msg.id).eq('status','queued').select('*').maybeSingle();
  if(claimError||!claim)continue;
  try{
   const messageId=await sendApprovedEmail(claim);
   await admin.from('outreach_messages').update({status:'sent',external_message_id:messageId,sent_at:new Date().toISOString()}).eq('id',msg.id);
   await admin.from('listings').update({status:'contacted'}).eq('id',msg.listing_id);sent++;
  }catch(e){
   // SMTP failures may occur after acceptance. Never blindly resend.
   await admin.from('outreach_messages').update({status:'delivery_unknown',last_error:(e as Error).message.slice(0,400)}).eq('id',msg.id);failed++;
  }
 }
 return {sent,failed};
}
export async function processReplies(limit=5){
 const {data,error}=await admin.from('supplier_responses').select('*').eq('status','received').order('created_at',{ascending:true}).limit(limit);if(error)throw error;
 let processed=0,failed=0;
 for(const reply of data||[]){
  const {data:claim}=await admin.from('supplier_responses').update({status:'processing'}).eq('id',reply.id).eq('status','received').select('*').maybeSingle();if(!claim)continue;
  try{
   const {data:req}=await admin.from('requests').select('original_prompt,requirements').eq('id',reply.request_id).single();
   const analysis=await extractReply(reply.body,req?.original_prompt||'');
   
   const ranked=quoteScore(analysis,req?.requirements||{},50);
   const saved=await admin.from('listings').update({status:ranked.status,quote:{...analysis,factors:ranked.factors},match_score:ranked.score}).eq('id',reply.listing_id);if(saved.error)throw saved.error;
   const {data:run}=await admin.from('agent_runs').select('id').eq('request_id',reply.request_id).maybeSingle();
   if(run)await event(run.id,reply.request_id,'Response Agent','Extracted supplier quotation and updated evidence-based score','gemini.generateContent','succeeded',{status:ranked.status,score:ranked.score});
   const done=await admin.from('supplier_responses').update({status:'processed',extracted_data:analysis}).eq('id',reply.id);if(done.error)throw done.error;
   processed++;
  }catch(e){failed++;await admin.from('supplier_responses').update({status:'failed',last_error:(e as Error).message.slice(0,400)}).eq('id',reply.id);}
 }
 return {processed,failed};
}
app.post('/api/internal/tick',async(req,res,next)=>{try{
 const secret=req.headers['x-cron-secret'];if(!config.CRON_SECRET||secret!==config.CRON_SECRET)throw new HttpError(401,'Unauthorized worker');
 const {data:runs,error}=await admin.from('agent_runs').select('*').eq('status','running').order('created_at',{ascending:true}).limit(5);if(error)throw error;
 let advanced=0;for(const run of runs||[]){await advanceRun(run);advanced++;}
 const outbox=await processOutbox(5);
 let inbox:{imported:number}|{error:string}={imported:0};
 if(imapReady()){try{inbox=await syncInbox();}catch(e){inbox={error:(e as Error).message};}}
 const replies=await processReplies(5);
 const waiting=await admin.from('agent_runs').select('*').eq('status','awaiting_responses').limit(10);
 for(const run of waiting.data||[]){const {data:messages}=await admin.from('outreach_messages').select('id,status,sent_at').eq('request_id',run.request_id);const {data:responses}=await admin.from('supplier_responses').select('outreach_id,status').eq('request_id',run.request_id);if(messages&&responses&&messages.every(m=>['failed','delivery_unknown'].includes(m.status)||(m.status==='sent'&&(responses.some(r=>r.outreach_id===m.id&&r.status==='processed')||(m.sent_at&&Date.now()-Date.parse(m.sent_at)>48*3600000))))){await admin.from('agent_runs').update({stage:'ranking',status:'running'}).eq('id',run.id).eq('status','awaiting_responses');await event(run.id,run.request_id,'Response Agent','Reply window closed or all replies processed; ranking available evidence');}}
 res.json({advanced,outbox,inbox,replies});
 }catch(e){next(e);}});
app.use('/api',reqs);
app.use((error:unknown,_req:Request,res:Response,_next:NextFunction)=>{
 if(error instanceof ZodError){res.status(400).json({error:'Validation failed',issues:error.issues.map(x=>({path:x.path,message:x.message}))});return;}
 if(error instanceof HttpError){res.status(error.status).json({error:error.message});return;}
 const message=error instanceof Error?error.message:'Unexpected server error';
 console.error('[ScoutAI API]',message);
 res.status(500).json({error:config.NODE_ENV==='production'?'An internal error occurred. Please retry or contact support.':message});
});
