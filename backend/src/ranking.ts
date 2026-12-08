export type RankingFactors={compatibility:number;price:number;availability:number;delivery:number;credibility:number};
export const WEIGHTS={compatibility:.30,price:.30,availability:.20,delivery:.10,credibility:.10} as const;
export function score(f:RankingFactors){return Math.round((Object.keys(WEIGHTS) as (keyof RankingFactors)[]).reduce((sum,key)=>sum+Math.max(0,Math.min(100,f[key]))*WEIGHTS[key],0));}
export function preliminaryScore(hasEmail:boolean,hasPhone:boolean,hasWebsite:boolean){return score({compatibility:40,price:0,availability:0,delivery:0,credibility:(hasWebsite?50:0)+(hasEmail?30:0)+(hasPhone?20:0)});}

export function quoteScore(q:{price?:number|null;currency?:string|null;availability?:string;delivery_days?:number|null;mandatory_met?:boolean|null;price_basis?:string|null},r:{budget?:number|null;currency?:string;budget_basis?:string|null;delivery_days?:number|null},credibility=0){
 const comparable=q.price!=null&&q.price>=0&&r.budget!=null&&r.budget>0&&q.currency===r.currency&&q.price_basis!=null&&q.price_basis===r.budget_basis;
 const mismatch=q.availability==='unavailable'||q.mandatory_met===false||(comparable&&q.price!>r.budget!)||(q.delivery_days!=null&&r.delivery_days!=null&&q.delivery_days>r.delivery_days);
 const factors={compatibility:q.mandatory_met===true?100:0,price:comparable?Math.min(100,100*r.budget!/Math.max(q.price!,1)):0,availability:q.availability==='confirmed'?100:0,delivery:q.delivery_days!=null&&r.delivery_days!=null&&q.delivery_days<=r.delivery_days?100:0,credibility};
 return {score:mismatch?0:score(factors),status:mismatch?'requirement_mismatch':q.mandatory_met===true&&q.availability==='confirmed'&&comparable?'confirmed_match':'needs_review',factors};
}
