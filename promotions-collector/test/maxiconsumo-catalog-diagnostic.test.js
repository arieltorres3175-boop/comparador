import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMaxiconsumoCategoryHtml, fetchMaxiconsumoCategory, parseMaxiconsumoProductDetailHtml, fetchMaxiconsumoProductDetail } from '../src/maxiconsumo-catalog-diagnostic.js';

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


test('lee ficha técnica del producto sin inventar EAN ni bulto y separa sucursal de URL y stock', async () => {
  const detailUrl = 'https://www.maxiconsumo.com/sucursal_san_nicolas/almacen/producto-25366.html';
  const html = `
    <div>Sin loguearse, los precios corresponden a Moreno</div>
    <div>Precio unitario $ 1.899,91</div>
    <div>Precio unitario por bulto cerrado $ 1.899,91 $ 1.570,17</div>
    <div>Importante: El stock disponible corresponde a la sucursal de Moreno</div>
    <h1>LECHE LAS TRES NIÑAS PARCIALMENTE DESCREMADA 1 LT</h1>
    <div>En stock SKU 25366</div>
    <table>
      <tr><th>Product Name</th><td>LECHE LAS TRES NIÑAS PARCIALMENTE DESCREMADA 1 LT</td></tr>
      <tr><th>Marca</th><td>LAS 3NIÑAS</td></tr>
      <tr><th>Stock Sucursal Texto</th><td>A_Disponible</td></tr>
    </table>`;
  const result = await fetchMaxiconsumoProductDetail({
    productUrl: detailUrl,
    fetchImpl: async () => new Response(html, {
      status: 200, headers: { 'content-type': 'text/html' },
    }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.name, 'LECHE LAS TRES NIÑAS PARCIALMENTE DESCREMADA 1 LT');
  assert.equal(result.sku, '25366');
  assert.equal(result.brand, 'LAS 3NIÑAS');
  assert.equal(result.ean, null);
  assert.equal(result.packageQuantityEvidence, null);
  assert.equal(result.catalogPathBranch, 'san_nicolas');
  assert.equal(result.displayedPriceBranch, 'Moreno');
  assert.equal(result.stockBranch, 'Moreno');
  assert.equal(result.calculatorEligible, false);
  assert.equal(result.promotionsEnabled, false);
});

test('acepta GTIN solo con etiqueta explícita y dígito verificador válido', () => {
  const html = `
    <h1>PRODUCTO DE PRUEBA 1 UN</h1><div>SKU 12345</div>
    <table><tr><th>EAN</th><td>4006381333931</td></tr>
    <tr><th>Unidades por bulto</th><td>12</td></tr></table>`;
  const result = parseMaxiconsumoProductDetailHtml(html,
    'https://www.maxiconsumo.com/sucursal_moreno/producto-prueba.html');
  assert.equal(result.ean, '4006381333931');
  assert.equal(result.packageQuantityEvidence, '12');
  assert.equal(result.calculatorEligible, false);
});

test('rechaza ficha de producto fuera del dominio o de ruta sucursal', () => {
  assert.throws(() => parseMaxiconsumoProductDetailHtml('<h1>test</h1>', 'https://example.com/item'));
});

test('recupera GTIN y cantidad por bulto desde JSON-LD explícito, sin habilitar cálculo', () => {
  const html = `
    <h1>PRODUCTO ESTRUCTURADO DE PRUEBA</h1>
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Product",
        "name": "PRODUCTO ESTRUCTURADO DE PRUEBA",
        "gtin13": "4006381333931",
        "additionalProperty": [
          {"@type":"PropertyValue","name":"Unidades por bulto","value":"12"}
        ]
      }
    </script>`;
  const result = parseMaxiconsumoProductDetailHtml(html,
    'https://www.maxiconsumo.com/sucursal_moreno/producto-estructurado.html');
  assert.equal(result.ean, '4006381333931');
  assert.equal(result.identifierEvidence.source, 'json_ld');
  assert.equal(result.packageQuantityEvidence, '12');
  assert.equal(result.calculatorEligible, false);
  assert.equal(result.promotionsEnabled, false);
});

test('acepta GTIN desde metadatos solo si el dígito de control es válido', () => {
  const valid = `<h1>PRODUCTO META</h1><meta itemprop="gtin13" content="4006381333931">`;
  const invalid = `<h1>PRODUCTO META</h1><meta itemprop="gtin13" content="4006381333932">`;
  const url = 'https://www.maxiconsumo.com/sucursal_moreno/producto-meta.html';
  assert.equal(parseMaxiconsumoProductDetailHtml(valid, url).ean, '4006381333931');
  assert.equal(parseMaxiconsumoProductDetailHtml(invalid, url).ean, null);
});
