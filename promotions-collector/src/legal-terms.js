const WEEKDAYS = [
  ['lunes', /\blunes\b/i], ['martes', /\bmartes\b/i],
  ['miércoles', /\bmi[eé]rcoles\b/i], ['jueves', /\bjueves\b/i],
  ['viernes', /\bviernes\b/i], ['sábado', /\bs[aá]bado\b/i],
  ['domingo', /\bdomingo\b/i],
];

const PAYMENT_TERMS = [
  /mercado\s*pago/i, /\bmodo\b/i, /visa/i, /mastercard/i,
  /american\s+express|amex/i, /cuenta\s*dni/i, /naranja\s*x/i,
  /tarjeta\s+carrefour/i, /tarjeta\s+tci/i, /banco\s+[a-záéíóúñ]+/i,
];

function clean(value) {
  return String(value ?? '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
}

export function parseArgentineMoney(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let value = raw.replace(/[^0-9.,]/g, '');
  if (!value) return null;
  if (value.includes(',') && value.includes('.')) value = value.replace(/\./g, '').replace(',', '.');
  else if (value.includes(',')) value = value.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(value)) value = value.replace(/\./g, '');
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function evidenceFor(line, page, start, end) {
  return { page, excerpt: line.slice(0, 500), start, end };
}

function collectLines(document) {
  if (Array.isArray(document?.pages) && document.pages.length) {
    return document.pages.flatMap((page, pageIndex) => clean(page.text).split(/\r?\n/)
      .map((text) => ({ text, page: page.index ?? pageIndex + 1 })))
      .filter((line) => line.text);
  }
  return clean(document?.fullText).split(/\r?\n/).filter(Boolean).map((text) => ({ text, page: 1 }));
}

function uniqueCandidates(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = JSON.stringify(item.value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function field(candidates) {
  const unique = uniqueCandidates(candidates);
  return {
    status: unique.length === 0 ? 'not_found' : unique.length === 1 ? 'found' : 'ambiguous',
    value: unique.length === 1 ? unique[0].value : null,
    candidates: unique,
  };
}

function listField(candidates) {
  const unique = uniqueCandidates(candidates);
  return {
    status: unique.length ? 'found' : 'not_found',
    value: unique.map((item) => item.value),
    candidates: unique,
  };
}

function extractBenefitPaymentAssociations(lines) {
  const associations = [];
  for (const { text: rawLine, page } of lines) {
    // Keep clauses separate. A benefit on one clause is never paired with a
    // payment method mentioned in a different clause or another promotion.
    const clauses = [];
    let offset = 0;
    for (const part of clean(rawLine).split(/(?<=[.;])\s+/)) {
      const start = rawLine.indexOf(part, offset);
      if (start >= 0) offset = start + part.length;
      if (part.trim()) clauses.push({ text: part.trim(), start: Math.max(0, start) });
    }
    for (const clause of clauses) {
      const text = clause.text;
      if (!/descuento|reintegro|bonificaci[oó]n|ahorro|beneficio|promo(?:ci[oó]n)?/i.test(text)) continue;
      const benefits = [...text.matchAll(/(\d{1,3}(?:[.,]\d+)?)\s*%/g)]
        .map((match) => ({ type: 'percentage', value: Number(match[1].replace(',', '.')), start: match.index, end: match.index + match[0].length }))
        .filter((item) => item.value > 0 && item.value <= 100);
      const payments = PAYMENT_TERMS.flatMap((pattern) =>
        [...text.matchAll(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'))]
          .map((match) => ({ mention: match[0], start: match.index, end: match.index + match[0].length }))
      ).sort((a, b) => a.start - b.start);
      if (!benefits.length && !payments.length) continue;
      const uniqueBenefits = [...new Map(benefits.map((item) => [JSON.stringify(item.value), item])).values()];
      const uniquePayments = [...new Map(payments.map((item) => [item.mention.toLocaleLowerCase('es-AR'), item])).values()];
      const cards = uniquePayments.filter((item) => /^(visa|mastercard|american\s+express|amex)$/i.test(item.mention));
      const banks = uniquePayments.filter((item) => /^banco\s+/i.test(item.mention));
      const modos = uniquePayments.filter((item) => /^modo$/i.test(item.mention));
      // In a single clause, an explicitly co-mentioned card network + bank
      // (or bank + MODO) is one conjunctive payment option, not two alternatives.
      let normalizedPayments = uniquePayments.map((item) => item.mention);
      if (uniquePayments.length === 2 && cards.length === 1 && banks.length === 1) {
        normalizedPayments = [cards[0].mention + ' + ' + banks[0].mention];
      } else if (uniquePayments.length === 2 && banks.length === 1 && modos.length === 1) {
        normalizedPayments = [banks[0].mention + ' + MODO'];
      }
      const associationStatus = uniqueBenefits.length === 1 && normalizedPayments.length === 1
        ? 'unambiguous_same_clause'
        : uniqueBenefits.length > 1 || normalizedPayments.length > 1
          ? 'ambiguous_same_clause'
          : 'incomplete_same_clause';
      associations.push({
        benefit: uniqueBenefits.length === 1 ? { type: 'percentage', value: uniqueBenefits[0].value } : null,
        benefitCandidates: uniqueBenefits.map((item) => item.value),
        paymentMethod: normalizedPayments.length === 1 ? normalizedPayments[0] : null,
        paymentMethodCandidates: normalizedPayments,
        associationStatus,
        requiresHumanReview: true,
        autoApplyAllowed: false,
        evidence: {
          page,
          excerpt: text.slice(0, 500),
          start: clause.start,
          end: clause.start + text.length,
        },
      });
    }
  }
  return associations;
}

export function interpretCarrefourLegalDocument(document = {}) {
  const lines = collectLines(document);
  const benefitPaymentAssociations = extractBenefitPaymentAssociations(lines);
  const result = {
    schemaVersion: 1,
    sourceDocumentId: document.id ?? null,
    sourceUrl: document.finalUrl ?? document.requestedUrl ?? null,
    benefit: field([]),
    minimumSpend: field([]),
    cap: field([]),
    validity: field([]),
    weekdays: field([]),
    paymentMethods: field([]),
    benefitPaymentAssociations,
    channels: field([]),
    stacking: field([]),
    exclusions: field([]),
    mechanics: field([]),
    interpretationStatus: 'pending',
    requiresHumanReview: true,
    autoApplyAllowed: false,
  };

  const add = (name, value, line, page, start = 0, end = line.length) => {
    result[name].candidates.push({ value, evidence: evidenceFor(line, page, start, end) });
  };

  for (const { text: rawLine, page } of lines) {
    const line = clean(rawLine);
    const hasBenefitContext = /descuento|reintegro|bonificaci[oó]n|ahorro|beneficio|promo(?:ci[oó]n)?/i.test(line);
    if (hasBenefitContext) {
      for (const match of line.matchAll(/(\d{1,3}(?:[.,]\d+)?)\s*%/g)) {
        const percentage = Number(match[1].replace(',', '.'));
        if (percentage > 0 && percentage <= 100) add('benefit', { type: 'percentage', value: percentage }, line, page, match.index, match.index + match[0].length);
      }
    }

    if (/m[ií]nimo|compra\s+m[ií]nima|consumo\s+m[ií]nimo/i.test(line)) {
      const amount = line.match(/(?:\$\s*)?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|(?:\$\s*)?\d+(?:,\d{1,2})?/);
      const parsed = amount ? parseArgentineMoney(amount[0]) : null;
      if (parsed !== null) add('minimumSpend', { currency: 'ARS', amount: parsed }, line, page, amount.index, amount.index + amount[0].length);
    }

    if (/sin\s+tope|sin\s+l[ií]mite/i.test(line) && /reintegro|descuento|beneficio|promoci[oó]n/i.test(line)) {
      add('cap', { type: 'none' }, line, page);
    } else if (/tope|cap(?:e|ado)?|m[aá]ximo|hasta\s+un\s+m[aá]ximo/i.test(line)) {
      const amount = line.match(/(?:\$\s*)?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|(?:\$\s*)?\d+(?:,\d{1,2})?/);
      const parsed = amount ? parseArgentineMoney(amount[0]) : null;
      if (parsed !== null) add('cap', { type: 'amount', currency: 'ARS', amount: parsed }, line, page, amount.index, amount.index + amount[0].length);
    }

    if (/vigencia|v[aá]lid[oa]|desde\s+el|hasta\s+el/i.test(line)) {
      const dates = [...line.matchAll(/\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})\b/g)]
        .map((match) => {
          const day = Number(match[1]), month = Number(match[2]), year = Number(match[3].length === 2 ? '20' + match[3] : match[3]);
          return day >= 1 && day <= 31 && month >= 1 && month <= 12
            ? { date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`, match }
            : null;
        }).filter(Boolean);
      if (dates.length >= 2 && ((/desde\s+el/i.test(line) && /hasta\s+el/i.test(line)) || (/\bdel\b/i.test(line) && /\bal\b/i.test(line)))) {
        add('validity', { startDate: dates[0].date, endDate: dates[1].date }, line, page, dates[0].match.index, dates[1].match.index + dates[1].match[0].length);
      } else {
        for (const item of dates) {
          const context = /desde\s+el|\bdel\b/i.test(line) ? 'from_or_start' : /hasta\s+el|\bal\b/i.test(line) ? 'through_or_end' : 'unspecified';
          add('validity', { date: item.date, context }, line, page, item.match.index, item.match.index + item.match[0].length);
        }
      }
    }

    for (const [day, pattern] of WEEKDAYS) if (pattern.test(line)) add('weekdays', day, line, page, line.search(pattern), line.search(pattern) + day.length);

    for (const pattern of PAYMENT_TERMS) {
      const match = line.match(pattern);
      if (match) add('paymentMethods', { mention: match[0] }, line, page, match.index, match.index + match[0].length);
    }

    if (/presencial|en\s+sucursales|local(?:es)?\s+f[ií]sicos|tiendas?\s+f[ií]sicas/i.test(line)) add('channels', 'in_store', line, page);
    if (/online|en\s+la\s+web|sitio\s+web|app(?:licaci[oó]n)?/i.test(line)) add('channels', 'online', line, page);

    // OCR and HTML extraction can concatenate words (e.g. "NOACUMULABLE").
    // Check the negative phrase first and allow zero whitespace before testing the positive form.
    if (/no\s*acumulable|no\s*acumula(?:ble)?/i.test(line)) add('stacking', 'not_cumulative', line, page);
    else if (/\bacumulable\b|\bacumula(?:ble)?\s+con/i.test(line)) add('stacking', 'cumulative', line, page);

    if (/no\s*incluye|exclu(?:ye|siones)|no\s+participan|no\s+participa|no\s+aplica|excepto|salvo/i.test(line)) {
      add('exclusions', line, line, page);
    }

    const mechanics = line.match(/\b(?:2\s*x\s*1|3\s*x\s*2|4\s*x\s*3|segunda\s+unidad|segunda\s+al\s+\d{1,3}%|cuotas?\s+sin\s+inter[eé]s|llevando\s+3\s+productos\s+pag[aá]s\s+2|llevando\s+2\s+productos\s+pag[aá]s\s+1)\b/i);
    if (mechanics) {
      const phrase = mechanics[0].toLowerCase();
      const normalized = /llevando\s+3\s+productos/.test(phrase) ? '3x2'
        : /llevando\s+2\s+productos/.test(phrase) ? '2x1'
          : phrase.replace(/\s+/g, ' ');
      add('mechanics', normalized, line, page, mechanics.index, mechanics.index + mechanics[0].length);
    }
  }

  const startDates = result.validity.candidates.filter((item) => item.value.context === 'from_or_start');
  const endDates = result.validity.candidates.filter((item) => item.value.context === 'through_or_end');
  if (startDates.length === 1 && endDates.length === 1) {
    result.validity.candidates = [{
      value: { startDate: startDates[0].value.date, endDate: endDates[0].value.date },
      evidence: {
        page: [startDates[0].evidence.page, endDates[0].evidence.page],
        excerpt: [startDates[0].evidence.excerpt, endDates[0].evidence.excerpt],
        start: startDates[0].evidence.start,
        end: endDates[0].evidence.end,
      },
    }];
  }

  const listFields = new Set(['weekdays', 'paymentMethods', 'channels', 'exclusions', 'mechanics']);
  for (const name of Object.keys(result)) {
    if (result[name] && Array.isArray(result[name].candidates)) {
      result[name] = listFields.has(name) ? listField(result[name].candidates) : field(result[name].candidates);
    }
  }
  const found = ['benefit', 'minimumSpend', 'cap', 'validity', 'weekdays', 'paymentMethods', 'channels', 'stacking', 'exclusions', 'mechanics']
    .some((name) => result[name].status !== 'not_found');
  result.interpretationStatus = found ? 'partial_needs_review' : 'pending_no_structured_terms';
  return result;
}
