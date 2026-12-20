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

test('pagina Coto en lotes concurrentes y respeta el límite de tres páginas', async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const offsets = [];
  const hosts = [];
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
    hosts.push(url.hostname);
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
    assert.deepEqual(hosts, ['api.cotodigital.com.ar', 'api.cotodigital.com.ar', 'api.cotodigital.com.ar']);
    assert.deepEqual(offsets.sort((a, b) => a - b), [0, 2, 4]);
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


test('conserva Price en ARS y no interpreta ListPrice escalado como precio de góndola', async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const product = (id, name, ean, offer) => ({
    productId: id, productName: name, brand: 'La Serenísima', link: '/' + id + '/p',
    items: [{ itemId: id, name: '1 L', ean, images: [], sellers: [{ commertialOffer: offer }] }],
  });
  const fixtures = {
    'www.jumbo.com.ar': [
      product('milk-jumbo', 'Leche La Serenísima Liviana 1 L', '7790742335609', { Price: 3400, ListPrice: 340000, AvailableQuantity: 99999, IsAvailable: true }),
      product('milk-jumbo-zero', 'Leche publicada sin stock 1 L', '7790000000003', { Price: 3300, ListPrice: 3300, AvailableQuantity: 0, IsAvailable: false }),
      product('placeholder', 'Producto placeholder', '7790000000001', { Price: 0.55, ListPrice: 0.55, AvailableQuantity: 0, IsAvailable: false }),
    ],
    'diaonline.supermercadosdia.com.ar': [
      product('milk-dia', 'Leche La Serenísima Liviana 1 L', '7790742335609', { Price: 3180, ListPrice: 3180, AvailableQuantity: 286, IsAvailable: true }),
      product('milk-dia-unknown', 'Leche sin stock informado 1 L', '7790000000002', { Price: 3182, ListPrice: 3182 }),
    ],
  };
  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    const products = fixtures[url.hostname] ?? [];
    return new Response(JSON.stringify({ products, recordsFiltered: products.length, pagination: { count: 1, current: { index: 1 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const jumboResponse = await worker.fetch(new Request('https://comparador.test/search?q=leche&store=Jumbo&limit=10'), {}, { waitUntil: () => {} });
    const jumbo = await jumboResponse.json();
    const jumboOffer = jumbo.products.find((p) => p.ean === '7790742335609').offers[0];
    assert.equal(jumboOffer.price, 3400);
    assert.equal(jumboOffer.listPrice, null);
    assert.equal(jumboOffer.stock, 99999);
    const zeroStock = jumbo.products.find((p) => p.ean === '7790000000003').offers[0];
    assert.equal(zeroStock.price, 3300);
    assert.equal(zeroStock.stock, 0);
    assert.equal(jumbo.products.some((p) => p.ean === '7790000000001'), false);
    const diaResponse = await worker.fetch(new Request('https://comparador.test/search?q=leche&store=DIA&limit=10'), {}, { waitUntil: () => {} });
    const dia = await diaResponse.json();
    const exactDia = dia.products.find((p) => p.ean === '7790742335609').offers[0];
    assert.equal(exactDia.price, 3180);
    assert.equal(exactDia.listPrice, 3180);
    assert.equal(exactDia.stock, 286);
    const unknownStock = dia.products.find((p) => p.ean === '7790000000002').offers[0];
    assert.equal(unknownStock.price, 3182);
    assert.equal(unknownStock.stock, null);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});


test('Coto extrae productos aunque Endeca cambie la posición o el envoltorio de Main', async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const makeRecord = (id, price, ean) => ({
    records: [{
      attributes: {
        'sku.activePrice': [String(price)],
        'sku.displayName': [`Producto Coto ${id}`],
        'product.eanPrincipal': [ean],
      },
    }],
  });
  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  globalThis.fetch = async () => new Response(JSON.stringify({
    contents: [{
      Main: {
        ProductResults: {
          contents: [{ records: [makeRecord('A', 1250, '7790000000101'), makeRecord('B', 1390, '7790000000102')] }],
        },
      },
    }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });

  try {
    const response = await worker.fetch(
      new Request('https://comparador.test/search?q=producto&store=Coto&limit=10'),
      {},
      { waitUntil: () => {} },
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.stores[0].ok, true);
    assert.equal(body.stores[0].recordsFiltered, 2);
    assert.deepEqual(body.products.map((product) => product.ean).sort(), [
      '7790000000101', '7790000000102',
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test('Coto informa una respuesta vacía como fallo de extracción y no como búsqueda exitosa', async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  globalThis.fetch = async () => new Response(JSON.stringify({
    contents: [{ Main: { changed: true } }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });

  try {
    const response = await worker.fetch(
      new Request('https://comparador.test/search?q=producto&store=Coto&limit=10'),
      {},
      { waitUntil: () => {} },
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.stores[0].ok, false);
    assert.match(body.stores[0].error, /sin registros de productos/);
    assert.equal(body.products.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});
