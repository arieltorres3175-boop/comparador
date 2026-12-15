import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExactEanPriceComparisons } from './catalog-price-comparison.mjs';

test('compara Coto con VTEX solo cuando coincide el EAN exacto', () => {
  const result = buildExactEanPriceComparisons([
    { store: 'Coto', query: '7791234567890', ok: true, matches: [
      { ean: '7791234567890', name: 'Leche entera 1 L', rawPrice: '$1.500,00' },
      { ean: '7799999999999', name: 'Otro producto', price: 900 },
    ] },
    { store: 'Jumbo', query: '7791234567890', ok: true, matches: [
      { ean: '7791234567890', name: 'Leche entera 1 L', sellers: [{ price: 1400, availableQuantity: 4 }] },
    ] },
    { store: 'Disco', query: '7791234567890', ok: true, matches: [
      { ean: '7791234567891', name: 'Variante distinta', sellers: [{ price: 1000 }] },
    ] },
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0].ean, '7791234567890');
  assert.equal(result[0].lowestPublishedPrice, 1400);
  assert.deepEqual(result[0].offers.map((offer) => offer.store), ['Jumbo', 'Coto']);
  assert.equal(result[0].offers[0].availability, 'reported_in_stock');
  assert.equal(result[0].offers[1].availability, 'unknown');
  assert.deepEqual(result[0].unknownAvailabilityStores, ['Coto']);
});

test('no toma precios inválidos ni confunde stock cero con disponibilidad', () => {
  const result = buildExactEanPriceComparisons([
    { store: 'Coto', query: '7791234567890', ok: true, matches: [{ ean: '7791234567890', price: 0 }] },
    { store: 'Vea', query: '7791234567890', ok: true, matches: [
      { ean: '7791234567890', sellers: [{ price: '1.200,50', availableQuantity: 0 }] },
    ] },
    { store: 'DIA', query: '7791234567890', ok: true, matches: [
      { ean: '7791234567890', sellers: [{ price: '1.100,00', availableQuantity: 3 }] },
    ] },
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0].offers[0].store, 'DIA');
  assert.equal(result[0].offers[1].availability, 'reported_out_of_stock');
});
