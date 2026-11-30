import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

test('recupera búsqueda de varias palabras dividiéndola en términos y descarta falsos positivos', async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const requestedTerms = [];
  const actualProduct = {
    productId: 'coffee-1',
    productName: 'Café molido Arlistán 170 g',
    brand: 'Arlistán',
    link: '/cafe-arlistan/p',
    items: [{
      itemId: 'sku-1',
      name: '170 g',
      ean: '7791111111111',
      images: [],
      sellers: [{ commertialOffer: { Price: 2500, AvailableQuantity: 8 } }],
    }],
  };
  const irrelevantProduct = {
    productId: 'candy-1',
    productName: 'Caramelos sabor café',
    brand: 'Dulcilandia',
    link: '/caramelos-cafe/p',
    items: [{
      itemId: 'sku-2',
      name: '100 g',
      ean: '7792222222222',
      images: [],
      sellers: [{ commertialOffer: { Price: 900, AvailableQuantity: 12 } }],
    }],
  };

  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    const term = url.searchParams.get('ft') ?? '';
    requestedTerms.push(term);
    const normalizedTerm = term.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (term.includes(' ')) {
      return new Response('Bad Request! Scripts are not allowed!', { status: 400 });
    }
    const products = normalizedTerm === 'cafe'
      ? [actualProduct, irrelevantProduct]
      : normalizedTerm === 'arlistan'
        ? [actualProduct]
        : [];
    return new Response(JSON.stringify(products), {
      status: 206,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const response = await worker.fetch(
      new Request('https://comparador.test/search?q=caf%C3%A9%20Arlist%C3%A1n%20de%20170%20gramos&store=Jumbo&limit=10'),
      {},
      { waitUntil: () => {} },
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.stores[0].ok, true);
    assert.deepEqual(new Set(requestedTerms), new Set(['café Arlistán de 170 gramos', 'café', 'arlistán']));
    assert.equal(body.products.length, 1);
    assert.equal(body.products[0].ean, '7791111111111');
    assert.equal(body.products[0].offers[0].brand, 'Arlistán');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});
