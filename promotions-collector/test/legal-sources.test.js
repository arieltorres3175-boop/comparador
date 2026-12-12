import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyLegalPage, extractLegalLinks, getCapturePolicy, isVerifiedCotoLegalText, selectLegalSources, LEGAL_SOURCES } from '../src/legal-sources.js';

test('classifies HTTP 200 error templates as failed captures', () => {
  assert.deepEqual(classifyLegalPage({ status: 200, text: 'En este momento no pudimos completar tu solicitud' }), {
    status: 'soft_error_page', reason: 'challenge_or_error_template',
  });
});

test('does not treat short pages as useful legal evidence', () => {
  assert.equal(classifyLegalPage({ status: 200, text: 'Legales Coto' }).status, 'insufficient_content');
});

test('accepts substantial page text and rejects HTTP errors', () => {
  assert.equal(classifyLegalPage({ status: 200, text: 'Condiciones legales '.repeat(20) }).status, 'captured');
  assert.equal(classifyLegalPage({ status: 403, text: 'Forbidden' }).status, 'http_error');
});

test('follows only same-host HTTPS links relevant to legal and promotion terms', () => {
  const links = extractLegalLinks([
    { href: '/terminos-descuentos', text: 'Términos y descuentos' },
    { href: 'https://www.coto.com.ar/legales/condiciones.pdf', text: 'Bases legales' },
    { href: 'https://evil.example/legal', text: 'Legales' },
    { href: 'http://www.coto.com.ar/legal', text: 'Legales HTTP' },
    { href: '/productos', text: 'Productos' },
  ], 'https://www.coto.com.ar/legales/');
  assert.deepEqual(links.map((link) => link.url), [
    'https://www.coto.com.ar/terminos-descuentos',
    'https://www.coto.com.ar/legales/condiciones.pdf',
  ]);
});

test('waits a full minute for the TCI legal catalogue and captures the page as one complete document', () => {
  assert.deepEqual(getCapturePolicy({ waitAfterLoadMs: 60_000, followLegalLinks: false }), {
    waitAfterLoadMs: 60_000,
    followLegalLinks: false,
    captureMode: 'single-page',
  });
  assert.deepEqual(getCapturePolicy({}), { waitAfterLoadMs: 1600, followLegalLinks: true, captureMode: 'single-page' });
});

test('normalizes multiline legal link labels into readable evidence', () => {
  const links = extractLegalLinks([
    { href: '/terminos-descuentos', text: 'Términos' + '\n' + ' y   descuentos' },
  ], 'https://www.coto.com.ar/legales/');
  assert.equal(links[0].label, 'Términos y descuentos');
});

test('normalizes whitespace before classifying a blocked legal page', () => {
  assert.deepEqual(classifyLegalPage({
    status: 200,
    text: 'No pudimos' + '\n completar' + '\t tu solicitud. ' + 'Información '.repeat(30),
  }), { status: 'soft_error_page', reason: 'challenge_or_error_template' });
});

test('registers the exact official Coto, TCI and Carrefour legal sources', () => {
  const urls = new Set(LEGAL_SOURCES.map((source) => source.url));
  assert.ok(urls.has('https://www.coto.com.ar/legales/'));
  assert.ok(urls.has('https://www.coto.com.ar/terminos-descuentos'));
  assert.ok(urls.has('https://www.tarjetatci.com.ar/legales.html'));
  assert.ok(urls.has('https://www.carrefour.com.ar/descuentos-bancarios?filtro=entidad'));
});


test('configures Coto main legal page to retry its canonical index route and keep TCI separate', () => {
  const coto = LEGAL_SOURCES.find((source) => source.id === 'coto-retailer-legal');
  assert.equal(coto.captureMode, 'coto-tabs');
  assert.equal(coto.waitAfterLoadMs, 60_000);
  assert.equal(coto.followLegalLinks, false);
  assert.deepEqual(coto.fallbackUrls, ['https://www.coto.com.ar/legales/index.html']);
  assert.equal(getCapturePolicy(coto).captureMode, 'coto-tabs');
  assert.ok(LEGAL_SOURCES.some((source) => source.id === 'coto-tci-legal' && source.url === 'https://www.tarjetatci.com.ar/legales.html'));
});


test('accepts Coto Reader fallback only when both official legal headings and substantial text exist', () => {
  const complete = 'LEGALES COTO\\nTérminos y Condiciones de Descuentos\\n' + 'Condiciones oficiales de promociones. '.repeat(30);
  assert.equal(isVerifiedCotoLegalText(complete), true);
  assert.equal(isVerifiedCotoLegalText('LEGALES COTO\\n' + 'texto '.repeat(100)), false);
  assert.equal(isVerifiedCotoLegalText('Términos y Condiciones de Descuentos\\n' + 'texto '.repeat(100)), false);
  assert.equal(isVerifiedCotoLegalText('Access denied '.repeat(100)), false);
});


test('uses the official legal index as a fallback for Coto discount terms', () => {
  const cotoTerms = LEGAL_SOURCES.find((source) => source.id === 'coto-discounts-terms');
  assert.equal(cotoTerms.url, 'https://www.coto.com.ar/terminos-descuentos');
  assert.deepEqual(cotoTerms.fallbackUrls, ['https://www.coto.com.ar/legales/']);
  assert.equal(cotoTerms.captureMode, 'coto-tabs');
  assert.equal(cotoTerms.waitAfterLoadMs, 60_000);
  assert.equal(cotoTerms.followLegalLinks, false);
  assert.deepEqual(selectLegalSources('coto-discounts-terms').map((source) => source.id), ['coto-discounts-terms']);
});

test('supports a focused legal-source capture without running unrelated sources', () => {
  assert.deepEqual(
    selectLegalSources('coto-retailer-legal,carrefour-bank-discounts').map((source) => source.id),
    ['coto-retailer-legal', 'carrefour-bank-discounts'],
  );
  assert.equal(selectLegalSources('unknown-source').length, 0);
});
