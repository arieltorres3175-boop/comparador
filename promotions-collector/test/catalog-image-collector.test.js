import test from 'node:test';
import assert from 'node:assert/strict';
import { inferCatalogSignals, buildCatalogOfferCandidate } from '../src/catalog-image-collector.js';

test('detecta porcentajes, marcas y mecánicas de cantidad desde OCR de folletos', () => {
  const result = inferCatalogSignals('YOGUR LA SERENISIMA 40% DE DESCUENTO. LLEVANDO 2 UNIDADES $ 1.999,00');
  assert.deepEqual(result.discountPercentCandidates, [40]);
  assert.ok(result.brandCandidates.includes('LA SERENÍSIMA'));
  assert.ok(result.quantityMechanicCandidates.some(value => value.includes('llevando')));
  assert.ok(result.priceCandidates.includes('1.999,00'));
});

test('un candidato de folleto nunca queda habilitado automáticamente para el calculador', () => {
  const candidate = buildCatalogOfferCandidate({
    retailer: 'Coto', catalogId: 'catalogo-prueba', pageNumber: 2,
    imageUrl: 'https://www.coto.com.ar/catalogo/pagina2.jpg',
    imageSha256: 'abc123', ocrText: '40% DESCUENTO YOGUR LA SERENISIMA',
    observedAt: '2026-12-12T12:00:00.000Z',
  });
  assert.equal(candidate.productMatchStatus, 'needs_product_resolution');
  assert.equal(candidate.legalStatus, 'needs_legal_validation');
  assert.equal(candidate.calculatorEligible, false);
  assert.equal(candidate.sourcePage, 2);
});
