import test from 'node:test';
import assert from 'node:assert/strict';
import { inferPromotionScope, resolvePromotionScope } from '../src/resolve-promotion-scope.js';

const catalogue = [
  { store_id: 'carrefour', ean: '7790000000001', brand_id: 'quilmes', brand_name: 'Quilmes', product_id: 'quilmes-lager-1l', product_name: 'Quilmes Lager 1 L', category_id: 'cervezas', category_name: 'Cervezas' },
  { store_id: 'carrefour', ean: '7790000000002', brand_id: 'quilmes', brand_name: 'Quilmes', product_id: 'quilmes-stout-1l', product_name: 'Quilmes Stout 1 L', category_id: 'cervezas', category_name: 'Cervezas' },
  { store_id: 'carrefour', ean: '7790000000003', brand_id: 'comfort', brand_name: 'Comfort', product_id: 'comfort-suavizante-900', product_family_id: 'comfort-suavizante', product_name: 'Comfort Suavizante 900 ml', product_family_name: 'Comfort Suavizante', category_id: 'lavado-ropa', category_name: 'Lavado de ropa' },
  { store_id: 'carrefour', ean: '7790000000004', brand_id: 'arcor', brand_name: 'Arcor', product_id: 'cerealitas-clasicas-200', product_family_id: 'cerealitas-clasicas', product_name: 'Galletitas Cerealitas clásicas 200 g', product_family_name: 'Galletitas Cerealitas clásicas', category_id: 'galletitas', category_name: 'Galletitas' },
  { store_id: 'carrefour', ean: '7790000000005', brand_id: 'arcor', brand_name: 'Arcor', product_id: 'cerealitas-integrales-200', product_family_id: 'cerealitas-integrales', product_name: 'Galletitas Cerealitas integrales 200 g', product_family_name: 'Galletitas Cerealitas integrales', category_id: 'galletitas', category_name: 'Galletitas' },
  { store_id: 'jumbo', ean: '7790000000099', brand_id: 'quilmes', brand_name: 'Quilmes', product_id: 'quilmes-jumbo', product_name: 'Quilmes Lager 1 L', category_id: 'cervezas', category_name: 'Cervezas' },
];

test('recognizes a brand-wide offer and resolves all that retailer brand EANs only', () => {
  const scope = inferPromotionScope('Quilmes 25% de descuento', catalogue);
  assert.deepEqual(scope, { type: 'brand', value: 'quilmes', explicit: true });
  const resolved = resolvePromotionScope({
    retailerId: 'carrefour', scope, catalogProducts: catalogue, legalScopeConfirmed: true,
  });
  assert.equal(resolved.status, 'resolved_exact_eans');
  assert.deepEqual(resolved.eligibleEans, ['7790000000001', '7790000000002']);
});

test('recognizes a named product family instead of widening it to the manufacturer brand', () => {
  const scope = inferPromotionScope('Galletitas Cerealitas clásicas, segunda unidad 70% de descuento', catalogue);
  assert.deepEqual(scope, { type: 'product', value: 'cerealitas-clasicas', explicit: true });
  const resolved = resolvePromotionScope({
    retailerId: 'carrefour', scope, catalogProducts: catalogue, legalScopeConfirmed: true,
  });
  assert.deepEqual(resolved.eligibleEans, ['7790000000004']);
});

test('recognizes explicit brand scope and resolves all Comfort SKUs under that brand', () => {
  const scope = inferPromotionScope('25% en la marca Comfort', catalogue);
  assert.deepEqual(scope, { type: 'brand', value: 'comfort', explicit: true });
  const resolved = resolvePromotionScope({
    retailerId: 'carrefour', scope, catalogProducts: catalogue, legalScopeConfirmed: true,
  });
  assert.deepEqual(resolved.eligibleEans, ['7790000000003']);
});


test('recognizes an explicit brand when discount wording follows the brand name', () => {
  const scope = inferPromotionScope('25% de descuento en la marca Comfort todos los jueves', catalogue);
  assert.deepEqual(scope, { type: 'brand', value: 'comfort', explicit: true });
});

test('does not cross retailer catalogues when resolving a brand', () => {
  const resolved = resolvePromotionScope({
    retailerId: 'carrefour',
    scope: { type: 'brand', value: 'quilmes' },
    catalogProducts: catalogue,
    legalScopeConfirmed: true,
  });
  assert.ok(!resolved.eligibleEans.includes('7790000000099'));
});

test('keeps matches pending until official legal scope confirms the target', () => {
  const resolved = resolvePromotionScope({
    retailerId: 'carrefour',
    scope: { type: 'brand', value: 'quilmes' },
    catalogProducts: catalogue,
  });
  assert.equal(resolved.status, 'pending_scope_review');
  assert.equal(resolved.calculatorEligible, false);
  assert.equal(resolved.reason, 'official_legal_scope_not_confirmed');
  assert.deepEqual(resolved.eligibleEans, []);
});

test('keeps unknown, ambiguous, missing-EAN and unmatched scopes pending', () => {
  assert.equal(resolvePromotionScope({
    retailerId: 'carrefour', scope: { type: 'category', value: 'cervezas' },
    catalogProducts: [{ store_id: 'carrefour', ean: 'bad', category_id: 'cervezas' }],
    legalScopeConfirmed: true,
  }).reason, 'one_or_more_catalog_matches_lack_valid_ean');

  assert.equal(resolvePromotionScope({
    retailerId: 'carrefour', scope: { type: 'brand', value: 'quilmes' },
    catalogProducts: catalogue,
  }).reason, 'official_legal_scope_not_confirmed');

  assert.equal(resolvePromotionScope({
    retailerId: 'carrefour', scope: { type: 'brand', value: 'unknown' },
    catalogProducts: catalogue, legalScopeConfirmed: true,
  }).reason, 'scope_has_no_matches_in_retailer_catalog');

  assert.equal(inferPromotionScope('25% en productos seleccionados', catalogue).type, 'unknown');
});
