import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateProductImageRights, buildProductImageRecord } from '../src/product-image-rights.js';

const url = 'https://images.example.test/product.jpg';

test('EAN is an identifier, not an image licence', () => {
  const result = evaluateProductImageRights({
    url, ean: '7791234567890', provider: 'gs1', license: 'unknown',
  });
  assert.equal(result.allowed, false);
  assert.ok(result.reasons.includes('ean_gtin_does_not_grant_image_reuse_rights'));
});

test('GS1 image requires written permission, redistribution and commercial scope', () => {
  const blocked = evaluateProductImageRights({
    url, ean: '7791234567890', provider: 'gs1_argentina',
    writtenPermission: true, redistributionAllowed: true,
    commercialUseAllowed: false, thirdPartyRightsCleared: true,
  });
  assert.equal(blocked.allowed, false);
  const allowed = evaluateProductImageRights({
    url, ean: '7791234567890', provider: 'gs1_argentina',
    writtenPermission: true, redistributionAllowed: true,
    commercialUseAllowed: true, thirdPartyRightsCleared: true,
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.status, 'allowed_under_documented_gs1_permission');
});

test('Open Food Facts CC BY-SA requires attribution, licence URL and rights review', () => {
  const incomplete = evaluateProductImageRights({
    url, ean: '7791234567890', provider: 'open_food_facts',
    license: 'CC-BY-SA-3.0', attribution: 'Open Food Facts contributors',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
    commercialUseAllowed: true,
  });
  assert.equal(incomplete.allowed, false);
  assert.equal(incomplete.shareAlikeRequired, true);
  assert.ok(incomplete.reasons.includes('product_packaging_or_embedded_graphics_rights_not_confirmed'));

  const compliant = evaluateProductImageRights({
    url, ean: '7791234567890', provider: 'open_food_facts',
    license: 'CC-BY-SA-3.0', attribution: 'Open Food Facts contributors',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
    commercialUseAllowed: true, thirdPartyRightsCleared: true,
  });
  assert.equal(compliant.allowed, true);
  assert.equal(compliant.status, 'allowed_cc_by_sa_with_attribution_and_sharealike');
});

test('retailer product image is blocked without explicit permission', () => {
  const result = evaluateProductImageRights({
    url, provider: 'retailer', ean: '7791234567890',
  });
  assert.equal(result.allowed, false);
  assert.ok(result.reasons.includes('retailer_image_not_reusable_without_explicit_permission'));
});

test('invalid URLs and invalid EANs are rejected', () => {
  assert.equal(evaluateProductImageRights({ url: 'http://images.test/a.jpg', provider: 'manufacturer' }).allowed, false);
  assert.equal(evaluateProductImageRights({ url, ean: 'ABC', provider: 'manufacturer' }).allowed, false);
});

test('product image record carries a fail-closed display decision', () => {
  const record = buildProductImageRecord({
    ean: '7791234567890',
    image: { url, provider: 'retailer' },
    productId: 'product-1',
  });
  assert.equal(record.imageDisplayAllowed, false);
  assert.equal(record.imageRightsStatus, 'blocked_unverified_rights');
  assert.equal(record.ean, '7791234567890');
});
