import type { Listing, ListingRequest } from './api';

const referenceDomains = [
  'indiamart.com', 'justdial.com', 'tradeindia.com', 'alibaba.com', 'linkedin.com',
  'facebook.com', 'google.com', 'amazon.in', '99acres.com', 'magicbricks.com',
  'quora.com', 'reddit.com', 'exportersindia.com', 'youtube.com', 'youtu.be', 'instagram.com',
];
const commonWords = new Set([
  'a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with',
  'find', 'get', 'looking', 'need', 'want', 'require', 'required', 'source', 'sourcing',
  'procure', 'procurement', 'buy', 'purchase', 'lease', 'rent', 'rental', 'quote', 'quotation',
  'supplier', 'provider', 'vendor', 'option', 'configuration', 'budget', 'price', 'best', 'least',
]);
const buying = /\b(?:buy|purchase|procure|procurement|for sale|sales)\b/i;
const renting = /\b(?:rent|rental|rentals|lease|leasing|for hire)\b/i;

function isReference(listing: Listing) {
  if (listing.evidence?.source_type === 'directory') return true;
  try {
    const url = new URL(listing.source_url);
    if (!['https:', 'http:'].includes(url.protocol)) return true;
    const host = url.hostname.replace(/\.$/, '');
    return referenceDomains.some(domain => host === domain || host.endsWith('.' + domain));
  } catch {
    return true;
  }
}

function terms(text: string) {
  const normalized = text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/(\d)\s*(gb|tb|mb|bhk|kg)\b/g, '$1$2');
  return (normalized.match(/[\p{L}\p{N}]+/gu) ?? [])
    .map(word => word.length > 4 && word.endsWith('ies') ? word.slice(0, -3) + 'y' :
      word.length > 3 && /[^sui]s$/.test(word) ? word.slice(0, -1) : word)
    .filter(word => !commonWords.has(word));
}

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

function mentioned(text: string, evidence: Set<string>) {
  const keywords = terms(text);
  return keywords.length > 0 && keywords.every(word => evidence.has(word));
}

function offersTooLittle(required: string[], title: string) {
  const capacities = (text: string) => [...text.matchAll(/\b(\d+(?:\.\d+)?)\s*(GB|TB)\s*(?:of\s+)?(RAM|SSD|HDD)\b/gi)]
    .map(([, amount, unit, component]) => ({ component: component.toLowerCase(), gb: Number(amount) * (unit.toLowerCase() === 'tb' ? 1024 : 1) }));
  const advertised = capacities(title);
  return required.some(criterion => {
    if (/\b(?:max(?:imum)?|at most|no more than|up to|under|less than)\b/i.test(criterion)) return false;
    return capacities(criterion).some(target => {
      const sameComponent = advertised.filter(item => item.component === target.component);
      return sameComponent.length > 0 && sameComponent.every(item => item.gb < target.gb);
    });
  });
}

export type ListingLead = Listing & {
  sourceMatch: {
    required: string[]; preferences: string[]; location: string | null;
    requiredInTitle: number; titleMatches: number; offeringMatches: number;
  };
};

function matchSource(listing: Listing, request: ListingRequest): ListingLead | null {
  const workstream = request.plan?.find(item => item.category === listing.workstream) ??
    (request.plan?.length === 1 ? request.plan[0] : undefined);
  const objective = workstream?.objective || workstream?.task || request.title;
  const location = typeof request.requirements?.location === 'string' ? request.requirements.location : '';
  const locationTerms = new Set(terms(location));
  const intent = buying.test(objective) || renting.test(objective) ? objective : request.original_prompt;
  if (buying.test(intent) && !renting.test(intent) && renting.test(listing.name) && !buying.test(listing.name)) return null;
  if (renting.test(intent) && !buying.test(intent) && buying.test(listing.name) && !renting.test(listing.name)) return null;

  const goal = request.plan?.length === 1 ? request.title : objective;
  const offeringWords = (text: string) => terms(text).filter(word => !locationTerms.has(word) && /^\p{L}/u.test(word));
  const primary = offeringWords(goal);
  const offering = new Set(primary.length ? primary : offeringWords(workstream?.category || request.category || request.original_prompt));
  const title = new Set(terms(listing.name));
  const excerpt = new Set(terms(listing.evidence?.excerpt ?? ''));
  const source = new Set([...title, ...excerpt]);
  const mandatory = workstream?.mandatory ?? list(request.requirements?.mandatory);
  if (offersTooLittle(mandatory, listing.name)) return null;
  const titleMatches = [...offering].filter(word => title.has(word)).length;
  const offeringMatches = [...offering].filter(word => source.has(word)).length;
  const required = mandatory.filter(item => mentioned(item, source));
  const preferences = (workstream?.optional ?? list(request.requirements?.optional)).filter(item => mentioned(item, source));
  const local = mentioned(location, source) ? location : null;
  if (offeringMatches === 0 || (titleMatches === 0 && offeringMatches < offering.size && required.length === 0 && !local)) return null;

  const requiredInTitle = required.filter(item => mentioned(item, title)).length;
  return { ...listing, sourceMatch: { required, preferences, location: local, requiredInTitle, titleMatches, offeringMatches } };
}

export function groupListings(listings: Listing[], request?: ListingRequest) {
  const confirmed: Listing[] = [];
  const leads: ListingLead[] = [];

  for (const listing of listings) {
    if (listing.status === 'requirement_mismatch' || isReference(listing)) continue;
    if (listing.status === 'confirmed_match' && listing.quote) {
      confirmed.push(listing);
      continue;
    }
    const context = request ?? listing.request;
    const lead = context && matchSource(listing, context);
    if (lead) leads.push(lead);
  }

  confirmed.sort((a, b) => (b.match_score ?? -1) - (a.match_score ?? -1));
  leads.sort((a, b) => {
    const left = a.sourceMatch;
    const right = b.sourceMatch;
    return right.required.length - left.required.length ||
      right.requiredInTitle - left.requiredInTitle ||
      right.titleMatches - left.titleMatches ||
      Number(Boolean(right.location)) - Number(Boolean(left.location)) ||
      right.preferences.length - left.preferences.length ||
      right.offeringMatches - left.offeringMatches;
  });
  return { confirmed, leads };
}
