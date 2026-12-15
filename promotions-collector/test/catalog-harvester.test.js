import test from 'node:test';
import assert from 'node:assert/strict';
import { harvestVtexCatalogScope } from '../src/catalog-harvester.js';

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('descubre EANs desde árbol y categorías públicas del comercio solicitado', async () => {
  const requested = [];
  const result = await harvestVtexCatalogScope({
    retailer: 'Carrefour',
    maxCategories: 2,
    maxPagesPerCategory: 1,
    pageSize: 10,
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      requested.push(parsed);
      if (parsed.pathname.endsWith('/category/tree/3')) {
        return response([{ id: 1, name: 'Almacén', children: [
          { id: 10, name: 'Bebidas', children: [] },
          { id: 11, name: 'Lácteos', children: [] },
        ] }]);
      }
      assert.equal(parsed.hostname, 'www.carrefour.com.ar');
      return response([{
        productId: 'prod-1',
        productName: 'Quilmes Lager 1 L',
        brand: 'Quilmes',
        link: '/quilmes-lager/p',
        items: [
          { itemId: 'sku-1', name: 'Botella 1 L', ean: '7791234567890' },
          { itemId: 'sku-2', name: 'Sin EAN', ean: '' },
        ],
      }]);
    },
  });

  assert.equal(result.complete, false);
  assert.equal(result.status, 'partial_sampled');
  assert.equal(result.categoriesDiscovered, 3);
  assert.equal(result.categoriesSampled, 2);
  assert.deepEqual(result.sampledCategories.map(({ id, name }) => ({ id, name })), [
    { id: '10', name: 'Bebidas' },
    { id: '11', name: 'Lácteos' },
  ]);
  assert.equal(result.products.length, 1);
  assert.equal(result.products[0].ean, '7791234567890');
  assert.equal(result.products[0].brand, 'Quilmes');
  assert.equal(result.products[0].category_name, 'Bebidas');
  assert.equal(requested.length, 3);
});

test('no consulta dominios de comercios fuera de la allowlist', async () => {
  let called = false;
  const result = await harvestVtexCatalogScope({
    retailer: 'Comercio Desconocido',
    fetchImpl: async () => { called = true; throw new Error('no debe consultar'); },
  });
  assert.equal(called, false);
  assert.equal(result.status, 'unsupported_retailer');
  assert.deepEqual(result.products, []);
});

test('marca parcial y registra el fallo de una categoría sin descartar otras', async () => {
  let categoryRequests = 0;
  const result = await harvestVtexCatalogScope({
    retailer: 'Jumbo',
    maxCategories: 2,
    maxPagesPerCategory: 1,
    pageSize: 5,
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/category/tree/3')) {
        return response([{ id: 2, name: 'Alimentos', children: [
          { id: 20, name: 'Galletitas', children: [] },
          { id: 21, name: 'Bebidas', children: [] },
        ] }]);
      }
      categoryRequests += 1;
      if (parsed.searchParams.get('fq') === 'C:/2/20/') {
        return new Response('No disponible', { status: 503 });
      }
      return response([{
        productId: 'prod-2', productName: 'Agua 1.5 L', brand: 'Marca',
        items: [{ itemId: 'sku-2', name: '1.5 L', ean: '7791234567891' }],
      }]);
    },
  });
  assert.equal(categoryRequests, 2);
  assert.equal(result.status, 'partial_with_errors');
  assert.equal(result.failures.length, 1);
  assert.equal(result.products.length, 1);
  assert.equal(result.complete, false);
});


test('permite avanzar por ventanas de categorías sin repetir siempre las primeras', async () => {
  const requestedCategories = [];
  const fetchImpl = async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/category/tree/3')) {
      return response([{ id: 1, name: 'Almacén', children: [
        { id: 10, name: 'Bebidas', children: [] },
        { id: 11, name: 'Lácteos', children: [] },
        { id: 12, name: 'Limpieza', children: [] },
        { id: 13, name: 'Perfumería', children: [] },
      ] }]);
    }
    requestedCategories.push(parsed.searchParams.get('fq'));
    return response([]);
  };
  const first = await harvestVtexCatalogScope({
    retailer: 'Carrefour', maxCategories: 2, categoryOffset: 0, maxPagesPerCategory: 1, fetchImpl,
  });
  const second = await harvestVtexCatalogScope({
    retailer: 'Carrefour', maxCategories: 2, categoryOffset: 2, maxPagesPerCategory: 1, fetchImpl,
  });
  assert.deepEqual(requestedCategories, ['C:/1/10/', 'C:/1/11/', 'C:/1/12/', 'C:/1/13/']);
  assert.equal(first.leafCategoriesAvailable, 4);
  assert.equal(first.categoriesRemainingAfterSample, 2);
  assert.equal(second.categoryOffset, 2);
  assert.equal(second.categoriesSkippedBeforeSample, 2);
  assert.equal(second.categoriesRemainingAfterSample, 0);
  assert.equal(second.categoriesSampled, 2);
  assert.deepEqual(second.sampledCategories.map(({ id, name }) => ({ id, name })), [
    { id: '12', name: 'Limpieza' },
    { id: '13', name: 'Perfumería' },
  ]);
  assert.equal(second.complete, false);
});

test('rechaza un desplazamiento de categorías inválido', async () => {
  const result = await harvestVtexCatalogScope({ retailer: 'DIA', categoryOffset: -1 });
  assert.equal(result.status, 'invalid_limits');
});

test('rechaza límites de consulta fuera de rango', async () => {
  const result = await harvestVtexCatalogScope({ retailer: 'DIA', pageSize: 100 });
  assert.equal(result.status, 'invalid_limits');
});

test('selecciona primero categorías sin cobertura y reintenta fallos recientes', async () => {
  const requestedCategories = [];
  const result = await harvestVtexCatalogScope({
    retailer: 'Carrefour',
    maxCategories: 2,
    maxPagesPerCategory: 1,
    categoryCoverage: [
      { id: '10', product_count: 200, last_seen_at: '2026-12-14T00:00:00Z' },
      { id: '11', product_count: 2, last_seen_at: '2026-12-14T00:00:00Z' },
    ],
    recentRuns: [{
      startedAt: '2026-12-14T23:00:00Z',
      sampledCategories: [{ id: '11', name: 'Lácteos' }],
      failureDetails: [{ categoryId: '11', category: 'Lácteos', page: 1, error: 'HTTP 503' }],
    }],
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/category/tree/3')) {
        return response([{ id: 1, name: 'Almacén', children: [
          { id: 10, name: 'Bebidas', children: [] },
          { id: 11, name: 'Lácteos', children: [] },
          { id: 12, name: 'Limpieza', children: [] },
          { id: 13, name: 'Perfumería', children: [] },
        ] }]);
      }
      requestedCategories.push(parsed.searchParams.get('fq'));
      return response([]);
    },
  });
  assert.deepEqual(requestedCategories, ['C:/1/11/', 'C:/1/12/']);
  assert.equal(result.sampledCategories[0].id, '11');
  assert.ok(result.categoryPriorities[0].reasons.includes('reintentar_fallo_reciente'));
  assert.equal(result.complete, false);
});
