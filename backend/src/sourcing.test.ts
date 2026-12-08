import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { normalizePlan, parseGeminiJson, validateQuote, type Quote, type Workstream } from './ai.js';
import { replyText, threadReferences } from './email.js';
import { quoteScore } from './ranking.js';
import { verifyCandidates } from './research.js';

const quote: Quote = {
  price: 3500, currency: 'INR', price_basis: 'total', available_quantity: 40,
  delivery_days: 5, availability: 'confirmed', summary: '',
  evidence: { price: 'INR 3500 total', quantity: '40 units', delivery: '5 days', availability: 'We have stock' },
  checks: [{ criterion: 'Recycled material', result: 'met', excerpt: 'Recycled material' }],
};

describe('sourcing evidence', () => {
  it('shares the search allowance across all planned provider categories', () => {
    const streams: Workstream[] = ['caterer','decorator','venue'].map(category => ({
      category, objective: category, mandatory: [], optional: [], queries: [category+' nearby', category+' event'],
    }));
    expect(normalizePlan(streams, 4).map(stream => stream.queries.length)).toEqual([2, 1, 1]);
  });
  it('preserves uncertainty when excerpts do not come from the supplier', () => {
    const input = validateQuote(quote, 'We have stock and 40 units. INR 3500 total.', ['Recycled material']);
    const ranked = quoteScore(input, { delivery_days: 5, quantity: 50 });
    expect(input.mandatory_met).toBeNull();
    expect(input.delivery_days).toBeNull();
    expect(ranked.status).toBe('requirement_mismatch');
    expect(ranked.hard_checks).toMatchObject({ delivery: 'unknown', quantity: 'mismatch' });
  });
  it('ranks a documented quote for a request without a stated budget', () => {
    const input = validateQuote(quote, 'We have stock and 40 units. Recycled material. INR 3500 total. 5 days.', ['Recycled material']);
    expect(quoteScore(input, { delivery_days: 5, quantity: 40 }).status).toBe('confirmed_match');
  });
  it('skips source extraction for a forum classified as a website by an older run', async () => {
    const source = 'https://www.quora.com/where-to-buy-a-laptop';
    const result = await verifyCandidates([{
      id: 'forum', name: 'A forum discussion', workstream: 'Hardware', website: 'https://www.quora.com',
      source_url: source, email: null, phone: null, evidence: { source_type: 'website' },
      match_score: null, status: 'discovered',
    }], true);

    expect(result.urls).toEqual([]);
    expect(result.verification[0]).toMatchObject({ email: null, match_score: 0, evidence: { page_retrieved: false } });
  });
  it('keeps explicit thread references and excludes quoted inquiry text', () => {
    expect(threadReferences('<reply@example.invalid>', ['<root@example.invalid>', 'junk'])).toEqual([
      '<reply@example.invalid>', '<root@example.invalid>',
    ]);
    expect(replyText('Delivery in 5 days.\n\nOn Monday a buyer wrote:\n> My deadline is 2 days.')).toBe('Delivery in 5 days.');
  });
});

describe('Gemini response validation', () => {
  const plan = z.object({ workstreams: z.array(z.object({ category: z.string() })).min(1) });

  it('accepts a valid structured plan', () => {
    expect(parseGeminiJson(plan, '{"workstreams":[{"category":"Venue"}]}')).toEqual({
      workstreams: [{ category: 'Venue' }],
    });
  });

  it('makes malformed responses retryable without exposing model output', () => {
    expect(() => parseGeminiJson(plan, 'unstructured detail from the user request'))
      .toThrow('Gemini returned malformed JSON');
    expect(() => parseGeminiJson(plan, '{"workstreams":[]}'))
      .toThrow('Gemini output did not match the expected sourcing format');
  });
});
