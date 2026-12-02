import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultCarrefourSections, parseVisiblePromotionText, resolveCarrefourSections, summarizePageSchedule, validateCarrefourPromotionsUrl } from '../src/carrefour.js';

test('extracts 3x2 mechanic and cleans pack exclusion punctuation', () => {
  const result = parseVisiblePromotionText('LLEVANDO 3 PRODUCTOS 3x2 PAGÁS 2 Ropa interior y Medias (No incluye Packs)');
  assert.equal(result.mechanic, '3x2');
  assert.deepEqual(result.exclusions, ['Packs']);
  assert.deepEqual(result.explicitPercentages, []);
  assert.equal(result.visibleDateText, null);
});

test('extracts explicit percentage and visible date range', () => {
  const result = parseVisiblePromotionText('Del 25 de noviembre al 1 de diciembre del 2026 35% en la unidad');
  assert.deepEqual(result.explicitPercentages, [0.35]);
  assert.match(result.visibleDateText, /25 de noviembre al 1 de diciembre/i);
});

test('recognizes second-unit language but does not assume the discount value', () => {
  const result = parseVisiblePromotionText('70% de descuento en la segunda unidad');
  assert.equal(result.secondUnitDiscount, true);
  assert.deepEqual(result.explicitPercentages, [0.7]);
  assert.equal(result.mechanic, null);
});

test('keeps multiple exclusions as separate visible phrases', () => {
  const result = parseVisiblePromotionText('2x1 en productos seleccionados. No incluye Packs. No incluye leches infantiles');
  assert.deepEqual(result.exclusions, ['Packs', 'leches infantiles']);
});

test('normalizes empty text safely', () => {
  const result = parseVisiblePromotionText('');
  assert.equal(result.mechanic, null);
  assert.deepEqual(result.explicitPercentages, []);
  assert.deepEqual(result.exclusions, []);
});


test('allows only HTTPS Carrefour Argentina promotion URLs', () => {
  assert.equal(
    validateCarrefourPromotionsUrl('https://www.carrefour.com.ar/promociones'),
    'https://www.carrefour.com.ar/promociones',
  );
  assert.equal(
    validateCarrefourPromotionsUrl('https://carrefour.com.ar/promociones'),
    'https://carrefour.com.ar/promociones',
  );
  assert.equal(
    validateCarrefourPromotionsUrl('https://folletos.carrefour.com.ar/'),
    'https://folletos.carrefour.com.ar/',
  );
  for (const url of [
    'http://www.carrefour.com.ar/promociones',
    'https://carrefour.com.ar.evil.example/promociones',
    'https://evil.carrefour.com.ar/promociones',
    'https://evil.example/?next=carrefour.com.ar',
    'http://127.0.0.1:8787/admin',
    'file:///etc/passwd',
    'https://user:pass@www.carrefour.com.ar/promociones',
  ]) {
    assert.throws(() => validateCarrefourPromotionsUrl(url));
  }
});

import { parsePromotionScheduleText } from '../src/schedule.js';

test('interprets all Wednesdays and Thursdays in November as monthly weekday recurrence', () => {
  const result = parsePromotionScheduleText('Todos los miércoles y jueves de noviembre', new Date('2026-11-02T12:00:00Z'));
  assert.equal(result.validFrom, '2026-11-01');
  assert.equal(result.validThrough, '2026-11-30');
  assert.deepEqual(result.weekdays, [3, 4]);
  assert.equal(result.nextCheckAt, '2026-12-01');
  assert.equal(result.nextCheckReason, 'explicit_validity_end');
});

test('interprets a dated promotion range across a year boundary', () => {
  const result = parsePromotionScheduleText('Del 25 de noviembre al 1 de diciembre del 2026', new Date('2026-11-20T12:00:00Z'));
  assert.equal(result.validFrom, '2026-11-25');
  assert.equal(result.validThrough, '2026-12-01');
  assert.deepEqual(result.weekdays, []);
});

test('does not invent validity dates when the banner omits them', () => {
  const result = parsePromotionScheduleText('15% de reintegro con billetera', new Date('2026-11-20T12:00:00Z'));
  assert.equal(result.validFrom, null);
  assert.equal(result.validThrough, null);
  assert.equal(result.validityConfidence, 'unknown');
  assert.equal(result.nextCheckAt, '2026-11-27');
  assert.equal(result.nextCheckReason, 'unknown_validity_weekly_safety_refresh');
});

test('recognizes accented weekday names and explicit year', () => {
  const result = parsePromotionScheduleText('Todos los sábados de diciembre de 2026', new Date('2026-11-20T12:00:00Z'));
  assert.equal(result.validFrom, '2026-12-01');
  assert.equal(result.validThrough, '2026-12-31');
  assert.deepEqual(result.weekdays, [6]);
});

test('uses Dart DateTime weekday numbering: Monday=1 through Sunday=7', () => {
  const result = parsePromotionScheduleText('Todos los domingos de noviembre de 2026', new Date('2026-11-01T12:00:00Z'));
  assert.deepEqual(result.weekdays, [7]);
});

test('uses all registered Carrefour sections by default, even without a secret configuration', () => {
  const sections = resolveCarrefourSections();
  assert.deepEqual(sections.map((section) => section.section_key), defaultCarrefourSections().map((section) => section.section_key));
});

test('preserves explicit single-section runs when a URL or section key is supplied', () => {
  const sections = resolveCarrefourSections({ sectionKey: 'descuentos', url: 'https://www.carrefour.com.ar/descuentos' });
  assert.deepEqual(sections.map((section) => section.section_key), ['descuentos']);
});

test('default Carrefour collection covers home, promotions, offers, flyers and online discounts', () => {
  const sections = defaultCarrefourSections();
  assert.deepEqual(sections.map((section) => section.section_key), [
    'inicio', 'descuentos', 'promociones', 'ofertas', 'folletos', 'folletos_archivo', 'descuentos_online',
  ]);
  assert.equal(sections.find((section) => section.section_key === 'descuentos').url,
    'https://www.carrefour.com.ar/descuentos');
  for (const section of sections) assert.equal(validateCarrefourPromotionsUrl(section.url), section.url);
});

test('parses a same-month flyer validity range', () => {
  const result = parsePromotionScheduleText('Vigencia del 1 al 30 de noviembre de 2026', new Date('2026-11-02T12:00:00Z'));
  assert.equal(result.validFrom, '2026-11-01');
  assert.equal(result.validThrough, '2026-11-30');
  assert.equal(result.yearInferred, false);
});

test('parses an expiry-only flyer date', () => {
  const result = parsePromotionScheduleText('Promoción válida hasta el 30 de noviembre', new Date('2026-11-02T12:00:00Z'));
  assert.equal(result.validFrom, null);
  assert.equal(result.validThrough, '2026-11-30');
  assert.equal(result.yearInferred, true);
});

test('parses numeric flyer date ranges', () => {
  const result = parsePromotionScheduleText('Del 01/11 al 30/11/2026', new Date('2026-11-02T12:00:00Z'));
  assert.equal(result.validFrom, '2026-11-01');
  assert.equal(result.validThrough, '2026-11-30');
  assert.equal(result.yearInferred, false);
});

test('parses numeric expiry-only dates', () => {
  const result = parsePromotionScheduleText('Válido hasta el 30/11/2026', new Date('2026-11-02T12:00:00Z'));
  assert.equal(result.validThrough, '2026-11-30');
  assert.equal(result.yearInferred, false);
});

test('schedules the next collection for the day after the explicit expiry date', () => {
  const result = parsePromotionScheduleText('Válido hasta el 30/11/2026', new Date('2026-11-20T12:00:00Z'));
  assert.equal(result.validThrough, '2026-11-30');
  assert.equal(result.nextCheckAt, '2026-12-01');
});

test('checks undated banners weekly even when another promotion has a later expiry', () => {
  const result = summarizePageSchedule([
    { visibleText: { schedule: { validThrough: '2026-12-31', nextCheckAt: '2027-01-01', nextCheckReason: 'explicit_validity_end', recurrence: [] } } },
    { visibleText: { schedule: { validThrough: null, nextCheckAt: '2026-11-27', nextCheckReason: 'unknown_validity_weekly_safety_refresh', recurrence: null } } },
  ], new Date('2026-11-20T12:00:00Z'));
  assert.equal(result.nextCheckAt, '2026-11-27');
  assert.equal(result.validThrough, null);
  assert.equal(result.checkReason, 'unknown_validity_weekly_safety_refresh');
});

test('moves an expired-only page to weekly safety rechecks', () => {
  const result = summarizePageSchedule([
    { visibleText: { schedule: { validThrough: '2026-11-10', nextCheckAt: '2026-11-11', nextCheckReason: 'explicit_validity_end', recurrence: [] } } },
  ], new Date('2026-11-20T12:00:00Z'));
  assert.equal(result.nextCheckAt, '2026-11-27');
  assert.equal(result.validThrough, null);
  assert.equal(result.checkReason, 'expired_banner_weekly_safety_recheck');
});
