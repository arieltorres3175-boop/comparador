import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText, extractLegalReferences, parseCotoFallbackText } from '../src/coto-promotions.js';

test('normalizes Coto promotion text', () => {
  assert.equal(normalizeText('25% de\n descuento\t sin tope'), '25% de descuento sin tope');
});

test('keeps official legal references related to each promotion', () => {
  const links = extractLegalReferences([
    { text: 'Ver legales Mercado Pago', href: 'https://www.coto.com.ar/legales/mercado-pago' },
    { text: 'Términos y condiciones', href: 'https://www.coto.com.ar/terminos-descuentos' },
    { text: 'Instagram', href: 'https://instagram.com/coto' },
  ]);
  assert.equal(links.length, 2);
  assert.ok(links.some(link => link.url.includes('mercado-pago')));
  assert.ok(links.some(link => link.url.includes('terminos-descuentos')));
});

test('uses Reader fallback only for a complete Coto legal page and isolates its Mercado Pago offer', () => {
  const text = [
    'LEGALES COTO',
    'Términos y Condiciones de Descuentos',
    'DESCUENTO VÁLIDO EN LA REPÚBLICA ARGENTINA EL 11 DE DICIEMBRE DE 2026. VÁLIDO PARA SUCURSALES COTO. NO ACUMULABLE CON OTRAS PROMOCIONES VIGENTES.',
    '(1) BENEFICIO VÁLIDO EXCLUSIVAMENTE PARA PAGOS CON QR DE MERCADO PAGO A TRAVÉS DE LA APP, UTILIZANDO TODOS LOS MEDIOS DE PAGO DENTRO DE LA APP. EL BENEFICIO CONSISTE EN UN 25% DE DESCUENTO, SIN TOPE DE REINTEGRO, EN TODAS LAS SUCURSALES DE COTO. SE REALIZARÁ EN LÍNEA DE CAJAS.',
  ].join('\\n').repeat(3);
  const result = parseCotoFallbackText({
    text, httpStatus: 200, retrievalUrl: 'https://r.jina.ai/https://www.coto.com.ar/legales/',
  });
  assert.equal(result.captureStatus, 'partial');
  assert.equal(result.documents.length, 1);
  assert.match(result.documents[0].sha256, /^[a-f0-9]{64}$/);
  const candidate = result.interpretedCandidates.find((item) =>
    item.mechanic === 'percentage_discount' && item.value === 25 &&
    item.paymentKeywords.includes('mercado pago'));
  assert.ok(candidate);
  assert.equal(candidate.calculatorEligible, false);
  assert.equal(candidate.evidence.sha256, result.documents[0].sha256);
});

test('does not accept a Coto page that only contains the promotion loading shell', () => {
  const result = parseCotoFallbackText({
    text: 'LEGALES COTO Términos y Condiciones de Descuentos Cargando promociones bancarias vigentes...',
    httpStatus: 200,
  });
  assert.equal(result.captureStatus, 'failed');
  assert.equal(result.documents.length, 0);
  assert.equal(result.interpretedCandidates.length, 0);
});

test('rejects blocked or error-template Reader fallback content', () => {
  const result = parseCotoFallbackText({
    text: 'En este momento no pudimos completar tu solicitud. ' + 'Error '.repeat(80),
    httpStatus: 200,
  });
  assert.equal(result.captureStatus, 'failed');
  assert.equal(result.documents.length, 0);
  assert.equal(result.interpretedCandidates.length, 0);
});
