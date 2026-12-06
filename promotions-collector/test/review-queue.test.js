import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

test('review queue preserves evidence provenance and blocks every candidate', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comparador-review-'));
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'source-test-result.json'), JSON.stringify({
      id: 'test-source', owner: 'Carrefour', checkedAt: '2026-12-06T10:00:00.000Z',
      documents: [{ finalUrl: 'https://www.carrefour.com.ar/promo', requestedUrl: 'https://www.carrefour.com.ar/promo',
        sha256: 'abc123', snapshotPath: 'promo.html', contentType: 'text/html', httpStatus: 200,
        captureQuality: 'captured_text', linkLabel: 'Promociones' },
      { finalUrl: 'https://www.carrefour.com.ar/legales', sha256: 'legal123', snapshotPath: 'legal.html',
        contentType: 'text/html', captureQuality: 'captured_text', linkLabel: 'Legales' }],
      interpretedCandidates: [{ sourceId: 'test-source', retailer: 'Carrefour', observedAt: '2026-12-06T10:00:00.000Z',
        mechanic: 'percentage_discount', value: 15, sourceExcerpt: '15% de descuento',
        evidence: { finalUrl: 'https://www.carrefour.com.ar/promo', sha256: 'abc123', evidencePart: 'document_text' },
        missingChecks: ['completeLegalTerms'], calculatorEligible: false }],
    }));
    const run = spawnSync(process.execPath, [new URL('../src/build-review-queue.js', import.meta.url).pathname], {
      cwd: dir, env: { ...process.env, OUTPUT_DIR: dir }, encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const queue = JSON.parse(await readFile(path.join(dir, 'promotion-review-queue.json'), 'utf8'));
    assert.equal(queue.source_result_count, 1);
    assert.deepEqual(queue.source_result_files, ['source-test-result.json']);
    assert.equal(queue.candidate_count, 1);
    assert.equal(queue.calculator_eligible, 0);
    assert.equal(queue.candidates[0].source_evidence.sha256, 'abc123');
    assert.equal(queue.candidates[0].same_source_legal_documents[0].relationship,
      'same_registered_source_only_not_legally_linked');
    assert.equal(queue.candidates[0].review.status, 'pending_human_legal_review');
    assert.ok(queue.candidates[0].review.blocking_reasons.some((item) => item.includes('solo identifica')));
    const markdown = await readFile(path.join(dir, 'promotion-review-queue.md'), 'utf8');
    assert.ok(markdown.includes('Aplicables al calculador: 0'));
    assert.ok(markdown.includes('\n| Comercio | Mecánica |'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
