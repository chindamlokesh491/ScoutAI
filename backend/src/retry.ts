export async function retry<T>(fn:()=>Promise<T>, attempts=3):Promise<T>{
 for(let i=0;;i++){try{return await fn();}catch(e){const s=String(e);if(i>=attempts-1||!/429|503|502|504|timeout|fetch failed|ECONNRESET/i.test(s))throw e;await new Promise(r=>setTimeout(r,Math.min(5000,500*2**i)+Math.random()*200));}}
}
