import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyLegalPage, extractLegalLinks, getCapturePolicy, isVerifiedCotoLegalText, isVerifiedCotoDiscountsTermsText, interpretCapturedLegalDocuments, LEGAL_SOURCES, splitCotoLegalIndex } from '../src/legal-sources.js';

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
  assert.equal(coto.waitAfterLoadMs, 15_000);
  assert.equal(coto.followLegalLinks, false);
  assert.deepEqual(coto.fallbackUrls, ['https://www.coto.com.ar/legales/index.html']);
  assert.equal(getCapturePolicy(coto).captureMode, 'coto-tabs');
  assert.ok(LEGAL_SOURCES.some((source) => source.id === 'coto-tci-legal' && source.url === 'https://www.tarjetatci.com.ar/legales.html'));
});


test('accepts Coto Reader fallback only when complete promotion terms are present', () => {
  const complete = 'LEGALES COTO\nTérminos y Condiciones de Descuentos\n' +
    'DESCUENTOS VÁLIDOS EN LA REPÚBLICA ARGENTINA EL 11 DE DICIEMBRE DE 2026.\n' +
    '25% DE DESCUENTO PAGANDO CON QR DE MERCADO PAGO. ' + 'Condiciones oficiales de promociones. '.repeat(30);
  assert.equal(isVerifiedCotoLegalText(complete), true);
  assert.equal(isVerifiedCotoLegalText('LEGALES COTO\n' + 'texto '.repeat(100)), false);
  assert.equal(isVerifiedCotoLegalText('Términos y Condiciones de Descuentos\n' + 'texto '.repeat(100)), false);
  assert.equal(isVerifiedCotoLegalText('LEGALES COTO\nTérminos y Condiciones de Descuentos\nCargando promociones... ' + 'texto '.repeat(100)), false);
  assert.equal(isVerifiedCotoLegalText('Access denied '.repeat(100)), false);
});

test('recognizes retailer-owned Coto discounts terms but rejects empty or blocked pages', () => {
  assert.equal(isVerifiedCotoDiscountsTermsText('COTO Términos y descuentos. 15% de descuento. ' + 'Condiciones oficiales. '.repeat(30)), true);
  assert.equal(isVerifiedCotoDiscountsTermsText('COTO Cargando...'), false);
  assert.equal(isVerifiedCotoDiscountsTermsText('Access denied. ' + 'texto '.repeat(100)), false);
});


test('runs Coto promotion capture even when one legal endpoint returns an error template', async () => {
  const workflowUrl = new URL('../../.github/workflows/collect-official-promotions.yml', import.meta.url);
  const workflow = await (await import('node:fs/promises')).readFile(workflowUrl, 'utf8');
  const legalStep = workflow.slice(workflow.indexOf('id: legal-capture'), workflow.indexOf('id: coto-promotion-capture'));
  const cotoStep = workflow.slice(workflow.indexOf('id: coto-promotion-capture'), workflow.indexOf('name: Guardar evidencias especiales'));
  assert.match(legalStep, /continue-on-error: true/);
  assert.match(legalStep, /npm run collect:legal/);
  assert.match(cotoStep, /if: always\(\)/);
  assert.match(cotoStep, /npm run collect:coto/);
});

test('builds a review queue from special Coto, TCI and Carrefour captures before uploading evidence', async () => {
  const workflowUrl = new URL('../../.github/workflows/collect-official-promotions.yml', import.meta.url);
  const workflow = await (await import('node:fs/promises')).readFile(workflowUrl, 'utf8');
  const specialJob = workflow.slice(workflow.indexOf('  collect-special:'), workflow.indexOf('  collect-official-sources:'));
  assert.match(specialJob, /npm run collect:legal/);
  assert.match(specialJob, /npm run collect:coto/);
  assert.match(specialJob, /npm run build:review-queue/);
  assert.ok(specialJob.indexOf('npm run build:review-queue') < specialJob.indexOf('name: Guardar evidencias especiales'));
});

test('interprets TCI legal promotions with exact source hash and keeps candidates pending', () => {
  const source = LEGAL_SOURCES.find((item) => item.id === 'coto-tci-legal');
  const text = 'PROMOCIONES VIGENTES DEL 01/12/2026 al 31/12/2026. ' +
    'PROMO 20% DESCUENTO. PROMOCIÓN VÁLIDA PARA LOS DÍAS LUNES CON TARJETA DE CRÉDITO COTO TCI. ' +
    'EL 20% DE DESCUENTO SE REALIZARÁ EN 1 PAGO EN LÍNEA DE CAJAS. ' +
    'NO ACUMULABLE CON OTROS DESCUENTOS OFERTAS Y/O PROMOCIONES BANCARIAS.';
  const result = interpretCapturedLegalDocuments([{
    url: source.url, httpStatus: 200, text, quality: { status: 'captured' },
  }], source);
  assert.equal(result.documents.length, 1);
  assert.match(result.documents[0].sha256, /^[a-f0-9]{64}$/);
  const candidate = result.interpretedCandidates.find((item) => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.equal(candidate.retailer, 'Coto TCI');
  assert.equal(candidate.validFrom, '2026-12-01');
  assert.equal(candidate.validThrough, '2026-12-31');
  assert.deepEqual(candidate.weekdays, [1]);
  assert.equal(candidate.stackingPolicy, 'not_accumulative');
  assert.equal(candidate.legalUrl, source.url);
  assert.equal(candidate.evidence.sha256, result.documents[0].sha256);
  assert.equal(candidate.calculatorEligible, false);
  assert.equal(candidate.reviewStatus, 'pending_legal_verification');
});


test('captures MaxiConsumo retailer-owned Mercado Pago promotion terms as a separate official source', () => {
  const source = LEGAL_SOURCES.find((item) => item.id === 'maxiconsumo-retailer-promotions-legal');
  assert.ok(source);
  assert.equal(source.retailer, 'MaxiConsumo');
  assert.equal(source.authority, 'retailer');
  assert.equal(source.url, 'https://www.maxiconsumo.com/promociones');
  assert.equal(source.followLegalLinks, true);
});


test('follows only retailer promotion and legal routes, not malformed category widget links', () => {
  const links = extractLegalLinks([
    { href: '/sucursal_moreno/promociones', text: 'Promociones' },
    { href: '/sucursal_moreno/terminos-y-condiciones', text: 'Términos y condiciones' },
    { href: '/sucursal_moreno/perfumeria/shampoo', text: 'Shampoo' },
    { href: "/%7B%7Bwidget%20type='MagentoCatalogBlockCategoryWidgetLink'%7D%7D", text: 'Conocé todas las promociones' },
  ], 'https://www.maxiconsumo.com/promociones');
  assert.deepEqual(links.map(item => item.url), [
    'https://www.maxiconsumo.com/sucursal_moreno/promociones',
    'https://www.maxiconsumo.com/sucursal_moreno/terminos-y-condiciones',
  ]);
});


test('allows equivalent www and non-www official hostnames without allowing foreign hosts', () => {
  const links = extractLegalLinks([
    { href: 'https://maxiconsumo.com/sucursal_moreno/promociones', text: 'Promociones' },
    { href: 'https://evilmaxiconsumo.com/legales', text: 'Legales' },
  ], 'https://www.maxiconsumo.com/promociones');
  assert.deepEqual(links.map((item) => item.url), [
    'https://maxiconsumo.com/sucursal_moreno/promociones',
  ]);
});


test('Coto legal capture refuses a loading-only page and extracts its current QR offer separately', () => {
  const source = LEGAL_SOURCES.find(item => item.id === 'coto-retailer-legal');
  const legal = [
    'LEGALES COTO',
    'Términos y Condiciones de Descuentos',
    'DESCUENTO VÁLIDO EN LA REPÚBLICA ARGENTINA EL 11 DE DICIEMBRE DE 2026. VÁLIDO PARA SUCURSALES COTO. NO ACUMULABLE CON OTRAS PROMOCIONES VIGENTES.',
    '(1) BENEFICIO VÁLIDO EXCLUSIVAMENTE PARA PAGOS CON QR DE MERCADO PAGO A TRAVÉS DE LA APP. EL BENEFICIO CONSISTE EN UN 25% DE DESCUENTO, SIN TOPE DE REINTEGRO, EN TODAS LAS SUCURSALES DE COTO. SE REALIZARÁ EN LÍNEA DE CAJAS.',
  ].join('\n');
  const result = interpretCapturedLegalDocuments([{
    url: source.url, httpStatus: 200, text: legal, quality: { status: 'captured' },
  }], source);
  const candidate = result.interpretedCandidates.find(item => item.value === 25 && item.paymentKeywords.includes('mercado pago'));
  assert.ok(candidate);
  assert.equal(candidate.validThrough, '2026-12-11');
  assert.equal(candidate.stackingPolicy, 'not_accumulative');
  assert.equal(candidate.capStatus, 'unlimited');
  assert.equal(candidate.calculatorEligible, false);
  assert.match(candidate.evidence.sha256, /^[a-f0-9]{64}$/);
});

test('refreshes MaxiConsumo hidden legal terms after scrolling the full page', () => {
  const source = LEGAL_SOURCES.find(item => item.id === 'maxiconsumo-retailer-promotions-legal');
  assert.equal(source.waitAfterLoadMs, 12000);
  assert.equal(source.scrollToBottom, true);
  assert.equal(source.followLegalLinks, true);
});

test('removes only the unrelated Microsoft Ubuntu feed before installing OCR tools', async () => {
  const workflowUrl = new URL('../../.github/workflows/collect-official-promotions.yml', import.meta.url);
  const workflow = await (await import('node:fs/promises')).readFile(workflowUrl, 'utf8');
  assert.equal((workflow.match(/packages\.microsoft\.com/g) ?? []).length, 2);
  assert.equal((workflow.match(/sudo rm -f "\$source"/g) ?? []).length, 2);
  assert.equal((workflow.match(/sudo apt-get update/g) ?? []).length, 2);
});

test('splits Coto legal index into separate entries and verifies the published card count', () => {
  const legalText = [
    'Title: Términos y Condiciones | Supermercados COTO',
    'Todos (3)PRODUCTOS EXCLUIDOS PARA TODOS LOS DESCUENTOS Y O PROMOCIONES BANCO CIUDAD LUNES – PRESENCIAL BANCO CIUDAD MARTES – ONLINE',
    'Mostrando todos los legales (3)',
    '## Términos y Condiciones de Descuentos',
    '',
    'PRODUCTOS EXCLUIDOS PARA TODOS LOS DESCUENTOS Y O PROMOCIONES',
    '',
    'PRODUCTOS EXCLUIDOS: NO INCLUYE PRODUCTOS ALCANZADOS POR OTRAS PROMOCIONES. ' + 'Condiciones generales. '.repeat(5),
    '',
    'BANCO CIUDAD LUNES – PRESENCIAL',
    '',
    '25% DE DESCUENTO. DESCUENTO VÁLIDO LOS LUNES DE DICIEMBRE DE 2026. ' + 'Condiciones oficiales. '.repeat(5),
    '',
    'BANCO CIUDAD MARTES – ONLINE',
    '',
    '20% DE DESCUENTO. DESCUENTO VÁLIDO LOS MARTES DE DICIEMBRE DE 2026. ' + 'Condiciones oficiales. '.repeat(5),
  ].join('\n');
  const result = splitCotoLegalIndex({
    url: 'https://www.coto.com.ar/legales/',
    requestedUrl: 'https://www.coto.com.ar/legales/',
    httpStatus: 200,
    retrieval: 'jina-reader',
    text: legalText,
  });
  assert.equal(result.summary.expectedCount, 3);
  assert.equal(result.summary.capturedCount, 3);
  assert.equal(result.summary.captureStatus, 'complete');
  assert.deepEqual(result.entries.map((entry) => entry.legalEntryTitle), [
    'PRODUCTOS EXCLUIDOS PARA TODOS LOS DESCUENTOS Y O PROMOCIONES',
    'BANCO CIUDAD LUNES – PRESENCIAL',
    'BANCO CIUDAD MARTES – ONLINE',
  ]);
  assert.ok(result.entries.every((entry) => entry.quality.status === 'captured'));
  assert.ok(result.entries.every((entry) => /^[a-f0-9]{64}$/.test(entry.sha256)));
  assert.ok(result.entries.every((entry) => entry.sourceIndexSha256 === result.summary.sourceIndexSha256));
});

test('marks Coto legal index incomplete when the extracted entries do not match its visible total', () => {
  const legalText = [
    'Todos (2)BANCO CIUDAD LUNES – PRESENCIAL BANCO CIUDAD MARTES – ONLINE',
    'Mostrando todos los legales (2)',
    '## Términos y Condiciones de Descuentos',
    '',
    'BANCO CIUDAD LUNES – PRESENCIAL',
    '',
    '25% DE DESCUENTO. Condiciones oficiales. '.repeat(5),
  ].join('\n');
  const result = splitCotoLegalIndex({ url: 'https://www.coto.com.ar/legales/', httpStatus: 200, text: legalText });
  assert.equal(result.summary.expectedCount, 2);
  assert.equal(result.summary.capturedCount, 1);
  assert.equal(result.summary.captureStatus, 'partial');
  assert.equal(result.summary.reason, 'legal_index_count_mismatch');
});

test('runs focused Coto capture without waiting for the full retailer matrix on diagnostic branches', async () => {
  const workflowUrl = new URL('../../.github/workflows/collect-official-promotions.yml', import.meta.url);
  const workflow = await (await import('node:fs/promises')).readFile(workflowUrl, 'utf8');
  const specialJob = workflow.slice(workflow.indexOf('  collect-special:'), workflow.indexOf('  collect-official-sources:'));
  const officialJob = workflow.slice(workflow.indexOf('  collect-official-sources:'));
  assert.match(specialJob, /needs: test/);
  assert.doesNotMatch(specialJob, /needs: \[test, collect-official-sources\]/);
  assert.match(officialJob, /if:.*diagnostic\/coto-/);
  assert.match(workflow, /cancel-in-progress:.*diagnostic\/coto-/);
});
