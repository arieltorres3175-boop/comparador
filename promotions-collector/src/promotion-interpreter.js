const MONEY = /(?:\$\s*)?([0-9][0-9.,]*[0-9]|[0-9])\s*(?:ARS|pesos)?/;

function parseArs(raw) {
  if (!raw) return null;
  let value = String(raw).replace(/\s/g, '');
  if (value.includes(',') && value.includes('.')) {
    value = value.lastIndexOf(',') > value.lastIndexOf('.')
      ? value.replace(/\./g, '').replace(',', '.') : value.replace(/,/g, '');
  } else if (value.includes(',')) value = value.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(value)) value = value.replace(/\./g, '');
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function datesIn(text) {
  const found = [];
  const pattern = /\b(20\d{2})-(\d{2})-(\d{2})\b|\b([0-3]?\d)[/.-]([01]?\d)[/.-](20\d{2})\b/g;
  for (const match of text.matchAll(pattern)) {
    const year = Number(match[1] ?? match[6]);
    const month = Number(match[2] ?? match[5]);
    const day = Number(match[3] ?? match[4]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) continue;
    found.push([year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-'));
  }
  return [...new Set(found)];
}

const MONTH_NUMBERS = new Map([
  ['enero', 1], ['febrero', 2], ['marzo', 3], ['abril', 4], ['mayo', 5], ['junio', 6],
  ['julio', 7], ['agosto', 8], ['septiembre', 9], ['setiembre', 9], ['octubre', 10],
  ['noviembre', 11], ['diciembre', 12],
]);

function extractValidityBounds(text) {
  const dates = datesIn(text);
  let validFrom = dates.length > 1 ? dates[0] : null;
  const validThrough = dates.length ? dates[dates.length - 1] : null;
  if (!validFrom && validThrough) {
    const normalized = String(text ?? '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLocaleLowerCase('es-AR');
    const recurrence = normalized.match(/\\btodos\\s+los?\\s+(?:lunes|martes|miercoles|jueves|viernes|sabados?|domingos?)\\s+de\\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\\s+de\\s+(20\\d{2}))?/);
    if (recurrence) {
      const month = MONTH_NUMBERS.get(recurrence[1]);
      const year = Number(validThrough.slice(0, 4));
      if (month === Number(validThrough.slice(5, 7))) {
        validFrom = `${year}-${String(month).padStart(2, '0')}-01`;
      }
    }
  }
  return { validFrom, validThrough };
}

const WEEKDAYS = Object.freeze([
  [/lunes/gi, 1], [/martes/gi, 2], [/mi[eé]rcoles/gi, 3],
  [/jueves/gi, 4], [/viernes/gi, 5], [/s[aá]bado/gi, 6], [/domingo/gi, 7],
]);

function extractWeekdays(text) {
  const normalized = String(text ?? '').toLocaleLowerCase('es-AR')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const everyDay = /\btodos los dias\b|\bde lunes a domingo\b|\blunes a domingo\b|\bdiariamente\b/.test(normalized);
  const days = new Set(everyDay ? [1, 2, 3, 4, 5, 6, 7] : WEEKDAYS
    .filter(([pattern]) => new RegExp(pattern.source, pattern.flags.replace(/g/g, '')).test(text))
    .map(([, day]) => day));
  const names = [
    ['lunes', 1], ['martes', 2], ['miercoles', 3], ['jueves', 4],
    ['viernes', 5], ['sabado', 6], ['domingo', 7],
  ];
  for (const [startName, startDay] of names) {
    for (const [endName, endDay] of names) {
      if (endDay <= startDay) continue;
      const range = new RegExp(String.raw`\b(?:de\s+)?${startName}\s+a\s+${endName}\b`);
      if (range.test(normalized)) {
        for (let day = startDay; day <= endDay; day++) days.add(day);
      }
    }
  }
  const exclusions = [...normalized.matchAll(/\b(?:excepto|salvo|menos)\s+(?:los?\s+)?(lunes|martes|miercoles|jueves|viernes|sabados?|domingos?)\b/g)];
  for (const match of exclusions) {
    const excluded = names.find(([name]) => match[1].startsWith(name));
    if (excluded) days.delete(excluded[1]);
  }
  return [...days].sort((a, b) => a - b);
}

function extractCap(text) {
  if (/\b(?:sin\s+tope|sin\s+l[ií]mite\s+de\s+(?:reintegro|devoluci[oó]n)|no\s+tiene\s+tope)\b/i.test(text)) {
    return { status: 'unlimited', amount: null };
  }
  const match = text.match(new RegExp('(?:tope(?: de (?:reintegro|descuento|devoluci[oó]n))?|l[ií]mite de (?:reintegro|descuento|devoluci[oó]n))[^;\\n]{0,70}?' + MONEY.source, 'i'));
  return match ? { status: 'amount', amount: parseArs(match[1]) } : { status: 'unknown', amount: null };
}

function extractMinimum(text) {
  const match = text.match(/(?:compra\s+m[ií]nima|m[ií]nimo\s+de\s+compra|pago\s+m[ií]nimo|monto\s+m[ií]nimo|compras?\s+a\s+partir\s+de)[^;\n]{0,50}?(?:\$\s*)?([0-9][0-9.,]*[0-9]|[0-9])(?:\s*(?:ARS|pesos))?/i);
  return match ? parseArs(match[1]) : null;
}

function extractMinimumStatus(text, amount) {
  if (amount !== null) return 'amount';
  if (/sin\s+(?:compra\s+)?m[ií]nimo|no\s+requiere\s+(?:compra\s+)?m[ií]nima|sin\s+monto\s+m[ií]nimo|sin\s+compra\s+m[ií]nima/i.test(text)) return 'none';
  return 'unknown';
}

function extractChannel(text) {
  const online = /(?:exclusiv[oa]mente|exclusivo|s[oó]lo|solo).{0,25}online|v[aá]lido solo online/i.test(text);
  const inStore = /(?:exclusiv[oa]mente|s[oó]lo|solo|exclusivo).{0,35}(?:presencial|sucursal(?:es)?|tienda f[ií]sica)|l[ií]nea de cajas|cajas\s+de\s+los?\s+locales|\b(?:en|para|válido en|válida en)\s+(?:las?\s+)?(?:sucursales|locales|tiendas)\s+f[ií]sicas\b|\b(?:sucursales|locales|tiendas)\s+f[ií]sicas\b/i.test(text);
  if (online && !inStore) return 'online';
  if (inStore && !online) return 'in_store';
  if (online && inStore) return 'conflicting';
  return 'unknown';
}

function extractBenefitType(text) {
  if (/descuento\s+(?:inmediato|en el acto)|descuento en l[ií]nea de cajas|descuento en caja|se aplicar[aá].{0,35}en caja/i.test(text)) return 'instant_discount';
  if (/reintegro|devoluci[oó]n|cashback/i.test(text)) return 'reimbursement';
  return 'unknown';
}

function extractStacking(text) {
  const negative = /no\s+(?:es\s+)?(?:acumulable|acumulativ[oa]s?|cumulativ[oa]s?)|no\s+se\s+acumula/i.test(text);
  const positiveText = text.replace(/no\s+(?:es\s+)?(?:acumulable|acumulativ[oa]s?|cumulativ[oa]s?)|no\s+se\s+acumula/gi, ' ');
  const positive = /\bacumulable\b|se\s+acumula/i.test(positiveText);
  if (negative && positive) return 'conflicting';
  if (negative) return 'not_accumulative';
  if (positive) return 'accumulative';
  return 'unknown';
}

function extractPaymentModes(text) {
  const modes = [];
  if (/c[oó]digo\s+qr|\bqr\b/i.test(text)) modes.push('qr');
  if (/\bnfc\b|contactless|comunicaci[oó]n de campo cercano/i.test(text)) modes.push('nfc');
  if (/dinero\s+en\s+cuenta|saldo\s+en\s+cuenta/i.test(text)) modes.push('account_balance');
  if (/tarjeta\s+de\s+cr[eé]dito/i.test(text)) modes.push('credit_card');
  if (/tarjeta\s+de\s+d[eé]bito/i.test(text)) modes.push('debit_card');
  if (/tarjeta\s+prepaga/i.test(text)) modes.push('prepaid_card');
  if (/app|aplicaci[oó]n/i.test(text)) modes.push('app');
  return [...new Set(modes)];
}

function contextAroundMatch(text, match) {
  const matchText = typeof match === 'string' ? match : String(match?.text ?? match?.[0] ?? '');
  const position = typeof match === 'object' && Number.isInteger(match?.index)
    ? match.index
    : Math.max(0, text.indexOf(matchText));
  const endOfMatch = position + match[0].length;
  const separators = ['. ', ';', '\n'];
  let start = 0;
  let end = text.length;
  for (const separator of separators) {
    const previous = text.lastIndexOf(separator, position);
    if (previous >= 0) start = Math.max(start, previous + separator.length);
    const next = text.indexOf(separator, endOfMatch);
    if (next >= 0) end = Math.min(end, next);
  }
  return text.slice(start, end).trim();
}

function extractExclusions(text) {
  return [...text.matchAll(/(?:no incluye|excluye|excepto|no aplica a|no v[aá]lido para)\s+([^.;]{4,220})/gi)]
    .map((match) => match[1].trim())
    .filter((value, index, all) => all.indexOf(value) === index)
    .slice(0, 30);
}

function promotionCardContext(text, match) {
  // Match explicit card headings, not generic weekday mentions inside legal clauses.
  const heading = /\b(?:todos\s+los?\s+(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bados?|domingos?)\s+de\s+[a-záéíóúñ]+(?:\s+de\s+20\d{2})?|programando\s+la\s+entrega\b|del\s+\d{1,2}\s+al\s+\d{1,2}\s+de\s+[a-záéíóúñ]+(?:\s+de\s+20\d{2})?|legales\s+mercado\s+pago|legales\s+legales|(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bados?|domingos?)\s+\d{1,2}\s+y\s+\d{1,2}\s+de\s+[a-záéíóúñ]+(?:\s+de\s+20\d{2})?|(?:online|tiendas)\s*:\s*campaña\b)/gi;
  const markers = [...text.matchAll(heading)];
  const matchText = typeof match === 'string' ? match : String(match?.[0] ?? '');
  const position = typeof match === 'string' ? Math.max(0, text.indexOf(match)) : (match.index ?? 0);
  let previous = null;
  let next = null;
  for (const marker of markers) {
    if (marker.index <= position) previous = marker;
    else { next = marker; break; }
  }
  if (!previous) return null;
  const block = text.slice(previous.index, next?.index ?? text.length).trim();
  return block.length > matchText.length && block.length <= 20000 ? block : null;
}

export function interpretPromotionText(input, metadata = {}) {
  const text = String(input ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
  if (!text) return [];
  const lower = text.toLocaleLowerCase('es-AR');
  const candidates = [];
  const mechanicMentionCount = (text.match(/(?:\b\d{1,3}\s*%|\b2\s*x\s*1|\b3\s*x\s*2)/gi) ?? []).length;
  const percentageValues = [...text.matchAll(/\b(\d{1,3})\s*%/g)].map((item) => Number(item[1]));
  const isCarrefourLegal = String(metadata.owner ?? metadata.retailer ?? '').toLocaleLowerCase('es-AR') === 'carrefour';
  const repeatedSamePercentage = isCarrefourLegal
    && percentageValues.length > 1
    && new Set(percentageValues).size === 1
    && !/\b(?:2\s*x\s*1|3\s*x\s*2)\b/i.test(text);
  const add = (mechanic, value = null, match = null) => {
    if ((mechanic === 'percentage_discount' || mechanic === 'second_unit_percentage')
      && (!Number.isFinite(value) || value < 1 || value > 100)) return;
    // Repeated identical percentages in one retailer legal usually restate the same offer.
    // Keep the full legal block so adjacent conditions are not discarded.
    const matchText = typeof match === 'object' && match !== null ? match.text : match;
    const cardContext = match ? promotionCardContext(text, match) : null;
    const contextText = String(cardContext ?? (mechanicMentionCount <= 1 || repeatedSamePercentage ? text : (matchText ?? text))).replace(/\\s+/g, ' ').trim();
    const contextLower = contextText.toLocaleLowerCase('es-AR');
    const validity = extractValidityBounds(contextText);
    const contextWeekdays = extractWeekdays(contextLower);
    const contextPaymentKeywords = [...new Set((contextLower.match(/mercado pago|mercadopago|modo|cuenta dni|visa|mastercard|american express|tarjeta de d[eé]bito|tarjeta de cr[eé]dito|banco [a-záéíóúñ]+|personal pay|naranja x/gi) ?? []).map(x => x.toLowerCase()))];
    const contextPaymentModes = extractPaymentModes(contextLower);
    const contextMinimum = extractMinimum(contextText);
    const contextMinimumStatus = extractMinimumStatus(contextText, contextMinimum);
    const contextCap = extractCap(contextText);
    const contextChannel = extractChannel(contextText);
    const contextBenefitType = extractBenefitType(contextText);
    const contextStacking = extractStacking(contextText);
    const contextExclusions = extractExclusions(contextText);
    const checks = {
      completeLegalTerms: false,
      exactValidity: Boolean(validity.validFrom && validity.validThrough),
      eligibleProductsOrCategories: /productos?|categor[ií]as?|rubros?/i.test(contextText),
      paymentInstrument: contextPaymentKeywords.length > 0 || contextPaymentModes.length > 0,
      minimumAndCap: contextMinimumStatus !== 'unknown' && contextCap.status !== 'unknown',
      geographicScope: /argentina|sucursales|locales|caba|buenos aires|gba/i.test(contextText),
      channelAndBranches: contextChannel !== 'unknown' && contextChannel !== 'conflicting',
      stackingPolicy: ['accumulative', 'not_accumulative'].includes(contextStacking),
    };
    candidates.push({
      schemaVersion: 2,
      retailer: metadata.retailer ?? metadata.owner ?? null,
      sourceId: metadata.sourceId ?? null,
      sourceUrl: metadata.sourceUrl ?? null,
      observedAt: metadata.observedAt ?? new Date().toISOString(),
      mechanic,
      value,
      // A single legal date is commonly an expiry date, not a start date.
      // Do not fabricate a one-day validity window from it.
      validFrom: validity.validFrom,
      validThrough: validity.validThrough,
      selectedDate: /^20\d{2}-\d{2}-\d{2}$/.test(String(metadata.selectedDate ?? '')) ? metadata.selectedDate : null,
      weekdays: (() => {
        const explicitAllDays = /\btodos los dias\b|\bde lunes a domingo\b|\blunes a domingo\b|\bdiariamente\b/.test(contextLower.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
        const selectedDayIsValid = Number.isInteger(metadata.selectedWeekday) && metadata.selectedWeekday >= 1 && metadata.selectedWeekday <= 7;
        // Prefer a specific weekday stated in the promotion text over the UI tab
        // used to discover it. The selected tab is only a fallback for generic
        // page-wide copy (or a page listing all weekday labels without a clause).
        if (contextWeekdays.length > 0 && (contextWeekdays.length < 7 || explicitAllDays)) return contextWeekdays;
        return selectedDayIsValid ? [metadata.selectedWeekday] : contextWeekdays;
      })(),
      evidencePart: metadata.evidencePart ?? null,
      paymentKeywords: contextPaymentKeywords,
      paymentModes: contextPaymentModes,
      minimumPurchaseArs: contextMinimum,
      minimumPurchaseStatus: contextMinimumStatus,
      capStatus: contextCap.status,
      capArs: contextCap.amount,
      benefitType: contextBenefitType,
      channel: contextChannel,
      stackingPolicy: contextStacking,
      exclusions: contextExclusions,
      sourceExcerpt: contextText.slice(0, 700),
      evidenceStatus: 'captured_candidate',
      reviewStatus: 'pending_legal_verification',
      calculatorEligible: false,
      missingChecks: Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name),
    });
  };
  const patterns = [
    [/\b2\s*x\s*1\b|segunda unidad sin cargo|lleva(?:s|te)?\s+2\s+paga(?:s)?\s+1/i, 'two_for_one', 100],
    [/\b3\s*x\s*2\b|lleva(?:s|te)?\s+3\s+paga(?:s)?\s+2/i, 'three_for_two', 100],
    [/segunda\s+unidad[^;\\n]{0,50}?(\d{1,3})\s*%/i, 'second_unit_percentage', null],
    [/(\d{1,3})\s*%[^.]{0,50}segunda\s+unidad/i, 'second_unit_percentage', null],
    [/(?:hasta\s+)?(\d{1,3})\s*%[^.]{0,80}(?:descuento|ahorro|reintegro)/i, 'percentage_discount', null],
    [/(?:descuento|ahorro|reintegro)[^.]{0,80}(\d{1,3})\s*%/i, 'percentage_discount', null],
  ];
  for (const [pattern, mechanic, fixed] of patterns) {
    const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
    const globalPattern = new RegExp(pattern.source, flags);
    for (const match of text.matchAll(globalPattern)) {
      add(mechanic, fixed ?? Number(match[1]), { text: contextAroundMatch(text, match), index: match.index });
    }
  }
  if (/reintegro|devoluci[oó]n|cashback/i.test(lower) && !candidates.some(x => x.mechanic === 'percentage_discount')) add('reimbursement', null, text);
  if (/precio por unidad|\$\s*[0-9]/i.test(text)) add('price_or_catalog_reference', null, text);
  return candidates;
}
