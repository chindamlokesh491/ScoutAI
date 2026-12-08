import 'dotenv/config';
import {z} from 'zod';
const schema=z.object({
 NODE_ENV:z.enum(['development','production','test']).default('development'),
 PORT:z.coerce.number().default(5000),
 FRONTEND_URL:z.string().default('http://localhost:5173'),
 SUPABASE_URL:z.string().url(),
 SUPABASE_ANON_KEY:z.string().min(10),
 SUPABASE_SERVICE_ROLE_KEY:z.string().min(10),
 GEMINI_API_KEY:z.string().optional(),
 GEMINI_MODEL:z.string().default('gemini-2.5-flash-lite'),
 TAVILY_API_KEY:z.string().optional(),
 SMTP_USER:z.string().optional(),SMTP_PASS:z.string().optional(),
 SMTP_HOST:z.string().default('smtp.gmail.com'),SMTP_PORT:z.coerce.number().default(465),
 IMAP_USER:z.string().optional(),IMAP_PASS:z.string().optional(),
 IMAP_HOST:z.string().default('imap.gmail.com'),IMAP_PORT:z.coerce.number().default(993),
 EMAIL_FROM_NAME:z.string().default('ScoutAI'),
 CRON_SECRET:z.string().optional(),
 MAX_SEARCH_CALLS_PER_REQUEST:z.coerce.number().default(5),
 MAX_EMAILS_PER_REQUEST:z.coerce.number().default(5)
});
export const config=schema.parse(process.env);
