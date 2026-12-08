import {GoogleGenAI} from '@google/genai';
import {config} from './config.js';
import {z} from 'zod';
import {retry} from './retry.js';
const requirementSchema=z.object({title:z.string(),category:z.string(),location:z.string().nullable().optional(),budget:z.number().nullable().optional(),currency:z.string().default('INR'),mandatory:z.array(z.string()),optional:z.array(z.string()),search_queries:z.array(z.string()).min(1).max(5),summary:z.string()});
export type Requirements=z.infer<typeof requirementSchema>;
const ai=config.GEMINI_API_KEY?new GoogleGenAI({apiKey:config.GEMINI_API_KEY}):null;
async function generate(prompt:string):Promise<string>{if(!ai)throw new Error('GEMINI_API_KEY is not configured');const result=await retry(()=>ai.models.generateContent({model:config.GEMINI_MODEL,contents:prompt,config:{responseMimeType:'application/json'}}));if(!result.text)throw new Error('AI returned no text');return result.text;}
export async function analyze(prompt:string):Promise<Requirements>{
 const raw=await generate('Extract sourcing requirements faithfully. Do not invent any details. Return ONLY JSON with keys: title, category, location (string or null), budget (number or null), currency (string), mandatory (array of strings), optional (array of strings), search_queries (1-5 strings), summary. Search queries should target actual providers with contact info, location and requirements. User request: '+JSON.stringify(prompt));
 return requirementSchema.parse(JSON.parse(raw));
}
export async function extractReply(message:string,context:string){const raw=await generate('Extract supplier reply evidence without inventing details. Return ONLY JSON object with fields: price (number or null),currency (string or null),available_quantity (number or null),delivery_days (number or null),warranty (string or null),availability (confirmed|unconfirmed|unavailable),requires_followup (boolean),followup_question (string or null),summary (string). Request: '+JSON.stringify(context)+' Supplier reply: '+JSON.stringify(message));return z.object({price:z.number().nullable(),currency:z.string().nullable(),available_quantity:z.number().nullable(),delivery_days:z.number().nullable(),warranty:z.string().nullable(),availability:z.enum(['confirmed','unconfirmed','unavailable']),requires_followup:z.boolean(),followup_question:z.string().nullable(),summary:z.string()}).parse(JSON.parse(raw));}
