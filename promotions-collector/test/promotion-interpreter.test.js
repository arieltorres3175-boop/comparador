import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretPromotionText } from '../src/promotion-interpreter.js';

test('interprets common shelf mechanics but never activates candidates', () => {
  const candidates = interpretPromotionText('2x1 en productos seleccionados. Vigencia desde 01/12/2026 hasta 07/12/2026.', { retailer: 'Coto', sourceUrl: 'https://www.coto.com.ar' });
  assert.ok(candidates.some(item => item.mechanic === 'two_for_one'));
  assert.equal(candidates[0].calculatorEligible, false);
  assert.equal(candidates[0].reviewStatus, 'pending_legal_verification');
});

test('recognizes second unit percentage and payment keywords', () => {
  const candidates = interpretPromotionText('70% de descuento en la segunda unidad pagando con Mercado Pago. Compra mínima $ 10.000.', { retailer: 'DIA' });
  assert.ok(candidates.some(item => item.mechanic === 'second_unit_percentage' && item.value === 70));
  const reversed = interpretPromotionText('70% de descuento en la segunda unidad.');
  assert.ok(reversed.some(item => item.mechanic === 'second_unit_percentage' && item.value === 70));
  assert.ok(candidates[0].paymentKeywords.includes('mercado pago'));
});

test('does not invent dates from invalid calendar values', () => {
  const candidates = interpretPromotionText('2x1 válido hasta 31/02/2026');
  assert.equal(candidates[0].validFrom, null);
  assert.equal(candidates[0].validThrough, null);
});
