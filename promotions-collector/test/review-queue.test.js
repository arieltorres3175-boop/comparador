import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const builder = new URL('../src/build-review-queue.js', import.meta.url).pathname;
const result = (excerpt = '15% | promoción') => ({
  id: 'test-source', owner: 'Carrefour', checkedAt: '2026-12-06T10:00:00.000Z',
  documents: [{ finalUrl: 'https://www.carrefour.com.ar/promo', requestedUrl: 'https://www.carrefour.com.ar/promo',
    sha256: 'abc123', snapshotPath: 'promo.html', contentType: 'text/html', httpStatus: 200,
    captureQuality: 'captured_text', linkLabel: 'Promociones' },
  { finalUrl: 'https://www.carrefour.com.ar/legales', sha256: 'legal123', snapshotPath: 'legal.html',
    contentType: 'text/html', captureQuality: 'captured_text', linkLabel: 'Legales' }],
  interpretedCandidates: [{ sourceId: 'test-source', retailer: 'Carrefour', observedAt: '2026-12-06T10:00:00.000Z',
    mechanic: 'percentage_discount', value: 15, sourceExcerpt: excerpt,
    evidence: { finalUrl: 'https://www.carrefour.com.ar/promo', sha256: 'abc123', evidencePart: 'document_text' },
    missingChecks: ['completeLegalTerms'], calculatorEligible: false }],
});

test('identical Coto legal promotion is deduplicated across the two official legal pages', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-coto-cross-source-'));
  try {
    await mkdir(path.join(dir, 'legal'), { recursive: true });
    const excerpt = 'BANCO EJEMPLO 20% DE DESCUENTO LOS JUEVES EN SUCURSALES COTO. VÁLIDO DEL 01/12/2026 AL 31/12/2026. SIN TOPE DE REINTEGRO.';
    const makeSource = (id, url, hash) => ({
      id, owner: 'Coto', captureStatus: 'complete',
      documents: [{ finalUrl: url, requestedUrl: url, sha256: hash, httpStatus: 200,
        captureQuality: 'captured_text', linkLabel: 'Legales' }],
      interpretedCandidates: [{
        sourceId: id, retailer: 'Coto', mechanic: 'percentage_discount', value: 20,
        validFrom: '2026-12-01', validThrough: '2026-12-31', weekdays: [4],
        paymentKeywords: ['banco ejemplo'], sourceExcerpt: excerpt,
        evidence: { finalUrl: url, sha256: hash, httpStatus: 200, captureQuality: 'captured_text' },
        missingChecks: [],
      }],
    });
    await writeFile(path.join(dir, 'legal', 'coto-retailer-legal-result.json'),
      JSON.stringify(makeSource('coto-retailer-legal', 'https://www.coto.com.ar/legales/', 'a'.repeat(64))));
    await writeFile(path.join(dir, 'legal', 'coto-discounts-terms-result.json'),
      JSON.stringify(makeSource('coto-discounts-terms', 'https://www.coto.com.ar/terminos-descuentos', 'b'.repeat(64))));
    const run = spawnSync(process.execPath, [builder], { cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const queue = JSON.parse(await readFile(path.join(dir, 'promotion-review-queue.json'), 'utf8'));
    assert.equal(queue.raw_candidate_count, 2);
    assert.equal(queue.candidate_count, 1);
    assert.equal(queue.candidates[0].evidence_occurrences.length, 2);
    assert.equal(queue.candidates[0].source_result_files.length, 2);
    assert.equal(queue.calculator_eligible, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('global queue recursively aggregates batches, deduplicates without losing evidence and blocks candidates', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-review-'));
  try {
    await mkdir(path.join(dir, 'evidencia-oficial-lote-0'), { recursive: true });
    await mkdir(path.join(dir, 'evidencia-oficial-lote-1'), { recursive: true });
    await writeFile(path.join(dir, 'evidencia-oficial-lote-0', 'source-test-result.json'), JSON.stringify(result()));
    await writeFile(path.join(dir, 'evidencia-oficial-lote-1', 'source-test-result.json'), JSON.stringify(result()));
    const run = spawnSync(process.execPath, [builder], { cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const queue = JSON.parse(await readFile(path.join(dir, 'promotion-review-queue.json'), 'utf8'));
    assert.equal(queue.source_result_count, 2);
    assert.equal(queue.raw_candidate_count, 2);
    assert.equal(queue.candidate_count, 1);
    assert.equal(queue.calculator_eligible, 0);
    assert.equal(queue.candidates[0].evidence_occurrences.length, 2);
    assert.equal(queue.candidates[0].source_result_files.length, 2);
    assert.equal(queue.candidates[0].same_source_legal_documents[0].relationship, 'same_registered_source_only_not_legally_linked');
    assert.equal(queue.candidates[0].review.status, 'pending_human_legal_review');
    assert.ok(queue.candidates[0].review.blocking_reasons.some((item) => item.includes('solo identifica')));
    const markdown = await readFile(path.join(dir, 'promotion-review-queue.md'), 'utf8');
    assert.ok(markdown.includes('| Carrefour | percentage_discount | 15 |'));
    assert.ok(markdown.includes('Aplicables al calculador: 0'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('global queue reports failed source captures and keeps hashless evidence locations distinct', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-review-failures-'));
  try {
    await mkdir(path.join(dir, 'batch'), { recursive: true });
    const failedSource = {
      id: 'mercado-pago-promotions', owner: 'Mercado Pago', captureStatus: 'failed',
      documents: [], failures: [{ requestedUrl: 'https://www.mercadopago.com.ar/promociones', error: 'fetch failed' }],
      interpretedCandidates: [],
    };
    const noHash = (url, excerpt) => ({
      id: 'retailer-no-hash', owner: 'Tienda', captureStatus: 'partial', documents: [],
      interpretedCandidates: [{
        sourceId: 'retailer-no-hash', retailer: 'Tienda', mechanic: 'percentage_discount',
        value: 15, sourceExcerpt: excerpt, evidence: { finalUrl: url }, missingChecks: [],
      }],
    });
    await writeFile(path.join(dir, 'batch', 'source-mercado-pago-result.json'), JSON.stringify(failedSource));
    await writeFile(path.join(dir, 'batch', 'source-no-hash-a-result.json'), JSON.stringify(noHash('https://tienda.example/promo-a', '15% promo A')));
    await writeFile(path.join(dir, 'batch', 'source-no-hash-b-result.json'), JSON.stringify(noHash('https://tienda.example/promo-b', '15% promo B')));
    const run = spawnSync(process.execPath, [builder], { cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const queue = JSON.parse(await readFile(path.join(dir, 'promotion-review-queue.json'), 'utf8'));
    assert.equal(queue.failed_source_count, 1);
    assert.equal(queue.partial_source_count, 2);
    assert.equal(queue.candidate_count, 2);
    const markdown = await readFile(path.join(dir, 'promotion-review-queue.md'), 'utf8');
    assert.ok(markdown.includes('Mercado Pago'));
    assert.ok(markdown.includes('Official source') === false);
    assert.ok(markdown.includes('fetch failed'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('global queue records malformed result files instead of aborting the aggregation', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-review-bad-'));
  try {
    await mkdir(path.join(dir, 'batch'), { recursive: true });
    await writeFile(path.join(dir, 'batch', 'source-broken-result.json'), '{not json');
    const run = spawnSync(process.execPath, [builder], { cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const queue = JSON.parse(await readFile(path.join(dir, 'promotion-review-queue.json'), 'utf8'));
    assert.equal(queue.source_result_count, 0);
    assert.equal(queue.unreadable_source_result_count, 1);
    assert.equal(queue.calculator_eligible, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('global queue includes separately captured Coto, TCI and Carrefour legal result files', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-review-special-'));
  try {
    await mkdir(path.join(dir, 'special'), { recursive: true });
    await writeFile(path.join(dir, 'special', 'coto-retailer-legal-result.json'), JSON.stringify({
      id: 'coto-retailer-legal', retailer: 'Coto', captureStatus: 'complete',
      documents: [{ finalUrl: 'https://www.coto.com.ar/legales/', httpStatus: 200,
        quality: { status: 'captured' }, text: 'Términos y condiciones oficiales' }],
      interpretedCandidates: [],
    }));
    await writeFile(path.join(dir, 'special', 'coto-tci-legal-result.json'), JSON.stringify({
      id: 'coto-tci-legal', retailer: 'Coto TCI', captureStatus: 'complete',
      documents: [{ finalUrl: 'https://www.tarjetatci.com.ar/legales.html', httpStatus: 200,
        quality: { status: 'captured' }, text: 'Promoción 20% lunes no acumulable' }],
      interpretedCandidates: [],
    }));
    await writeFile(path.join(dir, 'special', 'coto-promotions-result.json'), JSON.stringify({
      id: 'coto-promotions', retailer: 'Coto', captureStatus: 'failed',
      expectedViews: 14, capturedViews: 0, promotionCandidates: 0,
      documents: [], failures: [{ requestedUrl: 'https://www.coto.com.ar/descuentos', error: 'soft_error_page' }],
      interpretedCandidates: [],
    }));
    const run = spawnSync(process.execPath, [builder], { cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const queue = JSON.parse(await readFile(path.join(dir, 'promotion-review-queue.json'), 'utf8'));
    assert.equal(queue.source_result_count, 3);
    assert.equal(queue.completed_source_count, 2);
    assert.equal(queue.failed_source_count, 1);
    assert.ok(queue.source_capture_summary.some((item) => item.source_id === 'coto-promotions' && item.capture_status === 'failed' && item.views_captured === 0 && item.views_expected === 14));
    const markdown = await readFile(path.join(dir, 'promotion-review-queue.md'), 'utf8');
    assert.ok(markdown.includes('0/14'));
    assert.ok(queue.source_capture_summary.some((item) => item.source_id === 'coto-tci-legal'));
    assert.equal(queue.calculator_eligible, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});


test('Coto legal candidates remain pending human review after automated evidence checks', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-review-coto-'));
  try {
    await mkdir(path.join(dir, 'special'), { recursive: true });
    const coto = {
      id: 'coto-retailer-legal', retailer: 'Coto', captureStatus: 'complete',
      documents: [{ finalUrl: 'https://www.coto.com.ar/legales/', httpStatus: 200,
        quality: { status: 'captured' }, captureQuality: 'captured_text',
        sha256: 'a'.repeat(64), text: 'Legales Coto'.repeat(100) }],
      interpretedCandidates: [{
        sourceId: 'coto-retailer-legal', retailer: 'Coto', mechanic: 'percentage_discount',
        value: 20, validFrom: '2026-12-01', validThrough: '2026-12-31', weekdays: [4],
        paymentKeywords: ['visa'], paymentModes: ['credit_card'], minimumPurchaseStatus: 'unknown',
        capStatus: 'unknown', benefitType: 'instant_discount', channel: 'in_store',
        stackingPolicy: 'not_accumulative', sourceExcerpt: '20% de descuento los jueves en sucursales Coto.',
        evidence: { finalUrl: 'https://www.coto.com.ar/legales/', sha256: 'a'.repeat(64),
          captureQuality: 'captured_text' },
        missingChecks: ['minimumAndCap'], calculatorEligible: false,
      }],
    };
    await writeFile(path.join(dir, 'special', 'coto-retailer-legal-result.json'), JSON.stringify(coto));
    const run = spawnSync(process.execPath, [builder], { cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const queue = JSON.parse(await readFile(path.join(dir, 'promotion-review-queue.json'), 'utf8'));
    assert.equal(queue.pending_human_legal_review, 1);
    assert.equal(queue.human_reviewed_coto_candidate_count, 0);
    assert.equal(queue.coto_automated_checks_blocked_count, 1);
    assert.equal(queue.candidates[0].review.status, 'pending_human_legal_review');
    assert.equal(queue.candidates[0].review.human_review_status, 'not_reviewed');
    assert.equal(queue.candidates[0].review.calculator_eligible, false);
    assert.ok(queue.candidates[0].review.review_notes.some((item) => item.includes('minimumAndCap')));
    assert.ok(queue.candidates[0].review.blocking_reasons.some((item) => item.includes('bloque legal es demasiado corto')));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Coto review marks expired legal promotions as historical instead of mapping them as current', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-review-coto-expired-'));
  try {
    await mkdir(path.join(dir, 'special'), { recursive: true });
    const coto = {
      id: 'coto-retailer-legal', retailer: 'Coto', captureStatus: 'complete',
      documents: [{ finalUrl: 'https://www.coto.com.ar/legales/', httpStatus: 200,
        sha256: 'b'.repeat(64), captureQuality: 'captured_text' }],
      interpretedCandidates: [{
        sourceId: 'coto-retailer-legal', retailer: 'Coto', mechanic: 'percentage_discount',
        value: 20, validFrom: '2000-01-01', validThrough: '2000-01-31', weekdays: [4],
        paymentKeywords: ['visa'], paymentModes: ['credit_card'],
        sourceExcerpt: '20% de descuento los jueves en sucursales Coto. ' + 'Condiciones legales verificadas. '.repeat(4),
        evidence: { finalUrl: 'https://www.coto.com.ar/legales/', sha256: 'b'.repeat(64), captureQuality: 'captured_text' },
        missingChecks: [],
      }],
    };
    await writeFile(path.join(dir, 'special', 'coto-retailer-legal-result.json'), JSON.stringify(coto));
    const run = spawnSync(process.execPath, [builder], { cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const queue = JSON.parse(await readFile(path.join(dir, 'promotion-review-queue.json'), 'utf8'));
    assert.equal(queue.expired_candidate_count, 1);
    assert.equal(queue.candidates[0].review.status, 'expired_candidate');
  } finally { await rm(dir, { recursive: true, force: true }); }
});


test('Coto ingest maps explicit legal amounts and terms without inventing payment IDs or activating the offer', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-coto-normalized-'));
  try {
    await mkdir(path.join(dir, 'legal'), { recursive: true });
    const url = 'https://www.coto.com.ar/terminos-descuentos';
    const candidate = {
      sourceId: 'coto-discounts-terms', retailer: 'Coto',
      mechanic: 'percentage_discount', value: 35,
      validFrom: '2026-12-01', validThrough: '2026-12-31', weekdays: [2],
      paymentKeywords: ['banco comafi', 'modo'],
      paymentModes: ['credit_card', 'debit_card'],
      minimumPurchaseStatus: 'none', minimumPurchaseArs: null,
      capStatus: 'unlimited', capArs: null,
      benefitType: 'reimbursement', channel: 'in_store',
      sourceExcerpt: 'BANCO COMAFI MODO 35% los martes. Sin tope de reintegro. Sin compra mínima. Válido en sucursales Coto. ' + 'Bases legales completas. '.repeat(5),
      evidence: { finalUrl: url, sha256: 'c'.repeat(64), httpStatus: 200, captureQuality: 'captured_text' },
      missingChecks: [],
    };
    await writeFile(path.join(dir, 'legal', 'coto-discounts-terms-result.json'), JSON.stringify({
      id: 'coto-discounts-terms', owner: 'Coto', captureStatus: 'complete',
      documents: [{ finalUrl: url, requestedUrl: url, sha256: 'c'.repeat(64),
        httpStatus: 200, captureQuality: 'captured_text', linkLabel: 'Legales' }],
      interpretedCandidates: [candidate],
    }));
    const run = spawnSync(process.execPath, [builder], { cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const ingest = JSON.parse(await readFile(path.join(dir, 'promotion-ingest-payload.json'), 'utf8'));
    const promo = ingest.promotions[0];
    assert.equal(promo.kind, 'financial');
    assert.equal(promo.mechanic, 'percentage');
    assert.equal(promo.value, 35);
    assert.equal(promo.minimum_purchase_cents, 0);
    assert.equal(promo.cap_unlimited, true);
    assert.equal(promo.cap_cents, null);
    assert.equal(promo.benefit_type, 'reimbursement');
    assert.equal(promo.channel, 'in_store');
    assert.deepEqual(promo.weekdays, [2]);
    assert.deepEqual(promo.payment_method_ids, []);
    assert.deepEqual(promo.payload.normalized_mapping.unmapped_payment_keywords, ['banco comafi', 'modo']);
    assert.equal(promo.payload.review.calculator_eligible, false);
    assert.equal(ingest.policy.includes('No candidate is activated'), true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Coto ingest keeps unknown minimum, cap, benefit and channel unknown', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-coto-unknown-'));
  try {
    await mkdir(path.join(dir, 'legal'), { recursive: true });
    const url = 'https://www.coto.com.ar/legales/';
    await writeFile(path.join(dir, 'legal', 'coto-retailer-legal-result.json'), JSON.stringify({
      id: 'coto-retailer-legal', owner: 'Coto', captureStatus: 'complete',
      documents: [{ finalUrl: url, sha256: 'd'.repeat(64), httpStatus: 200,
        captureQuality: 'captured_text', linkLabel: 'Legales' }],
      interpretedCandidates: [{
        sourceId: 'coto-retailer-legal', retailer: 'Coto', mechanic: 'percentage_discount',
        value: 20, validFrom: '2026-12-01', validThrough: '2026-12-31',
        paymentKeywords: ['visa'], paymentModes: ['credit_card'],
        minimumPurchaseStatus: 'unknown', capStatus: 'unknown',
        benefitType: 'unknown', channel: 'unknown',
        sourceExcerpt: '20% de descuento con Visa durante diciembre. ' + 'Condiciones legales completas. '.repeat(5),
        evidence: { finalUrl: url, sha256: 'd'.repeat(64), httpStatus: 200, captureQuality: 'captured_text' },
        missingChecks: [],
      }],
    }));
    const run = spawnSync(process.execPath, [builder], { cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const ingest = JSON.parse(await readFile(path.join(dir, 'promotion-ingest-payload.json'), 'utf8'));
    const promo = ingest.promotions[0];
    assert.equal(promo.minimum_purchase_cents, null);
    assert.equal(promo.cap_cents, null);
    assert.equal(promo.cap_unlimited, false);
    assert.equal(promo.benefit_type, null);
    assert.equal(promo.channel, null);
    assert.deepEqual(promo.payment_method_ids, ['card:visa']);
    assert.deepEqual(promo.payload.normalized_mapping.payment_method_labels, { 'card:visa': 'Visa' });
    assert.equal(promo.payload.review.calculator_eligible, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});


test('Coto MODO is standalone unless the legal explicitly associates it with a bank', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-coto-modo-legal-'));
  try {
    await mkdir(path.join(dir, 'legal'), { recursive: true });
    const url = 'https://www.coto.com.ar/terminos-descuentos';
    const candidate = (keywords, excerpt, suffix) => ({
      sourceId: 'coto-discounts-terms', retailer: 'Coto', mechanic: 'percentage_discount',
      value: 20, validFrom: '2026-12-01', validThrough: '2026-12-31',
      paymentKeywords: keywords, paymentModes: ['wallet'],
      minimumPurchaseStatus: 'none', capStatus: 'unlimited',
      benefitType: 'reimbursement', channel: 'in_store',
      sourceExcerpt: excerpt + ' ' + 'Bases legales completas. '.repeat(5),
      evidence: { finalUrl: url, sha256: suffix.repeat(64).slice(0,64), httpStatus: 200, captureQuality: 'captured_text' },
      missingChecks: [],
    });
    await writeFile(path.join(dir, 'legal', 'coto-discounts-terms-result.json'), JSON.stringify({
      id: 'coto-discounts-terms', owner: 'Coto', captureStatus: 'complete',
      documents: [{ finalUrl: url, sha256: 'f'.repeat(64), httpStatus: 200, captureQuality: 'captured_text' }],
      interpretedCandidates: [
        candidate(['modo'], '20% pagando con MODO, válido con cualquier banco.', 'a'),
        candidate(['banco santander', 'modo'], '20% pagando con MODO vinculada a Banco Santander.', 'b'),
        candidate(['banco galicia', 'modo'], '20% con Banco Galicia pagando mediante MODO.', 'c'),
      ],
    }));
    const run = spawnSync(process.execPath, [builder], { cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const ingest = JSON.parse(await readFile(path.join(dir, 'promotion-ingest-payload.json'), 'utf8'));
    const standalone = ingest.promotions.find((item) => item.payload.candidate.sourceExcerpt.includes('cualquier banco'));
    const santander = ingest.promotions.find((item) => item.payload.candidate.sourceExcerpt.includes('MODO vinculada a Banco Santander'));
    const galicia = ingest.promotions.find((item) => item.payload.candidate.sourceExcerpt.includes('Banco Galicia'));
    assert.deepEqual(standalone.payment_method_ids, ['wallet:modo']);
    assert.equal(standalone.payload.normalized_mapping.payment_requirement.operator, 'any_of');
    assert.equal(santander.payload.normalized_mapping.payment_mapping_status, 'mapped_compound_requirement_pending_app_support');
    assert.deepEqual(santander.payload.normalized_mapping.payment_requirement.methods.map((item) => item.id), ['bank:santander', 'wallet:modo']);
    assert.equal(galicia.payload.normalized_mapping.payment_mapping_status, 'mapped_compound_requirement_pending_app_support');
    assert.deepEqual(galicia.payload.normalized_mapping.payment_requirement.methods.map((item) => item.id), ['bank:galicia', 'wallet:modo']);
    assert.deepEqual(santander.payment_method_ids, []);
    assert.equal(santander.payload.review.calculator_eligible, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Coto preserves explicit bank plus MODO conjunction when legal also lists card networks', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-coto-modo-bank-cards-'));
  try {
    await mkdir(path.join(dir, 'legal'), { recursive: true });
    const url = 'https://www.coto.com.ar/terminos-descuentos';
    const excerpt = 'ABONANDO A TRAVÉS DE MODO EN UN PAGO CON TARJETAS DE CRÉDITO VISA Y MASTERCARD, VISA DÉBITO EMITIDAS POR BANCO COMAFI. SE ACREDITARÁN EN LA CUENTA DEL BANCO UTILIZADO EN EL PAGO.';
    const candidate = {
      sourceId: 'coto-discounts-terms', retailer: 'Coto',
      mechanic: 'percentage_discount', value: 35,
      validFrom: '2026-12-01', validThrough: '2026-12-31',
      paymentKeywords: ['banco comafi', 'modo', 'visa', 'mastercard', 'banco utilizado', 'tarjeta de débito'],
      paymentModes: ['credit_card', 'debit_card'],
      minimumPurchaseStatus: 'unknown', capStatus: 'unlimited',
      benefitType: 'reimbursement', channel: 'in_store',
      sourceExcerpt: excerpt + ' Bases legales completas. '.repeat(5),
      evidence: { finalUrl: url, sha256: 'd'.repeat(64), httpStatus: 200, captureQuality: 'captured_text' },
      missingChecks: [],
    };
    await writeFile(path.join(dir, 'legal', 'coto-discounts-terms-result.json'), JSON.stringify({
      id: 'coto-discounts-terms', owner: 'Coto', captureStatus: 'complete',
      documents: [{ finalUrl: url, sha256: 'e'.repeat(64), httpStatus: 200, captureQuality: 'captured_text' }],
      interpretedCandidates: [candidate],
    }));
    const run = spawnSync(process.execPath, [builder], { cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const ingest = JSON.parse(await readFile(path.join(dir, 'promotion-ingest-payload.json'), 'utf8'));
    const promotion = ingest.promotions[0];
    const mapping = promotion.payload.normalized_mapping;
    assert.equal(mapping.payment_mapping_status, 'mapped_compound_requirement_pending_app_support');
    assert.deepEqual(mapping.payment_requirement.methods.map((item) => item.id), ['bank:comafi', 'wallet:modo']);
    assert.deepEqual(mapping.qualifying_card_methods_any_of.map((item) => item.id), ['card:visa', 'card:mastercard', 'card:debit']);
    assert.deepEqual(promotion.payment_method_ids, []);
    assert.equal(promotion.payload.review.calculator_eligible, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Coto payment methods map stable IDs only when all detected keywords share one category', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-coto-payment-map-'));
  try {
    await mkdir(path.join(dir, 'legal'), { recursive: true });
    const url = 'https://www.coto.com.ar/terminos-descuentos';
    const makeCandidate = (keywords, suffix) => ({
      sourceId: 'coto-discounts-terms', retailer: 'Coto',
      mechanic: 'percentage_discount', value: 20,
      validFrom: '2026-12-01', validThrough: '2026-12-31',
      paymentKeywords: keywords, paymentModes: ['credit_card'],
      minimumPurchaseStatus: 'none', capStatus: 'unlimited',
      benefitType: 'reimbursement', channel: 'in_store',
      sourceExcerpt: `Promoción ${suffix} 20% con medio de pago. ` + 'Bases legales completas. '.repeat(5),
      evidence: { finalUrl: url, sha256: 'e'.repeat(64), httpStatus: 200, captureQuality: 'captured_text' },
      missingChecks: [],
    });
    await writeFile(path.join(dir, 'legal', 'coto-discounts-terms-result.json'), JSON.stringify({
      id: 'coto-discounts-terms', owner: 'Coto', captureStatus: 'complete',
      documents: [{ finalUrl: url, sha256: 'e'.repeat(64), httpStatus: 200, captureQuality: 'captured_text' }],
      interpretedCandidates: [
        makeCandidate(['visa', 'mastercard'], 'tarjetas'),
        makeCandidate(['banco comafi', 'modo'], 'combinación'),
      ],
    }));
    const run = spawnSync(process.execPath, [builder], { cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const ingest = JSON.parse(await readFile(path.join(dir, 'promotion-ingest-payload.json'), 'utf8'));
    const cards = ingest.promotions.find((item) => item.payload.candidate.sourceExcerpt.includes('tarjetas'));
    const combo = ingest.promotions.find((item) => item.payload.candidate.sourceExcerpt.includes('combinación'));
    assert.deepEqual(cards.payment_method_ids, ['card:visa', 'card:mastercard']);
    assert.deepEqual(cards.payload.normalized_mapping.payment_method_labels, {
      'card:visa': 'Visa', 'card:mastercard': 'Mastercard',
    });
    assert.deepEqual(combo.payment_method_ids, []);
    assert.equal(combo.payload.normalized_mapping.payment_mapping_status, 'requires_payment_combination_review');
    assert.ok(combo.payload.normalized_mapping.unresolved_payment_mapping.includes('Banco Comafi'));
    assert.ok(combo.payload.normalized_mapping.unresolved_payment_mapping.includes('MODO'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
