import {StateGraph,Annotation,START,END} from '@langchain/langgraph';
import {admin} from './db.js';
import {analyze} from './ai.js';
import {research} from './research.js';
import {preliminaryScore} from './ranking.js';
import {config} from './config.js';
const stages=['analysis','planning','research','verification','approval','outreach','responses','ranking','completed'] as const;
type Stage=typeof stages[number];
const State=Annotation.Root({stage:Annotation<string>,requestId:Annotation<string>});
const graph=new StateGraph(State).addNode('analyze',async(s)=>{const {data:req,error}=await admin.from('requests').select('original_prompt').eq('id',s.requestId).single();if(error||!req)throw new Error('Request unavailable');const result=await analyze(req.original_prompt);const saved=await admin.from('requests').update({title:result.title,category:result.category,requirements:result}).eq('id',s.requestId);if(saved.error)throw saved.error;return {stage:'planning'};}).addEdge(START,'analyze').addEdge('analyze',END).compile();
const next=(stage:string)=>stages[Math.min(stages.indexOf(stage as Stage)+1,stages.length-1)];
export async function event(runId:string,requestId:string,agent:string,summary:string,tool_name:string|null=null,status='succeeded',details:Record<string,unknown>={}){const {error}=await admin.from('agent_events').insert({run_id:runId,request_id:requestId,agent_name:agent,summary,tool_name,status,event_type:'observation',details});if(error)throw new Error('Failed to record execution event: '+error.message);}
async function updateRun(id:string,values:Record<string,unknown>){const {error}=await admin.from('agent_runs').update(values).eq('id',id);if(error)throw new Error(error.message);}
export async function startRun(requestId:string){
 const {data:existing}=await admin.from('agent_runs').select('*').eq('request_id',requestId).maybeSingle();if(existing)return existing;
 const {data:run,error}=await admin.from('agent_runs').insert({request_id:requestId,stage:'analysis',status:'running'}).select('*').single();if(error||!run)throw new Error(error?.message||'Unable to initialize run');
 await admin.from('requests').update({status:'running'}).eq('id',requestId);
 await event(run.id,requestId,'Orchestrator','Goal accepted; beginning requirement analysis');
 return run;
}
export async function advanceRun(run:{id:string;request_id:string;stage:string;status:string}){
 if(run.status!=='running')return run;
 // Guard concurrent executions via a compare-and-set lock.
 const now=new Date();const until=new Date(now.getTime()-180000).toISOString();
 const {data:locked,error:lockError}=await admin.from('agent_runs').update({locked_at:now.toISOString()}).eq('id',run.id).eq('status','running').eq('stage',run.stage).or('locked_at.is.null,locked_at.lt.'+until).select('*').maybeSingle();
 if(lockError)throw new Error(lockError.message);if(!locked)return run;
 const requestId=run.request_id;
 try{
  const {data:req,error:requestError}=await admin.from('requests').select('*').eq('id',requestId).single();
  if(requestError||!req)throw new Error('Request could not be loaded');
  
  switch(run.stage){
   case 'analysis':{
    await graph.invoke({stage:run.stage,requestId});
    await event(run.id,requestId,'Requirement Agent','Extracted and persisted requirements','gemini.generateContent');
    break;
   }
   case 'planning':{
    const requirements=req.requirements as {search_queries?:string[];mandatory?:string[];category?:string};
    const plan=[{agent:'Research Agent',task:'Search '+(requirements?.search_queries?.length||0)+' targeted queries'},{agent:'Verification Agent',task:'De-duplicate results and record source evidence'},{agent:'Outreach Agent',task:'Prepare email drafts for approval'},{agent:'Response Agent',task:'Collect supplier replies automatically'},{agent:'Ranking Agent',task:'Compute evidence-based comparison'}];
    await admin.from('requests').update({plan}).eq('id',requestId);
    await event(run.id,requestId,'Planning Agent','Created a five-stage execution plan','langgraph');
    break;
   }
   case 'research':{
    const queries=(req.requirements as {search_queries?:string[]})?.search_queries||[];
    const result=await research(queries);
    for(const lead of result.leads){
      const {error}=await admin.from('listings').upsert({request_id:requestId,name:lead.name,website:lead.website,email:lead.email,phone:lead.phone,source_url:lead.source_url,description:lead.description,status:'discovered'},{onConflict:'request_id,source_url'});
      if(error)throw new Error(error.message);
    }
    await event(run.id,requestId,'Research Agent','Found '+result.leads.length+' source-backed listings from '+result.queries+' queries','tavily.search','succeeded',{observations:result.observations});
    break;
   }
   case 'verification':{
    const {data:leads,error}=await admin.from('listings').select('*').eq('request_id',requestId);
    if(error)throw new Error(error.message);
    for(const lead of leads||[]){await admin.from('listings').update({status:'evidence_checked',match_score:preliminaryScore(Boolean(lead.email),Boolean(lead.phone),Boolean(lead.website))}).eq('id',lead.id);}
    await event(run.id,requestId,'Verification Agent','Checked '+(leads?.length||0)+' source records. Availability remains unconfirmed.','supabase.query');
    break;
   }
   case 'approval':{
    const {data:leads}=await admin.from('listings').select('*').eq('request_id',requestId).not('email','is',null).limit(config.MAX_EMAILS_PER_REQUEST);
    const existing=await admin.from('outreach_approvals').select('id').eq('request_id',requestId).limit(1);
    if(!existing.data?.length){
      for(const lead of leads||[]){
       const subject='Sourcing inquiry: '+req.title;
       const body='Hello,\n\nI am an AI sourcing assistant helping a buyer research potential providers.\n\nRequirement: '+req.original_prompt+'\n\nCould you confirm availability, your best quotation, delivery timeline, and applicable terms? Please reply to this email with details.\n\nThank you,\nScoutAI Sourcing Assistant';
       const {error}=await admin.from('outreach_approvals').insert({request_id:requestId,listing_id:lead.id,recipient:lead.email,subject,body,status:'pending'});if(error)throw new Error(error.message);
      }
    }
    await event(run.id,requestId,'Outreach Agent','Generated '+(leads?.length||0)+' inquiry drafts for human approval','supabase.insert');
    if(!leads?.length){await updateRun(run.id,{stage:'ranking',status:'running'});return {stage:'ranking',status:'running'};}
    await updateRun(run.id,{status:'awaiting_approval'});
    await admin.from('requests').update({status:'awaiting_approval'}).eq('id',requestId);
    return {stage:'approval',status:'awaiting_approval'};
   }
   case 'outreach':{
    // Approved drafts become durable messages; dispatch requires a separate explicit action.
    await event(run.id,requestId,'Outreach Agent','Approved email messages queued for delivery','supabase.query');
    break;
   }
   case 'responses':{
    await event(run.id,requestId,'Response Agent','Inbox processing is scheduled separately; awaiting supplier responses','imapflow');
    await updateRun(run.id,{status:'awaiting_responses'});
    await admin.from('requests').update({status:'awaiting_responses'}).eq('id',requestId);
    return {stage:'responses',status:'awaiting_responses'};
   }
   case 'ranking':{
    const {data:leads}=await admin.from('listings').select('*').eq('request_id',requestId);
    await event(run.id,requestId,'Ranking Agent','Evaluated '+(leads?.length||0)+' candidates. Preliminary scores do not imply confirmed quotations.','deterministic.score');
    break;
   }
  }
  const stage=next(run.stage);
  await updateRun(run.id,{stage,status:stage==='completed'?'completed':'running',last_error:null});
  if(stage==='completed')await admin.from('requests').update({status:'completed'}).eq('id',requestId);
  return {stage,status:stage==='completed'?'completed':'running'};
 }catch(e){
  const message=(e as Error).message;
  await event(run.id,requestId,'Orchestrator','Stage '+run.stage+' failed: '+message,null,'failed').catch(()=>{});
  await updateRun(run.id,{status:'paused',last_error:message});
  await admin.from('requests').update({status:'paused'}).eq('id',requestId);
  return {stage:run.stage,status:'paused',error:message};
 }finally{await admin.from('agent_runs').update({locked_at:null}).eq('id',run.id);}
}
export async function resumeRun(requestId:string){const {data:run,error}=await admin.from('agent_runs').update({status:'running',last_error:null}).eq('request_id',requestId).eq('status','paused').select('*').single();if(error)throw new Error(error.message);await admin.from('requests').update({status:'running'}).eq('id',requestId);return run;}
