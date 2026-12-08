export type RankingFactors={compatibility:number;price:number;availability:number;delivery:number;credibility:number};
export const WEIGHTS={compatibility:.30,price:.30,availability:.20,delivery:.10,credibility:.10} as const;
export function score(f:RankingFactors){return Math.round((Object.keys(WEIGHTS) as (keyof RankingFactors)[]).reduce((sum,key)=>sum+Math.max(0,Math.min(100,f[key]))*WEIGHTS[key],0));}
export function preliminaryScore(hasEmail:boolean,hasPhone:boolean,hasWebsite:boolean){return score({compatibility:40,price:0,availability:0,delivery:0,credibility:(hasWebsite?50:0)+(hasEmail?30:0)+(hasPhone?20:0)});}
