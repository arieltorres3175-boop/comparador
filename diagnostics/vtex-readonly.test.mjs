import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeVtexPayload, teaserFields } from './vtex-readonly.mjs';

test('accepts the VTEX product-search envelope and counts EANs and priced offers', () => {
  const summary = summarizeVtexPayload({
    products: [{
      productName: 'Leche entera',
      items: [{
        ean: '7790000000001',
        sellers: [{ commertialOffer: { Price: 1200, PriceWithoutDiscount: 1500, PriceTags: [{ name: 'discount' }], teasers: [{ name: '20% off' }], AvailableQuantity: 0 } }],
      }],
    }],
  });
  assert.equal(summary.valid, true);
  assert.equal(summary.productCount, 1);
  assert.equal(summary.eanCount, 1);
  assert.equal(summary.pricedItemCount, 1);
  assert.equal(summary.priceWithoutDiscountHigherCount, 1);
  assert.equal(summary.priceWithoutDiscountWithin3xCount, 1);
  assert.equal(summary.priceWithoutDiscountOver3xCount, 0);
  assert.equal(summary.priceTagCount, 1);
  assert.equal(summary.teaserCount, 1);
});

test('detects teaser/promotion fields through the 20-product diagnostic sample', () => {
  const products = Array.from({ length: 20 }, (_, index) => ({
    items: [{ sellers: [{ commertialOffer: index === 19
      ? { Teasers: [{ name: '40% off diapers' }] }
      : {} }] }],
  }));
  const fields = teaserFields(products);
  assert.ok(fields.some(field => field.path.includes('products[19].') && /Teasers/.test(field.path)));
  assert.equal(fields.find(field => /Teasers/.test(field.path)).count, 1);
});

test('rejects unexpected VTEX response shapes', () => {
  assert.equal(summarizeVtexPayload({ products: {} }).valid, false);
  assert.equal(summarizeVtexPayload(null).valid, false);
});
