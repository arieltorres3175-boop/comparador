import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { OFFICIAL_PROMOTION_SOURCES, weeklyRefreshPlan } from './source-registry.js';

const outputDir = process.env.OUTPUT_DIR ?? 'official-source-evidence';
await mkdir(outputDir, { recursive: true });

const results = await Promise.all(weeklyRefreshPlan().map(async (source) => {
  const checkedAt = new Date().toISOString();
  try {
    const response = await fetch(source.url, {
      headers: {
        accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'user-agent': 'ComparadorInteligenteOfficialSourceMonitor/1.0',
      },
      signal: AbortSignal.timeout(25000),
      redirect: 'follow',
    });
    const body = await response.text();
    const boundedBody = body.slice(0, 3_000_000);
    const hash = createHash('sha256').update(boundedBody).digest('hex');
    const safeId = source.id.replace(/[^a-z0-9-]/gi, '-');
    const snapshotPath = `${safeId}.html`;
    await writeFile(`${outputDir}/${snapshotPath}`, boundedBody, 'utf8');
    return {
      ...source,
      checkedAt,
      finalUrl: response.url,
      httpStatus: response.status,
      ok: response.ok,
      contentType: response.headers.get('content-type'),
      bytesCaptured: Buffer.byteLength(boundedBody),
      truncated: body.length > boundedBody.length,
      sha256: hash,
      snapshotPath,
      // This is evidence capture only. No promotion is parsed or activated.
      reviewStatus: 'pending_full_legal_review',
    };
  } catch (error) {
    return {
      ...source,
      checkedAt,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      reviewStatus: 'source_unavailable_retry_required',
    };
  }
}));

const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  cadence: 'weekly',
  activationPolicy: 'No promotion is calculator-eligible from a source snapshot alone.',
  sourceCount: OFFICIAL_PROMOTION_SOURCES.length,
  results,
};
await writeFile(`${outputDir}/weekly-source-report.json`, JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify({
  generatedAt: report.generatedAt,
  sourceCount: report.sourceCount,
  fetched: results.filter((item) => item.ok).length,
  failed: results.filter((item) => !item.ok).length,
  pendingReview: results.length,
}, null, 2));
if (results.every((item) => !item.ok)) process.exitCode = 1;
