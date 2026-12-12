import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { fetchPreciosClarosProduct, searchPreciosClarosProducts, classifyPreciosClarosChannel } from '../src/sepa.js';
import worker from '../src/index.js';

const originalFetch = globalThis.fetch;
const originalCaches = globalThis.caches;
const ean = '7790742335609';
let requestedUrl;
let requestedHeaders;
let observedAt;

beforeEach(() => {
  requestedUrl = null;
  requestedHeaders = null;
  observedAt = '2026-12-01T15:00:00.000Z';
  globalThis.caches = { default: { match: async () => undefined, put: async () => undefined } };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalCaches === undefined) delete globalThis.caches;
  else globalThis.caches = originalCaches;
});

function fakeFetch(payload) {
  return async (input, options = {}) => {
    const url = String(input);
    if (url === 'https://www.preciosclaros.gob.ar/index.html') {
      return new Response(`
        const API_KEY = "public-test-key";
        const NEW_API_URL = "https://api.example.test/prod";
      `, { status: 200 });
    }
    requestedUrl = new URL(url);
    requestedHeaders = options.headers;
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

test('clasifica canales oficiales sin inferir presencialidad para tipos desconocidos', () => {
  assert.equal(classifyPreciosClarosChannel('Web'), 'online');
  assert.equal(classifyPreciosClarosChannel('Supermercado'), 'in_store');
  assert.equal(classifyPreciosClarosChannel('Autoservicio'), 'in_store');
  assert.equal(classifyPreciosClarosChannel('Tipo desconocido'), 'unknown');
});

test('consulta EAN exacto y normaliza sucursal, precio, promociones y frescura', async () => {
  globalThis.fetch = fakeFetch({
    total: 1425,
    producto: {
      id: ean,
      nombre: 'Leche Parcialmente Descremada 1% UAT 1 Lt',
      marca: 'LA SERENÍSIMA',
      presentacion: '1.0 lt',
    },
    sucursales: [{
      comercioId: 15,
      banderaId: 1,
      id: '454',
      sucursalTipo: 'Autoservicio',
      sucursalNombre: '454 - PARQUE CHACABUCO',
      banderaDescripcion: 'Supermercados DIA',
      comercioRazonSocial: 'DIA Argentina S.A.',
      direccion: 'Sarmiento 814',
      localidad: 'CAPITAL FEDERAL',
      provincia: 'AR-C',
      lat: '-34.6047958',
      lng: '-58.3783133',
      distanciaNumero: 0.3235,
      actualizadoHoy: true,
      preciosProducto: {
        precioLista: 3180,
        promo1: { descripcion: '2da unidad al 50%', precio: '1590' },
        promo2: { descripcion: '', precio: '' },
      },
    }],
  });
  const result = await fetchPreciosClarosProduct({
    ean, latitude: -34.603722, longitude: -58.381592, limit: 50, observedAt,
  });
  assert.equal(requestedUrl.pathname, '/prod/producto');
  assert.equal(requestedUrl.searchParams.get('id_producto'), ean);
  assert.equal(requestedUrl.searchParams.get('limit'), '50');
  assert.equal(requestedUrl.searchParams.get('offset'), '0');
  assert.equal(requestedHeaders['x-api-key'], 'public-test-key');
  assert.equal(result.total, 1425);
  assert.equal(result.branches[0].sourceBranchId, '15:1:454');
  assert.equal(result.branches[0].channel, 'in_store');
  assert.equal(result.branches[0].price, 3180);
  assert.equal(result.branches[0].sourceUpdatedToday, true);
  assert.equal(result.branches[0].stock, 'not_reported');
  assert.equal(result.branches[0].promotions[0].description, '2da unidad al 50%');
});

test('no convierte actualizadoHoy false en stock ni en precio fresco', async () => {
  globalThis.fetch = fakeFetch({
    total: 1,
    producto: { id: ean, nombre: 'Leche', marca: 'Marca', presentacion: '1 lt' },
    sucursales: [{
      comercioId: 12, banderaId: 1, id: '10',
      sucursalTipo: 'Hipermercado',
      preciosProducto: { precioLista: 3000, promo1: {}, promo2: {} },
      actualizadoHoy: false,
    }],
  });
  const result = await fetchPreciosClarosProduct({
    ean, latitude: -34.6, longitude: -58.4, observedAt,
  });
  assert.equal(result.branches[0].sourceUpdatedToday, false);
  assert.equal(result.branches[0].freshness, 'not_updated_today');
  assert.equal(result.branches[0].stock, 'not_reported');
});

test('rechaza EAN y coordenadas inválidas antes de consultar la red', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('No debe llamar'); };
  await assert.rejects(() => fetchPreciosClarosProduct({
    ean: 'SKU-123', latitude: -34.6, longitude: -58.4,
  }), /EAN numérico válido/);
  await assert.rejects(() => fetchPreciosClarosProduct({
    ean, latitude: 999, longitude: -58.4,
  }), /latitud y longitud válidas/);
  assert.equal(calls, 0);
});

test('no acepta una respuesta que no corresponde al EAN solicitado', async () => {
  globalThis.fetch = fakeFetch({ producto: { id: '7790742335401' }, sucursales: [] });
  const result = await fetchPreciosClarosProduct({
    ean, latitude: -34.6, longitude: -58.4, observedAt,
  });
  assert.equal(result.product, null);
  assert.equal(result.count, 0);
});

test('endpoint público SEPA exige coordenadas y EAN válidos', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('No debe llamar'); };
  const response = await worker.fetch(
    new Request(`https://comparador-api.example.workers.dev/sepa/producto?ean=${ean}`),
    {},
    { waitUntil: () => {} },
  );
  assert.equal(response.status, 400);
  assert.equal(calls, 0);
});

test('endpoint público SEPA devuelve precios por sucursal para un EAN exacto', async () => {
  globalThis.fetch = fakeFetch({
    total: 1,
    producto: { id: ean, nombre: 'Leche 1 Lt', marca: 'LA SERENÍSIMA', presentacion: '1.0 lt' },
    sucursales: [{
      comercioId: 15, banderaId: 1, id: '454',
      sucursalTipo: 'Autoservicio', sucursalNombre: 'DIA Parque Chacabuco',
      banderaDescripcion: 'Supermercados DIA', direccion: 'Sarmiento 814',
      localidad: 'CAPITAL FEDERAL', provincia: 'AR-C',
      lat: '-34.6047958', lng: '-58.3783133', actualizadoHoy: true,
      preciosProducto: { precioLista: 3180, promo1: {}, promo2: {} },
    }],
  });
  const response = await worker.fetch(
    new Request(`https://comparador-api.example.workers.dev/sepa/producto?ean=${ean}&lat=-34.603722&lng=-58.381592`),
    {},
    { waitUntil: () => {} },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.source, 'SEPA');
  assert.equal(body.branches[0].price, 3180);
  assert.equal(body.branches[0].sourceBranchId, '15:1:454');
  assert.equal(body.branches[0].stock, 'not_reported');
});


test('busca variantes por texto usando el endpoint oficial /productos', async () => {
  globalThis.fetch = fakeFetch({
    total: 284,
    productos: [
      { id: ean, nombre: 'Leche Parcialmente Descremada', marca: 'LA SERENÍSIMA', presentacion: '1 lt', precioMin: '3180', precioMax: '3400' },
      { id: '7790742335401', nombre: 'Leche Entera', marca: 'LA SERENÍSIMA', presentacion: '1 lt', precioMin: 3200, precioMax: 3500 },
      { id: 'SKU-NO-EAN', nombre: 'Producto sin EAN' },
    ],
  });
  const result = await searchPreciosClarosProducts({
    query: 'leche', latitude: -34.65, longitude: -58.64, limit: 20, offset: 0,
  });
  assert.equal(requestedUrl.pathname, '/prod/productos');
  assert.equal(requestedUrl.searchParams.get('string'), 'leche');
  assert.equal(requestedUrl.searchParams.get('lat'), '-34.65');
  assert.equal(requestedUrl.searchParams.get('lng'), '-58.64');
  assert.equal(requestedHeaders['x-api-key'], 'public-test-key');
  assert.equal(result.total, 284);
  assert.equal(result.products.length, 2);
  assert.equal(result.products[0].ean, ean);
  assert.equal(result.products[0].priceMin, 3180);
});

test('endpoint /sepa/buscar entrega variantes oficiales y valida coordenadas', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('No debe llamar'); };
  const invalid = await worker.fetch(
    new Request('https://comparador-api.example.workers.dev/sepa/buscar?q=leche'),
    {},
    { waitUntil: () => {} },
  );
  assert.equal(invalid.status, 400);
  assert.equal(calls, 0);

  globalThis.fetch = fakeFetch({
    total: 1,
    productos: [{ id: ean, nombre: 'Leche 1 Lt', marca: 'LA SERENÍSIMA', presentacion: '1 lt', precioMin: 3180, precioMax: 3180 }],
  });
  const response = await worker.fetch(
    new Request('https://comparador-api.example.workers.dev/sepa/buscar?q=leche&lat=-34.65&lng=-58.64&limit=10'),
    {},
    { waitUntil: () => {} },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.source, 'SEPA');
  assert.equal(body.products[0].ean, ean);
});

// Regression coverage for official SEPA text search and EAN-level branch resolution.
