const MONEY = String.raw`(?:\\$\\s*)?([0-9][0-9.,]*)\\s*(?:ARS|pesos)?`;

function parseArs(raw) {
  if (!raw) return null;
  let value = String(raw).replace(/\\s/g, '');
  if (value.includes(',') && value.includes('.')) {
    value = value.lastIndexOf(',') > value.lastIndexOf('.')
      ? value.replace(/\\./g, '').replace(',', '.') : value.replace(/,/g, '');
  } else if (value.includes(',')) value = value.replace(',', '.');
  else if (/^\\d{1,3}(\\.\\d{3})+$/.test(value)) value = value.replace(/\\./g, '');
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function dateMatch(text) {
  const iso = text.match(/\\b(20\\d{2})-(\\d{2})-(\\d{2})\\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const local = text.match(/\\b([0-3]?\\d)[/.-]([01]?\\d)[/.-](20\\d{2})\\b/);
  if (!local) return null;
  const day = Number(local[1]), month = Number(local[2]), year = Number(local[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
}

/**
 * Extracts reviewable promotion candidates from official source text.
 * This is deliberately not a legal verifier: candidates always remain pending.
 */
export function interpretPromotionText(input, metadata = {}) {
  const text = String(input ?? '').replace(/\\s+/g, ' ').trim();
  if (!text) return [];
  const lower = text.toLocaleLowerCase('es-AR');
  const candidates = [];
  const add = (mechanic, value = null, match = null) => {
    const excerpt = (match ?? text).slice(0, 700);
    candidates.push({
      schemaVersion: 1,
      retailer: metadata.retailer ?? metadata.owner ?? null,
      sourceId: metadata.sourceId ?? null,
      sourceUrl: metadata.sourceUrl ?? null,
      observedAt: metadata.observedAt ?? new Date().toISOString(),
      mechanic,
      value,
      validFrom: dateMatch(excerpt),
      validThrough: dateMatch(excerpt.slice(Math.max(0, excerpt.search(/hasta|vigencia|válido|valido|desde/i)))) ?? dateMatch(text),
      paymentKeywords: [...new Set((lower.match(/mercado pago|mercadopago|modo|cuenta dni|cuenta dni|visa|mastercard|american express|tarjeta de débito|tarjeta de credito|tarjeta de crédito|banco [a-záéíóúñ]+/gi) ?? []).map(x => x.toLowerCase()))],
      minimumPurchaseArs: (() => { const m = excerpt.match(new RegExp('compra mínima[^.]{0,60}?' + MONEY, 'i')); return m ? parseArs(m[1]) : null; })(),
      capArs: (() => { const m = excerpt.match(new RegExp('(tope|reintegro máximo|devolución máxima)[^.]{0,60}?' + MONEY, 'i')); return m ? parseArs(m[2]) : null; })(),
      sourceExcerpt: excerpt,
      evidenceStatus: 'captured_candidate',
      reviewStatus: 'pending_legal_verification',
      calculatorEligible: false,
      missingChecks: ['complete_legal_terms','exact_validity','eligible_products_or_categories','payment_instrument','minimum_and_cap','geographic_scope','channel_and_branches','stacking_policy']
    });
  };
  const patterns = [
    [/\\b2\\s*x\\s*1\\b|segunda unidad sin cargo|lleva(?:s|te)?\\s+2\\s+paga(?:s)?\\s+1/i, 'two_for_one', 100],
    [/\\b3\\s*x\\s*2\\b|lleva(?:s|te)?\\s+3\\s+paga(?:s)?\\s+2/i, 'three_for_two', 100],
    [/segunda\\s+unidad[^.]{0,50}?(\\d{1,3})\\s*%/i, 'second_unit_percentage', null],
    [/(?:hasta\\s+)?(\\d{1,3})\\s*%[^.]{0,80}(?:descuento|ahorro|reintegro)/i, 'percentage_discount', null],
    [/(?:descuento|ahorro|reintegro)[^.]{0,80}(\\d{1,3})\\s*%/i, 'percentage_discount', null],
  ];
  for (const [pattern, mechanic, fixed] of patterns) {
    const match = text.match(pattern);
    if (match) add(mechanic, fixed ?? Number(match[1]), match[0]);
  }
  if (/reintegro|devolución|devolucion|cashback/i.test(lower) && !candidates.some(x => x.mechanic === 'percentage_discount')) {
    add('reimbursement', null, text);
  }
  if (/precio por unidad|\\$\\s*[0-9]/i.test(text)) add('price_or_catalog_reference', null, text);
  return candidates;
}
