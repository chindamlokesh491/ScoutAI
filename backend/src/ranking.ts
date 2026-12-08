import type { Constraints } from './ai.js';

export type RankingFactors = { compatibility: number; price: number; availability: number; delivery: number; credibility: number };
export const WEIGHTS = { compatibility: .30, price: .30, availability: .20, delivery: .10, credibility: .10 } as const;

export function score(factors: RankingFactors) {
  return Math.round((Object.keys(WEIGHTS) as (keyof RankingFactors)[]).reduce(
    (sum, key) => sum + Math.max(0, Math.min(100, factors[key])) * WEIGHTS[key], 0));
}

export function preliminaryScore(hasEmail: boolean, hasPhone: boolean, hasSource: boolean) {
  return score({ compatibility: 0, price: 0, availability: 0, delivery: 0,
    credibility: (hasSource ? 50 : 0) + (hasEmail ? 30 : 0) + (hasPhone ? 20 : 0) });
}

type Quoted = {
  price?: number | null; currency?: string | null; availability?: string; delivery_days?: number | null;
  mandatory_met?: boolean | null; price_basis?: string | null; available_quantity?: number | null;
};
type Target = Partial<Omit<Constraints, 'budget_basis'>> & { budget_basis?: string | null };
export function quoteScore(quote: Quoted, target: Target, credibility = 0) {
  const comparable = quote.price != null && quote.price >= 0 && target.budget != null &&
    Boolean(target.currency) && quote.currency === target.currency &&
    quote.price_basis != null && quote.price_basis === target.budget_basis;
  const priceWithinBudget = comparable && quote.price! <= target.budget!;
  const hard_checks = {
    requirements: quote.mandatory_met === false ? 'mismatch' : quote.mandatory_met === true ? 'met' : 'unknown',
    availability: quote.availability === 'unavailable' ? 'mismatch' : quote.availability === 'confirmed' ? 'met' : 'unknown',
    budget: target.budget == null ? 'not_required' : !comparable ? 'unknown' : priceWithinBudget ? 'met' : 'mismatch',
    delivery: target.delivery_days == null ? 'not_required' : quote.delivery_days == null ? 'unknown' :
      quote.delivery_days <= target.delivery_days ? 'met' : 'mismatch',
    quantity: target.quantity == null ? 'not_required' : quote.available_quantity == null ? 'unknown' :
      quote.available_quantity >= target.quantity ? 'met' : 'mismatch',
  };
  const checks = Object.values(hard_checks);
  const mismatch = checks.includes('mismatch');
  const factors = {
    compatibility: quote.mandatory_met === true ? 100 : 0,
    price: priceWithinBudget ? 100 : 0,
    availability: hard_checks.availability === 'met' ? 100 : 0,
    delivery: hard_checks.delivery === 'met' ? 100 : 0,
    credibility,
  };
  const followup = mismatch ? null : hard_checks.availability === 'unknown' ? 'availability' :
    hard_checks.budget === 'unknown' || quote.price == null ? 'price' :
    hard_checks.delivery === 'unknown' ? 'delivery' :
    hard_checks.requirements === 'unknown' || hard_checks.quantity === 'unknown' ? 'requirements' : null;
  return { score: mismatch ? 0 : score(factors),
    status: mismatch ? 'requirement_mismatch' : !checks.includes('unknown') && quote.price != null &&
      Boolean(quote.currency) && quote.price_basis != null ? 'confirmed_match' : 'needs_review',
    factors, hard_checks, followup,
  };
}
