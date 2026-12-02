import test from 'node:test';
import assert from 'node:assert/strict';
import { vtexProducts } from './index.js';

const product = (offer) => [{
  productName: 'Arroz publicado 1 kg',
  link: '/arroz-publicado-1kg/p',
  items: [{
    name: 'Arroz publicado 1 kg',
    ean: '7790000000001',
    sellers: [{ commertialOffer: offer }],
  }],
}];

test('conserva precio publicado cuando VTEX informa stock cero y seller no disponible', () => {
  const offers = vtexProducts(product({
    Price: 5000,
    AvailableQuantity: 0,
    IsAvailable: false,
  }), 'Jumbo', 'www.jumbo.com.ar');

  assert.equal(offers.length, 1);
  assert.equal(offers[0].price, 5000);
  assert.equal(offers[0].stock, 0);
});

test('conserva precio publicado cuando VTEX no informa stock', () => {
  const offers = vtexProducts(product({ Price: 4200 }), 'Jumbo', 'www.jumbo.com.ar');

  assert.equal(offers.length, 1);
  assert.equal(offers[0].price, 4200);
  assert.equal(offers[0].stock, null);
});

test('elige el menor precio publicado sin usar stock como filtro', () => {
  const offers = vtexProducts([{
    productName: 'Arroz publicado 1 kg',
    items: [{
      name: 'Arroz publicado 1 kg',
      ean: '7790000000001',
      sellers: [
        { commertialOffer: { Price: 5200, AvailableQuantity: 8, IsAvailable: true } },
        { commertialOffer: { Price: 4900, AvailableQuantity: 0, IsAvailable: false } },
      ],
    }],
  }], 'Jumbo', 'www.jumbo.com.ar');

  assert.equal(offers.length, 1);
  assert.equal(offers[0].price, 4900);
  assert.equal(offers[0].stock, 0);
});
