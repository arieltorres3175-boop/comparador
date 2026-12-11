import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OFFICIAL_PROMOTION_SOURCES,
  validateOfficialSource,
  weeklyRefreshPlan,
} from '../src/source-registry.js';

test('weekly registry contains retailer catalogs and payment-provider legal sources', () => {
  const kinds = new Set(OFFICIAL_PROMOTION_SOURCES.map((source) => source.kind));
  assert.ok(kinds.has('retailer_catalog_and_promotions'));
  assert.ok(kinds.has('retailer_legal_and_catalog'));
  assert.ok(kinds.has('payment_provider_promotions'));
  assert.ok(kinds.has('payment_provider_legal'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.owner === 'MODO'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.owner === 'Mercado Pago'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.owner.includes('Cuenta DNI')));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.owner === 'Makro'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.owner === 'Jumbo'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.owner === 'Disco'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.owner === 'Vea'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.owner === 'DIA'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.owner === 'ChangoMás'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.owner === 'La Anónima'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.id === 'dia-online-legal'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.id === 'changomas-online-legal'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.id === 'la-anonima-promotions'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.owner === 'Banco Nación'));
  assert.ok(OFFICIAL_PROMOTION_SOURCES.some((source) => source.owner === 'Banco Credicoop'));
  const imageHosts = (id) => OFFICIAL_PROMOTION_SOURCES.find((source) => source.id === id)?.allowedImageHosts ?? [];
  assert.ok(imageHosts('carrefour-retailer-promotions').includes('carrefourar.vtexassets.com'));
  assert.ok(imageHosts('jumbo-retailer-legal').includes('jumboargentinaio.vtexassets.com'));
  assert.ok(imageHosts('disco-retailer-legal').includes('discoargentina.vtexassets.com'));
  assert.ok(imageHosts('credicoop-supermarket-benefits').includes('files.soft-cake.net'));
  assert.ok(imageHosts('macro-benefits').includes('d18sfile8nklfm.cloudfront.net'));
});

test('only HTTPS source definitions with a weekly cadence are accepted', () => {
  assert.equal(validateOfficialSource({
    id: 'bad', owner: 'x', kind: 'legal', url: 'http://example.com',
    cadenceDays: 7, authority: 'bank',
  }), false);
  assert.equal(validateOfficialSource({
    id: 'good', owner: 'x', kind: 'legal', url: 'https://example.com/legal',
    cadenceDays: 7, authority: 'bank',
  }), true);
});

test('every scheduled source remains blocked until its complete legal is verified', () => {
  const plan = weeklyRefreshPlan();
  assert.equal(plan.length, OFFICIAL_PROMOTION_SOURCES.length);
  for (const source of plan) {
    assert.equal(source.activationPolicy, 'blocked_until_complete_legal_verified');
    assert.ok(source.requiredEvidence.includes('complete_legal_text'));
    assert.ok(source.requiredEvidence.includes('stacking_policy'));
    assert.ok(source.requiredEvidence.includes('valid_through'));
    assert.ok(source.requiredEvidence.includes('branch_ids_and_geographic_scope'));
    assert.ok(source.requiredEvidence.includes('branch_specific_payment_acceptance_and_exceptions'));
    assert.ok(source.requiredEvidence.includes('payment_terminal_and_checkout_constraints'));
    assert.ok(source.requiredEvidence.includes('included_products_brands_categories_eans'));
    assert.ok(source.requiredEvidence.includes('accepted_payment_mode_qr_nfc_pos_cash_account'));
    assert.ok(source.requiredEvidence.includes('legal_search_path_and_link_evidence'));
  }
});
