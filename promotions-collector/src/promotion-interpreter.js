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
  const addDate = (year, month, day) => {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return;
    found.push([year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-'));
  };
  const numeric = /\b(20\d{2})-(\d{2})-(\d{2})\b|\b([0-3]?\d)[/.-]([01]?\d)[/.-](20\d{2})\b/g;
  for (const match of text.matchAll(numeric)) {
    addDate(Number(match[1] ?? match[6]), Number(match[2] ?? match[5]), Number(match[3] ?? match[4]));
  }
  const months = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7,
    agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
  const named = /\b([0-3]?\d)\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+de\s+(20\d{2})\b/gi;
  for (const match of text.matchAll(named)) addDate(Number(match[3]), months[match[2].toLocaleLowerCase('es-AR')], Number(match[1]));
  return [...new Set(found)].sort();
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
  const match = text.match(new RegExp('(?:tope(?: de (?:reintegro|descuento|devoluci[oó]n))?|l[ií]mite de (?:reintegro|devoluci[oó]n))[^;\\n]{0,70}?' + MONEY.source, 'i'));
  return match ? { status: 'amount', amount: parseArs(match[1]) } : { status: 'unknown', amount: null };
}

function extractMinimum(text) {
  const match = text.match(/(?:compra\s+m[ií]nima|m[ií]nimo\s+de\s+compra|monto\s+m[ií]nimo|compras?\s+a\s+partir\s+de)[^;\n]{0,50}?(?:\$\s*)?([0-9][0-9.,]*[0-9]|[0-9])(?:\s*(?:ARS|pesos))?/i);
  return match ? parseArs(match[1]) : null;
}

function extractMinimumStatus(text, amount) {
  if (amount !== null) return 'amount';
  if (/sin\s+(?:compra\s+)?m[ií]nimo|no\s+requiere\s+(?:compra\s+)?m[ií]nima|sin\s+monto\s+m[ií]nimo|sin\s+compra\s+m[ií]nima/i.test(text)) return 'none';
  return 'unknown';
}

function extractChannel(text) {
  const online = /(?:exclusiv[oa]mente|exclusivo|s[oó]lo|solo).{0,25}online|v[aá]lido solo online/i.test(text);
  const inStore = /(?:exclusiv[oa]mente|s[oó]lo|solo|exclusivo).{0,35}(?:presencial|sucursal(?:es)?|tienda f[ií]sica)|l[ií]nea de cajas|\b(?:en|para|válido en|válida en)\s+(?:las?\s+)?(?:sucursales|locales|tiendas)\s+f[ií]sicas\b|\b(?:sucursales|locales|tiendas)\s+f[ií]sicas\b/i.test(text);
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
  const negative = /no\s+(?:es\s+)?acumulable|no\s+se\s+acumula/i.test(text);
  const positiveText = text.replace(/no\s+(?:es\s+)?acumulable|no\s+se\s+acumula/gi, ' ');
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

function isPromotionHeadingMatch(text, match) {
  const index = match.index ?? 0;
  const boundaries = [
    text.lastIndexOf('\\n', index) + 1,
    text.lastIndexOf('. ', index) + 2,
    text.lastIndexOf('; ', index) + 2,
  ];
  const start = Math.max(...boundaries);
  const nextPeriod = text.indexOf('.', index + match[0].length);
  const nextNewline = text.indexOf('\\n', index + match[0].length);
  const ends = [nextPeriod, nextNewline].filter(value => value >= 0);
  const end = ends.length ? Math.min(...ends) : text.length;
  const prefix = text.slice(start, index).trim();
  const suffix = text.slice(index + match[0].length, end).trim();
  return /^promo(?:ci[oó]n)?\\b/i.test(prefix)
    && /^(?:(?:de\\s+)?descuento|off)\\b/i.test(suffix);
}

function contextAroundMatch(text, match) {
  const position = match.index ?? 0;
  const endOfMatch = position + match[0].length;
  const promotionPattern = /(?:\\b\\d{1,3}\\s*%|\\b2\\s*x\\s*1|\\b3\\s*x\\s*2)/gi;
  const promotionMatches = [...text.matchAll(promotionPattern)].filter(item => !isPromotionHeadingMatch(text, item));
  const previousPromotion = promotionMatches.filter(item => item.index < position).at(-1);
  const nextPromotion = promotionMatches.find(item => item.index > position);
  const headingPattern = /(?:^|\\n)\\s*(?:\\(\\d+\\)|\\d+[.)]\\s|(?:promo(?:ci[oó]n)?|beneficio|oferta)\\b)[^\\n]*/gi;
  const previousHeadings = [...text.slice(0, position).matchAll(headingPattern)];
  const previousHeading = previousHeadings.at(-1);
  const heading = (line) => /^(?:\\(\\d+\\)|\\d+[.)]\\s|(?:promo(?:ci[oó]n)?|beneficio|oferta)\\b)/i.test(line.trim())
    || (line.trim().length > 0 && line.trim().length <= 140
      && /^[A-ZÁÉÍÓÚÜÑ0-9 .,:()%-]+$/.test(line.trim())
      && /PROMO|BENEFICIO|OFERTA|DESCUENTO|LEGALES/.test(line.trim()));
  let priorSentenceStart = 0;
  if (previousPromotion) {
    const afterPrevious = previousPromotion.index + previousPromotion[0].length;
    const period = text.indexOf('. ', afterPrevious);
    const newline = text.indexOf('\\n', afterPrevious);
    const boundaries = [period >= 0 ? period + 2 : -1, newline >= 0 ? newline + 1 : -1].filter(value => value >= 0);
    if (boundaries.length) priorSentenceStart = Math.min(...boundaries);
  }
  const blockStart = previousHeading
    ? (text.indexOf('\\n', previousHeading.index + previousHeading[0].length) + 1 || previousHeading.index)
    : priorSentenceStart;
  const lineStart = text.lastIndexOf('\\n', position) + 1;
  const nextLineBreak = text.indexOf('\\n', endOfMatch);
  const lineEnd = nextLineBreak < 0 ? text.length : nextLineBreak;
  const start = Math.max(lineStart, blockStart);
  if (lineStart === 0 && lineEnd === text.length) {
    const end = nextPromotion
      ? (text.lastIndexOf('. ', nextPromotion.index) + 1 || nextPromotion.index)
      : text.length;
    return text.slice(start, Math.max(start, end)).trim();
  }
  let end = lineEnd;
  let cursor = lineEnd < text.length ? lineEnd + 1 : text.length;
  const maxEnd = Math.min(nextPromotion ? nextPromotion.index : text.length, text.length, start + 2200);
  while (cursor < maxEnd) {
    const nextBreak = text.indexOf('\\n', cursor);
    const candidateEnd = nextBreak < 0 ? maxEnd : Math.min(nextBreak, maxEnd);
    const line = text.slice(cursor, candidateEnd).trim();
    if (!line || heading(line)) break;
    end = candidateEnd;
    cursor = candidateEnd < text.length ? candidateEnd + 1 : text.length;
  }
  return text.slice(start, Math.min(end, maxEnd)).trim();
}

function extractExclusions(text) {
  return [...text.matchAll(/(?:no incluye|excluye|excepto|no aplica a|no v[aá]lido para)\s+([^.;]{4,220})/gi)]
    .map((match) => match[1].trim())
    .filter((value, index, all) => all.indexOf(value) === index)
    .slice(0, 30);
}

export function interpretPromotionText(input, metadata = {}) {
  const text = String(input ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
  if (!text) return [];
  const lower = text.toLocaleLowerCase('es-AR');
  const candidates = [];
  const mechanicMentionCount = (text.match(/(?:\b\d{1,3}\s*%|\b2\s*x\s*1|\b3\s*x\s*2)/gi) ?? []).length;
  const add = (mechanic, value = null, match = null) => {
    const contextText = String(match ?? text).replace(/\s+/g, ' ').trim();
    const contextLower = contextText.toLocaleLowerCase('es-AR');
    const contextDates = datesIn(contextText);
    const contextWeekdays = extractWeekdays(contextLower);
    const paymentEvidenceText = contextLower.replace(/(?:no\s+aplica|no\s+v[aá]lid[oa]|excluye|excepto)[^\.\n]{0,260}(?:mercado\s*pago|mercadopago)[^\.\n]*/gi, ' ');
    const contextPaymentKeywords = [...new Set((paymentEvidenceText.match(/mercado pago|mercadopago|modo|cuenta dni|visa|mastercard|american express|tarjeta de d[eé]bito|tarjeta de cr[eé]dito|banco [a-záéíóúñ]+|personal pay|naranja x/gi) ?? []).map(x => x.toLowerCase()))];
    const contextPaymentModes = extractPaymentModes(contextLower);
    const contextMinimum = extractMinimum(contextText);
    const contextMinimumStatus = extractMinimumStatus(contextText, contextMinimum);
    const contextCap = extractCap(contextText);
    const contextChannel = extractChannel(contextText);
    const contextBenefitType = extractBenefitType(contextText);
    const contextStacking = extractStacking(contextText);
    const contextPaymentPolicy = /(?:no\s+aplica[^.]{0,240}mercado\s*pago|no\s+v[aá]lid[oa][^.]{0,160}mercado\s*pago|excluye[^.]{0,120}mercado\s*pago)/i.test(contextText)
      ? 'conflicting' : 'unambiguous';
    const contextExclusions = extractExclusions(contextText);
    if (mechanic === 'percentage_discount' && (!Number.isFinite(value) || value < 1 || value > 100)) return;
    const checks = {
      completeLegalTerms: false,
      exactValidity: contextDates.length > 0,
      eligibleProductsOrCategories: /productos?|categor[ií]as?|rubros?/i.test(contextText),
      paymentInstrument: contextPaymentKeywords.length > 0 || contextPaymentModes.length > 0,
      paymentConditions: contextPaymentPolicy === 'unambiguous',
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
      validFrom: contextDates.length > 1 ? contextDates[0] : null,
      validThrough: contextDates.length > 1 ? contextDates[contextDates.length - 1] : contextDates[0] ?? null,
      selectedDate: /^20\d{2}-\d{2}-\d{2}$/.test(String(metadata.selectedDate ?? '')) ? metadata.selectedDate : null,
      weekdays: Number.isInteger(metadata.selectedWeekday) && metadata.selectedWeekday >= 1 && metadata.selectedWeekday <= 7 ? [metadata.selectedWeekday] : contextWeekdays,
      evidencePart: metadata.evidencePart ?? null,
      paymentKeywords: contextPaymentKeywords,
      paymentModes: contextPaymentModes,
      paymentPolicy: contextPaymentPolicy,
      minimumPurchaseArs: contextMinimum,
      minimumPurchaseStatus: contextMinimumStatus,
      capStatus: contextCap.status,
      capArs: contextCap.amount,
      benefitType: contextBenefitType,
      channel: contextChannel,
      stackingPolicy: contextStacking,
      exclusions: contextExclusions,
      sourceExcerpt: String(match ?? text).slice(0, 700),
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
    [/(?:hasta\s+)?(?<![\d.,])(\d{1,3})\s*%[^.]{0,80}(?:descuento|ahorro|reintegro)/i, 'percentage_discount', null],
    [/(?:descuento|ahorro|reintegro)[^.]{0,80}?(?<![\d.,])(\d{1,3})\s*%/i, 'percentage_discount', null],
  ];
  for (const [pattern, mechanic, fixed] of patterns) {
    const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
    const globalPattern = new RegExp(pattern.source, flags);
    for (const match of text.matchAll(globalPattern)) {
      const lineStart = text.lastIndexOf('\n', match.index) + 1;
      const lineEnd = text.indexOf('\n', match.index);
      const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd).trim();
      if (/^(?:promo(?:ci[oó]n)?|beneficio|oferta)\b/i.test(line)) continue;
      add(mechanic, fixed ?? Number(match[1]), contextAroundMatch(text, match));
    }
  }
  if (/reintegro|devoluci[oó]n|cashback/i.test(lower) && !candidates.some(x => x.mechanic === 'percentage_discount')) add('reimbursement', null, text);
  if (/precio por unidad|\$\s*[0-9]/i.test(text)) add('price_or_catalog_reference', null, text);
  return candidates;
}
