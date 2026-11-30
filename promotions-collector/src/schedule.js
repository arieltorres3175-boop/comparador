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
export function parsePromotionScheduleText(rawText = '', observedAt = new Date()) {
  const text = normalized(rawText.replace(/\s+/g, ' '));
  const observedDate = observedAt instanceof Date ? observedAt : new Date(observedAt);
  const observedDay = observedDate.toISOString().slice(0, 10);
  const observedYear = Number(observedDay.slice(0, 4));
  const weekdays = new Set();
  const recurrences = [];
  let validFrom = null, validThrough = null, visibleDateText = null;
  const recurrencePattern = new RegExp(
    '\\btodos?\\s+los?\\s+((?:' + WEEKDAY_PATTERN + ')(?:\\s*(?:,|y|e)\\s*(?:' + WEEKDAY_PATTERN + '))*)\\s+de\\s+(' +
    [...MONTHS.keys()].join('|') + ')(?:\\s+de\\s+(\\d{4}))?\\b', 'gi');
  for (const match of text.matchAll(recurrencePattern)) {
    const month = MONTHS.get(match[2]);
    const year = Number(match[3] || observedYear);
    const days = [...match[1].matchAll(new RegExp(WEEKDAY_PATTERN, 'gi'))]
      .map((entry) => WEEKDAYS.get(normalized(entry[0]))).filter((day) => day != null);
    if (!month || !Number.isInteger(year) || days.length === 0) continue;
    days.forEach((day) => weekdays.add(day));
    recurrences.push({ type: 'monthly_weekdays', year, month, weekdays: [...new Set(days)].sort() });
    validFrom = isoDate(year, month, 1);
    validThrough = isoDate(year, month, monthEnd(year, month));
    visibleDateText = match[0];
  }
  const dateRangePattern = new RegExp(
    '\\b(?:del\\s+)?(\\d{1,2})\\s+de\\s+(' + [...MONTHS.keys()].join('|') +
    ')(?:\\s+de(?:l)?\\s+(\\d{4}))?\\s+(?:al|hasta\\s+el)\\s+(\\d{1,2})\\s+de\\s+(' +
    [...MONTHS.keys()].join('|') + ')(?:\\s+de(?:l)?\\s+(\\d{4}))?\\b', 'i');
  const range = text.match(dateRangePattern);
  if (range) {
    const startMonth = MONTHS.get(range[2]), endMonth = MONTHS.get(range[5]);
    const endYear = Number(range[6] || range[3] || observedYear);
    const startYear = Number(range[3] || (startMonth > endMonth ? endYear - 1 : endYear));
    const start = isoDate(startYear, startMonth, Number(range[1]));
    const end = isoDate(endYear, endMonth, Number(range[4]));
    if (start && end && start <= end) {
      validFrom = start; validThrough = end; visibleDateText = range[0];
      recurrences.length = 0; weekdays.clear();
    }
  }
  const uniqueRecurrences = recurrences.filter((item, index, all) =>
    all.findIndex((other) => other.year === item.year && other.month === item.month &&
      JSON.stringify(other.weekdays) === JSON.stringify(item.weekdays)) === index);
  return {
    validFrom, validThrough, weekdays: [...weekdays].sort((a, b) => a - b),
    recurrence: uniqueRecurrences.length ? uniqueRecurrences : null, visibleDateText,
    nextCheckAt: validThrough ?? addDays(observedDay, 1),
    nextCheckReason: validThrough ? 'explicit_validity_end' : 'unknown_validity_daily_fallback',
    validityConfidence: validThrough ? 'explicit_text' : 'unknown',
  };
}
