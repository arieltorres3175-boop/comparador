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

test('uses Reader fallback text only as a partial, evidence-hashed review candidate', () => {
  const text = ('COTO - Promoción oficial válida todos los jueves de diciembre de 2026. ' +
    '15% de descuento con Mercado Pago QR en las sucursales. Sin tope de reintegro. ' +
    'No acumulable con otras promociones. ').repeat(3);
  const result = parseCotoFallbackText({
    text, httpStatus: 200, retrievalUrl: 'https://r.jina.ai/https://www.coto.com.ar/descuentos',
  });
  assert.equal(result.captureStatus, 'partial');
  assert.equal(result.documents.length, 1);
  assert.match(result.documents[0].sha256, /^[a-f0-9]{64}$/);
  assert.ok(result.interpretedCandidates.some((candidate) =>
    candidate.mechanic === 'percentage_discount' &&
    candidate.calculatorEligible === false &&
    candidate.evidence.sha256 === result.documents[0].sha256));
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
