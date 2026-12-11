import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText, extractLegalReferences } from '../src/coto-promotions.js';

test('normalizes Coto promotion text', () => {
  assert.equal(normalizeText('25% de\\n descuento\\t sin tope'), '25% de descuento sin tope');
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
