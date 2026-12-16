import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInlineLegalDocument, preserveInlineLegalCardEvidence } from '../src/carrefour-inline-legal.js';

test('captures legal text from the same Carrefour promotion card without enabling discounts', () => {
  const document = buildInlineLegalDocument({
    promotionId: 'carrefour-1',
    legalText: 'PROMOCIÓN VÁLIDA DEL 10/12/2026 AL 17/12/2026 INCLUSIVE. EXCLUSIVO PARA HIPERMERCADOS CARREFOUR. NO ACUMULABLE CON OTRAS PROMOCIONES. LLEVANDO 3 PRODUCTOS PAGÁS 2.',
    cardTitle: 'Del 10 al 17 de diciembre - 3x2',
    sourceUrl: 'https://www.carrefour.com.ar/promociones',
  });
  assert.ok(document);
  assert.equal(document.sourceType, 'carrefour_vtex_expanded_card');
  assert.equal(document.status, 'captured_inline_text');
  assert.equal(document.interpretation.autoApplyAllowed, false);
  assert.equal(document.interpretation.requiresHumanReview, true);
  assert.deepEqual(document.interpretation.validity.value, { startDate: '2026-12-10', endDate: '2026-12-17' });
  assert.ok(document.interpretation.mechanics.value.includes('3x2'));
});

test('rejects generic or incomplete inline card fragments', () => {
  assert.equal(buildInlineLegalDocument({
    promotionId: 'carrefour-2', legalText: 'Ver legal',
    sourceUrl: 'https://www.carrefour.com.ar/promociones',
  }), null);
});


test('preserves the legal text and identity of the exact Carrefour card through enrichment', () => {
  const legalText = 'PROMOCIÓN VÁLIDA DEL 10/12/2026 AL 17/12/2026 INCLUSIVE. EXCLUSIVO PARA HIPERMERCADOS CARREFOUR. NO ACUMULABLE CON OTRAS PROMOCIONES. LLEVANDO 3 PRODUCTOS PAGÁS 2.';
  const promotion = preserveInlineLegalCardEvidence(
    { id: 'carrefour-7', visibleText: legalText },
    { inlineLegalText: legalText, inlineLegalTitle: 'Banner 3x2', inlineLegalCardKey: 'https://www.carrefour.com.ar/banner-7.jpg' },
  );
  assert.equal(promotion.inlineLegalText, legalText);
  assert.equal(promotion.inlineLegalTitle, 'Banner 3x2');
  assert.equal(promotion.inlineLegalCardKey, 'https://www.carrefour.com.ar/banner-7.jpg');
});
