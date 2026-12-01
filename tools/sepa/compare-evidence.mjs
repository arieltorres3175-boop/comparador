const SOURCES = new Set(['SEPA', 'RAPPI', 'PEDIDOSYA']);
const DELIVERY_SOURCES = new Set(['RAPPI', 'PEDIDOSYA']);
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RELATIVE_TOLERANCE = 0.005;
const DEFAULT_ABSOLUTE_TOLERANCE_ARS = 1;

function validEan(value) {
  const text = String(value ?? '').trim();
  return /^\d{8,14}$/.test(text) && !/^0+$/.test(text);
}

function normalizeRetailer(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es-AR').replace(/[^a-z0-9]+/g, ' ').trim();
}

function parseTimestamp(value) {
  if (value instanceof Date) return value.getTime();
  const timestamp = Date.parse(String(value ?? ''));
  return Number.isFinite(timestamp) ? timestamp : null;
}

function priceMatches(a, b, relativeTolerance, absoluteTolerance) {
  const difference = Math.abs(a - b);
  return difference <= absoluteTolerance || difference / Math.max(a, b) <= relativeTolerance;
}

/**
 * Compares source snapshots without merging or averaging prices.
 *
 * branchMatchKey must be a verified canonical branch mapping shared by sources.
 * A matching delivery price only corroborates a physical SEPA price when the
 * SEPA observation is explicitly tagged as in_store.
 */
export function comparePriceEvidence(observations, {
  referenceAt = new Date().toISOString(),
  maxAgeHours = 24,
  relativeTolerance = DEFAULT_RELATIVE_TOLERANCE,
  absoluteToleranceArs = DEFAULT_ABSOLUTE_TOLERANCE_ARS,
} = {}) {
  const referenceTime = parseTimestamp(referenceAt);
  if (referenceTime == null) throw new Error('referenceAt debe ser una fecha válida.');
  if (!Array.isArray(observations)) throw new Error('observations debe ser una lista.');

  const maxAgeMs = maxAgeHours * 60 * 60 * 1000;
  const rejected = [];
  const groups = new Map();

  for (const raw of observations) {
    const source = String(raw?.source ?? '').toUpperCase();
    const ean = String(raw?.ean ?? '').trim();
    const price = Number(raw?.price);
    const observedTime = parseTimestamp(raw?.observedAt);
    const currency = String(raw?.currency ?? 'ARS').toUpperCase();
    const retailerKey = normalizeRetailer(raw?.retailerKey ?? raw?.retailer);
    const branchMatchKey = String(raw?.branchMatchKey ?? '').trim();

    if (!SOURCES.has(source)) {
      rejected.push({ reason: 'unsupported_source', source: source || null });
      continue;
    }
    if (!validEan(ean)) {
      rejected.push({ reason: 'ean_not_verified', source, ean: ean || null });
      continue;
    }
    if (!Number.isFinite(price) || price <= 0) {
      rejected.push({ reason: 'invalid_price', source, ean });
      continue;
    }
    if (currency !== 'ARS') {
      rejected.push({ reason: 'unsupported_currency', source, ean, currency });
      continue;
    }
    if (!retailerKey) {
      rejected.push({ reason: 'retailer_unmapped', source, ean });
      continue;
    }
    if (!branchMatchKey) {
      rejected.push({ reason: 'branch_unmapped', source, ean, retailerKey });
      continue;
    }
    if (raw.branchMatchVerified !== true) {
      rejected.push({ reason: 'branch_mapping_unverified', source, ean, retailerKey });
      continue;
    }
    if (observedTime == null || observedTime > referenceTime || referenceTime - observedTime > maxAgeMs) {
      rejected.push({ reason: 'stale_or_invalid_timestamp', source, ean });
      continue;
    }

    if (raw.sourceFresh === false || raw.sourceUpdatedToday === false) {
      rejected.push({ reason: 'source_not_fresh', source, ean });
      continue;
    }

    const key = [retailerKey, branchMatchKey, ean].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({
      source,
      ean,
      price,
      currency,
      observedAt: new Date(observedTime).toISOString(),
      retailerKey,
      retailer: raw.retailer ?? raw.retailerKey,
      branchMatchKey,
      branchName: raw.branchName ?? null,
      channel: raw.channel ?? (source === 'SEPA' ? 'unknown' : 'delivery'),
      productName: raw.productName ?? null,
    });
  }

  const comparisons = [...groups.values()].map((items) => {
    const bySource = new Map();
    for (const item of items) {
      const previous = bySource.get(item.source);
      if (!previous || Date.parse(item.observedAt) > Date.parse(previous.observedAt)) {
        bySource.set(item.source, item);
      }
    }
    const evidence = [...bySource.values()].sort((a, b) => a.source.localeCompare(b.source));
    const prices = evidence.map((item) => item.price);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const matches = evidence.length >= 2 &&
      priceMatches(min, max, relativeTolerance, absoluteToleranceArs);
    const sepaPhysical = evidence.find((item) =>
      item.source === 'SEPA' && item.channel === 'in_store'
    );
    const deliveryMatches = evidence.filter((item) => DELIVERY_SOURCES.has(item.source));
    const physicalPriceSupported = Boolean(
      matches && sepaPhysical && deliveryMatches.length > 0
    );
    const status = evidence.length < 2
      ? 'single_source'
      : matches
        ? (physicalPriceSupported ? 'corroborated_in_store' : 'cross_source_match')
        : 'price_divergence';

    return {
      retailerKey: evidence[0].retailerKey,
      retailer: evidence[0].retailer,
      branchMatchKey: evidence[0].branchMatchKey,
      branchName: evidence.find((item) => item.branchName)?.branchName ?? null,
      ean: evidence[0].ean,
      status,
      confidence: evidence.length >= 3 && matches
        ? 'high'
        : matches
          ? 'moderate'
          : 'unconfirmed',
      physicalPriceSupported,
      // Never average or replace source prices. When corroborated, SEPA's
      // physical-branch list price remains the displayed physical reference.
      suggestedPhysicalPrice: physicalPriceSupported ? sepaPhysical.price : null,
      priceRange: { min, max },
      evidence,
    };
  }).sort((a, b) => a.retailerKey.localeCompare(b.retailerKey) || a.ean.localeCompare(b.ean));

  return { comparisons, rejected };
}
