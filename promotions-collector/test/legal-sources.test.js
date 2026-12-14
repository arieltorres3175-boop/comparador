import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyLegalPage, extractLegalLinks, getCapturePolicy, isVerifiedCotoLegalText, isVerifiedCotoDiscountsTermsText, extractCotoLegalEntriesFromJson, interpretCapturedLegalDocuments, LEGAL_SOURCES, selectLegalSources, isDirectExecution } from '../src/legal-sources.js';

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


test('configures Coto main legal page for one official capture and keeps TCI separate', () => {
  const coto = LEGAL_SOURCES.find((source) => source.id === 'coto-retailer-legal');
  assert.equal(coto.captureMode, 'coto-tabs');
  assert.equal(coto.waitAfterLoadMs, 15_000);
  assert.equal(coto.followLegalLinks, false);
  assert.equal(coto.fallbackUrls, undefined);
  assert.equal(getCapturePolicy(coto).captureMode, 'coto-tabs');
  assert.ok(LEGAL_SOURCES.some((source) => source.id === 'coto-tci-legal' && source.url === 'https://www.tarjetatci.com.ar/legales.html'));
});;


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


test('uses official Coto legal documents as the promotion evidence source, without visual-capture gating', async () => {
  const workflowUrl = new URL('../../.github/workflows/collect-official-promotions.yml', import.meta.url);
  const workflow = await (await import('node:fs/promises')).readFile(workflowUrl, 'utf8');
  const legalStep = workflow.slice(workflow.indexOf('id: legal-capture'), workflow.indexOf('name: Construir cola de revisión legal'));
  assert.match(legalStep, /continue-on-error: true/);
  assert.match(legalStep, /npm run collect:legal/);
  assert.match(workflow, /legal-only/);
  assert.doesNotMatch(workflow, /npm run collect:coto/);
  assert.doesNotMatch(workflow, /COTO_OUTCOME/);
});

test('builds the special legal review queue from Coto, TCI, Carrefour and MaxiConsumo legal captures', async () => {
  const workflowUrl = new URL('../../.github/workflows/collect-official-promotions.yml', import.meta.url);
  const workflow = await (await import('node:fs/promises')).readFile(workflowUrl, 'utf8');
  const specialJob = workflow.slice(workflow.indexOf('  collect-special:'), workflow.indexOf('  collect-official-sources:'));
  assert.match(specialJob, /npm run collect:legal/);
  assert.doesNotMatch(specialJob, /npm run collect:coto/);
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

test('captures Coto legal catalogue through its custom buttons and same-origin XHR JSON, not a native select', async () => {
  const sourceUrl = new URL('../src/legal-sources.js', import.meta.url);
  const source = await (await import('node:fs/promises')).readFile(sourceUrl, 'utf8');
  assert.match(source, /getByRole\('button', \{ name: \/ver todas las promociones\/i \}\)/);
  assert.match(source, /page\.on\('response', onResponse\)/);
  assert.match(source, /resourceType\(\)/);
  assert.match(source, /networkJsonResponseCount/);
  assert.match(source, /captureCoverage/);
  assert.match(source, /observedLegalCount >= Math\.ceil\(expectedOptionCount \* 0\.9\)/);
  assert.doesNotMatch(source, /selectOption\(option\.value/);
});
test('associates every Coto interpreted benefit with the preceding titled legal option', () => {
  const source = LEGAL_SOURCES.find(item => item.id === 'coto-discounts-terms');
  const title = 'MERCADO PAGO QR - DESCUENTO VIERNES';
  const text = [
    'Términos y Condiciones de Descuentos',
    title,
    'DESCUENTO VÁLIDO EN LA REPÚBLICA ARGENTINA EL 11 DE DICIEMBRE DE 2026.',
    '(1) BENEFICIO VÁLIDO PARA PAGOS CON QR DE MERCADO PAGO. 25% DE DESCUENTO SIN TOPE.',
  ].join('\n');
  const result = interpretCapturedLegalDocuments([{
    url: source.url, httpStatus: 200, text, quality: { status: 'captured' },
  }], source);
  const candidate = result.interpretedCandidates.find(item =>
    item.value === 25 && item.paymentKeywords.includes('mercado pago'));
  assert.ok(candidate);
  assert.equal(candidate.legalTitle, title);
});


test('keeps the Coto weekend legal title attached to every independently interpreted numbered benefit', () => {
  const source = LEGAL_SOURCES.find(item => item.id === 'coto-discounts-terms');
  const title = 'DESCUENTOS SÁBADO Y DOMINGO';
  const text = [
    title,
    'DESCUENTOS VÁLIDOS EN LA REPÚBLICA ARGENTINA DESDE EL 21 HASTA EL 22 DE NOVIEMBRE DE 2026. VÁLIDO PARA SUCURSALES COTO.',
    '(1) BENEFICIO VÁLIDO PARA PAGOS CON QR DE MERCADO PAGO. 20% DE DESCUENTO, SIN TOPE DE REINTEGRO. SE REALIZARÁ EN LÍNEA DE CAJAS.',
    '(2) VÁLIDO EN COMPRAS A PARTIR DE $150.000 PAGANDO CON QR DE MERCADO PAGO. CFTNA: 0%.',
    '(3) VÁLIDO EL DÍA 21/11/2026 PARA PAGOS CON TARJETA DE CRÉDITO MERCADO PAGO MASTERCARD. DESCUENTO DEL 5%.',
    '(4) 30% DE DESCUENTO CABAL MODO. SIN TOPE DE REINTEGRO. SEGMENTO ASALARIADO: 10% ADICIONAL CON TOPE DE $5.000.',
    '(5) OFERTAS VÁLIDAS DESDE EL 20 AL 21 DE NOVIEMBRE DE 2026. NO ACUMULABLE CON OTRAS OFERTAS.',
  ].join('\n');
  const result = interpretCapturedLegalDocuments([{
    url: source.url, httpStatus: 200, text, quality: { status: 'captured' },
  }], source);
  const candidates = result.interpretedCandidates;
  assert.ok(candidates.length >= 5, 'expected discount and financing candidates from separate legal blocks');
  const financing = candidates.find(candidate => candidate.mechanic === 'installments' && candidate.minimumPurchaseArs === 150000);
  assert.ok(financing, 'financing benefit must be retained even when the legal omits its installment count');
  assert.equal(financing.installmentCount, null, 'do not invent an installment count absent from the legal');
  assert.ok(candidates.every(candidate => candidate.legalTitle === title),
    JSON.stringify(candidates.map(({ mechanic, value, legalTitle }) => ({ mechanic, value, legalTitle }))));
  // The legal title gives the general weekend window, but numbered benefits
  // can narrow it further (for example, Mastercard is Saturday only and the
  // product offers run Friday-Saturday). Never overwrite those narrower dates.
  assert.ok(candidates.every(candidate =>
    Array.isArray(candidate.weekdays) && candidate.weekdays.length > 0 &&
    candidate.weekdays.every(day => [5, 6, 7].includes(day))),
  JSON.stringify(candidates.map(({ mechanic, value, weekdays }) => ({ mechanic, value, weekdays }))));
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


test('retries Coto legal retrieval and permits verified Reader and Translate fallbacks', async () => {
  const source = await (await import('node:fs/promises')).readFile(
    new URL('../src/legal-sources.js', import.meta.url), 'utf8',
  );
  assert.match(source, /captureCotoDiscountOptionsWithRetries/);
  assert.match(source, /fetchCotoReader\(/);
  assert.match(source, /fetchCotoGoogleTranslate\(/);
});;


test('selects only the three official Coto legal sources when an isolated run is requested', () => {
  const selected = selectLegalSources(['coto-retailer-legal', 'coto-discounts-terms', 'coto-tci-legal']);
  assert.deepEqual(selected.map((source) => source.id), [
    'coto-retailer-legal', 'coto-discounts-terms', 'coto-tci-legal',
  ]);
  assert.ok(selected.every((source) => source.retailer.toLowerCase().includes('coto')));
  assert.throws(() => selectLegalSources(['not-a-real-source']), /Unknown legal source IDs/);
  assert.equal(selectLegalSources([]).length, LEGAL_SOURCES.length);
});


test('extracts independent Coto legal entries from nested official JSON records', () => {
  const payload = {
    data: { promociones: [
      { id: 17, titulo: 'MERCADO PAGO JUEVES', textoLegal: 'DESCUENTO VÁLIDO EN COTO. 15% DE DESCUENTO PAGANDO CON QR DE MERCADO PAGO. ' + 'Condiciones legales completas. '.repeat(4) },
      { id: 18, title: 'BANCO EJEMPLO VIERNES', content: 'PROMOCIÓN VÁLIDA EN SUCURSALES COTO. 20% DE DESCUENTO CON TARJETA DE CRÉDITO. ' + 'Bases y condiciones. '.repeat(4) },
    ] },
  };
  const entries = extractCotoLegalEntriesFromJson(payload);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].title, 'MERCADO PAGO JUEVES');
  assert.match(entries[0].text, /15% DE DESCUENTO/);
  assert.equal(entries[1].title, 'BANCO EJEMPLO VIERNES');
});


test('runs collection only when legal-sources.js is the invoked CLI entrypoint', () => {
  const modulePath = '/workspace/promotions-collector/src/legal-sources.js';
  assert.equal(isDirectExecution(modulePath, modulePath), true);
  assert.equal(isDirectExecution('/workspace/promotions-collector/test/legal-sources.test.js', modulePath), false);
  assert.equal(isDirectExecution(undefined, modulePath), false);
});
