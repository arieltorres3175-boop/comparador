const ALLOWED_HOSTS = new Set(['carrefour.com.ar', 'www.carrefour.com.ar', 'folletos.carrefour.com.ar']);

function officialLegalUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !ALLOWED_HOSTS.has(url.hostname.toLowerCase()) || url.username || url.password) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_[a-z0-9_]+|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    url.hostname = url.hostname.toLowerCase();
    return url.toString().replace(/\\/$/, '') || url.origin;
  } catch {
    return null;
  }
}

/**
 * Links a banner only to captured legal evidence whose official href matches
 * the banner's own legalUrl exactly after conservative URL normalization.
 * This is provenance, not legal verification: it never authorizes a discount.
 */
export function associateCarrefourLegalEvidence(promotions = [], legalEvidence = []) {
  const indexed = new Map();
  for (const evidence of legalEvidence) {
    const key = officialLegalUrl(evidence?.href);
    if (!key) continue;
    const entries = indexed.get(key) ?? [];
    entries.push(evidence);
    indexed.set(key, entries);
  }

  return promotions.map((promotion) => {
    const legalUrl = officialLegalUrl(promotion?.legalUrl);
    if (!legalUrl) {
      return { ...promotion, legalAssociation: { status: 'missing_or_untrusted_link', legalUrl: null, evidence: [] } };
    }
    const matches = indexed.get(legalUrl) ?? [];
    if (matches.length === 0) {
      return { ...promotion, legalAssociation: { status: 'declared_link_not_captured', legalUrl, evidence: [] } };
    }
    if (matches.length !== 1) {
      return { ...promotion, legalAssociation: { status: 'ambiguous_multiple_evidence_blocks', legalUrl, evidence: matches } };
    }
    const evidence = matches[0];
    const legalText = typeof evidence.legalText === 'string' ? evidence.legalText.trim() : '';
    if (legalText.length === 0) {
      return {
        ...promotion,
        legalAssociation: {
          status: 'legal_document_located_full_capture_required',
          legalUrl,
          evidence: [{ href: legalUrl, trigger: evidence.trigger ?? null, legalText: '' }],
          nextStep: 'fetch_all_pages_and_extract_complete_document',
          verificationRequired: true,
        },
      };
    }
    return {
      ...promotion,
      legalAssociation: {
        status: 'linked_not_verified',
        legalUrl,
        evidence: [{
          href: legalUrl,
          trigger: evidence.trigger ?? null,
          legalText,
        }],
        verificationRequired: true,
      },
    };
  });
}
