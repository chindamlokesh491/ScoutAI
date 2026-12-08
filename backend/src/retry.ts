import { admin, db } from './db.js';
import { config } from './config.js';

type Provider = 'Gemini' | 'Tavily';
export class ToolError extends Error {
  constructor(
    public provider: Provider,
    message: string,
    public delay = 0,
    public deferred = false,
  ) { super(message); }
}

export async function guardedTool<T>(provider: Provider, operation: () => Promise<T>): Promise<T> {
  const daily = provider === 'Gemini' ? config.GEMINI_DAILY_LIMIT : config.TAVILY_DAILY_LIMIT;
  const minute = provider === 'Gemini' ? config.GEMINI_MINUTE_LIMIT : 8;
  const delay = await db(admin.rpc('scout_use_tool', { p_provider: provider, p_minute: minute, p_day: daily }));
  if (delay > 0) throw new ToolError(provider, provider + ' quota reached or cooling down', delay, true);
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ToolError) throw error;
    const failure = error as { status?: number; name?: string; message?: string };
    const status = Number(failure.status);
    const detail = failure.message ?? '';
    if (status === 429 || status === 432 || status === 433) {
      const cooldown = provider === 'Gemini' ? 180 : 900;
      await db(admin.from('scout_tool_usage').update({ blocked_until: new Date(Date.now() + cooldown * 1000).toISOString() })
        .eq('provider', provider));
      throw new ToolError(provider, provider + ' returned a rate or credit limit', cooldown);
    }
    if (status >= 500 || status === 408 || failure.name === 'TimeoutError' || failure.name === 'AbortError' ||
      /fetch|network|timed? ?out|ECONNRESET/i.test(detail)) {
      throw new ToolError(provider, provider + ' was temporarily unavailable', 60);
    }
    if (status === 401 || status === 403 || /API_KEY_(INVALID|EXPIRED|SERVICE_BLOCKED)|API key (not valid|expired|was reported as leaked)/i.test(detail)) {
      throw new ToolError(provider, provider + ' rejected its API key or project permissions');
    }
    if (status === 404 && provider === 'Gemini') {
      throw new ToolError(provider, 'Gemini could not find the configured model');
    }
    if (/location is not supported|country.*not supported/i.test(detail)) {
      throw new ToolError(provider, provider + ' is unavailable in the deployment region');
    }
    const reason = status >= 400 && status < 500 ? ' rejected its request (HTTP ' + status + ')' : ' returned an invalid response';
    throw new ToolError(provider, provider + reason);
  }
}
