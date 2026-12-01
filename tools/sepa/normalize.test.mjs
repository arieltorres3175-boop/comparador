import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePipeDelimitedLine,
  parsePipeCsv,
  normalizeSepaBranch,
  normalizeSepaProduct,
  extractSepaEan,
} from './normalize.mjs';

test('parsea separador pipe y conserva pipes y comillas dentro de campos citados', () => {
  assert.deepEqual(
    parsePipeDelimitedLine('1|"Super | Mercado ""Norte"""|3'),
    ['1', 'Super | Mercado "Norte"', '3'],
  );
});

test('convierte CSV SEPA con encabezados en objetos', () => {
  assert.deepEqual(
    parsePipeCsv('id|nombre\r\n1|"Sucursal Centro"\r\n'),
    [{ id: '1', nombre: 'Sucursal Centro' }],
  );
});

test('clasifica explícitamente una sucursal Web como canal online', () => {
  const branch = normalizeSepaBranch({
    id_comercio: '10', id_bandera: '1', id_sucursal: '900',
    sucursales_nombre: 'Portal online', sucursales_tipo: 'Web',
    sucursales_observaciones: 'https://tienda.example',
  });
  assert.equal(branch.channel, 'online');
  assert.equal(branch.sourceBranchId, '10:1:900');
});

test('clasifica una sucursal física como canal presencial y conserva ubicación', () => {
  const branch = normalizeSepaBranch({
    id_comercio: '10', id_bandera: '1', id_sucursal: '12',
    sucursales_nombre: 'Sucursal Castelar', sucursales_tipo: 'Supermercado',
    sucursales_calle: 'Avenida Rivadavia', sucursales_numero: '200',
    sucursales_localidad: 'Castelar', sucursales_provincia: 'AR-B',
    sucursales_latitud: '-34.65', sucursales_longitud: '-58.64',
  });
  assert.equal(branch.channel, 'in_store');
  assert.equal(branch.address, 'Avenida Rivadavia, 200, Castelar, AR-B');
  assert.equal(branch.latitude, -34.65);
});

test('preserva EAN, presentación y texto legal de promociones sin inventar reglas', () => {
  const branch = normalizeSepaBranch({
    id_comercio: '10', id_bandera: '1', id_sucursal: '12',
    sucursales_nombre: 'Sucursal', sucursales_tipo: 'Supermercado',
  });
  const product = normalizeSepaProduct({
    id_producto: '7790742335609', productos_ean: '1',
    productos_descripcion: 'Leche La Serenísima Liviana Bot 1L',
    productos_marca: 'La Serenísima',
    productos_cantidad_presentacion: '1',
    productos_unidad_medida_presentacion: 'l',
    productos_precio_lista: '3400.00',
    productos_precio_referencia: '3400.00',
    productos_cantidad_referencia: '1',
    productos_unidad_medida_referencia: 'l',
    productos_precio_unitario_promo1: '3000.00',
    productos_leyenda_promo1: 'Válido del 01/12 al 05/12. 2 unidades por persona.',
    productos_precio_unitario_promo2: '',
    productos_leyenda_promo2: '',
  }, branch, '2026-12-01');
  assert.equal(product.ean, '7790742335609');
  assert.equal(product.presentation.quantity, 1);
  assert.equal(product.presentation.unit, 'l');
  assert.equal(product.listPrice, 3400);
  assert.equal(product.promotions[0].price, 3000);
  assert.match(product.promotions[0].terms, /2 unidades/);
  assert.equal(product.promotions[0].status, 'requires_terms_verification');
  assert.equal(product.stock, 'not_reported');
});

test('no trata códigos internos del comercio como EAN comparables', () => {
  const branch = normalizeSepaBranch({
    id_comercio: '10', id_bandera: '1', id_sucursal: '12',
    sucursales_nombre: 'Sucursal', sucursales_tipo: 'Supermercado',
  });
  const product = normalizeSepaProduct({
    id_producto: '0000000001234', productos_ean: '0',
    productos_descripcion: 'Producto interno', productos_precio_lista: '100',
  }, branch);
  assert.equal(product.ean, null);
  assert.equal(product.eanVerified, false);
});

test('rechaza precios de lista ausentes o no positivos', () => {
  const branch = normalizeSepaBranch({
    id_comercio: '10', id_bandera: '1', id_sucursal: '12',
    sucursales_nombre: 'Sucursal', sucursales_tipo: 'Supermercado',
  });
  assert.equal(normalizeSepaProduct({
    id_producto: '7790742335609', productos_ean: '1',
    productos_descripcion: 'Leche', productos_precio_lista: '0',
  }, branch), null);
});

test('extrae EAN de Coto desde id_producto', () => {
  assert.equal(extractSepaEan({
    id_comercio: '12',
    id_producto: '7790742335609',
    productos_ean: '0',
  }), '7790742335609');
});

test('usa productos_ean cuando contiene un EAN y no el indicador 0/1', () => {
  assert.equal(extractSepaEan({
    id_comercio: '9',
    id_producto: 'SKU-INTERNO',
    productos_ean: '7790742335609',
  }), '7790742335609');
});

test('no clasifica como presencial un tipo de sucursal desconocido', () => {
  const branch = normalizeSepaBranch({
    id_comercio: '10', id_bandera: '1', id_sucursal: '12',
    sucursales_nombre: 'Punto sin tipo', sucursales_tipo: 'Tienda especial',
  });
  assert.equal(branch.channel, 'unknown');
});

test('elimina BOM UTF-8 del primer encabezado', () => {
  assert.deepEqual(parsePipeCsv('\uFEFFid|nombre\n1|Sucursal\n'), [
    { id: '1', nombre: 'Sucursal' },
  ]);
});
