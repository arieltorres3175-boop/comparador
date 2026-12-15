import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

const originalFetch = globalThis.fetch;
const originalCaches = globalThis.caches;

function cacheStub() {
  return { default: { match: async () => undefined, put: async () => {} } };
}

test('guarda la relación EAN-supermercado después de una búsqueda confirmada', async () => {
  let savedStatements = [];
  const db = {
    prepare(sql) {
      return {
        sql,
        bind(...values) { return { sql, values }; },
      };
    },
    async batch(statements) { savedStatements = statements; },
  };
  globalThis.caches = cacheStub();
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof URL ? input.toString() : String(input));
    assert.equal(url.hostname, 'www.carrefour.com.ar');
    return new Response(JSON.stringify({
      products: [{
        productId: 'retailer-product-778',
        productName: 'Leche La Serenísima parcialmente descremada 1 L',
        brand: 'La Serenísima',
        link: '/leche-serenisima-parcial-1l/p',
        items: [{
          itemId: 'retailer-sku-778',
          name: '1 L',
          ean: '7791234567890',
          images: [{ imageUrl: 'https://images.example/leche.jpg' }],
          sellers: [{ commertialOffer: { Price: 2450, AvailableQuantity: 12 } }],
        }],
      }],
      recordsFiltered: 1,
      pagination: { count: 1, current: { index: 1 } },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const response = await worker.fetch(
      new Request('https://comparador.test/search?q=leche%20La%20Serenisima&store=Carrefour'),
      { DB: db },
      { waitUntil: () => {} },
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.products[0].offers[0].ean, '7791234567890');
    assert.equal(body.catalogMemory.updated, 1);
    assert.equal(savedStatements.length, 1);
    assert.match(savedStatements[0].sql, /INSERT INTO product_catalog_memory/);
    assert.equal(savedStatements[0].values[0], 'Carrefour');
    assert.equal(savedStatements[0].values[1], '7791234567890');
    assert.equal(savedStatements[0].values[2], 'retailer-product-778');
    assert.equal(savedStatements[0].values[3], 'retailer-sku-778');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});

test('una lista guardada consulta primero el ID recordado y refresca el precio en vivo', async () => {
  let requestedPath = null;
  let batchCount = 0;
  const remembered = {
    retailer: 'Jumbo',
    ean: '7791234567890',
    external_product_id: 'jumbo-product-42',
    external_item_id: 'jumbo-sku-42',
    product_url: 'https://www.jumbo.com.ar/leche-serenisima/p',
    canonical_name: 'Leche La Serenísima parcialmente descremada 1 L',
    brand: 'La Serenísima',
    variant: '1 L',
    image_url: 'https://images.example/leche.jpg',
    last_query: 'leche La Serenísima parcialmente descremada 1 L',
    last_price: 2300,
    stock: 8,
    successful_lookups: 3,
    last_seen_at: '2026-11-29T12:00:00.000Z',
  };
  const db = {
    prepare(sql) {
      return {
        sql,
        bind(...values) {
          return {
            sql, values,
            first: async () => sql.includes('SELECT retailer, ean')
              ? remembered
              : null,
          };
        },
      };
    },
    async batch(statements) { batchCount += statements.length; },
  };
  globalThis.caches = cacheStub();
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof URL ? input.toString() : String(input));
    requestedPath = url.pathname;
    assert.equal(url.searchParams.get('fq'), 'productId:jumbo-product-42');
    return new Response(JSON.stringify([{
      productId: 'jumbo-product-42',
      productName: 'Leche La Serenísima parcialmente descremada 1 L',
      brand: 'La Serenísima',
      link: '/leche-serenisima-parcial-1l/p',
      items: [{
        itemId: 'jumbo-sku-42',
        name: '1 L',
        ean: '7791234567890',
        images: [{ imageUrl: 'https://images.example/leche.jpg' }],
        sellers: [{ commertialOffer: { Price: 2599, AvailableQuantity: 5 } }],
      }],
    }]), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const response = await worker.fetch(
      new Request('https://comparador.test/search?q=7791234567890&ean=7791234567890&store=Jumbo'),
      { DB: db },
      { waitUntil: () => {} },
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(requestedPath, '/api/catalog_system/pub/products/search');
    assert.equal(body.stores[0].searchStrategy, 'remembered_product_id');
    assert.equal(body.products[0].offers[0].price, 2599);
    assert.equal(body.products[0].offers[0].ean, '7791234567890');
    assert.equal(body.catalogMemory.updated, 1);
    assert.equal(batchCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});


test('conserva el precio publicado aunque el catálogo indique stock cero', async () => {
  globalThis.caches = cacheStub();
  globalThis.fetch = async () => new Response(JSON.stringify({
    products: [{
      productId: 'product-out-of-stock',
      productName: 'Café Arlistán pouch 30 g',
      brand: 'Arlistán',
      link: '/cafe-arlistan-pouch-30g/p',
      items: [{
        itemId: 'sku-out-of-stock',
        name: 'Pouch 30 g',
        ean: '7791234567891',
        sellers: [{ commertialOffer: {
          Price: 1850,
          AvailableQuantity: 0,
          IsAvailable: false,
        } }],
      }],
    }],
    recordsFiltered: 1,
    pagination: { count: 1, current: { index: 1 } },
  }), { status: 200, headers: { 'content-type': 'application/json' } });

  try {
    const response = await worker.fetch(
      new Request('https://comparador.test/search?q=cafe%20arlistan&store=Carrefour'),
      {},
      { waitUntil: () => {} },
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.products[0].offers[0].price, 1850);
    assert.equal(body.products[0].offers[0].stock, 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});


test('GET /catalogo/alcance-promos exposes only partial observed catalogue', async () => {
  let boundRetailer = null;
  const env = {
    DB: {
      prepare(sql) {
        assert.match(sql, /FROM (product_catalog_memory|catalog_harvest_products)/);
        assert.doesNotMatch(sql, /last_price|stock/);
        return { bind(value) {
          boundRetailer = value;
          return { async all() { return { results: [{
            ean: '7791234567890',
            canonical_name: 'Quilmes Lager 1 L',
            brand: 'Quilmes',
            variant: 'Botella 1 L',
            category_id: '42',
            category_name: 'Cervezas',
            external_product_id: 'product-1',
            external_item_id: 'item-1',
            last_seen_at: '2026-12-14T12:00:00.000Z',
          }] }; } };
        } };
      },
    },
  };
  const response = await worker.fetch(
    new Request('https://api.example/catalogo/alcance-promos?supermercado=Carrefour'),
    env,
    { waitUntil() {} },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(boundRetailer, 'Carrefour');
  assert.equal(body.complete, false);
  assert.equal(body.coverage, 'observed_search_and_harvest');
  assert.equal(body.products[0].ean, '7791234567890');
  assert.equal(body.products[0].brand, 'Quilmes');
  assert.equal(body.products[0].category_id, '42');
  assert.equal(body.products[0].category_name, 'Cervezas');
  assert.equal(body.products[0].product_id, 'product-1');

});
