import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

function createDb() {
  const statements = [];
  const db = {
    statements,
    prepare(sql) {
      return {
        sql,
        first: async () => null,
        all: async () => ({ results: [] }),
        bind(...values) {
          return {
            sql, values,
            first: async () => sql.includes('SELECT product_count')
              ? { product_count: 1 }
              : null,
            all: async () => ({ results: [] }),
          };
        },
      };
    },
    async batch(items) { statements.push(...items); },
  };
  return db;
}

test('rechaza la ingesta de catálogo sin autorización', async () => {
  const response = await worker.fetch(
    new Request('https://api.example/catalogo/observaciones', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    }),
    { DB: createDb() },
    { waitUntil() {} },
  );
  assert.equal(response.status, 401);
});

test('persiste observaciones parciales sin precios ni stock y deduplica por retailer-EAN-run', async () => {
  const DB = createDb();
  const response = await worker.fetch(
    new Request('https://api.example/catalogo/observaciones', {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-ingest-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        retailer: 'Carrefour',
        runId: 'run_test_20261215',
        sourceUrl: 'https://www.carrefour.com.ar/api/catalog_system/pub/category/tree/3',
        finalChunk: true,
        status: 'partial_sampled',
        categoriesDiscovered: 120,
        categoriesSampled: 12,
        pagesFetched: 18,
        products: [{
          ean: '7791234567890',
          product_id: 'product-1',
          item_id: 'item-1',
          name: 'Quilmes Lager 1 L',
          brand: 'Quilmes',
          variant: 'Botella 1 L',
          category_id: '42',
          category_name: 'Cervezas',
          product_url: 'https://www.carrefour.com.ar/quilmes/p',
        }],
      }),
    }),
    { DB, PROMOTIONS_TOKEN: 'test-ingest-token' },
    { waitUntil() {} },
  );
  const body = await response.json();
  assert.equal(response.status, 202);
  assert.equal(body.complete, false);
  assert.equal(body.promotionsEnabled, false);
  assert.equal(body.uniqueProductsInRun, 1);
  assert.equal(DB.statements.length, 4);
  assert.match(DB.statements[0].sql, /INSERT OR IGNORE INTO catalog_harvest_runs/);
  assert.match(DB.statements[1].sql, /INSERT INTO catalog_harvest_products/);
  assert.match(DB.statements[2].sql, /INSERT OR IGNORE INTO catalog_harvest_observations/);
  assert.match(DB.statements[3].sql, /UPDATE catalog_harvest_runs/);
  assert.doesNotMatch(DB.statements.map((item) => item.sql).join('\n'), /price|stock/i);
});

test('rechaza dominios no oficiales, supermercados congelados y lotes grandes', async () => {
  const env = { DB: createDb(), PROMOTIONS_TOKEN: 'test-ingest-token' };
  const base = {
    retailer: 'Carrefour',
    runId: 'run_test_20261215',
    sourceUrl: 'https://www.carrefour.com.ar/api/catalog_system/pub/category/tree/3',
    finalChunk: true,
    products: [],
  };
  for (const payload of [
    { ...base, sourceUrl: 'https://attacker.example/catalog' },
    { ...base, products: [null] },
    { ...base, products: Array.from({ length: 41 }, (_, index) => ({ ean: String(7791234567800 + index) })) },
  ]) {
    const response = await worker.fetch(
      new Request('https://api.example/catalogo/observaciones', {
        method: 'POST',
        headers: { authorization: 'Bearer test-ingest-token', 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      env,
      { waitUntil() {} },
    );
    assert.equal(response.status, 400);
  }
});

test('expone cobertura observada como parcial y no habilita promociones', async () => {
  const DB = createDb();
  const response = await worker.fetch(
    new Request('https://api.example/catalogo/cobertura'),
    { DB },
    { waitUntil() {} },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.complete, false);
  assert.equal(body.promotionsEnabled, false);
  assert.equal(body.coverage, 'partial_observed');
});
