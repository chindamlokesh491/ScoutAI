import type { Listing } from './api';

export const LISTING_SCORE_THRESHOLD = 50;

export function visibleListings(listings: Listing[]) {
  return listings.filter(listing => listing.match_score != null && listing.match_score > LISTING_SCORE_THRESHOLD);
}

const referenceDomains = [
  'indiamart.com', 'justdial.com', 'tradeindia.com', 'alibaba.com', 'linkedin.com',
  'facebook.com', 'google.com', 'amazon.in', '99acres.com', 'magicbricks.com',
  'quora.com', 'reddit.com',
];

function isReference(listing: Listing) {
  if (listing.evidence?.source_type === 'directory') return true;
  try {
    const host = new URL(listing.source_url).hostname.replace(/\.$/, '');
    return referenceDomains.some(domain => host === domain || host.endsWith('.' + domain));
  } catch {
    return true;
  }
}

export function groupListings(listings: Listing[]) {
  const groups = {
    confirmed: [] as Listing[],
    leads: [] as Listing[],
    other: [] as Listing[],
    mismatches: [] as Listing[],
  };

  for (const listing of listings) {
    if (listing.status === 'requirement_mismatch') {
      groups.mismatches.push(listing);
    } else if (listing.status === 'confirmed_match' && listing.quote) {
      groups.confirmed.push(listing);
    } else if (!isReference(listing) && (
      listing.quote || listing.status === 'contacted' ||
      (listing.email && listing.evidence?.contact_source) ||
      (listing.phone && listing.evidence?.page_retrieved)
    )) {
      groups.leads.push(listing);
    } else {
      groups.other.push(listing);
    }
  }

  groups.confirmed.sort((a, b) => (b.match_score ?? -1) - (a.match_score ?? -1));
  groups.leads.sort((a, b) => Number(Boolean(b.quote)) - Number(Boolean(a.quote)));
  return groups;
}
