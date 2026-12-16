import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCarrefourLegalUrl } from '../src/legal-document-capture.js';

test('accepts HTTPS legal documents on Carrefour Argentina hosts', () => {
  assert.equal(validateCarrefourLegalUrl('https://www.carrefour.com.ar/legales/promo?id=22'), 'https://www.carrefour.com.ar/legales/promo?id=22');
  assert.equal(validateCarrefourLegalUrl('https://folletos.carrefour.com.ar/terminos.pdf'), 'https://folletos.carrefour.com.ar/terminos.pdf');
});

test('rejects insecure, credential-bearing and lookalike legal URLs', () => {
  for (const url of [
    'http://www.carrefour.com.ar/legal',
    'https://carrefour.com.ar.evil.example/legal',
    'https://evil.carrefour.com.ar/legal',
    'https://user:pass@www.carrefour.com.ar/legal',
    'javascript:alert(1)',
    'not a url',
  ]) assert.equal(validateCarrefourLegalUrl(url), null);
});

test('does not silently allow arbitrary external payment or redirect hosts', () => {
  assert.equal(validateCarrefourLegalUrl('https://pagos.example.com/terminos'), null);
});
