import { supabase } from './supabase';

const base = (import.meta.env.VITE_API_URL || 'http://localhost:5000/api').replace(/\/$/, '');
type PlanEntry = { category?: string; objective?: string; mandatory?: string[]; optional?: string[]; queries?: string[]; task?: string; agent?: string };
type Quote = {
  price?: number | null; currency?: string | null; price_basis?: string | null; availability?: string;
  delivery_days?: number | null; available_quantity?: number | null;
  hard_checks?: Record<string,string>; evidence?: Record<string,string | null>;
  checks?: { criterion: string; result: string; excerpt: string | null }[];
};
export type RequestItem = {
  id: string; title: string; original_prompt: string; status: string; created_at: string;
  category: string | null; requirements: Record<string,unknown> | null; plan: PlanEntry[] | null;
};
export type ListingRequest = Pick<RequestItem, 'title' | 'original_prompt' | 'category' | 'requirements' | 'plan'>;
export type AgentRun = { id: string; request_id: string; stage: string; status: string; last_error: string | null };
export type AgentEvent = {
  id: string; agent_name: string; event_type: string; summary: string; tool_name: string | null; status: string;
  created_at: string; details: Record<string, unknown> | null;
};
export type Listing = {
  id: string; request_id: string; name: string; workstream: string | null; website: string | null;
  email: string | null; phone: string | null; source_url: string; status: string; match_score: number | null;
  evidence?: { excerpt?: string; contact_source?: string; source_type?: string; page_retrieved?: boolean };
  request?: ListingRequest | null;
  quote: Quote | null; created_at: string;
};
export type Approval = {
  id: string; listing_id: string; recipient: string; subject: string; body: string;
  status: string; allow_followup: boolean;
};
export type RequestDetail = { request: RequestItem; run: AgentRun | null; events: AgentEvent[]; listings: Listing[]; approvals: Approval[] };
type Message = { id: string; request_id: string; body: string; status: string; last_error: string | null; created_at: string };
export type MessagesData = {
  outgoing: Array<Message & { recipient: string; subject: string; sequence: number; sent_at: string | null }>;
  incoming: Array<Message & { received_at: string | null }>;
};
export type SettingsData = { researchConfigured: boolean; mailConfigured: boolean; workerConfigured: boolean; lastTick: string | null };

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!supabase) throw new Error('Supabase configuration is missing.');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Please sign in again.');
  const headers = new Headers(options.headers);
  headers.set('Authorization', 'Bearer '+session.access_token);
  if (options.body != null) headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    const deadline = AbortSignal.timeout(options.method === 'POST' ? 45000 : 12000);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    response = await fetch(base+path, {...options, headers, signal});
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') throw new Error('ScoutAI took too long to respond. Try again.');
    throw new Error('Unable to reach the ScoutAI API.');
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    const reason = response.status === 401 ? 'Please sign in again.' : payload?.issues?.[0]?.message || payload?.error;
    throw new Error(reason || 'Unexpected ScoutAI API response.');
  }
  return payload as T;
}
