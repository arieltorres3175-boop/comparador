import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText, extractLegalReferences, buildDateSchedule } from '../src/coto-promotions.js';

test('normalizes Coto promotion text', () => {
  assert.equal(normalizeText('25% de\n descuento\t sin tope'), '25% de descuento sin tope');
});

test('keeps unique official legal references related to each promotion', () => {
  const links = [
    { text: 'Para más información y condiciones o limitaciones aplicables, consulte aquí', href: 'https://www.coto.com.ar/legales/mercado-pago' },
    { text: 'Ver legales Mercado Pago', href: 'https://www.coto.com.ar/legales/mercado-pago' },
    { text: 'Términos y condiciones', href: 'https://www.coto.com.ar/terminos-descuentos' },
    { text: 'Instagram', href: 'https://instagram.com/coto' },
  ];
  const result = extractLegalReferences(links);
  assert.equal(result.length, 2);
  assert.ok(result.some(link => link.url.includes('mercado-pago')));
  assert.ok(result.some(link => link.url.includes('terminos-descuentos')));
});

test('maps each requested date to its correct Spanish weekday', () => {
  assert.deepEqual(buildDateSchedule('2026-12-12', '2026-12-18'), [
    { selectedDate: '2026-12-12', day: 'Sábado' },
    { selectedDate: '2026-12-13', day: 'Domingo' },
    { selectedDate: '2026-12-14', day: 'Lunes' },
    { selectedDate: '2026-12-15', day: 'Martes' },
    { selectedDate: '2026-12-16', day: 'Miércoles' },
    { selectedDate: '2026-12-17', day: 'Jueves' },
    { selectedDate: '2026-12-18', day: 'Viernes' },
  ]);
});

test('rejects impossible dates, reversed ranges, and windows longer than seven days', () => {
  assert.throws(() => buildDateSchedule('2026-02-30', '2026-03-01'), /fecha válida/);
  assert.throws(() => buildDateSchedule('2026-12-18', '2026-12-12'), /anterior/);
  assert.throws(() => buildDateSchedule('2026-01-01', '2026-01-08'), /siete días/);
});
