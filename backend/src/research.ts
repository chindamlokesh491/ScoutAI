import { isIP } from 'node:net';
import { z } from 'zod';
import type { SearchTask } from './ai.js';
import { config } from './config.js';
import { guardedTool, ToolError } from './retry.js';
import { preliminaryScore } from './ranking.js';

const searchResult = z.object({
  title: z.string().optional(), url: z.string(), content: z.string().optional(),
});
const referenceDomains = [
  'indiamart.com', 'justdial.com', 'tradeindia.com', 'alibaba.com', 'linkedin.com',
  'facebook.com', 'google.com', 'amazon.in', '99acres.com', 'magicbricks.com',
  'quora.com', 'reddit.com', 'exportersindia.com', 'youtube.com', 'youtu.be', 'instagram.com',
];

function isReferenceHost(host: string) {
  const normalized = host.replace(/\.$/, '');
  return referenceDomains.some(domain => normalized === domain || normalized.endsWith('.' + domain));
}

function publicUrl(raw: string) {
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, '');
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
        !host.includes('.') || isIP(host) || /\.(local|internal|localhost|test|example)$/.test(host)) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_|^(gclid|fbclid)$/i.test(key)) url.searchParams.delete(key);
    }
    return url;
  } catch { return null; }
}

function contactEmail(content: string, host: string) {
  const addresses = content.match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? [];
  return addresses.map(address => address.toLowerCase()).find(address => {
    const [local, domain] = address.split('@');
    return address.length <= 254 && !/^(no.?reply|do.?not.?reply|privacy|abuse|legal|webmaster)$/i.test(local) &&
      (domain === host || host.endsWith('.' + domain) || domain.endsWith('.' + host));
  }) ?? null;
}

async function tavily<T>(path: string, input: object, schema: z.ZodType<T>) {
  if (!config.TAVILY_API_KEY) throw new ToolError('Tavily', 'Tavily credentials are missing');
  return guardedTool('Tavily', async () => {
    const res = await fetch('https://api.tavily.com/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.TAVILY_API_KEY },
      body: JSON.stringify(input), signal: AbortSignal.timeout(14000),
    });
    if (!res.ok) throw Object.assign(new Error('Tavily response status'), { status: res.status });
    return schema.parse(await res.json());
  });
}

export async function research(task: SearchTask) {
  const { results } = await tavily('search', {
    query: task.query, search_depth: 'basic', max_results: 5, include_answer: false,
  }, z.object({ results: z.array(searchResult).max(20) }));
  const unique = new Map<string, {
    provider_key: string; workstream: string; name: string; source_url: string; website: string;
    email: null; phone: string | null; description: string; evidence: Record<string, unknown>;
  }>();
  for (const hit of results) {
    const url = publicUrl(hit.url);
    if (!url) continue;
    const host = url.hostname.replace(/^www\./, '');
    const directory = isReferenceHost(host);
    const providerKey = (directory ? url.href : host) + '|' + task.workstream.category.toLowerCase();
    if (unique.has(providerKey)) continue;
    const content = hit.content?.slice(0, 1200) ?? '';
    const phone = /\b(?:phone|tel(?:ephone)?|call|whatsapp)\s*[:–-]?\s*(\+[1-9][\d ()-]{7,18}\d)/i.exec(content)?.[1] ?? null;
    unique.set(providerKey, {
      provider_key: providerKey, workstream: task.workstream.category,
      name: hit.title?.trim().slice(0, 150) || host,
      source_url: url.href, website: url.origin, description: content,
      email: null, phone: directory ? null : phone,
      evidence: { source_url: url.href, source_type: directory ? 'directory' : 'website', query: task.query, excerpt: content },
    });
  }
  return { listings: [...unique.values()], resultCount: results.length };
}

export type Candidate = {
  id: string; name: string; workstream: string | null; website: string | null; email: string | null;
  phone: string | null; source_url: string; evidence: Record<string, unknown>;
  match_score: number | null; status: string;
};

export async function verifyCandidates(listings: Candidate[], retryAvailable: boolean) {
  const eligible = listings.filter(item => {
    const url = publicUrl(item.source_url);
    return url && item.evidence?.source_type !== 'directory' && !isReferenceHost(url.hostname);
  });
  const representative = new Map<string | null, Candidate>();
  for (const item of eligible) if (!representative.has(item.workstream)) representative.set(item.workstream, item);
  const urls = [...new Set([...representative.values(), ...eligible].map(item => item.source_url))].slice(0, 5);
  const schema = z.object({ results: z.array(z.object({ url: z.string(), raw_content: z.string() })) });
  const contents = new Map<string, string>();
  let failure: string | undefined;
  if (urls.length) {
    try {
      const result = await tavily('extract', { urls, extract_depth: 'basic' }, schema);
      for (const item of result.results) {
        const url = publicUrl(item.url)?.href;
        if (url && urls.includes(url)) contents.set(url, item.raw_content.slice(0, 30000));
      }
    } catch (error) {
      if (error instanceof ToolError && (error.deferred || (retryAvailable && error.delay > 0))) throw error;
      failure = error instanceof ToolError ? error.message : 'Source extraction failed';
    }
  }
  return { urls, checked: contents.size, failure, verification: listings.map(item => {
    const url = publicUrl(item.source_url);
    const content = url ? contents.get(url.href) : undefined;
    const host = url?.hostname.replace(/^www\./, '') ?? '';
    const email = content ? contactEmail(content, host) : null;
    return {
      id: item.id, email, status: 'evidence_checked',
      match_score: preliminaryScore(Boolean(email), Boolean(item.phone), Boolean(content)),
      evidence: { ...item.evidence, page_retrieved: Boolean(content), ...(email && { contact_source: item.source_url }) },
    };
  }) };
}
