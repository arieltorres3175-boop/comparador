const MONEY = /(?:\$\s*)?([0-9][0-9.,]*[0-9]|[0-9])\s*(?:ARS|pesos)?/;

function parseArs(raw) {
  if (!raw) return null;
  let value = String(raw).replace(/\s/g, '').replace(/[.,]+$/, '');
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
  const explicitMonths = new Set(found.map((value) => value.slice(0, 7)));
  const monthYear = /\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+(?:de\s+)?(20\d{2})\b/gi;
  for (const match of text.matchAll(monthYear)) {
    const month = months[match[1].toLocaleLowerCase('es-AR')];
    const year = Number(match[2]);
    const key = `${year}-${String(month).padStart(2, '0')}`;
    if (explicitMonths.has(key)) continue;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    addDate(year, month, 1);
    addDate(year, month, lastDay);
  }
  return [...new Set(found)].sort();
}

const WEEKDAYS = Object.freeze([
  [/lunes/gi, 1], [/martes/gi, 2], [/mi[eé]rcoles/gi, 3],
  [/jueves/gi, 4], [/viernes/gi, 5], [/s[aá]bado/gi, 6], [/domingo/gi, 7],
]);

function extractWeekdays(text) {
  const normalized = String(text ?? '').toLocaleLowerCase('es-AR')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const everyDay = /\btodos los dias\b|\bde lunes a domingo\b|\blunes a domingo\b|\bdiariamente\b|\bl\s+m\s+m\s+j\s+v\s+s\s+d\b/.test(normalized);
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
      const range = new RegExp(String.raw`\b(?:de\s+)?${startName}s?\s+a\s+${endName}s?\b`);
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
  const match = text.match(/(?:tope(?: de (?:reintegro|descuento|devoluci[oó]n))?|l[ií]mite de (?:reintegro|devoluci[oó]n))[^;\n]{0,120}?(?:\$\s*([0-9][0-9.,]*[0-9]|[0-9])|([0-9][0-9.,]*[0-9]|[0-9])\s*(?:ARS|pesos))/i);
  const amount = match ? parseArs(match[1] ?? match[2]) : null;
  return amount !== null ? { status: 'amount', amount } : { status: 'unknown', amount: null };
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
  const inStore = /(?:exclusiv[oa]mente|s[oó]lo|solo|exclusivo).{0,35}(?:presencial|sucursal(?:es)?|tienda f[ií]sica)|l[ií]nea de cajas|cajas de los locales|\ben locales de\b|\bsucursales\b|\b(?:en|para|válido en|válida en)\s+(?:las?\s+)?(?:sucursales|locales|tiendas)\s+f[ií]sicas\b|\b(?:sucursales|locales|tiendas)\s+f[ií]sicas\b/i.test(text);
  if (online && !inStore) return 'online';
  if (inStore && !online) return 'in_store';
  if (online && inStore) return 'conflicting';
  return 'unknown';
}

function extractBenefitType(text) {
  if (/descuento\s+(?:inmediato|en el acto)|descuento en l[ií]nea de cajas|descuento en caja|se aplicar[aá].{0,35}en caja|aplicable en el acto|aplicado en el acto|se realizar[aá] en l[ií]nea de cajas/i.test(text)) return 'instant_discount';
  if (/reintegro|devoluci[oó]n|cashback/i.test(text)) return 'reimbursement';
  return 'unknown';
}

function extractFinancingTerms(text) {
  const installmentMatch = text.match(/\b(\d{1,2})\s+cuotas?\b/i);
  const explicitNoInterest = /sin\s+inter[eé]s|inter[eé]s\s+0\s*%(?![0-9])/i.test(text);
  const hasFinancingRate = /\b(?:CFTNA|CFT(?:EA)?|TNA|TEA)\b/i.test(text);
  if (!installmentMatch && !explicitNoInterest && !hasFinancingRate) return null;
  const rate = (label) => {
    const expression = new RegExp('\\b' + label + '\\b[^0-9]{0,80}([0-9]+(?:,[0-9]+)?)\\s*%', 'gi');
    const matches = [...text.matchAll(expression)];
    if (matches.length) return Number(matches[matches.length - 1][1].replace(',', '.'));
    if (label === 'TNA' || label === 'TEA') {
      const combinedRate = text.match(/tasa\s+fija\s+nominal\s+y\s+efectiva\s+anual[^0-9]{0,30}([0-9]+(?:,[0-9]+)?)\s*%/i);
      if (combinedRate) return Number(combinedRate[1].replace(',', '.'));
    }
    return null;
  };
  const cftFromExpandedLabel = text.match(/costo\s+financiero\s+total\s+efectivo\s+anual[^0-9]{0,30}([0-9]+(?:,[0-9]+)?)\s*%/i);
  const tnaPercent = rate('TNA');
  const teaPercent = rate('TEA');
  const cftPercent = rate('CFT(?:EA)?') ?? (cftFromExpandedLabel ? Number(cftFromExpandedLabel[1].replace(',', '.')) : null);
  const cftnaPercent = rate('CFTNA');
  const reportedRates = [tnaPercent, teaPercent, cftPercent, cftnaPercent].filter(value => value !== null);
  const hasPositiveRate = reportedRates.some(value => value > 0);
  const allReportedRatesAreZero = reportedRates.length > 0 && reportedRates.every(value => value === 0);
  const interestType = hasPositiveRate
    ? 'interest_or_ambiguous'
    : explicitNoInterest || allReportedRatesAreZero
      ? 'no_interest'
      : /inter[eé]s/i.test(text) ? 'interest_or_ambiguous' : 'unknown';
  return {
    installmentCount: installmentMatch ? Number(installmentMatch[1]) : null,
    interestType,
    tnaPercent,
    teaPercent,
    cftPercent,
    cftnaPercent,
  };
}

function extractMaximum(text) {
  const match = text.match(/(?:entre|a\s+partir\s+de|desde|compras?\s+a\s+partir\s+de)\s*\$?\s*[0-9][0-9.,]*\s*(?:y|a|hasta)\s*\$?\s*([0-9][0-9.,]*)/i);
  return match ? parseArs(match[1]) : null;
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

function eligiblePaymentText(text) {
  // Payment instruments mentioned only as exclusions are not eligible tender.
  return String(text ?? '')
    .split(/\bEXCLUSIONES?\s*:/i)[0]
    .replace(/(?:no\s+aplica(?:\s+a)?|no\s+v[aá]lid[oa]s?\s+para|no\s+ser[aá]n?\s+aplicad[oa]s?|excluye(?:n)?)\b[^.;\n]{0,240}/gi, ' ')
    .trim();
}

function extractPaymentModes(text) {
  const modes = [];
  if (/c[oó]digo\s+qr|\bqr\b/i.test(text)) modes.push('qr');
  if (/\bnfc\b|contactless|comunicaci[oó]n de campo cercano/i.test(text)) modes.push('nfc');
  if (/dinero\s+en\s+cuenta|saldo\s+en\s+cuenta/i.test(text)) modes.push('account_balance');
  if (/tarjetas?\s+de\s+cr[eé]dito/i.test(text)) modes.push('credit_card');
  if (/tarjetas?\s+de\s+(?:cr[eé]dito\s+y\s+)?d[eé]bito/i.test(text)) modes.push('debit_card');
  if (/tarjeta\s+prepaga/i.test(text)) modes.push('prepaid_card');
  if (/\btransferencia\b/i.test(text)) modes.push('transfer');
  if (/app|aplicaci[oó]n/i.test(text)) modes.push('app');
  return [...new Set(modes)];
}

function contextAroundMatch(text, match) {
  const position = match.index ?? 0;
  const lines = text.split('\n');
  let offset = 0;
  let previousHeading = -1;
  let nextHeading = -1;
  const isHeading = (line) => {
    const value = line.trim();
    if (/^#{1,6}\s+\S/.test(value)) return true;
    return value.length >= 4 && value.length <= 100 &&
      /[A-ZÁÉÍÓÚÑ]/.test(value) && value === value.toLocaleUpperCase('es-AR') &&
      !/[.!?;:]$/.test(value) && !/^\d/.test(value);
  };
  for (const line of lines) {
    const start = offset;
    const end = start + line.length;
    if (isHeading(line)) {
      if (start <= position) previousHeading = start;
      else if (nextHeading < 0) nextHeading = start;
    }
    offset = end + 1;
  }
  if (previousHeading >= 0) {
    return text.slice(previousHeading, nextHeading >= 0 ? nextHeading : text.length).trim();
  }
  const endOfMatch = position + match[0].length;
  let start = 0;
  let end = text.length;
  for (const separator of [';', '\n']) {
    const previous = text.lastIndexOf(separator, position);
    if (previous >= 0) start = Math.max(start, previous + separator.length);
    const next = text.indexOf(separator, endOfMatch);
    if (next >= 0) end = Math.min(end, next);
  }
  // A dot followed by a space is not always a sentence boundary in ARS text:
  // "$50.000 a $149.000" must remain one purchase range.
  const sentenceBoundaries = [...text.matchAll(/(?<![\d.])\.\s+(?=[A-ZÁÉÍÓÚÑ¿¡])/g)]
    .map((match) => (match.index ?? 0) + 1);
  const previousSentence = sentenceBoundaries.filter((boundary) => boundary <= position).at(-1);
  const nextSentence = sentenceBoundaries.find((boundary) => boundary >= endOfMatch);
  if (previousSentence !== undefined) start = Math.max(start, previousSentence + 1);
  if (nextSentence !== undefined) end = Math.min(end, nextSentence - 1);
  const followingText = text.slice(end, Math.min(text.length, end + 1000));
  if (/^(?:la\s+)?promoci[oó]n\s+v[aá]lida|^v[aá]lido\b/i.test(followingText.replace(/^[.;\s]+/, '')) ||
      /beneficio\s+v[aá]lido|promoci[oó]n\s+v[aá]lida|no\s+aplica[^.]{0,160}mercado\s*pago|no\s+v[aá]lido[^.]{0,160}mercado\s*pago|excluye[^.]{0,120}mercado\s*pago/i.test(followingText)) {
    const lower = text.toLocaleLowerCase('es-AR');
    const nextMarkers = ['programando la entrega', 'comprando en:', 'todos los lunes', 'todos los martes',
      'todos los miércoles', 'todos los miercoles', 'todos los jueves', 'todos los viernes',
      'todos los sábados', 'todos los sabados', 'todos los domingos'];
    const nextMarkerPositions = nextMarkers.map(marker => lower.indexOf(marker, end + 1)).filter(index => index >= 0);
    end = nextMarkerPositions.length ? Math.min(...nextMarkerPositions) : Math.min(text.length, end + 1000);
  }
  return text.slice(start, end).trim();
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
    const installmentMentions = (text.match(/\b\d{1,2}\s+cuotas?\b/gi) ?? []).length;
    const contextText = String(metadata.legalBlockComplete === true ? text : mechanic === 'installments' ? (installmentMentions <= 1 ? text : (match ?? text)) : mechanicMentionCount > 1 ? (match ?? text) : text).replace(/\s+/g, ' ').trim();
    const contextLower = contextText.toLocaleLowerCase('es-AR');
    const contextDates = datesIn(contextText);
    const detectedWeekdays = extractWeekdays(contextLower);
    const contextWeekdays = detectedWeekdays.length ? detectedWeekdays : contextDates.length === 1
      ? [new Date(`${contextDates[0]}T00:00:00Z`).getUTCDay() || 7] : [];
    const eligiblePaymentLower = eligiblePaymentText(contextLower);
    const contextPaymentKeywords = [...new Set((eligiblePaymentLower.match(/mercado pago|mercadopago|modo|cuenta dni|tarjeta tci|coto tci|visa|mastercard|american express|tarjeta de d[eé]bito|tarjeta de cr[eé]dito|banco [a-záéíóúñ]+|personal pay|naranja x/gi) ?? []).map(x => x.toLowerCase()))];
    const contextPaymentModes = extractPaymentModes(eligiblePaymentLower);
    const contextMinimum = extractMinimum(contextText);
    const contextMaximum = extractMaximum(contextText);
    const financingTerms = extractFinancingTerms(contextText);
    const contextMinimumStatus = extractMinimumStatus(contextText, contextMinimum);
    const contextCap = mechanic === 'installments'
      ? { status: 'not_applicable', amount: null }
      : extractCap(contextText);
    const contextChannel = extractChannel(contextText);
    const contextBenefitType = extractBenefitType(contextText);
    const contextStacking = extractStacking(contextText);
    const excludedPaymentMentions = /(?:no\s+aplica|no\s+v[aá]lid[oa]s?\s+para|excluye)[^.;\n]{0,240}mercado\s*pago/i.test(contextText);
    const contextPaymentPolicy = excludedPaymentMentions && contextPaymentKeywords.includes('mercado pago')
      ? 'conflicting' : 'unambiguous';
    const audience = /(?:usuarios|clientes)\s+de\s+mercado\s*pago[^.]{0,180}(?:hubieren|hayan)[^.]{0,80}comunicaci[oó]n|que\s+hubieren\s+recibido\s+la\s+presente\s+comunicaci[oó]n/i.test(contextText)
      ? 'communication_recipients_only' : 'general_or_not_stated';
    const contextExclusions = extractExclusions(contextText);
    if (mechanic === 'percentage_discount' && (!Number.isFinite(value) || value < 1 || value > 100)) return;
    const checks = {
      completeLegalTerms: metadata.legalBlockComplete === true && contextText.length >= 80,
      exactValidity: contextDates.length > 0,
      eligibleProductsOrCategories: /productos?|categor[ií]as?|rubros?/i.test(contextText),
      paymentInstrument: contextPaymentKeywords.length > 0 || contextPaymentModes.length > 0,
      paymentConditions: contextPaymentPolicy === 'unambiguous',
      minimumAndCap: contextMinimumStatus !== 'unknown' && (mechanic === 'installments' || contextCap.status !== 'unknown'),
      geographicScope: /argentina|sucursales|locales|caba|buenos aires|gba/i.test(contextText),
      channelAndBranches: contextChannel !== 'unknown' && contextChannel !== 'conflicting',
      stackingPolicy: ['accumulative', 'not_accumulative'].includes(contextStacking),
    };
    const excerpt = contextText.slice(0, Number(metadata.maxExcerptLength ?? 1200));
    // Multiple regex patterns can describe the same percentage in one legal
    // clause (e.g. "20% de descuento"). Keep one evidence-backed candidate.
    if (candidates.some((candidate) => candidate.mechanic === mechanic &&
        candidate.value === value && candidate.sourceExcerpt === excerpt)) return;
    candidates.push({
      schemaVersion: 2,
      retailer: metadata.retailer ?? metadata.owner ?? null,
      sourceId: metadata.sourceId ?? null,
      sourceUrl: metadata.sourceUrl ?? null,
      legalTitle: metadata.legalTitle ?? null,
      observedAt: metadata.observedAt ?? new Date().toISOString(),
      mechanic,
      value,
      installmentCount: financingTerms?.installmentCount ?? null,
      financingTerms,
      maximumPurchaseArs: contextMaximum,
      validFrom: contextDates.length > 1 ? contextDates[0] : null,
      validThrough: contextDates.length > 1 ? contextDates[contextDates.length - 1] : contextDates[0] ?? null,
      selectedDate: /^20\d{2}-\d{2}-\d{2}$/.test(String(metadata.selectedDate ?? '')) ? metadata.selectedDate : null,
      weekdays: Number.isInteger(metadata.selectedWeekday) && metadata.selectedWeekday >= 1 && metadata.selectedWeekday <= 7 ? [metadata.selectedWeekday] : contextWeekdays,
      evidencePart: metadata.evidencePart ?? null,
      paymentKeywords: contextPaymentKeywords,
      paymentModes: contextPaymentModes,
      paymentPolicy: contextPaymentPolicy,
      audience,
      minimumPurchaseArs: contextMinimum,
      minimumPurchaseStatus: contextMinimumStatus,
      capStatus: contextCap.status,
      capArs: contextCap.amount,
      benefitType: contextBenefitType,
      channel: contextChannel,
      stackingPolicy: contextStacking,
      exclusions: contextExclusions,
      sourceExcerpt: excerpt,
      evidenceStatus: 'captured_candidate',
      reviewStatus: 'pending_legal_verification',
      calculatorEligible: false,
      missingChecks: Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name),
    });
  };
  const patterns = [
    [/\b2\s*x\s*1\b|segunda unidad sin cargo|lleva(?:s|te)?\s+2\s+paga(?:s)?\s+1/i, 'two_for_one', 100],
    [/\b3\s*x\s*2\b|lleva(?:s|te)?\s+3\s+paga(?:s)?\s+2/i, 'three_for_two', 100],
    [/segunda\s+unidad[^;\n]{0,50}?(\d{1,3})\s*%/i, 'second_unit_percentage', null],
    [/(\d{1,3})\s*%[^.]{0,50}segunda\s+unidad/i, 'second_unit_percentage', null],
    [/(?:hasta\s+)?(?<![\d.,])(\d{1,3})\s*%[^.]{0,80}(?:descuento|ahorro|reintegro)/i, 'percentage_discount', null],
    [/(?:descuento|ahorro|reintegro)[^.]{0,80}?(?<![\d.,])(\d{1,3})\s*%/i, 'percentage_discount', null],
  ];
  for (const [pattern, mechanic, fixed] of patterns) {
    const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
    const globalPattern = new RegExp(pattern.source, flags);
    for (const match of text.matchAll(globalPattern)) {
      add(mechanic, fixed ?? Number(match[1]), contextAroundMatch(text, match));
    }
  }
  for (const match of text.matchAll(/\b(\d{1,2})\s+cuotas?\b/gi)) {
    const contextText = contextAroundMatch(text, match);
    const terms = extractFinancingTerms(contextText);
    if (!terms) continue;
    add('installments', null, contextText);
  }
  // Some official legal blocks state zero financing rates and a purchase
  // minimum but omit the installment count. Preserve the financing benefit
  // without inventing a number of installments.
  if (!candidates.some((candidate) => candidate.mechanic === 'installments')) {
    for (const match of text.matchAll(/\b(?:CFTNA|CFT(?:EA)?|TNA|TEA)\b[^.;]{0,50}\b0(?:,00)?\s*%/gi)) {
      const contextText = contextAroundMatch(text, match);
      if (extractFinancingTerms(contextText)) add('installments', null, contextText);
    }
  }
  if (/reintegro|devoluci[oó]n|cashback/i.test(lower) && !candidates.some(x => x.mechanic === 'percentage_discount')) add('reimbursement', null, text);
  if (/precio por unidad|\$\s*[0-9]/i.test(text)) add('price_or_catalog_reference', null, text);
  return candidates;
}


const COTO_MONTHS = Object.freeze({
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7,
  agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
});
const COTO_WEEKDAY = '(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)';

function cotoIsoDate(day, monthName, year) {
  const month = COTO_MONTHS[String(monthName).toLocaleLowerCase('es-AR')];
  if (!month) return null;
  const date = new Date(Date.UTC(Number(year), month - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== Number(day)) return null;
  return date.toISOString().slice(0, 10);
}

function extractCotoValidity(text) {
  const value = String(text ?? '').replace(/\s+/g, ' ').toLocaleLowerCase('es-AR');
  const months = Object.keys(COTO_MONTHS).join('|');
  const fullMonthRange = new RegExp(
    '(?:desde|del)\\s+(?:el\\s+)?(?:' + COTO_WEEKDAY + '\\s+)?(\\d{1,2})\\s+de\\s+(' + months +
    ')\\s+(?:hasta|al)\\s+(?:el\\s+)?(?:' + COTO_WEEKDAY + '\\s+)?(\\d{1,2})\\s+de\\s+(' +
    months + ')\\s+(?:de\\s+)?(20\\d{2})', 'i',
  ).exec(value);
  if (fullMonthRange) {
    const endYear = Number(fullMonthRange[5]);
    const startMonth = COTO_MONTHS[fullMonthRange[2]];
    const endMonth = COTO_MONTHS[fullMonthRange[4]];
    const startYear = startMonth > endMonth ? endYear - 1 : endYear;
    const from = cotoIsoDate(fullMonthRange[1], fullMonthRange[2], startYear);
    const through = cotoIsoDate(fullMonthRange[3], fullMonthRange[4], endYear);
    if (from && through && from <= through) return { from, through, specificDates: [] };
  }
  const sharedMonthRange = new RegExp(
    '(?:desde|del)\\s+(?:el\\s+)?(?:' + COTO_WEEKDAY + '\\s+)?(\\d{1,2})\\s+(?:hasta|al)\\s+' +
    '(?:el\\s+)?(?:' + COTO_WEEKDAY + '\\s+)?(\\d{1,2})\\s+de\\s+(' + months + ')\\s+(?:de\\s+)?(20\\d{2})', 'i',
  ).exec(value);
  if (sharedMonthRange) {
    const from = cotoIsoDate(sharedMonthRange[1], sharedMonthRange[3], sharedMonthRange[4]);
    const through = cotoIsoDate(sharedMonthRange[2], sharedMonthRange[3], sharedMonthRange[4]);
    if (from && through && from <= through) return { from, through, specificDates: [] };
  }
  const twoSpecificDates = new RegExp(
    '(?:' + COTO_WEEKDAY + '\\s+)?(\\d{1,2})\\s+y\\s+(?:' + COTO_WEEKDAY +
    '\\s+)?(\\d{1,2})\\s+de\\s+(' + months + ')\\s+(?:de\\s+)?(20\\d{2})', 'i',
  ).exec(value);
  if (twoSpecificDates) {
    const first = cotoIsoDate(twoSpecificDates[1], twoSpecificDates[3], twoSpecificDates[4]);
    const second = cotoIsoDate(twoSpecificDates[2], twoSpecificDates[3], twoSpecificDates[4]);
    if (first && second) {
      return { from: first < second ? first : second, through: first > second ? first : second,
        specificDates: [first, second].sort() };
    }
  }
  const dates = datesIn(value);
  if (dates.length) return { from: dates[0], through: dates[dates.length - 1], specificDates: [] };
  return null;
}
function cotoHeadingInfoBefore(text, position) {
  const lineStart = text.lastIndexOf('\n', position - 1) + 1;
  const prefixOnAnchorLine = text.slice(lineStart, position).trim();
  const cutoff = prefixOnAnchorLine ? lineStart : position;
  const before = text.slice(0, cutoff);
  const lines = before.split('\n');
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const raw = lines[index];
    const title = raw.trim().replace(/^#{1,6}\s*/, '').replace(/\*\*/g, '').trim();
    if (!title) continue;
    // The line immediately before the validity anchor may be ordinary
    // explanatory text. Skip it and keep looking for the selected legal title
    // instead of abandoning title association at the first non-heading line.
    if (title.length < 4 || title.length > 160 || !/[A-ZÁÉÍÓÚÑ]/.test(title) ||
        title !== title.toLocaleUpperCase('es-AR') ||
        /^(LEGALES COTO|T[EÉ]RMINOS Y CONDICIONES DE DESCUENTOS|DESCUENTOS, OFERTAS Y PROMOCIONES)$/i.test(title)) continue;
    return { title, start: before.lastIndexOf(raw) };
  }
  return null;
}

function extractCotoLegalHeadings(text) {
  const termsIndex = text.lastIndexOf('Términos y Condiciones de Descuentos');
  if (termsIndex < 0) return [];
  const lines = text.split('\n');
  const headings = [];
  let offset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index];
    const lineStart = offset;
    offset += rawLine.length + 1;
    if (lineStart <= termsIndex) continue;
    const previous = lines[index - 1]?.trim() ?? '';
    const next = lines[index + 1]?.trim() ?? '';
    const title = rawLine.trim().replace(/^#{1,6}\s*/, '').replace(/\*\*/g, '').trim();
    if (previous || next || title.length < 4 || title.length > 160 ||
        !/[A-ZÁÉÍÓÚÑ]/.test(title) || title !== title.toLocaleUpperCase('es-AR') ||
        /^(LEGALES COTO|TÉRMINOS Y CONDICIONES DE DESCUENTOS|DESCUENTOS, OFERTAS Y PROMOCIONES)$/i.test(title)) continue;
    headings.push({ title, start: lineStart });
  }
  return headings;
}

export function auditCotoLegalSections(input, candidates = []) {
  const text = String(input ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
  const headings = extractCotoLegalHeadings(text);
  if (!headings.length) return [];
  const markers = [
    ['discount_or_offer_in_argentina', /(?:DESCUENTOS?|OFERTAS?)\s+V[AÁ]LID[OA]S?(?:\s+PARA\s+CONSUMO\s+FAMILIAR)?\s+EN LA REP[ÚU]BLICA ARGENTINA/i],
    ['financing_validity', /FINANCIACI[ÓO]N\s+V[AÁ]LIDA/i],
    ['promotion_validity', /PROMOCI[ÓO]N\s+V[AÁ]LIDA/i],
    ['discount_validity', /DESCUENTO\s+V[AÁ]LIDO/i],
    ['offer_validity', /OFERTAS?\s+V[AÁ]LIDAS?/i],
    ['explicit_validity_period', /(?:LA\s+)?PROMOCI[ÓO]N\s+(?:ESTAR[ÁA]\s+)?VIGENTE|\bVIGENTE\s+(?:LOS|LAS|DESDE|DEL|EN)\b|\bVIGENCIA\b/i],
  ];
  return headings.map((heading, index) => {
    const end = headings[index + 1]?.start ?? text.length;
    const sectionText = text.slice(heading.start, end).trim();
    const validityMarkerKinds = markers.filter(([, pattern]) => pattern.test(sectionText)).map(([kind]) => kind);
    const validity = extractCotoValidity(sectionText);
    const dates = datesIn(sectionText);
    const isSharedExclusions = index === 0 && /PRODUCTOS\s+EXCLUIDOS/i.test(heading.title);
    const hasValidityEvidence = !isSharedExclusions && validityMarkerKinds.length > 0 && (validity !== null || dates.length > 0);
    const related = candidates.filter((candidate) => candidate.legalTitle === heading.title);
    return {
      index: index + 1,
      title: heading.title,
      sectionLength: sectionText.length,
      sectionType: isSharedExclusions ? 'shared_global_exclusions' :
        /descuento|promoci[oó]n|oferta|cuotas|financiaci[oó]n|reintegro|cashback|beneficio/i.test(sectionText)
          ? 'promotion_or_offer_terms' : 'legal_information_or_other',
      validityMarkerKinds,
      validityStatus: isSharedExclusions ? 'not_applicable_shared_exclusions' :
        hasValidityEvidence ? 'detected' : dates.length ? 'dates_without_recognized_validity_marker' : 'no_explicit_validity_detected',
      validFrom: validity?.from ?? (dates.length ? dates[0] : null),
      validThrough: validity?.through ?? (dates.length ? dates[dates.length - 1] : null),
      candidateCount: related.length,
      candidateMechanics: [...new Set(related.map((candidate) => candidate.mechanic))],
      evidencePreview: sectionText.slice(0, 360),
    };
  });
}

const COTO_VALIDITY_ANCHOR = /(?:DESCUENTOS?\s+V[AÁ]LIDOS?\s+EN LA REP[ÚU]BLICA ARGENTINA|OFERTAS\s+V[AÁ]LIDAS?\s+EN LA REP[ÚU]BLICA ARGENTINA)/gi;

export function interpretCotoTciLegalText(input, metadata = {}) {
  const text = String(input ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
  if (!text) return [];
  // TCI's official page flattens its accordion into one long text stream.
  // Split at each visible promotion title before interpreting any terms, so
  // the preceding promotion's CFTEA/TNA cannot leak into the next one.
  const headingPattern = /(?:^|\s)(PROMO\s+(?:\d{1,3}\s*%\s*DESCUENTO|COTO\s+DIGITAL|\d{1,2}\s+CUOTAS?(?:\s+SIN\s+INTER[EÉ]S)?)|\d{1,2}\s+CUOTAS\s+SIN\s+INTER[EÉ]S)(?=\s|$)/gi;
  const headings = [...text.matchAll(headingPattern)].map((match) => ({
    title: match[1].trim(),
    start: (match.index ?? 0) + match[0].indexOf(match[1]),
  }));
  if (!headings.length) return interpretPromotionText(text, metadata);
  const documentDates = datesIn(text);
  // The long TCI product-exclusion block is shared by the monthly promotions.
  // Keep it separate from the final installment offer and attach it to every
  // candidate; otherwise only the last promotion would inherit the exclusions.
  const exclusionsMatch = /(?:^|\n)\s*PRODUCTOS\s+EXCLUIDOS\s*:/i.exec(text);
  const exclusionsStart = exclusionsMatch ? exclusionsMatch.index + exclusionsMatch[0].indexOf('PRODUCTOS') : -1;
  const globalExclusionsText = exclusionsStart >= 0 ? text.slice(exclusionsStart).trim() : '';
  const globalExclusions = globalExclusionsText ? extractExclusions(globalExclusionsText) : [];
  const globalRestrictions = globalExclusionsText ? {
    appliesTo: 'all_tci_promotions',
    rawLegalText: globalExclusionsText,
    sourceExcerpt: globalExclusionsText.slice(0, 6000),
    excludedProductConditions: globalExclusions,
    exclusionTextComplete: true,
  } : null;
  const candidates = [];
  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index];
    const nextHeadingStart = headings[index + 1]?.start ?? text.length;
    const sectionEnd = exclusionsStart >= 0 && exclusionsStart > heading.start
      ? Math.min(nextHeadingStart, exclusionsStart) : nextHeadingStart;
    const section = text.slice(heading.start, sectionEnd).trim();
    if (!section) continue;
    const parsed = interpretPromotionText(section, {
      ...metadata,
      legalTitle: heading.title,
      legalBlockComplete: true,
      maxExcerptLength: metadata.maxExcerptLength ?? 6000,
    });
    for (const candidate of parsed) {
      candidate.legalTitle = heading.title;
      // Keep the complete, isolated TCI promotion section as evidence. The
      // page-wide document remains separately stored; do not mix adjacent offers.
      const validityAnchor = COTO_VALIDITY_ANCHOR.exec(section);
      const completeLegalText = validityAnchor ? section.slice(validityAnchor.index).trim() : section;
      COTO_VALIDITY_ANCHOR.lastIndex = 0;
      candidate.legalText = completeLegalText;
      candidate.legalTextLength = completeLegalText.length;
      candidate.exclusions = [...new Set([...(candidate.exclusions ?? []), ...globalExclusions])];
      candidate.globalRestrictions = globalRestrictions;
      candidate.globalExclusionsText = globalExclusionsText || null;
      candidate.scopePolicy = globalExclusionsText ? 'shared_tci_exclusions_attached' : 'not_captured';
      if (!candidate.validFrom && documentDates.length > 1) {
        candidate.validFrom = documentDates[0];
        candidate.validThrough = documentDates[documentDates.length - 1];
      }
      candidates.push(candidate);
    }
  }
  return candidates;
}

export function detectCotoScopeConflictCategories(promotionText = '', globalExclusionsText = '') {
  // "NO INCLUYE" is an exclusion, not an affirmative inclusion.
  // Only flag a conflict when this individual promotion positively includes
  // the same category that Coto's shared legal block excludes.
  const positiveInclusionText = String(promotionText ?? '')
    .replace(/\bno\s+(?:se\s+)?incluye(?:n)?\b/gi, ' ');
  return ['electrodomésticos', 'neumáticos', 'rodados'].filter((category) => {
    const explicitlyIncluded = new RegExp('\\bincluye(?:n)?\\b[^.!?;]{0,180}\\b' + category + '\\b', 'i')
      .test(positiveInclusionText);
    const generallyExcluded = new RegExp('no incluye[^.!?;]{0,180}\\b' + category + '\\b', 'i')
      .test(String(globalExclusionsText ?? ''));
    return explicitlyIncluded && generallyExcluded;
  });
}

export function interpretCotoLegalText(input, metadata = {}) {
  const text = String(input ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
  if (!text) return [];
  // The Coto page is a 73-option legal selector. Its option headings are
  // the authoritative boundaries: financing terms may say "FINANCIACIÓN
  // VÁLIDA" or "VIGENTE EN", not the older DESCUENTOS/OFERTAS anchor.
  const legalHeadings = extractCotoLegalHeadings(text);
  const structuredLayout = legalHeadings.length > 1;
  const starts = structuredLayout
    ? legalHeadings.map((heading) => heading.start)
    : [...text.matchAll(COTO_VALIDITY_ANCHOR)].map((match) => match.index ?? 0);
  if (!starts.length) return interpretPromotionText(text, metadata);
  const exclusionsStart = text.lastIndexOf('PRODUCTOS EXCLUIDOS:', starts[0]);
  const exclusionsEnd = exclusionsStart >= 0 ? text.indexOf('COTO C.I.C.S.A.', exclusionsStart) : -1;
  const globalExclusionsText = structuredLayout
    ? text.slice(starts[0], starts[1] ?? text.length).trim()
    : exclusionsStart >= 0
      ? text.slice(exclusionsStart, exclusionsEnd >= 0 ? exclusionsEnd : starts[0]).trim()
      : '';
  const globalExclusions = globalExclusionsText ? extractExclusions(globalExclusionsText) : [];
  const globalExclusionsExcerpt = globalExclusionsText.slice(0, 6000);
  // Coto publishes one shared restrictions block for every discount/promotion.
  // Keep it as a separate policy layer; never merge its payment/product terms
  // into the individual promotion's own eligible tender or benefit conditions.
  const globalRestrictions = globalExclusionsText ? {
    appliesTo: 'all_coto_promotions',
    excludedPaymentConditions: [
      /compras en cuotas con tarjetas de cr[eé]dito emitidas en el exterior/i.test(globalExclusionsText) ? 'foreign_issued_credit_card_installments' : null,
      /pagos efectuados con tecnolog[ií]a ["“]?NFC/i.test(globalExclusionsText) ? 'nfc_payments' : null,
      /tarjetas de compra y\/?u orden de compra[^,.]*/i.exec(globalExclusionsText)?.[0] ?? null,
      /compras abonadas en euros? d[oó]lares?/i.test(globalExclusionsText) ? 'foreign_currency_payments' : null,
      /tickets ni tarjetas de programas de ayuda social/i.test(globalExclusionsText) ? 'social_assistance_vouchers_or_cards' : null,
    ].filter(Boolean),
    excludedLocations: [
      ...new Set((globalExclusionsText.match(/(?:patios de comidas|coto expresso|coto bar|zona juegos|estacionamiento propio)/gi) ?? []).map((value) => value.toLocaleLowerCase('es-AR'))),
    ],
    excludedProductConditions: [
      'government_price_program_products',
      'electrodomesticos',
      'neumaticos',
      'rodados',
      'listed_wines_and_spirits',
      'listed_champagne_and_sparkling_wine_brands',
      'specified_meat_and_poultry_categories',
      'infant_formula_stages_1_and_2',
      'all_flour_presentations',
      'all_sugar_presentations',
      'sunflower_and_sunflower_soy_oil',
      'listed_beverage_brands_all_presentations',
      'listed_christmas_boxes',
    ],
    familyConsumptionOnly: /consumo familiar/i.test(globalExclusionsText),
    stackingPolicy: /no acumula con otros descuentos, ofertas y\/?o promociones bancarias/i.test(globalExclusionsText) ? 'not_accumulative' : 'unknown',
    stackingConflictPolicy: 'explicit_promotion_level_accumulation_claim_requires_review',
    rawLegalText: globalExclusionsText,
    sourceExcerpt: globalExclusionsExcerpt,
  } : null;
  const candidates = [];
  for (let index = structuredLayout ? 1 : 0; index < starts.length; index += 1) {
    const heading = structuredLayout
      ? legalHeadings[index]
      : cotoHeadingInfoBefore(text, starts[index]);
    const nextHeading = structuredLayout
      ? legalHeadings[index + 1] ?? null
      : starts[index + 1] === undefined ? null : cotoHeadingInfoBefore(text, starts[index + 1]);
    const sectionStart = structuredLayout ? heading.start : heading?.start ?? starts[index];
    const sectionEnd = structuredLayout
      ? (nextHeading?.start ?? text.length)
      : nextHeading && nextHeading.start > sectionStart
        ? nextHeading.start : (starts[index + 1] ?? text.length);
    const section = text.slice(sectionStart, sectionEnd).trim();
    if (!section) continue;
    const legalTitle = structuredLayout ? heading.title : heading?.title ?? null;
    const legalMetadata = {
      ...metadata, legalTitle, legalBlockComplete: true, maxExcerptLength: 6000,
    };
    const markers = [...section.matchAll(/(?:^|\s)\((\d{1,2})\)\s*/g)];
    const parsedBlocks = [];
    if (!markers.length) {
      parsedBlocks.push(...interpretPromotionText(section, legalMetadata));
    } else {
      const prefix = section.slice(0, markers[0].index).trim();
      for (let item = 0; item < markers.length; item += 1) {
        const marker = markers[item];
        const markerStart = marker.index + marker[0].lastIndexOf('(');
        const blockEnd = markers[item + 1]?.index ?? section.length;
        const blockText = section.slice(markerStart, blockEnd).trim();
        if (!blockText) continue;
        const candidateText = [prefix, blockText].filter(Boolean).join('\n');
        parsedBlocks.push(...interpretPromotionText(candidateText, legalMetadata));
      }
    }
    const sectionValidity = extractCotoValidity(section);
    for (const candidate of parsedBlocks) {
      if (candidate.mechanic === 'installments') {
        // Each numbered Coto offer is parsed independently. Using the whole
        // selector section here lets the first installment count leak into
        // every later numbered offer in the same legal block.
        const financing = extractFinancingTerms(candidate.sourceExcerpt || section);
        if (financing) {
          candidate.installmentCount = financing.installmentCount ?? candidate.installmentCount;
          candidate.financingTerms = financing;
        }
      }
      if (sectionValidity) {
        candidate.validFrom = sectionValidity.from;
        candidate.validThrough = sectionValidity.through;
        if (sectionValidity.specificDates.length) candidate.specificDates = sectionValidity.specificDates;
      }
      // Preserve the complete selected legal option, not only the short excerpt used for display.
      // This is the source of truth for the next interpretation/mapping stage.
      const validityAnchor = new RegExp(COTO_VALIDITY_ANCHOR.source, 'i').exec(section);
      const completeLegalText = validityAnchor ? section.slice(validityAnchor.index).trim() : section;
      candidate.legalText = completeLegalText;
      candidate.legalTextLength = completeLegalText.length;
      const scopeConflictCategories = detectCotoScopeConflictCategories(candidate.sourceExcerpt, globalExclusionsText);
      candidate.exclusions = [...new Set([...(candidate.exclusions ?? []), ...globalExclusions])];
      candidate.globalExclusionsExcerpt = globalExclusionsExcerpt || null;
      candidate.globalRestrictions = globalRestrictions;
      candidate.scopeConflictCategories = scopeConflictCategories;
      candidate.scopePolicy = scopeConflictCategories.length
        ? 'specific_inclusion_overrides_general_exclusion_pending_review'
        : globalExclusionsText ? 'general_exclusions_attached' : 'not_captured';
      if (scopeConflictCategories.length) {
        candidate.missingChecks = [...new Set([...(candidate.missingChecks ?? []), 'scopeConflictReview'])];
      }
      candidates.push(candidate);
    }
  }
  const seen = new Set();
  return candidates.filter((candidate) => {
    const key = [candidate.mechanic, candidate.value, candidate.validFrom, candidate.validThrough,
      candidate.weekdays.join(','), candidate.paymentKeywords.join(','), candidate.sourceExcerpt].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
