import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchRetailerScopeCatalog } from '../src/catalog-scope-client.js';

test('carga solo EAN válidos del catálogo observado y lo marca parcial', async () => {
  let requested;
  const result = await fetchRetailerScopeCatalog({
    apiBaseUrl: 'https://api.comparador.example',
    retailer: 'Carrefour',
    fetchImpl: async (url) => {
      requested = new URL(url);
      return new Response(JSON.stringify({
        retailer: 'Carrefour', coverage: 'observed_search_memory', complete: false,
        products: [
          { ean: '7791234567890', name: 'Quilmes Lager 1 L', brand: 'Quilmes', variant: 'Botella 1 L' },
          { ean: 'no-ean', name: 'Producto sin EAN', brand: 'Quilmes' },
        ],
      }), { status: 200 });
    },
  });
  assert.equal(requested.pathname, '/catalogo/alcance-promos');
  assert.equal(requested.searchParams.get('supermercado'), 'Carrefour');
  assert.equal(result.complete, false);
  assert.equal(result.products.length, 1);
  assert.equal(result.products[0].store_id, 'Carrefour');
});

test('no consulta comercios fuera de la lista habilitada', async () => {
  let called = false;
  const result = await fetchRetailerScopeCatalog({
    apiBaseUrl: 'https://api.comparador.example', retailer: 'Unknown Retailer',
    fetchImpl: async () => { called = true; throw new Error('no debe llamar'); },
  });
  assert.equal(called, false);
  assert.equal(result.coverage, 'unsupported_retailer');
  assert.deepEqual(result.products, []);
});

test('rechaza API de catálogo sin HTTPS', async () => {
  const result = await fetchRetailerScopeCatalog({ apiBaseUrl: 'http://api.example', retailer: 'Carrefour' });
  assert.equal(result.coverage, 'invalid_catalog_api_url');
});
