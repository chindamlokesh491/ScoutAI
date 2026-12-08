import 'dotenv/config';
import { z } from 'zod';

const optional = z.preprocess(value => value === '' ? undefined : value, z.string().min(1).optional());
const port = (fallback: number) => z.coerce.number().int().min(1).max(65535).default(fallback);
const limit = (fallback: number, max: number) => z.coerce.number().int().min(1).max(max).default(fallback);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: port(5000),
  FRONTEND_URL: z.string().default('http://localhost:5173'),
  SUPABASE_URL: z.url(),
  SUPABASE_ANON_KEY: z.string().min(10),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(10),
  GEMINI_API_KEY: optional,
  GEMINI_MODEL: z.string().default('gemini-3.1-flash-lite'),
  GEMINI_DAILY_LIMIT: limit(20, 1000),
  GEMINI_MINUTE_LIMIT: limit(5, 30),
  TAVILY_API_KEY: optional,
  TAVILY_DAILY_LIMIT: limit(20, 30),
  SMTP_USER: optional,
  SMTP_PASS: optional,
  SMTP_HOST: z.string().default('smtp.gmail.com'),
  SMTP_PORT: port(465),
  IMAP_USER: optional,
  IMAP_PASS: optional,
  IMAP_HOST: z.string().default('imap.gmail.com'),
  IMAP_PORT: port(993),
  EMAIL_FROM_NAME: z.string().default('ScoutAI'),
  EMAIL_DAILY_LIMIT: limit(15, 30),
  CRON_SECRET: z.preprocess(value => value === '' ? undefined : value, z.string().min(32).optional()),
  MAX_SEARCH_CALLS_PER_REQUEST: limit(5, 8),
  MAX_EMAILS_PER_REQUEST: limit(5, 5),
});
export const config = schema.parse(process.env);
