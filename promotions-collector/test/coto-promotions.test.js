import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText, buildDateSchedule, groupPromotionsByDayAndChannel } from '../src/coto-promotions.js';

test('normalizes Coto promotion text', () => {
  assert.equal(normalizeText('25% de\n descuento\t sin tope'), '25% de descuento sin tope');
});

test('maps the seven requested dates to Coto weekday identifiers', () => {
  assert.deepEqual(buildDateSchedule('2026-12-12', '2026-12-18'), [
    { selectedDate: '2026-12-12', day: 'Sábado', weekdayId: 7 },
    { selectedDate: '2026-12-13', day: 'Domingo', weekdayId: 1 },
    { selectedDate: '2026-12-14', day: 'Lunes', weekdayId: 2 },
    { selectedDate: '2026-12-15', day: 'Martes', weekdayId: 3 },
    { selectedDate: '2026-12-16', day: 'Miércoles', weekdayId: 4 },
    { selectedDate: '2026-12-17', day: 'Jueves', weekdayId: 5 },
    { selectedDate: '2026-12-18', day: 'Viernes', weekdayId: 6 },
  ]);
});

test('groups official API promotions by day and channel, including Mercado Pago weekend cards', () => {
  const payload = {
    codigoError: '0',
    result: {
      promocionesDigitales: [
        { id: '101', textoDescuento: '15% DE DESCUENTO', descripcion: 'Visa', observacion: 'Online', icono: 'logo_visa.png', dias: [{ id: 5, descripcion: 'Jueves' }] },
      ],
      promocionesSucursalesFisicas: [
        { id: '718', textoDescuento: '20% DE DESCUENTO', descripcion: 'Exclusivo en sucursales. Utilizando todos los medios de pago dentro de la app', observacion: 'No válido para venta online.', icono: 'logo_mercadopago.png', dias: [{ id: 7, descripcion: 'Sabado' }, { id: 1, descripcion: 'Domingo' }] },
      ],
    },
  };
  const schedule = buildDateSchedule('2026-12-12', '2026-12-18');
  const views = groupPromotionsByDayAndChannel(payload, schedule);
  assert.equal(views.length, 14);
  const saturdayStores = views.find(view => view.day === 'Sábado' && view.channel === 'Sucursales');
  const sundayStores = views.find(view => view.day === 'Domingo' && view.channel === 'Sucursales');
  const saturdayOnline = views.find(view => view.day === 'Sábado' && view.channel === 'Online');
  assert.equal(saturdayStores.cards[0].promotionId, '718');
  assert.equal(sundayStores.cards[0].promotionId, '718');
  assert.equal(saturdayOnline.cardCount, 0);
  assert.equal(saturdayStores.cards[0].imageUrl, 'https://static.cotodigital3.com.ar/sitios/cdigi/static/content/images/nuevositio/bancos/logo_mercadopago.png');
  assert.equal(saturdayStores.cards[0].calculatorEligible, false);
});

test('rejects impossible dates, reversed ranges, and windows longer than seven days', () => {
  assert.throws(() => buildDateSchedule('2026-02-30', '2026-03-01'), /fecha válida/);
  assert.throws(() => buildDateSchedule('2026-12-18', '2026-12-12'), /anterior/);
  assert.throws(() => buildDateSchedule('2026-01-01', '2026-01-08'), /siete días/);
});
