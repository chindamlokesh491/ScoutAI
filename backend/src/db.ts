import {createClient} from '@supabase/supabase-js';import {config} from './config.js';
export const admin=createClient(config.SUPABASE_URL,config.SUPABASE_SERVICE_ROLE_KEY,{auth:{autoRefreshToken:false,persistSession:false}});
export async function dbResult<T>(promise:PromiseLike<{data:T|null,error:any}>):Promise<T>{const {data,error}=await promise;if(error)throw new Error('Database operation failed: '+error.message);if(data===null)throw new Error('Database returned no result');return data;}
export async function ownedRequest(id:string,userId:string){const {data,error}=await admin.from('requests').select('*').eq('id',id).eq('user_id',userId).single();if(error||!data)throw new HttpError(404,'Request not found');return data;}
export class HttpError extends Error{constructor(public status:number,message:string){super(message);}}
