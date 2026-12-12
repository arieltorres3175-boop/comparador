import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText, extractLegalReferences, parseCotoFallbackText, parseCotoOfferPage, DEFAULT_COTO_PROMOTIONS_URL, COTO_OFFER_PRODUCTS_URL, buildCotoOfferProductsUrl } from '../src/coto-promotions.js';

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
  ].join('\n').repeat(3);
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


test('prioritizes Coto official discount terms and accepts its real dated offer blocks', () => {
  const source = 'Title: Supermercado online Coto\\nURL Source: https://www.coto.com.ar/terminos-descuentos\\n' +
    '## Términos y Condiciones de Descuentos\\n' +
    'DESCUENTO VÁLIDO EN LA REPÚBLICA ARGENTINA EL 11 DE DICIEMBRE DE 2026. ' +
    '25% DE DESCUENTO PAGANDO CON QR DE MERCADO PAGO. ' +
    '(1) VÁLIDO PARA COMPRAS A PARTIR DE $150.000 PAGANDO CON QR DE MERCADO PAGO CON TARJETA DE CRÉDITO MERCADO PAGO. ' +
    'CFTNA: 0%. TASA FIJA NOMINAL Y EFECTIVA ANUAL 0%. COTO C.I.C.S.A. ' +
    'Condiciones adicionales de la promoción. '.repeat(20);
  const result = parseCotoFallbackText({
    text: source,
    httpStatus: 200,
    retrievalUrl: 'https://r.jina.ai/https://www.coto.com.ar/terminos-descuentos',
    officialUrl: 'https://www.coto.com.ar/terminos-descuentos',
  });
  assert.equal(result.captureStatus, 'partial');
  assert.equal(result.documents[0].requestedUrl, 'https://www.coto.com.ar/terminos-descuentos');
  assert.ok(result.interpretedCandidates.some(item => item.paymentKeywords.includes('mercado pago')));
});

test('does not accept Coto terms-page loading shells as legal evidence', () => {
  const result = parseCotoFallbackText({
    text: 'Coto - Términos y Condiciones de Descuentos. Cargando promociones... ' + 'texto '.repeat(150),
    httpStatus: 200,
    officialUrl: 'https://www.coto.com.ar/terminos-descuentos',
  });
  assert.equal(result.captureStatus, 'failed');
  assert.equal(result.documents.length, 0);
});


test('reports Coto legal fallback as partial evidence when the calendar is blocked', async () => {
  const { classifyCotoCapture } = await import('../src/coto-promotions.js');
  const result = classifyCotoCapture({
    expectedViews: 14, capturedViews: 0, homepageImages: 0, catalogImages: 0,
    legalDocuments: 1, legalCandidates: 100,
  });
  assert.equal(result.captureStatus, 'partial');
  assert.equal(result.calendarStatus, 'failed');
  assert.equal(result.catalogStatus, 'failed');
  assert.equal(result.legalEvidenceStatus, 'captured_partial');
});
test('does not mark Coto capture successful when no source returned evidence', async () => {
  const { classifyCotoCapture } = await import('../src/coto-promotions.js');
  const result = classifyCotoCapture({
    expectedViews: 14, capturedViews: 0, homepageImages: 0, catalogImages: 0,
  });
  assert.equal(result.captureStatus, 'failed');
  assert.equal(result.calendarStatus, 'failed');
  assert.equal(result.catalogStatus, 'failed');
  assert.equal(result.legalEvidenceStatus, 'unavailable');
});

test('marks Coto capture partial when some calendar views or flyer galleries are missing', async () => {
  const { classifyCotoCapture } = await import('../src/coto-promotions.js');
  const result = classifyCotoCapture({
    expectedViews: 14, capturedViews: 14, homepageImages: 0, catalogImages: 3,
  });
  assert.equal(result.captureStatus, 'partial');
  assert.equal(result.calendarStatus, 'complete');
  assert.equal(result.homepageStatus, 'failed');
});

test('requires calendar, homepage and catalog evidence for complete Coto capture', async () => {
  const { classifyCotoCapture } = await import('../src/coto-promotions.js');
  const result = classifyCotoCapture({
    expectedViews: 14, capturedViews: 14, homepageImages: 2, catalogImages: 4,
  });
  assert.equal(result.captureStatus, 'complete');
});


test('extracts real Coto offer product prices with product provenance', () => {
  const result = parseCotoOfferPage({
    httpStatus: 200,
    title: 'COTO | Supermercado online',
    pageText: 'Todas las ofertas - productos Coto',
    products: [
      { name: 'Banana Cavendish X Kg', priceText: '$1.699,15', sku: 'banana-1', imageUrl: 'https://www.coto.com.ar/img/banana.jpg' },
      { name: 'Picada Especial X KG', priceText: '$11.299,00', sku: 'picada-1' },
      { name: 'Sin precio', priceText: 'Consultar' },
    ],
  });
  assert.equal(result.captureStatus, 'captured');
  assert.equal(result.productCount, 2);
  assert.equal(result.products[0].price, 1699.15);
  assert.equal(result.products[0].currency, 'ARS');
  assert.equal(result.products[0].sourceUrl, 'https://www.coto.com.ar/categoria/ofertas-todas-las-ofertas/_/N-c7ha3p');
  assert.equal(result.products[0].calculatorEligible, false);
});

test('does not treat blocked Coto offer pages as product captures', () => {
  const result = parseCotoOfferPage({
    httpStatus: 200, title: 'COTO', pageText: 'Web Page Blocked!',
    products: [{ name: 'Fake product', priceText: '$100' }],
  });
  assert.equal(result.captureStatus, 'failed');
  assert.equal(result.productCount, 0);
});



test('builds the current official Coto category URL with active product-date filters', () => {
  const url = new URL(buildCotoOfferProductsUrl(new Date('2026-12-12T15:00:00.000Z')));
  assert.equal(url.origin, 'https://www.coto.com.ar');
  assert.equal(url.pathname, '/categoria/ofertas-todas-las-ofertas/_/N-c7ha3p');
  assert.match(url.searchParams.get('Nf'), /product\.endDate\|GTEQ .*\|\|product\.startDate\|LTEQ /);
  assert.match(url.searchParams.get('Nr'), /product\.sDisp_200:1004/);
  assert.equal(url.searchParams.get('pushSite'), 'CotoDigital');
  assert.equal(COTO_OFFER_PRODUCTS_URL, 'https://www.coto.com.ar/categoria/ofertas-todas-las-ofertas/_/N-c7ha3p');
});

test('uses the official Coto discounts calendar as the default promotion source', () => {
  assert.equal(DEFAULT_COTO_PROMOTIONS_URL, 'https://www.coto.com.ar/descuentos');
});

test('classifies Coto navigation using HTTP status, final URL and page content', async () => {
  const { classifyCotoNavigation } = await import('../src/coto-promotions.js');
  assert.equal(classifyCotoNavigation({ status: 200, finalUrl: 'https://www.coto.com.ar/404', title: 'Coto', pageText: 'not found' }), 'not_found');
  assert.equal(classifyCotoNavigation({ status: 403, finalUrl: 'https://www.coto.com.ar/descuentos', title: 'Coto', pageText: 'Access denied' }), 'http_error');
  assert.equal(classifyCotoNavigation({ status: 200, finalUrl: 'https://www.coto.com.ar/descuentos', title: 'Security check', pageText: 'Please complete CAPTCHA' }), 'challenge_or_access_denied');
  assert.equal(classifyCotoNavigation({ status: 200, finalUrl: 'https://www.coto.com.ar/descuentos', title: 'Coto', pageText: 'Promociones vigentes' }), 'retailer_page_loaded');
  assert.equal(classifyCotoNavigation({ status: 200, finalUrl: 'https://example.com/', title: 'Example', pageText: 'Hello' }), 'retailer_identity_not_verified');
});

test('reuses the dedicated Coto legal capture and never proxies a blocked promotions page', async () => {
  const sourceUrl = new URL('../src/coto-promotions.js', import.meta.url);
  const source = await (await import('node:fs/promises')).readFile(sourceUrl, 'utf8');
  assert.match(source, /readCapturedCotoLegalSource/);
  assert.match(source, /delegated_to_legal_source_capture/);
  assert.doesNotMatch(source, /captureCotoFallback/);
});
