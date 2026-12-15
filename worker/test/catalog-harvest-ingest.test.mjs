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

test('expone resumen de cobertura, ventanas y fallos sin habilitar promociones', async () => {
  const aggregate = {
    retailer: 'Carrefour', product_count: 125, brand_count: 18,
    category_count: 9, last_seen_at: '2026-12-14T22:00:00.000Z',
  };
  const run = {
    id: 'run_test_20261215', retailer: 'Carrefour', status: 'partial_with_errors',
    categories_discovered: 120, categories_sampled: 12, pages_fetched: 18,
    product_count: 75, failure_count: 1, started_at: '2026-12-14T21:00:00.000Z',
    completed_at: '2026-12-14T22:00:00.000Z',
    payload_json: JSON.stringify({
      categoryOffset: 24, leafCategoriesAvailable: 90,
      categoriesRemainingAfterSample: 54,
      sampledCategories: [{ id: '42', name: 'Cervezas' }],
      failures: [{ category: 'Lácteos', page: 2, error: 'HTTP 503' }],
    }),
  };
  const DB = {
    prepare(sql) {
      return {
        bind() {
          return { async all() {
            if (sql.includes('FROM catalog_harvest_runs')) return { results: [run] };
            if ((sql.includes('GROUP BY category_id') || sql.includes('GROUP BY retailer, category_id'))) return { results: [
              { category_id: '42', category_name: 'Cervezas', product_count: 75, last_seen_at: '2026-12-14T22:00:00.000Z' },
            ] };
            if (sql.includes('FROM catalog_harvest_products')) return { results: [aggregate] };
            return { results: [] };
          } };
        },
        async all() {
          if (sql.includes('FROM catalog_harvest_runs')) return { results: [run] };
          if (sql.includes('GROUP BY category_id') || sql.includes('GROUP BY retailer, category_id')) return { results: [
            { category_id: '42', category_name: 'Cervezas', product_count: 75, last_seen_at: '2026-12-14T22:00:00.000Z' },
          ] };
          if (sql.includes('FROM catalog_harvest_products')) return { results: [aggregate] };
          return { results: [] };
        },
      };
    },
  };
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
  assert.equal(body.retailers.length, 6);
  const carrefour = body.retailers.find((item) => item.retailer === 'Carrefour');
  const vea = body.retailers.find((item) => item.retailer === 'Vea');
  assert.equal(carrefour.product_count, 125);
  assert.equal(carrefour.brand_count, 18);
  assert.equal(carrefour.category_count, 9);
  assert.equal(carrefour.latestRun.categoryOffset, 24);
  assert.equal(vea.product_count, 0);
  assert.equal(vea.brand_count, 0);
  assert.equal(vea.category_count, 0);
  assert.equal(vea.last_seen_at, null);
  assert.equal(vea.latestRun, null);
  assert.equal(vea.coverageStatus, 'not_observed_yet');
  assert.equal(carrefour.latestRun.categoriesRemainingAfterSample, 54);
  assert.deepEqual(carrefour.latestRun.sampledCategories, [{ id: '42', name: 'Cervezas' }]);
  assert.deepEqual(carrefour.latestRun.failureDetails, [
    { category: 'Lácteos', page: 2, error: 'HTTP 503' },
  ]);
  assert.deepEqual(carrefour.categoryCoverage, [{
    id: '42', name: 'Cervezas', product_count: 75,
    last_seen_at: '2026-12-14T22:00:00.000Z',
  }]);
});
