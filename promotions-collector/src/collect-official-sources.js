import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import { OFFICIAL_PROMOTION_SOURCES, weeklyRefreshPlan } from './source-registry.js';

const outputDir = process.env.OUTPUT_DIR ?? 'official-source-evidence';
const MAX_PAGES_PER_SOURCE = 25;
const MAX_DEPTH = 2;
const MAX_BYTES_PER_DOCUMENT = 8_000_000;
const LEGAL_LINK_PATTERN = /legal|legales|bases|condiciones|terminos|términos|promocion|promoción|beneficio|descuento|banco|cuenta.?dni|pdf/i;

function safeName(value) {
  return value.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 100) || 'document';
}

function extractLinks(html, pageUrl) {
  const links = [];
  const anchorPattern = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(anchorPattern)) {
    const href = match[1].trim();
    const label = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!LEGAL_LINK_PATTERN.test(label + ' ' + href)) continue;
    try {
      const url = new URL(href, pageUrl);
      if (url.protocol !== 'https:') continue;
      if (/logout|login|registr|facebook|instagram|youtube|whatsapp|mailto:/i.test(url.href)) continue;
      links.push({ url: url.href, label });
    } catch {
      // Ignore malformed links; the parent page remains captured as evidence.
    }
  }
  return links;
}

function extensionFor(contentType, url) {
  if (/pdf/i.test(contentType ?? '') || /\.pdf(?:$|[?#])/i.test(url)) return 'pdf';
  if (/json/i.test(contentType ?? '')) return 'json';
  return 'html';
}

async function captureDocument(url, source, depth, index) {
  const checkedAt = new Date().toISOString();
  const response = await fetch(url, {
    headers: {
      accept: 'text/html,application/xhtml+xml,application/pdf,application/json;q=0.9,*/*;q=0.8',
      'user-agent': 'ComparadorInteligenteOfficialLegalResearch/1.0 (+weekly source verification)',
    },
    signal: AbortSignal.timeout(30000),
    redirect: 'follow',
  });
  const contentType = response.headers.get('content-type') ?? '';
  const isPdf = /pdf/i.test(contentType) || /\.pdf(?:$|[?#])/i.test(response.url);
  const raw = new Uint8Array(await response.arrayBuffer());
  const truncated = raw.byteLength > MAX_BYTES_PER_DOCUMENT;
  const bytes = raw.slice(0, MAX_BYTES_PER_DOCUMENT);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const ext = extensionFor(contentType, response.url);
  const filename = `${safeName(source.id)}-${String(index).padStart(2, '0')}-${safeName(new URL(response.url).hostname)}.${ext}`;
  const snapshotPath = `${outputDir}/${filename}`;
  await writeFile(snapshotPath, bytes);
  let textContent = '';
  let discoveredLinks = [];
  let pdfTextExtraction = 'not_applicable';
  if (isPdf) {
    try {
      const extracted = await execFileAsync('pdftotext', ['-layout', snapshotPath, '-'], { maxBuffer: 12_000_000 });
      textContent = extracted.stdout ?? '';
      pdfTextExtraction = textContent.trim() ? 'extracted' : 'empty';
    } catch {
      pdfTextExtraction = 'tool_unavailable_or_failed';
    }
  } else if (!/image\//i.test(contentType)) {
    const rawText = Buffer.from(bytes).toString('utf8');
    if (/html/i.test(contentType)) discoveredLinks = extractLinks(rawText, response.url);
    textContent = /html/i.test(contentType)
      ? rawText.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/\s+/g, ' ').trim()
      : rawText;
  }
  const textSnapshotPath = textContent.trim()
    ? `${snapshotPath}.txt`
    : null;
  if (textSnapshotPath) await writeFile(textSnapshotPath, textContent, 'utf8');
  return {
    requestedUrl: url,
    finalUrl: response.url,
    checkedAt,
    httpStatus: response.status,
    ok: response.ok,
    contentType,
    bytesCaptured: bytes.byteLength,
    truncated,
    sha256: hash,
    snapshotPath: filename,
    documentType: isPdf ? 'pdf' : /json/i.test(contentType) ? 'json' : 'html_or_text',
    legalTextExtracted: textContent.trim().length > 0,
    textSnapshotPath: textSnapshotPath ? textSnapshotPath.split('/').pop() : null,
    extractedTextSha256: textContent.trim() ? createHash('sha256').update(textContent, 'utf8').digest('hex') : null,
    pdfTextExtraction,
    textLength: textContent.length,
    textContent,
    links: discoveredLinks,
    depth,
  };
}

await mkdir(outputDir, { recursive: true });

const results = await Promise.all(weeklyRefreshPlan().map(async (source) => {
  const queue = [{ url: source.url, depth: 0, label: 'registered_official_source' }];
  const visited = new Set();
  const documents = [];
  const failures = [];
  while (queue.length && documents.length < MAX_PAGES_PER_SOURCE) {
    const item = queue.shift();
    if (visited.has(item.url)) continue;
    visited.add(item.url);
    try {
      const doc = await captureDocument(item.url, source, item.depth, documents.length + 1);
      const { links, textContent, ...metadata } = doc;
      documents.push({ ...metadata, linkLabel: item.label, discoveredLinks: links.map(({ url, label }) => ({ url, label })) });
      if (doc.ok && item.depth < MAX_DEPTH && !doc.truncated) {
        for (const link of links) {
          if (!visited.has(link.url) && queue.length + documents.length < MAX_PAGES_PER_SOURCE * 2) {
            queue.push({ url: link.url, depth: item.depth + 1, label: link.label });
          }
        }
      }
    } catch (error) {
      failures.push({
        requestedUrl: item.url,
        depth: item.depth,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const completeHtml = documents.filter((doc) => doc.legalTextExtracted && !doc.truncated && doc.ok);
  const legalCandidates = documents.filter((doc) => /legal|bases|condiciones|terminos|términos|pdf/i.test(doc.linkLabel + ' ' + doc.finalUrl));
  return {
    ...source,
    checkedAt: new Date().toISOString(),
    pagesVisited: visited.size,
    documents,
    failures,
    legalCandidates: legalCandidates.map(({ finalUrl, requestedUrl, contentType, snapshotPath, sha256 }) => ({
      finalUrl, requestedUrl, contentType, snapshotPath, sha256,
    })),
    extractedTextDocuments: completeHtml.length,
    reviewStatus: 'pending_structured_legal_review',
    activationPolicy: 'blocked_until_complete_legal_verified',
  };
}));

const report = {
  schemaVersion: 2,
  generatedAt: new Date().toISOString(),
  cadence: 'weekly',
  crawlPolicy: { maxDepth: MAX_DEPTH, maxPagesPerSource: MAX_PAGES_PER_SOURCE, maxBytesPerDocument: MAX_BYTES_PER_DOCUMENT },
  activationPolicy: 'No promotion is calculator-eligible from a source snapshot alone.',
  sourceCount: OFFICIAL_PROMOTION_SOURCES.length,
  results,
};
await writeFile(`${outputDir}/weekly-source-report.json`, JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify({
  generatedAt: report.generatedAt,
  sourceCount: report.sourceCount,
  pagesCaptured: results.reduce((sum, item) => sum + item.documents.length, 0),
  pdfsCaptured: results.reduce((sum, item) => sum + item.documents.filter((doc) => doc.documentType === 'pdf').length, 0),
  failures: results.reduce((sum, item) => sum + item.failures.length, 0),
  pendingLegalReview: results.length,
}, null, 2));
if (results.every((item) => item.documents.length === 0)) process.exitCode = 1;
