function parsePrice(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  let raw = String(value).trim().replace(/[^0-9,.-]/g, '');
  if (raw.includes(',') && raw.includes('.')) {
    raw = raw.lastIndexOf(',') > raw.lastIndexOf('.')
      ? raw.replace(/\./g, '').replace(',', '.')
      : raw.replace(/,/g, '');
  } else if (raw.includes(',')) {
    raw = /^\d{1,3}(,\d{3})+$/.test(raw) ? raw.replace(/,/g, '') : raw.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
    raw = raw.replace(/\./g, '');
  }
  const price = Number(raw);
  return Number.isFinite(price) && price > 0 ? price : null;
}

function offerAvailability(offer) {
  const value = offer?.availableQuantity ?? offer?.stock ?? null;
  if (value == null || value === '') return 'unknown';
  const stock = Number(value);
  if (!Number.isFinite(stock)) return 'unknown';
  return stock > 0 ? 'reported_in_stock' : 'reported_out_of_stock';
}

/** Audit-only live comparison: exact EAN only; unknown stock stays unknown. */
export function buildExactEanPriceComparisons(results = []) {
  const offers = [];
  for (const result of Array.isArray(results) ? results : []) {
    if (!result?.ok || !Array.isArray(result.matches)) continue;
    for (const match of result.matches) {
      const ean = String(match?.ean ?? '').trim();
      if (!/^\d{8,14}$/.test(ean) || !result.query || String(result.query).trim() !== ean) continue;
      if (result.store === 'Coto') {
        const price = parsePrice(match.price ?? match.rawPrice);
        if (price != null) offers.push({
          store: 'Coto', ean, name: match.name ?? null, price,
          availability: 'unknown',
          availabilityEvidence: 'El buscador público consultado no informa stock verificable.',
          source: 'Coto Digital, sucursal de referencia 200',
        });
        continue;
      }
      for (const seller of Array.isArray(match.sellers) ? match.sellers : []) {
        const price = parsePrice(seller.price);
        if (price == null) continue;
        offers.push({
          store: result.store, ean, name: match.name ?? null, price,
          availability: offerAvailability(seller),
          availabilityEvidence: seller.availableQuantity == null && seller.stock == null
            ? 'La respuesta pública no informa cantidad disponible.'
            : 'Disponibilidad según el campo publicado por el supermercado.',
          source: 'API pública de catálogo VTEX',
        });
      }
    }
  }
  const bestByStore = new Map();
  for (const offer of offers) {
    const key = `${offer.ean}:${offer.store}`;
    const previous = bestByStore.get(key);
    if (!previous || offer.price < previous.price) bestByStore.set(key, offer);
  }
  const groups = new Map();
  for (const offer of bestByStore.values()) {
    if (!groups.has(offer.ean)) groups.set(offer.ean, []);
    groups.get(offer.ean).push(offer);
  }
  return [...groups.entries()].filter(([, rows]) => rows.length >= 2).map(([ean, rows]) => {
    rows.sort((a, b) => a.price - b.price || a.store.localeCompare(b.store, 'es'));
    const lowest = rows[0].price;
    const highest = rows.at(-1).price;
    return {
      ean,
      productName: rows.find((row) => row.name)?.name ?? null,
      comparisonBasis: 'EAN exacto; precios publicados en consultas directas',
      offers: rows,
      lowestPublishedPrice: lowest,
      highestPublishedPrice: highest,
      spread: Number((highest - lowest).toFixed(2)),
      confirmedAvailableStores: rows.filter((row) => row.availability === 'reported_in_stock').map((row) => row.store),
      unknownAvailabilityStores: rows.filter((row) => row.availability === 'unknown').map((row) => row.store),
    };
  }).sort((a, b) => a.lowestPublishedPrice - b.lowestPublishedPrice || a.ean.localeCompare(b.ean));
}
