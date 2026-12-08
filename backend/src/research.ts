import {config} from './config.js';
export type Lead={name:string;website:string|null;email:string|null;phone:string|null;source_url:string;description:string};
export async function research(queries:string[],limit=config.MAX_SEARCH_CALLS_PER_REQUEST):Promise<{leads:Lead[];queries:number;observations:string[]}>{
 if(!config.TAVILY_API_KEY)throw new Error('TAVILY_API_KEY is not configured');
 const leads:Lead[]=[];const observations:string[]=[];let count=0;
 for(const query of queries.slice(0,Math.max(1,limit))){
  count++;
  try{
   const r=await fetch('https://api.tavily.com/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({api_key:config.TAVILY_API_KEY,query,search_depth:'basic',max_results:8,include_answer:false}) ,signal:AbortSignal.timeout(15000)});
   if(!r.ok)throw new Error('Tavily status '+r.status);
   const body=await r.json() as {results?:Array<{title?:string;url?:string;content?:string}>};
   observations.push('Query '+count+': '+(body.results?.length||0)+' search results');
   for(const hit of body.results||[]){
    if(!hit.url||!/^https?:\/\//.test(hit.url))continue;
    let hostname:string;try{hostname=new URL(hit.url).hostname.replace(/^www\./,'');}catch{continue;}
    const content=(hit.content||'').slice(0,3000);const mail=content.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/);
    const phone=content.match(/(?:\+\d{1,3}[-\s]?)?(?:\(?\d{2,4}\)?[-\s]?){2,4}\d{3,4}/);
    leads.push({name:(hit.title||hostname).slice(0,150),website:'https://'+hostname,email:mail?.[0]||null,phone:phone?.[0]||null,source_url:hit.url,description:content.slice(0,1000)});
   }
  }catch(e){observations.push('Query '+count+' failed: '+(e as Error).message);}
 }
 const seen=new Set<string>();const unique=leads.filter(l=>{const k=l.source_url.toLowerCase();if(seen.has(k))return false;seen.add(k);return true;});
 if(count>0&&observations.every(o=>o.includes(' failed:')))throw new Error('All research queries failed: '+observations.join('; '));
 return {leads:unique.slice(0,20),queries:count,observations};
}
