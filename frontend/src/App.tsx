import {useEffect,useState,useCallback,useRef,type FormEvent} from 'react';
import {NavLink,Route,Routes,useNavigate,useParams,useSearchParams,Link} from 'react-router-dom';
import {supabase} from './lib/supabase';
import {api,type Listing,type RequestDetail,type RequestItem,type MessagesData,type SettingsData} from './lib/api';
import {groupListings, type ListingLead} from './lib/listings';
import {Activity,ArrowRight,ArrowUpRight,Bot,Check,CheckCircle2,ChevronRight,Compass,ExternalLink,FileText,GitBranch,History,Inbox,LayoutDashboard,LoaderCircle,LogOut,Menu,Plus,Search,Settings as SettingsIcon,ShieldCheck,SlidersHorizontal,Sparkles,Square,TriangleAlert,X} from 'lucide-react';
import type {Session} from '@supabase/supabase-js';

const nav=[{path:'/',label:'Overview',icon:LayoutDashboard},{path:'/new',label:'New request',icon:Plus},{path:'/listings',label:'Listings',icon:Search},{path:'/approvals',label:'Approvals',icon:ShieldCheck},{path:'/messages',label:'Messages',icon:Inbox},{path:'/history',label:'History',icon:History},{path:'/settings',label:'Settings',icon:SettingsIcon}];
const examples=['Source 300 laptops with 16 GB RAM and a bulk discount in Hyderabad','Find a 3BHK apartment under ₹1.2 crore in Gachibowli','Find catering and decoration vendors for a 500-person event'];
const stages=['analysis','planning','research','verification','approval','outreach','responses','ranking','completed'];
const label=(s:string)=>s.replaceAll('_',' ').replace(/\b\w/g,c=>c.toUpperCase());
const clock=(date:string)=>new Date(date).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
function Status({value}:{value:string}){const kind=['completed','confirmed_match','approved','sent','succeeded','processed'].includes(value)?'good':['failed','rejected','error','requirement_mismatch'].includes(value)?'bad':['awaiting_approval','awaiting_responses','pending','delivery_unknown','needs_review','deferred','paused'].includes(value)?'warn':'neutral';return <span className={'badge '+kind}>{label(value)}</span>;}
function ErrorNotice({message,onClear}:{message:string;onClear?:()=>void}){return <div role="alert" className="notice"><TriangleAlert size={18}/><span>{message}</span>{onClear&&<button onClick={onClear} aria-label="Dismiss error"><X size={16}/></button>}</div>;}
function Layout({children,session}:{children:React.ReactNode;session:Session}){const [menu,setMenu]=useState(false);return <div className="app-shell">
  <aside className={'sidebar '+(menu?'open':'')}><Link to="/" className="brand" onClick={()=>setMenu(false)}><span className="brand-mark"><Compass size={22}/></span><span>scout<span className="accent">ai</span><span className="brand-dot">.</span></span></Link>
    <div className="sidebar-caption">WORKSPACE</div><nav>{nav.map(n=><NavLink key={n.path} to={n.path} end={n.path==='/'} onClick={()=>setMenu(false)} className={({isActive})=>'nav-item '+(isActive?'active':'')}><n.icon size={18}/>{n.label}</NavLink>)}</nav>
    <div className="sidebar-bottom"><div className="sidebar-helper"><Sparkles size={20}/><strong>Requirements to results</strong><p>Our agents research, contact and compare providers for you.</p></div><button className="nav-item signout" onClick={()=>void supabase?.auth.signOut()}><LogOut size={18}/>Sign out</button></div>
  </aside><div className="main-column"><header className="topbar"><button className="icon-button mobile-menu" aria-label="Toggle navigation" aria-expanded={menu} onClick={()=>setMenu(!menu)}><Menu/></button><div className="topbar-title">Sourcing workspace</div><div className="topbar-right"><span className="avatar">{(session.user.email||'U')[0]?.toUpperCase()}</span><span className="header-email">{session.user.email}</span></div></header><main className="content">{children}</main></div></div>;}
function Login(){const [busy,setBusy]=useState(false);const [error,setError]=useState(() => new URLSearchParams(window.location.search).get('error_description') ||
  new URLSearchParams(window.location.hash.slice(1)).get('error_description') || '');
async function login() {
  if (!supabase) return;
  setBusy(true);
  setError('');
  try {
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
    if (error) throw error;
  } catch (error) {
    setError((error as Error).message);
    setBusy(false);
  }
}return <div className="login-screen"><div className="login-card"><div className="brand login-brand"><span className="brand-mark"><Compass size={24}/></span><span className="brand-wordmark">scout<span className="accent">ai</span><span className="brand-dot">.</span></span></div><div className="eyebrow">AUTONOMOUS SOURCING PLATFORM</div><h1>From what you need<br/>to <span className="accent">who can deliver.</span></h1><p className="muted">Describe anything you need. Watch intelligent agents research, verify and compare real providers—with evidence at every step.</p>{!supabase&&<ErrorNotice message="Supabase is not configured. Set frontend environment variables to enable Google sign-in."/>}{error&&<ErrorNotice message={error} onClear={()=>setError('')}/>}<button className="primary-button google-button" disabled={!supabase||busy} onClick={()=>void login()}><span className="google-g">G</span>{busy?'Redirecting…':'Continue with Google'}<ArrowRight size={18}/></button><div className="login-footer"><ShieldCheck size={16}/>Secure sign-in powered by Supabase Auth</div></div><div className="login-visual"><div className="orb orb-1"/><div className="orb orb-2"/><div className="visual-content"><div className="visual-badge"><Activity size={15}/>Transparent, real agent execution</div><h2>Your sourcing team.<br/>Powered by AI.</h2><div className="visual-steps">{['Understand your goal','Search and verify sources','Contact with your approval','Rank the strongest matches'].map((v,i)=><div key={v}><span>{String(i+1).padStart(2,'0')}</span>{v}<CheckCircle2 size={17}/></div>)}</div></div></div></div>;}
function Overview(){const [items,setItems]=useState<RequestItem[]>([]);const [error,setError]=useState('');const [loading,setLoading]=useState(true);useEffect(()=>{void api<{requests:RequestItem[]}>('/requests').then(d=>setItems(d.requests)).catch(e=>setError(e.message)).finally(()=>setLoading(false));},[]);const active=items.filter(x=>!['completed','failed','cancelled'].includes(x.status)).length;return <><div className="page-head"><div><div className="eyebrow">YOUR WORKSPACE</div><h1>Good to have you here <span className="wave">✦</span></h1><p className="muted">Everything your sourcing agents are working on, in one place.</p></div><Link className="primary-button" to="/new"><Plus size={18}/>New request</Link></div><div className="stat-grid"><div className="stat-card"><span>All requests</span><strong>{items.length}</strong><FileText size={22}/></div><div className="stat-card"><span>In progress</span><strong>{active}</strong><Activity size={22}/></div><div className="stat-card"><span>Completed</span><strong>{items.filter(x=>x.status==='completed').length}</strong><CheckCircle2 size={22}/></div></div><section className="section-card"><div className="section-header"><div><h2>Recent requests</h2><p className="muted">Open a request to see live agent activity and discovered listings.</p></div></div>{error&&<ErrorNotice message={error}/>} {loading?<div className="empty"><LoaderCircle className="spin"/>Loading requests…</div>:items.length===0?<div className="empty"><span className="empty-icon"><Search size={25}/></span><h3>No requests yet</h3><p>Tell ScoutAI what you need and let your agents get to work.</p><Link to="/new" className="primary-button"><Plus size={17}/>Create first request</Link></div>:<div className="request-list">{items.map(item=><Link className="request-row" to={'/requests/'+item.id} key={item.id}><span className="item-icon"><GitBranch size={19}/></span><div className="grow"><strong>{item.title}</strong><span>{clock(item.created_at)}</span></div><Status value={item.status}/><ChevronRight size={19}/></Link>)}</div>}</section></>;}
function NewRequest(){const navigate=useNavigate();const [prompt,setPrompt]=useState('');const submission=useRef<{prompt:string;key:string}|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState('');async function create(e:FormEvent){e.preventDefault();if(prompt.trim().length<12){setError('Please describe your requirements in at least 12 characters.');return;}setBusy(true);setError('');try{const clean=prompt.trim();if(submission.current?.prompt!==clean)submission.current={prompt:clean,key:crypto.randomUUID()};const r=await api<{request:RequestItem}>('/requests',{method:'POST',body:JSON.stringify({prompt:clean,idempotencyKey:submission.current.key})});navigate('/requests/'+r.request.id);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}return <><div className="page-head"><div><div className="eyebrow">NEW SOURCING MISSION</div><h1>What can we find for you?</h1><p className="muted">No fixed forms or categories. Explain your goal in your own words.</p></div></div><form className="prompt-card" onSubmit={e=>void create(e)}><div className="prompt-heading"><span className="prompt-spark"><Sparkles size={20}/></span><strong>Describe your requirements</strong></div><textarea aria-label="Describe your requirements" maxLength={5000} rows={8} value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="For example: I need 300 business laptops with 16GB RAM, 512GB SSD, 3-year warranty, delivered to Hyderabad in 15 days. Budget ₹45,000 each…"/><div className="prompt-bottom"><span>{prompt.length}/5000 characters</span><button className="primary-button" disabled={busy||prompt.trim().length<12}>{busy?'Creating request…':'Create mission'}<ArrowRight size={18}/></button></div></form>{error&&<ErrorNotice message={error} onClear={()=>setError('')}/>}<div className="examples"><div className="eyebrow">TRY AN EXAMPLE</div><div className="example-grid">{examples.map((p,i)=><button key={p} className="example-card" onClick={()=>setPrompt(p)}><span>{['⌘','⌂','✧'][i]}</span><p>{p}</p><ArrowUpRight size={17}/></button>)}</div></div></>;}
function WorkspaceRoute(){const {id}=useParams();return id?<Workspace key={id} id={id}/>:null;}
function Workspace({id}:{id:string}) {
  const [data,setData] = useState<RequestDetail|null>(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [loadError,setLoadError] = useState('');
  const [tab,setTab] = useState<'workflow'|'listings'|'approvals'>('workflow');
  const latestFetch = useRef(0);
  const inFlight = useRef(false);

  const refresh = useCallback(async (force = false) => {
    if (inFlight.current && !force) return;
    const fetchId = ++latestFetch.current;
    inFlight.current = true;
    try {
      const result = await api<RequestDetail>('/requests/'+id);
      if (fetchId === latestFetch.current) {
        setData(result);
        setLoadError('');
      }
    } catch (error) {
      if (fetchId === latestFetch.current) setLoadError((error as Error).message);
    } finally {
      if (fetchId === latestFetch.current) inFlight.current = false;
    }
  }, [id]);

  useEffect(() => {
    void refresh();
    const interval = setInterval(() => void refresh(), 5000);
    return () => clearInterval(interval);
  }, [refresh]);

  async function action(path: string) {
    setBusy(true);
    setError('');
    try {
      await api(path, { method: 'POST' });
    } catch (error) {
      setError((error as Error).message);
    } finally {
      await refresh(true);
      setBusy(false);
    }
  }

  if (!data) return loadError ? <ErrorNotice message={loadError}/> :
    <div className="empty"><LoaderCircle className="spin"/>Loading mission…</div>;

  const r = data.request;
  const run = data.run;
  const listingResults = groupListings(data.listings, r);
  const paused = run?.status === 'paused';
  const canStop = run && ['running', 'awaiting_approval', 'awaiting_responses'].includes(run.status);
    return <><div className="breadcrumb"><Link to="/">Dashboard</Link><ChevronRight size={15}/>Mission</div><div className="page-head"><div><div className="eyebrow">SOURCING MISSION</div><h1>{r.title}</h1><p className="muted">{r.original_prompt}</p></div><Status value={r.status}/></div><div className="mission-grid"><div className="info-card"><span>Agent stage</span><strong>{run?label(run.stage):'Not started'}</strong></div><div className="info-card"><span>Discovered listings</span><strong>{data.listings.length}</strong></div><div className="info-card"><span>Pending approvals</span><strong>{data.approvals.filter(x=>x.status==='pending').length}</strong></div></div><div className="mission-actions">{!run&&<button className="primary-button" onClick={()=>void action('/requests/'+id+'/start')} disabled={busy}>{busy?'Starting…':'Start agents'}<ArrowRight size={17}/></button>}{run&&run.status==='running'&&<button className="secondary-button" onClick={()=>void action('/requests/'+id+'/advance')} disabled={busy}><Activity size={17}/>Run next step</button>}{canStop && <button className="secondary-button" disabled={busy} onClick={() => void action('/requests/'+id+'/pause')}><Square size={15}/>Stop agents</button>}
    {paused && <><button className="secondary-button" disabled={busy} onClick={() => void action('/requests/'+id+'/resume')}>Resume agents</button>
      <span className="muted">Agents are paused. Queued emails stay on hold. Emails already sending may still go out.</span></>}
    {run?.status === 'awaiting_approval' && <span className="muted">Approve relevant outreach drafts below to continue automatically.</span>}
    {run?.status === 'awaiting_responses' && <span className="muted">Supplier replies are collected by the background worker.</span>}</div>{error&&<ErrorNotice message={error} onClear={()=>setError('')}/>} {loadError&&<ErrorNotice message={loadError}/>}<div className="tabs"><button className={tab==='workflow'?'selected':''} onClick={()=>setTab('workflow')}><GitBranch size={17}/>Agent workflow</button><button className={tab==='listings'?'selected':''} onClick={()=>setTab('listings')}><Search size={17}/>Listings <span className="tab-count">{listingResults.confirmed.length+listingResults.leads.length}</span></button><button className={tab==='approvals'?'selected':''} onClick={()=>setTab('approvals')}><ShieldCheck size={17}/>Approvals <span className="tab-count">{data.approvals.filter(a=>a.status==='pending').length}</span></button><Link className="secondary-button" to={'/messages?requestId='+id}><Inbox size={17}/>Messages</Link></div>{tab==='workflow'?<div className="two-columns"><section className="section-card"><div className="section-header"><div><h2>Execution graph</h2><p className="muted">Current stage and saved progress.</p></div></div>{r.plan&&<Plan items={r.plan}/>}<div className="stage-list">{stages.map((s,i)=>{const index=run?stages.indexOf(run.stage):-1;const completed=s==='completed'&&run?.status==='completed';return <div key={s} className="stage"><span className={'stage-icon '+(completed?'done':index===i?'current':'')}>{completed?<Check size={16}/>:index===i?<LoaderCircle size={16}/>:String(i+1)}</span><div><strong>{label(s)}</strong><p>{completed?'Completed':index===i?label(run?.status||'running'):index>i?'Stage passed':'Waiting to start'}</p></div></div>;})}</div></section><section className="section-card"><div className="section-header"><div><h2>Activity trace</h2><p className="muted">Agent actions, tools, observations and errors.</p></div></div><div className="event-list">{data.events.length===0?<div className="empty small"><Bot size={25}/><p>Agent observations will appear here after execution starts.</p></div>:data.events.map(e=><div className="event" key={e.id}><span className={'event-dot '+(e.status==='failed'?'red':'')}/><div><div className="event-meta"><strong>{e.agent_name}</strong><span>{clock(e.created_at)}</span></div><p>{e.summary}</p>{e.details&&Object.keys(e.details).length>0&&<details><summary>Tool observations</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(e.details,null,2)}</pre></details>}{e.tool_name&&<span className="tool-pill"><SlidersHorizontal size={12}/>{e.tool_name}</span>}{e.status==='failed'&&<span className="event-error">Error recorded</span>}</div></div>)}</div></section></div>:tab==='listings'?<ListingGrid results={listingResults}/>:<ApprovalList approvals={data.approvals} paused={paused} onUpdate={()=>void refresh()} />}{run?.last_error&&<ErrorNotice message={run.last_error}/>}</>;}
function Plan({items}:{items: NonNullable<RequestItem['plan']>}) {
  return <div className="execution-plan"><h3>Execution plan</h3>{items.map((item, index) =>
    <div key={index}>
      <strong>{item.category || item.agent || 'Search'}</strong>
      <p>{item.objective || item.task}</p>
      {item.mandatory?.length ? <p className="muted">Required: {item.mandatory.join(' · ')}</p> : null}
      {item.queries?.length ? <details><summary>Search queries</summary><ul>{item.queries.map(query => <li key={query}>{query}</li>)}</ul></details> : null}
    </div>
  )}</div>;
}

function sourceLink(value: unknown) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

type ListingCardItem = Listing & { sourceMatch?: ListingLead['sourceMatch'] };

function ListingCards({items}:{items: ListingCardItem[]}) {
  const groups = new Map<string, ListingCardItem[]>();
  for (const listing of items) {
    const category = listing.workstream || 'Providers';
    const group = groups.get(category);
    if (group) group.push(listing);
    else groups.set(category, [listing]);
  }
  return [...groups].map(([category, group]) => <div className="listing-group" key={category}>
      <h4>{category}</h4>
      <div className="listing-grid">{group.map(item => {
        const source = sourceLink(item.source_url);
        const contact = sourceLink(item.evidence?.contact_source);
        const phone = item.phone?.replace(/\D/g,'');
        const whatsapp = item.phone?.startsWith('+') && phone && /^[1-9]\d{7,14}$/.test(phone);
        const quote = item.quote;
        let status = quote ? 'needs_review' : 'awaiting_quote';
        if (item.status === 'confirmed_match' && quote) status = item.status;
        else if (!quote && item.status === 'contacted') status = 'contacted';
        const fit = item.sourceMatch;
        const mentions = fit ? [...new Set([...fit.required, ...fit.preferences, ...(fit.location ? [fit.location] : [])])] : [];
        return <article className="listing-card" key={item.id}>
          <div className="listing-card-top"><span className="item-icon"><Search size={19}/></span><Status value={status}/></div>
          <h5>{item.name}</h5>
          {quote && item.match_score != null && <div className="match-score">
            <strong>{item.match_score}/100</strong><span>Quotation evidence score</span>
          </div>}
          {mentions.length > 0 && <p className="muted listing-mentions"><strong>Source mentions</strong> {mentions.join(' · ')}</p>}
          <div className="listing-fields">
            <div><span>Email</span><strong>{item.email || 'Unavailable'}</strong></div>
            <div><span>Availability</span><strong>{label(quote?.availability || 'unconfirmed')}</strong></div>
            {quote && <><div><span>Price</span><strong>{quote.price == null ? 'Unknown' : [quote.currency, quote.price.toLocaleString(), quote.price_basis].filter(Boolean).join(' ')}</strong></div>
            <div><span>Delivery</span><strong>{quote.delivery_days == null ? 'Unknown' : quote.delivery_days + ' days'}</strong></div>
            <div><span>Quantity</span><strong>{quote.available_quantity ?? 'Unknown'}</strong></div></>}
          </div>
          {item.evidence?.excerpt && <details><summary>Discovery excerpt</summary><p>{item.evidence.excerpt}</p></details>}
          {quote?.hard_checks && <details><summary>Quotation checks and excerpts</summary>
            <ul>{Object.entries(quote.hard_checks).filter(([, value]) => value !== 'not_required').map(([name, value]) =>
              <li key={name}>{label(name)} · {label(value)}</li>)}</ul>
            {quote.checks?.map(check => <p key={check.criterion}><strong>{check.criterion} · {label(check.result)}</strong>{check.excerpt && <q> {check.excerpt}</q>}</p>)}
            {Object.entries(quote.evidence || {}).filter(([, excerpt]) => excerpt).map(([name, excerpt]) => <p key={name}>{label(name)} · <q>{excerpt}</q></p>)}
          </details>}
          <div className="listing-links">
            {source && <a href={source} target="_blank" rel="noopener noreferrer">Source <ExternalLink size={14}/></a>}
            {contact && contact !== source && <a href={contact} target="_blank" rel="noopener noreferrer">Contact source <ExternalLink size={14}/></a>}
            {whatsapp && <a href={'https://wa.me/'+phone+'?text='+encodeURIComponent('Hello, I found your listing through ScoutAI. Could you share availability and a quotation?')} target="_blank" rel="noopener noreferrer">WhatsApp <ArrowUpRight size={14}/></a>}
          </div>
        </article>;
      })}</div>
    </div>);
}

function ListingGrid({results}:{results: ReturnType<typeof groupListings>}) {
  const { confirmed, leads } = results;
  const total = confirmed.length + leads.length;
  return <section className="section-card">
    <div className="section-header"><div><h2>Listing results</h2></div><span className="muted small-text">{total} results</span></div>
    {total === 0 ? <div className="empty small"><Search size={25}/><h3>No relevant listings yet</h3></div> : <>
      {confirmed.length > 0 && <section className="listing-tier">
        <h3>Confirmed matches</h3>
        <ListingCards items={confirmed}/>
      </section>}
      {leads.length > 0 && <section className="listing-tier">
        <h3>Relevant supplier leads</h3>
        <p className="muted">These sources match the request. Order details still need supplier confirmation.</p>
        <ListingCards items={leads}/>
      </section>}
    </>}
  </section>;
}

function ApprovalList({approvals,onUpdate,paused = false}:{approvals: RequestDetail['approvals'];onUpdate:()=>void;paused?:boolean}) {
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const [followups,setFollowups] = useState<Record<string, boolean>>({});
  async function decide(id: string, choice: 'approve' | 'reject') {
    setBusy(id);
    setError('');
    try {
      await api('/approvals/'+id+'/'+choice, {
        method: 'POST', body: JSON.stringify({ allowFollowup: choice === 'approve' && Boolean(followups[id]) }),
      });
      onUpdate();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(''); }
  }
  return <section className="section-card">
    <div className="section-header"><div><h2>Outreach approvals</h2><p className="muted">Review the exact recipient and message before sending.</p></div></div>
    {error && <ErrorNotice message={error}/>}
    {approvals.length === 0 && <div className="empty small"><ShieldCheck size={25}/><h3>No approvals yet</h3></div>}
    <div className="approval-list">{approvals.map(approval => <article className="approval-card" key={approval.id}>
      <div className="approval-top"><strong>To: {approval.recipient}</strong><Status value={approval.status}/></div>
      <strong>{approval.subject}</strong><p>{approval.body}</p>
      {approval.status === 'pending' && paused && <small>Resume agents to decide on this draft.</small>}
      {approval.status === 'pending' && !paused && <>
        <label className="followup-option"><input type="checkbox" checked={Boolean(followups[approval.id])}
          onChange={event => setFollowups({ ...followups, [approval.id]: event.target.checked })}/>
          Allow one clarification about this inquiry after the supplier replies
        </label>
        <div className="approval-actions">
          <button className="primary-button" disabled={Boolean(busy)} onClick={() => void decide(approval.id,'approve')}><Check size={16}/>Approve outreach</button>
          <button className="secondary-button" disabled={Boolean(busy)} onClick={() => void decide(approval.id,'reject')}><X size={16}/>Reject</button>
        </div>
      </>}
      {approval.status === 'approved' && <small>{approval.allow_followup ? 'One clarification allowed' : 'Initial email only'}</small>}
    </article>)}</div>
  </section>;
}
function Messages() {
  const [params] = useSearchParams();
  const requestId = params.get('requestId');
  const [data,setData] = useState<MessagesData>({ outgoing: [], incoming: [] });
  const [error,setError] = useState('');
  const [loading,setLoading] = useState(true);
  useEffect(() => {
    let disposed = false, pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const result = await api<MessagesData>('/messages'+(requestId ? '?requestId='+encodeURIComponent(requestId) : ''));
        if (!disposed) { setData(result); setError(''); }
      } catch (error) {
        if (!disposed) setError((error as Error).message);
      } finally { pending = false; if (!disposed) setLoading(false); }
    }
    setLoading(true);
    void load();
    const timer = setInterval(() => void load(), 10000);
    return () => { disposed = true; clearInterval(timer); };
  }, [requestId]);
  return <>
    <div className="page-head"><div><h1>Messages</h1><p className="muted">Approved inquiries, clarifications, and supplier replies.</p></div>
    {requestId && <Link className="secondary-button" to={'/requests/'+requestId}>Back to request</Link>}</div>
    {error && <ErrorNotice message={error}/>}
    {loading ? <div className="empty"><LoaderCircle className="spin"/>Loading messages…</div> : <>
      <section className="section-card"><h2>Outgoing</h2>{data.outgoing.length === 0 && <p className="muted">No messages yet.</p>}
      {data.outgoing.map(message => <article className="approval-card" key={message.id}>
        <div className="approval-top"><strong>{message.recipient} · {message.sequence > 0 ? 'Clarification' : 'Inquiry'}</strong><Status value={message.status}/></div>
        <strong>{message.subject}</strong><p>{message.body}</p>
        {message.last_error && <p className="muted">{message.last_error}</p>}
        <Link to={'/requests/'+message.request_id}>{clock(message.sent_at || message.created_at)} · Open request</Link>
      </article>)}</section>
      <section className="section-card"><h2>Incoming</h2>{data.incoming.length === 0 && <p className="muted">No replies yet.</p>}
      {data.incoming.map(message => <article className="approval-card" key={message.id}>
        <Status value={message.status}/><p>{message.body}</p>{message.last_error && <p className="muted">{message.last_error}</p>}
        <Link to={'/requests/'+message.request_id}>{clock(message.received_at || message.created_at)} · Open request</Link>
      </article>)}</section>
    </>}
  </>;
}

function Listings(){const [items,setItems]=useState<RequestDetail['listings']>([]);const [error,setError]=useState('');useEffect(()=>{void api<{listings:RequestDetail['listings']}>('/listings').then(r=>setItems(r.listings)).catch(e=>setError(e.message));},[]);return <><div className="page-head"><div><h1>Listings</h1></div></div>{error&&<ErrorNotice message={error}/>}<ListingGrid results={groupListings(items)}/></>;}
function Approvals(){const [items,setItems]=useState<RequestDetail['approvals']>([]);const [error,setError]=useState('');const load=useCallback(()=>{void api<{approvals:RequestDetail['approvals']}>('/approvals').then(r=>setItems(r.approvals)).catch(e=>setError(e.message));},[]);useEffect(()=>load(),[load]);return <><div className="page-head"><div><div className="eyebrow">HUMAN IN THE LOOP</div><h1>Approval center</h1><p className="muted">Review outgoing communications before the agents send them.</p></div></div>{error&&<ErrorNotice message={error}/>}<ApprovalList approvals={items} onUpdate={load}/></>;}
function HistoryPage() {
  const [items,setItems] = useState<RequestItem[] | null>(null);
  const [error,setError] = useState('');
  const [status,setStatus] = useState('');
  useEffect(() => { void api<{requests: RequestItem[]}>('/requests').then(result => setItems(result.requests)).catch(error => setError(error.message)); }, []);
  const options = [...new Set(items?.map(item => item.status))];
  const visible = items?.filter(item => !status || status === item.status);
  return <>
    <div className="page-head"><div><h1>History</h1><p className="muted">Reopen recent sourcing requests and their activity.</p></div>
      <label className="muted">Status <select value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">All statuses</option>{options.map(option => <option key={option} value={option}>{label(option)}</option>)}
      </select></label>
    </div>
    {error && <ErrorNotice message={error}/>}
    {visible && <section className="section-card request-list">
      {visible.length === 0 && <p className="muted">No matching requests.</p>}
      {visible.map(item => <Link className="request-row" key={item.id} to={'/requests/'+item.id}>
        <div className="grow"><strong>{item.title}</strong><span>{clock(item.created_at)}</span></div>
        <Status value={item.status}/><ChevronRight size={19}/>
      </Link>)}
    </section>}
  </>;
}

function SettingsPage({session}:{session: Session}) {
  const [data,setData] = useState<SettingsData | null>(null);
  const [error,setError] = useState('');
  useEffect(() => { void api<SettingsData>('/settings').then(setData).catch(error => setError(error.message)); }, []);
  return <>
    <div className="page-head"><h1>Settings</h1></div>
    <section className="section-card"><h2>Account</h2><p>{session.user.email}</p><p className="muted">Signed in with Google</p></section>
    <section className="section-card"><h2>Service configuration</h2>
      {error && <ErrorNotice message={error}/>}
      {!data && !error && <p className="muted">Loading configuration…</p>}
      {data && <dl className="settings-list">
        <div><dt>Gemini and Tavily</dt><dd>{data.researchConfigured ? 'Configured' : 'Setup required'}</dd></div>
        <div><dt>SMTP and IMAP mailbox</dt><dd>{data.mailConfigured ? 'Configured' : 'Setup required'}</dd></div>
        <div><dt>Background worker</dt><dd>{data.lastTick ? 'Last reported at '+clock(data.lastTick) : data.workerConfigured ? 'Awaiting first run' : 'Setup required'}</dd></div>
      </dl>}
    </section>
  </>;
}

export default function App(){const [session,setSession]=useState<Session|null>(null);const [ready,setReady]=useState(false);useEffect(()=>{if(!supabase){setReady(true);return;}void supabase.auth.getSession().then(({data})=>{setSession(data.session);setReady(true);}).catch(()=>setReady(true));const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,s)=>{setSession(s);setReady(true);});return()=>subscription.unsubscribe();},[]);if(!ready)return <div className="boot"><LoaderCircle className="spin"/>Loading ScoutAI…</div>;if(!session)return <Login/>;return <Layout session={session}><Routes><Route path="/" element={<Overview/>}/><Route path="/new" element={<NewRequest/>}/><Route path="/requests/:id" element={<WorkspaceRoute/>}/><Route path="/listings" element={<Listings/>}/><Route path="/approvals" element={<Approvals/>}/><Route path="/messages" element={<Messages/>}/><Route path="/history" element={<HistoryPage/>}/><Route path="/settings" element={<SettingsPage session={session}/>}/><Route path="*" element={<div className="empty"><h2>Page not found</h2><Link className="primary-button" to="/">Go home</Link></div>}/></Routes></Layout>;}
