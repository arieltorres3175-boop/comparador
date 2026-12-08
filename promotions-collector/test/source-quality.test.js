import test from 'node:test';
import assert from 'node:assert/strict';
import { detectSoftErrorPage } from '../src/source-quality.js';

test('recognizes Coto HTTP-200 fallback error templates as non-evidence', () => {
  assert.deepEqual(detectSoftErrorPage('En este momento no pudimos completar tu solicitud. Por favor, intentá nuevamente.'), {
    detected: true, reason: 'coto_request_not_completed',
  });
  assert.equal(detectSoftErrorPage('Ups! Se produjo un error al obtener el menú, intentá más tarde.').detected, true);
});

test('does not classify ordinary official promotion/legal copy as an error page', () => {
  assert.deepEqual(detectSoftErrorPage('Descuento válido los jueves. No acumulable con otras promociones. Consultar bases y condiciones.'), {
    detected: false, reason: null,
  });
});
