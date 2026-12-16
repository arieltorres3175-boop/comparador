import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCarrefourLegalUrl, requestCarrefourOfficialUrl, extractCarrefourLegalLinkCandidates, assessPdfCaptureCompleteness } from '../src/legal-document-capture.js';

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


test('follows an official redirect only after validating its destination', async () => {
  const requested = [];
  const request = {
    async get(url, options) {
      requested.push({ url, options });
      if (url.endsWith('/start')) {
        return { status: () => 302, headers: () => ({ location: '/terms.pdf' }) };
      }
      return { status: () => 200, ok: () => true };
    },
  };
  const result = await requestCarrefourOfficialUrl(request, 'https://www.carrefour.com.ar/start');
  assert.equal(result.finalUrl, 'https://www.carrefour.com.ar/terms.pdf');
  assert.equal(requested.length, 2);
  assert.equal(requested[0].options.maxRedirects, 0);
});

test('does not request an untrusted redirect destination', async () => {
  const requested = [];
  const request = {
    async get(url) {
      requested.push(url);
      return { status: () => 302, headers: () => ({ location: 'https://evil.example/collect' }) };
    },
  };
  await assert.rejects(
    requestCarrefourOfficialUrl(request, 'https://www.carrefour.com.ar/start'),
    /fuera de los dominios oficiales/,
  );
  assert.equal(requested.length, 1);
});


test('discovers explicit legal links on the promotion destination with provenance', () => {
  const candidates = extractCarrefourLegalLinkCandidates([
    { href: 'https://www.carrefour.com.ar/legales/campana-15', label: 'Ver legales', context: '15% con Mercado Pago. Ver legales' },
    { href: 'https://www.carrefour.com.ar/productos/leche', label: 'Comprar', context: 'Comprar leche' },
    { href: 'https://bank.example.com/terms', label: 'Bases y condiciones', context: 'Promoción bancaria' },
  ], 'https://www.carrefour.com.ar/promociones/campana-15');
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].href, 'https://www.carrefour.com.ar/legales/campana-15');
  assert.equal(candidates[0].discoveryMethod, 'explicit_legal_link_label');
  assert.equal(candidates[0].sourceUrl, 'https://www.carrefour.com.ar/promociones/campana-15');
});

test('does not promote multiple possible legal links to a single legal URL', () => {
  const candidates = extractCarrefourLegalLinkCandidates([
    { href: 'https://www.carrefour.com.ar/legales/campana', label: 'Ver legales' },
    { href: 'https://www.carrefour.com.ar/terminos-y-condiciones/pago', label: 'Términos y condiciones' },
  ], 'https://www.carrefour.com.ar/promociones/campana');
  assert.equal(candidates.length, 2);
});

test('ignores arbitrary external legal-looking links until their official ownership is established', () => {
  const candidates = extractCarrefourLegalLinkCandidates([
    { href: 'https://payments.example.com/terms', label: 'Bases y condiciones' },
    { href: 'http://www.carrefour.com.ar/legales/campana', label: 'Ver legales' },
  ]);
  assert.equal(candidates.length, 0);
});


test('allows third-party legal URLs only for exact hosts configured by the operator', () => {
  const previous = process.env.CARREFOUR_LEGAL_EXTERNAL_HOSTS;
  try {
    delete process.env.CARREFOUR_LEGAL_EXTERNAL_HOSTS;
    assert.equal(validateCarrefourLegalUrl('https://www.mercadopago.com.ar/legales'), null);
    process.env.CARREFOUR_LEGAL_EXTERNAL_HOSTS = 'www.mercadopago.com.ar';
    assert.equal(validateCarrefourLegalUrl('https://www.mercadopago.com.ar/legales'), 'https://www.mercadopago.com.ar/legales');
    assert.equal(validateCarrefourLegalUrl('https://evil.www.mercadopago.com.ar/legales'), null);
    assert.equal(validateCarrefourLegalUrl('http://www.mercadopago.com.ar/legales'), null);
  } finally {
    if (previous === undefined) delete process.env.CARREFOUR_LEGAL_EXTERNAL_HOSTS;
    else process.env.CARREFOUR_LEGAL_EXTERNAL_HOSTS = previous;
  }
});

test('discovers an external payment legal only when Carrefour has explicitly linked it and its host is allowlisted', () => {
  const previous = process.env.CARREFOUR_LEGAL_EXTERNAL_HOSTS;
  try {
    process.env.CARREFOUR_LEGAL_EXTERNAL_HOSTS = 'www.mercadopago.com.ar';
    const candidates = extractCarrefourLegalLinkCandidates([
      { href: 'https://www.mercadopago.com.ar/legales/campana', label: 'Bases y condiciones de Mercado Pago' },
    ], 'https://www.carrefour.com.ar/promociones/campana');
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].href, 'https://www.mercadopago.com.ar/legales/campana');
  } finally {
    if (previous === undefined) delete process.env.CARREFOUR_LEGAL_EXTERNAL_HOSTS;
    else process.env.CARREFOUR_LEGAL_EXTERNAL_HOSTS = previous;
  }
});


test('counts blank PDF pages as captured pages rather than dropping them', () => {
  const result = assessPdfCaptureCompleteness({
    totalPages: 3,
    textPages: ['Primera página', '', 'Tercera página'],
  });
  assert.equal(result.capturedPages, 3);
  assert.equal(result.complete, true);
  assert.equal(result.pageCountKnown, true);
});

test('keeps scanned PDFs partial when OCR misses a page', () => {
  const result = assessPdfCaptureCompleteness({
    totalPages: 3,
    ocrPages: [{ text: 'Página 1' }, { text: '' }, { text: 'Página 3' }],
  });
  assert.equal(result.capturedPages, 3);
  assert.equal(result.complete, false);
  assert.equal(result.ocrIncomplete, true);
});

test('does not claim PDF completeness when the total page count is unknown', () => {
  const result = assessPdfCaptureCompleteness({
    totalPages: null,
    textPages: ['Página 1', 'Página 2'],
  });
  assert.equal(result.capturedPages, 2);
  assert.equal(result.complete, false);
  assert.equal(result.pageCountKnown, false);
});
