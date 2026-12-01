import test from 'node:test';
import assert from 'node:assert/strict';
import { comparePriceEvidence } from './compare-evidence.mjs';

const now = '2026-12-01T12:00:00-03:00';
const base = {
  retailer: 'Carrefour',
  retailerKey: 'carrefour',
  branchMatchKey: 'carrefour:castelar:verified-branch-01',
  branchMatchVerified: true,
  branchName: 'Carrefour Castelar',
  ean: '7790742335609',
  currency: 'ARS',
  observedAt: '2026-12-01T11:30:00-03:00',
};

test('coincidencia SEPA físico + Rappi + PedidosYa respalda el precio físico sin promediar', () => {
  const result = comparePriceEvidence([
    { ...base, source: 'SEPA', channel: 'in_store', price: 3400 },
    { ...base, source: 'RAPPI', channel: 'delivery', price: 3400 },
    { ...base, source: 'PEDIDOSYA', channel: 'delivery', price: 3400 },
  ], { referenceAt: now });

  assert.equal(result.comparisons.length, 1);
  assert.equal(result.comparisons[0].status, 'corroborated_in_store');
  assert.equal(result.comparisons[0].confidence, 'high');
  assert.equal(result.comparisons[0].physicalPriceSupported, true);
  assert.equal(result.comparisons[0].suggestedPhysicalPrice, 3400);
  assert.deepEqual(result.comparisons[0].evidence.map((x) => x.price), [3400, 3400, 3400]);
});

test('una coincidencia de delivery sin SEPA físico no certifica precio de góndola', () => {
  const result = comparePriceEvidence([
    { ...base, source: 'RAPPI', channel: 'delivery', price: 3400 },
    { ...base, source: 'PEDIDOSYA', channel: 'delivery', price: 3400 },
  ], { referenceAt: now });
  assert.equal(result.comparisons[0].status, 'cross_source_match');
  assert.equal(result.comparisons[0].physicalPriceSupported, false);
  assert.equal(result.comparisons[0].suggestedPhysicalPrice, null);
});

test('mantiene divergencias sin promediar precios', () => {
  const result = comparePriceEvidence([
    { ...base, source: 'SEPA', channel: 'in_store', price: 3400 },
    { ...base, source: 'RAPPI', channel: 'delivery', price: 3599 },
  ], { referenceAt: now });
  assert.equal(result.comparisons[0].status, 'price_divergence');
  assert.equal(result.comparisons[0].suggestedPhysicalPrice, null);
  assert.deepEqual(result.comparisons[0].priceRange, { min: 3400, max: 3599 });
});

test('no cruza productos por nombre si no tienen EAN válido', () => {
  const result = comparePriceEvidence([
    { ...base, source: 'SEPA', channel: 'in_store', ean: 'SKU-ABC', price: 3400 },
    { ...base, source: 'RAPPI', channel: 'delivery', ean: 'SKU-ABC', price: 3400 },
  ], { referenceAt: now });
  assert.equal(result.comparisons.length, 0);
  assert.equal(result.rejected.length, 2);
  assert.ok(result.rejected.every((x) => x.reason === 'ean_not_verified'));
});

test('no compara sucursales sin una correspondencia verificada', () => {
  const result = comparePriceEvidence([
    { ...base, source: 'SEPA', channel: 'in_store', branchMatchKey: '', price: 3400 },
    { ...base, source: 'RAPPI', channel: 'delivery', branchMatchKey: '', price: 3400 },
  ], { referenceAt: now });
  assert.equal(result.comparisons.length, 0);
  assert.ok(result.rejected.every((x) => x.reason === 'branch_unmapped'));
});

test('rechaza datos vencidos y conserva la razón', () => {
  const result = comparePriceEvidence([
    { ...base, source: 'SEPA', channel: 'in_store', observedAt: '2026-11-29T11:30:00-03:00', price: 3400 },
  ], { referenceAt: now });
  assert.equal(result.comparisons.length, 0);
  assert.equal(result.rejected[0].reason, 'stale_or_invalid_timestamp');
});

test('la coincidencia dentro de tolerancia es corroboración, no promedio', () => {
  const result = comparePriceEvidence([
    { ...base, source: 'SEPA', channel: 'in_store', price: 3400 },
    { ...base, source: 'RAPPI', channel: 'delivery', price: 3410 },
  ], { referenceAt: now });
  assert.equal(result.comparisons[0].status, 'corroborated_in_store');
  assert.equal(result.comparisons[0].suggestedPhysicalPrice, 3400);
});

test('excluye SEPA cuando la fuente informa que no se actualizó hoy', () => {
  const result = comparePriceEvidence([
    { ...base, source: 'SEPA', channel: 'in_store', price: 3400, sourceUpdatedToday: false },
    { ...base, source: 'RAPPI', channel: 'delivery', price: 3400 },
  ], { referenceAt: now });
  assert.equal(result.comparisons.length, 1);
  assert.equal(result.comparisons[0].status, 'single_source');
  assert.equal(result.comparisons[0].physicalPriceSupported, false);
  assert.ok(result.rejected.some((x) => x.reason === 'source_not_fresh'));
});

test('rechaza una clave de sucursal no verificada aunque coincida entre fuentes', () => {
  const result = comparePriceEvidence([
    { ...base, source: 'SEPA', channel: 'in_store', price: 3400, branchMatchVerified: false },
    { ...base, source: 'RAPPI', channel: 'delivery', price: 3400, branchMatchVerified: false },
  ], { referenceAt: now });
  assert.equal(result.comparisons.length, 0);
  assert.equal(result.rejected.length, 2);
  assert.ok(result.rejected.every((x) => x.reason === 'branch_mapping_unverified'));
});
