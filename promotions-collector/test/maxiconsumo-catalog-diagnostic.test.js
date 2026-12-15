import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMaxiconsumoCategoryHtml, fetchMaxiconsumoCategory } from '../src/maxiconsumo-catalog-diagnostic.js';

const categoryUrl = 'https://www.maxiconsumo.com/sucursal_moreno/almacen/leche-larga-vida.html';

test('interpreta solo campos explícitos del listado y mantiene el producto fuera del comparador', () => {
  const html = `
    <div>Sin loguearse, los precios corresponden a Moreno</div>
    <div>Artículos 1-1 de 59</div>
    <ol class="products list items product-items">
      <li class="item product product-item">
        <div class="product-item-info">
          <a class="product-item-link" href="/leche-ejemplo/p" title="LECHE MARCA EJEMPLO 1 LT">LECHE MARCA EJEMPLO 1 LT</a>
          <div>En stock SKU 25366</div>
          <div>Precio unitario por bulto cerrado $ 1.899,91 $ 1.570,17</div>
          <div>Precio unitario $ 2.184,89</div>
        </div>
      </li>
    </ol>`;
  const result = parseMaxiconsumoCategoryHtml(html, categoryUrl);
  assert.equal(result.branch, 'Moreno');
  assert.equal(result.branchEvidence, 'explicit_on_page');
  assert.equal(result.totalItemsReported, 59);
  assert.equal(result.products.length, 1);
  assert.equal(result.products[0].sku, '25366');
  assert.equal(result.products[0].name, 'LECHE MARCA EJEMPLO 1 LT');
  assert.equal(result.products[0].stockLabel, 'En stock');
  assert.equal(result.products[0].unitPriceDisplayed.amount, 2184.89);
  assert.equal(result.products[0].bulkUnitPriceDisplayed.amount, 1899.91);
  assert.equal(result.products[0].bulkUnitPriceSecondaryDisplayed.amount, 1570.17);
  assert.equal(result.products[0].ean, null);
  assert.equal(result.products[0].calculatorEligible, false);
  assert.equal(result.promotionsEnabled, false);
});

test('rechaza URLs fuera del dominio oficial', () => {
  assert.throws(() => parseMaxiconsumoCategoryHtml('<p>test</p>', 'https://example.com/category'));
});

test('recorre páginas públicas en secuencia y conserva captura parcial', async () => {
  const requested = [];
  const result = await fetchMaxiconsumoCategory({
    categoryUrl,
    maxPages: 3,
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      requested.push(parsed.searchParams.get('p') ?? '1');
      const page = parsed.searchParams.get('p') ?? '1';
      const sku = page === '1' ? '10001' : '10002';
      return new Response(`
        <div>Sin loguearse, los precios corresponden a Moreno</div>
        <div>Artículos 1-12 de 59</div>
        <li class="item product product-item">
          <a class="product-item-link" href="/producto-${sku}/p">PRODUCTO ${sku}</a>
          <div>En stock SKU ${sku}</div>
          <div>Precio unitario por bulto cerrado $ 1.000,00</div>
          <div>Precio unitario $ 1.210,00</div>
        </li>`, { status: 200, headers: { 'content-type': 'text/html' } });
    },
  });
  assert.deepEqual(requested, ['1', '2', '3']);
  assert.equal(result.pages.length, 3);
  assert.equal(result.products.length, 2);
  assert.equal(result.complete, false);
  assert.equal(result.promotionsEnabled, false);
});

test('no solicita páginas en un dominio o ruta no permitidos', async () => {
  let called = false;
  await assert.rejects(fetchMaxiconsumoCategory({
    categoryUrl: 'https://www.maxiconsumo.com/ofertas',
    fetchImpl: async () => { called = true; },
  }));
  assert.equal(called, false);
});
