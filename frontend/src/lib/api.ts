import { supabase } from './supabase';
const BASE = (import.meta.env.VITE_API_URL || 'http://localhost:5000/api').replace(/\/$/,'');
export type RequestItem = {id:string;title:string;original_prompt:string;status:string;created_at:string;category:string | null;requirements:Record<string,unknown> | null;plan:unknown[] | null};
export type AgentRun = {id:string;request_id:string;stage:string;status:string;last_error:string|null};
export type AgentEvent = {id:string;agent_name:string;event_type:string;summary:string;tool_name:string|null;status:string;created_at:string;details:Record<string,unknown> | null};
export type Listing = {id:string;request_id:string;name:string;website:string|null;email:string|null;phone:string|null;source_url:string;status:string;match_score:number|null;quote:Record<string,unknown>|null;created_at:string};
export type Approval = {id:string;listing_id:string;recipient:string;subject:string;body:string;status:string;listing?:{name:string}|null};
export type RequestDetail = {request:RequestItem;run:AgentRun|null;events:AgentEvent[];listings:Listing[];approvals:Approval[]};
export async function api<T>(path:string, options:RequestInit={}):Promise<T>{
  if(!supabase) throw new Error('Supabase configuration is missing.');
  const {data:{session}}=await supabase.auth.getSession();
  if(!session) throw new Error('Please sign in again.');
  let response:Response;
  try {
    response=await fetch(BASE+path,{...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token,...(options.headers||{})}});
  } catch {throw new Error('Unable to reach the ScoutAI API. Please check the backend URL.');}
  const payload=await response.json().catch(()=>({error:'Unexpected server response'}));
  if(!response.ok) throw new Error(payload.error || 'Request failed');
  return payload as T;
}
