import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretCarrefourLegalDocument, parseArgentineMoney } from '../src/legal-terms.js';

test('parses Argentine money notation without confusing thousands separators', () => {
  assert.equal(parseArgentineMoney('$ 20.000'), 20000);
  assert.equal(parseArgentineMoney('$ 1.250,50'), 1250.5);
  assert.equal(parseArgentineMoney('20000'), 20000);
});

test('extracts explicit terms with page-level evidence and never authorizes automatic application', () => {
  const result = interpretCarrefourLegalDocument({
    id: 'legal-123',
    finalUrl: 'https://www.carrefour.com.ar/legales/campana',
    pages: [
      { index: 1, text: '15% de descuento con Mercado Pago los jueves.\nCompra mínima $ 20.000.\nTope de reintegro $ 5.000.' },
      { index: 2, text: 'Válido hasta el 31/12/2026.\nBeneficio no acumulable con otras promociones.\nExcluye productos de perfumería.\nVálido en tiendas físicas.' },
    ],
  });
  assert.equal(result.benefit.value.value, 15);
  assert.equal(result.minimumSpend.value.amount, 20000);
  assert.equal(result.cap.value.amount, 5000);
  assert.equal(result.validity.value.date, '2026-12-31');
  assert.deepEqual(result.weekdays.value, ['jueves']);
  assert.deepEqual(result.paymentMethods.value, [{ mention: 'Mercado Pago' }]);
  assert.equal(result.stacking.value, 'not_cumulative');
  assert.deepEqual(result.channels.value, ['in_store']);
  assert.equal(result.exclusions.status, 'found');
  assert.equal(result.requiresHumanReview, true);
  assert.equal(result.autoApplyAllowed, false);
  assert.equal(result.benefit.candidates[0].evidence.page, 1);
  assert.equal(result.validity.candidates[0].evidence.page, 2);
});

test('keeps multiple possible discount percentages ambiguous instead of choosing one', () => {
  const result = interpretCarrefourLegalDocument({
    fullText: '15% de descuento con banco A y 20% de reintegro con banco B.',
  });
  assert.equal(result.benefit.status, 'ambiguous');
  assert.equal(result.benefit.value, null);
  assert.equal(result.requiresHumanReview, true);
});

test('does not invent terms when the legal has no recognizable structured conditions', () => {
  const result = interpretCarrefourLegalDocument({ fullText: 'Bases y condiciones generales de la campaña.' });
  assert.equal(result.interpretationStatus, 'pending_no_structured_terms');
  assert.equal(result.benefit.status, 'not_found');
  assert.equal(result.minimumSpend.status, 'not_found');
  assert.equal(result.autoApplyAllowed, false);
});


test('interprets an explicit from-through validity range as one structured period', () => {
  const result = interpretCarrefourLegalDocument({
    fullText: 'La promoción tiene vigencia desde el 01/12/2026 hasta el 31/12/2026.',
  });
  assert.deepEqual(result.validity.value, {
    startDate: '2026-12-01',
    endDate: '2026-12-31',
  });
  assert.equal(result.validity.status, 'found');
});

test('combines a uniquely stated start and end date across legal lines', () => {
  const result = interpretCarrefourLegalDocument({
    pages: [
      { index: 1, text: 'Vigencia desde el 01/12/2026.' },
      { index: 2, text: 'Válido hasta el 31/12/2026.' },
    ],
  });
  assert.deepEqual(result.validity.value, {
    startDate: '2026-12-01',
    endDate: '2026-12-31',
  });
  assert.deepEqual(result.validity.candidates[0].evidence.page, [1, 2]);
});

test('interprets Carrefour legal validity written as DEL date AL date', () => {
  const result = interpretCarrefourLegalDocument({
    id: 'inline-range', fullText: 'PROMOCIÓN VÁLIDA DEL 10/12/2026 AL 17/12/2026 INCLUSIVE.',
  });
  assert.equal(result.validity.status, 'found');
  assert.deepEqual(result.validity.value, { startDate: '2026-12-10', endDate: '2026-12-17' });
});


test('does not misread OCR-concatenated NOACUMULABLE as cumulative', () => {
  const result = interpretCarrefourLegalDocument({
    fullText: 'PROMOCIÓN VÁLIDA DEL 10/12/2026 AL 17/12/2026 INCLUSIVE. NOACUMULABLE CON OTRAS PROMOCIONES VIGENTES.',
  });
  assert.equal(result.stacking.value, 'not_cumulative');
});

test('captures exclusions written as NO INCLUYE and NO PARTICIPAN', () => {
  const result = interpretCarrefourLegalDocument({
    fullText: 'EXCLUSIVO PARA HIPERMERCADOS. NO INCLUYE MARKET PARANÁ. NO PARTICIPAN CARREFOUR EXPRESS.',
  });
  assert.equal(result.exclusions.status, 'found');
  assert.equal(result.exclusions.value.length, 1);
  assert.match(result.exclusions.value[0], /NO INCLUYE MARKET PARANÁ/);
});


test('keeps benefit-to-payment links inside the exact legal clause', () => {
  const result = interpretCarrefourLegalDocument({
    id: 'separate-benefits',
    pages: [{
      index: 1,
      text: '15% de descuento con Visa Banco Santander. 20% de reintegro con Mercado Pago.',
    }],
  });
  assert.equal(result.benefitPaymentAssociations.length, 2);
  assert.deepEqual(
    result.benefitPaymentAssociations.map((item) => ({
      benefit: item.benefit,
      paymentMethod: item.paymentMethod,
      status: item.associationStatus,
    })),
    [
      { benefit: { type: 'percentage', value: 15 }, paymentMethod: 'Visa + Banco Santander', status: 'unambiguous_same_clause' },
      { benefit: { type: 'percentage', value: 20 }, paymentMethod: 'Mercado Pago', status: 'unambiguous_same_clause' },
    ],
  );
  assert.ok(result.benefitPaymentAssociations.every((item) => item.autoApplyAllowed === false));
});

test('does not associate a payment method from a separate clause with a benefit', () => {
  const result = interpretCarrefourLegalDocument({
    fullText: '15% de descuento los jueves. Exclusivo con Visa Banco Santander.',
  });
  assert.equal(result.benefitPaymentAssociations.length, 2);
  assert.equal(result.benefitPaymentAssociations[0].associationStatus, 'incomplete_same_clause');
  assert.equal(result.benefitPaymentAssociations[0].paymentMethod, null);
  assert.equal(result.benefitPaymentAssociations[1].associationStatus, 'incomplete_same_clause');
  assert.equal(result.benefitPaymentAssociations[1].benefit, null);
});

test('marks multiple benefits or payment methods in one clause ambiguous', () => {
  const result = interpretCarrefourLegalDocument({
    fullText: '15% de descuento con Visa y 20% de reintegro con Mastercard.',
  });
  assert.equal(result.benefitPaymentAssociations.length, 1);
  assert.equal(result.benefitPaymentAssociations[0].associationStatus, 'ambiguous_same_clause');
  assert.equal(result.benefitPaymentAssociations[0].benefit, null);
  assert.equal(result.benefitPaymentAssociations[0].paymentMethod, null);
});


test('keeps an explicitly paired bank and MODO as one conjunctive payment option', () => {
  const result = interpretCarrefourLegalDocument({
    fullText: '20% de descuento con Banco Santander y MODO los jueves.',
  });
  assert.equal(result.benefitPaymentAssociations.length, 1);
  assert.equal(result.benefitPaymentAssociations[0].paymentMethod, 'Banco Santander + MODO');
  assert.equal(result.benefitPaymentAssociations[0].associationStatus, 'unambiguous_same_clause');
  assert.equal(result.benefitPaymentAssociations[0].autoApplyAllowed, false);
});
