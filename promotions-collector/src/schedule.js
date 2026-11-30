const MONTHS = new Map([
  ['enero', 1], ['febrero', 2], ['marzo', 3], ['abril', 4], ['mayo', 5],
  ['junio', 6], ['julio', 7], ['agosto', 8], ['septiembre', 9], ['setiembre', 9],
  ['octubre', 10], ['noviembre', 11], ['diciembre', 12],
]);
const WEEKDAYS = new Map([
  ['domingo', 7], ['domingos', 7], ['lunes', 1], ['martes', 2], ['miercoles', 3],
  ['jueves', 4], ['viernes', 5], ['sabado', 6], ['sabados', 6],
]);
const WEEKDAY_PATTERN = 'lunes|martes|miercoles|miércoles|jueves|viernes|sabado(?:s)?|sábado(?:s)?|domingo(?:s)?';
const MONTH_PATTERN = [...MONTHS.keys()].join('|');

function normalized(value = '') {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es-AR');
}
function isoDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}
function monthEnd(year, month) { return new Date(Date.UTC(year, month, 0)).getUTCDate(); }
function addDays(dateText, days) {
  const date = new Date(dateText + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function parsedYear(value, fallback) {
  if (!value) return { year: fallback, inferred: true };
  const year = Number(value);
  return { year: year < 100 ? 2000 + year : year, inferred: false };
}

export function parsePromotionScheduleText(rawText = '', observedAt = new Date()) {
  const text = normalized(rawText.replace(/\s+/g, ' '));
  const observedDate = observedAt instanceof Date ? observedAt : new Date(observedAt);
  const observedDay = observedDate.toISOString().slice(0, 10);
  const observedYear = Number(observedDay.slice(0, 4));
  const weekdays = new Set();
  const recurrences = [];
  let validFrom = null;
  let validThrough = null;
  let visibleDateText = null;
  let yearInferred = false;

  const recurrencePattern = new RegExp(
    '\\btodos?\\s+los?\\s+((?:' + WEEKDAY_PATTERN + ')(?:\\s*(?:,|y|e)\\s*(?:' + WEEKDAY_PATTERN + '))*)\\s+de\\s+(' +
    MONTH_PATTERN + ')(?:\\s+de\\s+(\\d{4}))?\\b', 'gi');
  for (const match of text.matchAll(recurrencePattern)) {
    const month = MONTHS.get(match[2]);
    const yearInfo = parsedYear(match[3], observedYear);
    const days = [...match[1].matchAll(new RegExp(WEEKDAY_PATTERN, 'gi'))]
      .map((entry) => WEEKDAYS.get(normalized(entry[0]))).filter((day) => day != null);
    if (!month || !Number.isInteger(yearInfo.year) || days.length === 0) continue;
    days.forEach((day) => weekdays.add(day));
    recurrences.push({ type: 'monthly_weekdays', year: yearInfo.year, month, weekdays: [...new Set(days)].sort(), year_inferred: yearInfo.inferred });
    validFrom = isoDate(yearInfo.year, month, 1);
    validThrough = isoDate(yearInfo.year, month, monthEnd(yearInfo.year, month));
    visibleDateText = match[0];
    yearInferred = yearInfo.inferred;
  }

  const fullMonthRange = new RegExp(
    '\\b(?:del\\s+)?(\\d{1,2})\\s+de\\s+(' + MONTH_PATTERN +
    ')(?:\\s+de(?:l)?\\s+(\\d{4}))?\\s+(?:al|hasta\\s+el)\\s+(\\d{1,2})\\s+de\\s+(' +
    MONTH_PATTERN + ')(?:\\s+de(?:l)?\\s+(\\d{4}))?\\b', 'i');
  const fullRange = text.match(fullMonthRange);
  if (fullRange) {
    const startMonth = MONTHS.get(fullRange[2]), endMonth = MONTHS.get(fullRange[5]);
    const endYearInfo = parsedYear(fullRange[6] || fullRange[3], observedYear);
    const startYearInfo = fullRange[3]
      ? parsedYear(fullRange[3], observedYear)
      : { year: startMonth > endMonth ? endYearInfo.year - 1 : endYearInfo.year, inferred: endYearInfo.inferred };
    const start = isoDate(startYearInfo.year, startMonth, Number(fullRange[1]));
    const end = isoDate(endYearInfo.year, endMonth, Number(fullRange[4]));
    if (start && end && start <= end) {
      validFrom = start; validThrough = end; visibleDateText = fullRange[0];
      yearInferred = startYearInfo.inferred || endYearInfo.inferred;
      recurrences.length = 0; weekdays.clear();
    }
  }

  const sameMonthRange = new RegExp(
    '\\b(?:del|desde\\s+el|vigencia\\s+del|vigente\\s+del)\\s+(\\d{1,2})\\s+al\\s+(\\d{1,2})\\s+de\\s+(' +
    MONTH_PATTERN + ')(?:\\s+de(?:l)?\\s+(\\d{4}))?\\b', 'i');
  const sameRange = text.match(sameMonthRange);
  if (sameRange) {
    const month = MONTHS.get(sameRange[3]);
    const yearInfo = parsedYear(sameRange[4], observedYear);
    const start = isoDate(yearInfo.year, month, Number(sameRange[1]));
    const end = isoDate(yearInfo.year, month, Number(sameRange[2]));
    if (start && end && start <= end) {
      validFrom = start; validThrough = end; visibleDateText = sameRange[0];
      yearInferred = yearInfo.inferred;
      recurrences.length = 0; weekdays.clear();
    }
  }

  const numericRange = /\b(?:del|desde\s+el|vigencia\s+del)\s+(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?\s+(?:al|hasta(?:\s+el)?)\s+(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?/i;
  const numeric = text.match(numericRange);
  if (numeric) {
    const startMonth = Number(numeric[2]), endMonth = Number(numeric[5]);
    const endYearInfo = parsedYear(numeric[6] || numeric[3], observedYear);
    const startYearInfo = numeric[3]
      ? parsedYear(numeric[3], observedYear)
      : { year: startMonth > endMonth ? endYearInfo.year - 1 : endYearInfo.year, inferred: endYearInfo.inferred };
    const start = isoDate(startYearInfo.year, startMonth, Number(numeric[1]));
    const end = isoDate(endYearInfo.year, endMonth, Number(numeric[4]));
    if (start && end && start <= end) {
      validFrom = start; validThrough = end; visibleDateText = numeric[0];
      yearInferred = startYearInfo.inferred || endYearInfo.inferred;
      recurrences.length = 0; weekdays.clear();
    }
  }

  if (!validThrough) {
    const monthExpiry = new RegExp(
      '\\b(?:hasta(?:\\s+el)?|vigente\\s+hasta(?:\\s+el)?|valido\\s+hasta(?:\\s+el)?)\\s+(\\d{1,2})\\s+de\\s+(' +
      MONTH_PATTERN + ')(?:\\s+de(?:l)?\\s+(\\d{4}))?\\b', 'i');
    const expiry = text.match(monthExpiry);
    if (expiry) {
      const yearInfo = parsedYear(expiry[3], observedYear);
      const end = isoDate(yearInfo.year, MONTHS.get(expiry[2]), Number(expiry[1]));
      if (end) { validThrough = end; visibleDateText = expiry[0]; yearInferred = yearInfo.inferred; }
    }
  }

  if (!validThrough) {
    const numericExpiry = /\b(?:hasta(?:\s+el)?|vigente\s+hasta(?:\s+el)?|valido\s+hasta(?:\s+el)?)\s+(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?/i;
    const expiry = text.match(numericExpiry);
    if (expiry) {
      const yearInfo = parsedYear(expiry[3], observedYear);
      const end = isoDate(yearInfo.year, Number(expiry[2]), Number(expiry[1]));
      if (end) { validThrough = end; visibleDateText = expiry[0]; yearInferred = yearInfo.inferred; }
    }
  }

  const uniqueRecurrences = recurrences.filter((item, index, all) =>
    all.findIndex((other) => other.year === item.year && other.month === item.month &&
      JSON.stringify(other.weekdays) === JSON.stringify(item.weekdays)) === index);
  return {
    validFrom, validThrough, weekdays: [...weekdays].sort((a, b) => a - b),
    recurrence: uniqueRecurrences.length ? uniqueRecurrences : null,
    visibleDateText, yearInferred,
    nextCheckAt: validThrough ? addDays(validThrough, 1) : addDays(observedDay, 7),
    nextCheckReason: validThrough ? 'explicit_validity_end' : 'unknown_validity_weekly_safety_refresh',
    validityConfidence: validThrough ? (yearInferred ? 'date_text_year_inferred' : 'explicit_text') : 'unknown',
  };
}
