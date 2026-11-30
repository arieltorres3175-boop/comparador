import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

test('usa el buscador inteligente VTEX para consultas de varias palabras y descarta falsos positivos', async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const requested = [];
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
    requested.push(url);
    assert.equal(url.pathname, '/api/intelligent-search/v1/product-search');
    return new Response(JSON.stringify({
      products: [actualProduct, irrelevantProduct],
      recordsFiltered: 2,
      pagination: { count: 1, current: { index: 1 } },
    }), {
      status: 200,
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
    assert.equal(requested.length, 1);
    assert.equal(requested[0].searchParams.get('query'), 'café Arlistán de 170 gramos');
    assert.equal(requested[0].searchParams.get('locale'), 'es-AR');
    assert.equal(requested[0].searchParams.get('count'), '10');
    assert.equal(requested[0].searchParams.get('page'), '1');
    assert.equal(body.products.length, 1);
    assert.equal(body.products[0].ean, '7791111111111');
    assert.equal(body.products[0].offers[0].brand, 'Arlistán');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test('recorre todas las páginas informadas por VTEX Intelligent Search', async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const requestedPages = [];
  const makeProduct = (id, ean) => ({
    productId: id,
    productName: `Leche entera marca prueba ${id}`,
    brand: 'Marca Prueba',
    link: `/leche-${id}/p`,
    items: [{
      itemId: id,
      name: '1 L',
      ean,
      images: [],
      sellers: [{ commertialOffer: { Price: 2000, AvailableQuantity: 4 } }],
    }],
  });

  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    requestedPages.push(Number(url.searchParams.get('page')));
    const page = Number(url.searchParams.get('page'));
    const products = page === 1
      ? [makeProduct('milk-1', '7791111111111'), makeProduct('milk-2', '7791111111112')]
      : [makeProduct('milk-3', '7791111111113')];
    return new Response(JSON.stringify({
      products,
      recordsFiltered: 3,
      pagination: { count: 2, current: { index: page } },
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const response = await worker.fetch(
      new Request('https://comparador.test/search?q=leche&store=Jumbo&limit=2'),
      {},
      { waitUntil: () => {} },
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.stores[0].ok, true);
    assert.deepEqual(requestedPages, [1, 2]);
    assert.equal(body.stores[0].recordsFiltered, 3);
    assert.deepEqual(
      body.products.map((product) => product.ean),
      ['7791111111111', '7791111111112', '7791111111113'],
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test('pagina Coto en lotes concurrentes y conserva el orden hasta la última página', async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const offsets = [];
  let active = 0;
  let maxActive = 0;
  const record = (index) => ({
    records: [{
      attributes: {
        'sku.activePrice': [String(1000 + index)],
        'sku.displayName': [`Leche Producto Coto ${index}`],
        'product.eanPrincipal': [`77900000000${String(index).padStart(2, '0')}`],
      },
    }],
  });

  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    const offset = Number(url.searchParams.get('No') ?? 0);
    offsets.push(offset);
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
    const records = offset === 0 || offset === 2
      ? [record(offset), record(offset + 1)]
      : offset === 4
        ? [record(4)]
        : [record(6)];
    return new Response(JSON.stringify({
      contents: [{ Main: [null, null, { contents: [{ records }] }] }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const response = await worker.fetch(
      new Request('https://comparador.test/search?q=leche&store=Coto&limit=2'),
      {},
      { waitUntil: () => {} },
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.stores[0].ok, true);
    assert.deepEqual(offsets.sort((a, b) => a - b), [0, 2, 4, 6]);
    assert.ok(maxActive > 1, 'las páginas posteriores deben consultarse en paralelo');
    assert.deepEqual(
      body.products.map((product) => product.ean),
      ['7790000000000', '7790000000001', '7790000000002', '7790000000003', '7790000000004'],
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});
