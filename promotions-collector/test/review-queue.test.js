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

test('global queue links a unique official legal document without activating the promotion', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-review-linkage-'));
  try {
    await mkdir(path.join(dir, 'batch'), { recursive: true });
    const shared = {
      retailer: 'Carrefour', mechanic: 'percentage_discount', value: 15,
      weekdays: [4], paymentKeywords: ['Mercado Pago'],
      validFrom: '2026-12-01', validThrough: '2026-12-31',
      minimumPurchaseArs: null, minimumPurchaseStatus: 'none',
      capStatus: 'unlimited', capArs: null, benefitType: 'instant_discount',
      channel: 'in_store', stackingPolicy: 'accumulative',
    };
    const sourceUrl = 'https://www.carrefour.com.ar/ofertas/jueves';
    const legalUrl = 'https://www.carrefour.com.ar/legales/jueves.pdf';
    await writeFile(path.join(dir, 'batch', 'carrefour-result.json'), JSON.stringify({
      id: 'carrefour-official', owner: 'Carrefour', checkedAt: '2026-12-06T10:00:00.000Z',
      documents: [
        { finalUrl: sourceUrl, requestedUrl: sourceUrl, sha256: 'promo-hash', snapshotPath: 'promo.html',
          contentType: 'text/html', httpStatus: 200, captureQuality: 'captured_text',
          linkLabel: 'Promociones', imageEvidence: [] },
        { finalUrl: legalUrl, requestedUrl: legalUrl, sha256: 'legal-hash', snapshotPath: 'legal.pdf',
          contentType: 'application/pdf', documentType: 'pdf', captureQuality: 'pdf_text_and_ocr_review_required',
          linkLabel: 'Bases y condiciones', interpretedCandidates: [{
            ...shared, sourceUrl: legalUrl, sourceExcerpt: 'Bases y condiciones oficiales',
          }] },
      ],
      interpretedCandidates: [{
        ...shared, sourceId: 'carrefour-official', sourceUrl,
        sourceExcerpt: '15% los jueves pagando con Mercado Pago',
        evidence: { finalUrl: sourceUrl, sha256: 'promo-hash', evidencePart: 'document_text' },
        missingChecks: ['completeLegalTerms'], calculatorEligible: false,
      }],
    }));
    const run = spawnSync(process.execPath, [builder], {
      cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const queue = JSON.parse(await readFile(path.join(dir, 'promotion-review-queue.json'), 'utf8'));
    const item = queue.candidates[0];
    assert.equal(item.evidence_linkage.legalLinkStatus, 'unique_structured_match_pending_legal_review');
    assert.equal(item.evidence_linkage.legalDocument.finalUrl, legalUrl);
    assert.equal(item.review.calculator_eligible, false);
    assert.equal(queue.calculator_eligible, 0);
    const ingest = JSON.parse(await readFile(path.join(dir, 'promotion-ingest-payload.json'), 'utf8'));
    assert.equal(ingest.promotions[0].legal_url, null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
