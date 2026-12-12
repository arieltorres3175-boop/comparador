import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

export const COTO_NETWORK_TARGETS = [
  'https://www.coto.com.ar/descuentos',
  'https://www.coto.com.ar/hoy/',
  'https://www.coto.com.ar/categoria/ofertas-todas-las-ofertas/_/N-c7ha3p',
];

const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output');
const MAX_BODY_BYTES = 1_500_000;

export function isCotoJsonResponse({ url = '', resourceType = '', contentType = '' } = {}) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  const isCotoHost = host === 'coto.com.ar' || host.endsWith('.coto.com.ar');
  return isCotoHost && (resourceType === 'fetch' || resourceType === 'xhr' ||
    /(?:application|text)\/(?:[^;]+\+)?json/i.test(contentType));
}

export function classifyCotoApiPayload({ status = 0, contentType = '', body = '' } = {}) {
  if (status < 200 || status >= 300) return 'http_error';
  if (!/json/i.test(contentType)) return 'not_json';
  try {
    const parsed = JSON.parse(body);
    if (parsed === null || typeof parsed !== 'object') return 'json_non_object';
    return Array.isArray(parsed) ? 'json_array' : 'json_object';
  } catch {
    return 'invalid_json';
  }
}

export function summarizeCotoApiPayload({ url, method, resourceType, status, contentType, body }) {
  const classification = classifyCotoApiPayload({ status, contentType, body });
  let jsonKeys = [];
  let topLevelArrayLength = null;
  if (classification === 'json_object' || classification === 'json_array') {
    const parsed = JSON.parse(body);
    jsonKeys = Array.isArray(parsed) ? [] : Object.keys(parsed).slice(0, 80);
    topLevelArrayLength = Array.isArray(parsed) ? parsed.length : null;
  }
  return {
    url, method, resourceType, status, contentType,
    bodyBytes: Buffer.byteLength(body || ''),
    sha256: createHash('sha256').update(body || '').digest('hex'),
    classification, jsonKeys, topLevelArrayLength,
  };
}

export async function collectCotoNetworkJson() {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'es-AR' });
  const records = [];
  const failures = [];
  const pageResults = [];
  const pendingReads = new Set();
  try {
    for (const target of COTO_NETWORK_TARGETS) {
      const page = await context.newPage();
      page.on('response', response => {
        const readTask = (async () => {
          try {
            const request = response.request();
            const headers = response.headers();
            const contentType = headers['content-type'] || '';
            const url = response.url();
            if (!isCotoJsonResponse({ url, resourceType: request.resourceType(), contentType })) return;
            const record = {
              requestedUrl: url,
              method: request.method(),
              resourceType: request.resourceType(),
              status: response.status(),
              contentType,
              body: null,
              bodyReadError: null,
            };
            try {
              const body = await response.body();
              if (body.byteLength <= MAX_BODY_BYTES) {
                const text = body.toString('utf8');
                record.body = text;
                record.summary = summarizeCotoApiPayload({ ...record, body: text });
              } else {
                record.bodyReadError = 'response_body_over_limit';
                record.bodyBytes = body.byteLength;
              }
            } catch (error) {
              record.bodyReadError = String(error).slice(0, 300);
            }
            records.push(record);
          } catch (error) {
            failures.push({ target, error: String(error).slice(0, 300) });
          }
        })();
        pendingReads.add(readTask);
        readTask.finally(() => pendingReads.delete(readTask));
      });
      try {
        const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForTimeout(10000);
        pageResults.push({
          target,
          status: response?.status() ?? 0,
          finalUrl: page.url(),
          title: await page.title().catch(() => ''),
          pageText: (await page.locator('body').innerText().catch(() => '')).slice(0, 1200),
        });
      } catch (error) {
        failures.push({ target, error: String(error).slice(0, 500) });
      }
    }
    // Wait for every observed response body read; do not rely on an arbitrary delay.
    await Promise.allSettled([...pendingReads]);
  } finally {
    await context.close();
    await browser.close();
  }
  const report = {
    retailer: 'Coto',
    capturedAt: new Date().toISOString(),
    method: 'official_site_browser_fetch_xhr_json_observation',
    targetCount: COTO_NETWORK_TARGETS.length,
    pageResults,
    apiResponseCount: records.length,
    apiResponses: records,
    failures,
    calculatorEligible: false,
    note: 'Diagnostic evidence only. No authentication tokens, cookies, or request headers are persisted.',
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-network-json-diagnostics.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    targetCount: report.targetCount,
    pageResults: report.pageResults.map(({ target, status, finalUrl, title }) => ({ target, status, finalUrl, title })),
    apiResponseCount: report.apiResponseCount,
    apiResponses: records.map(({ requestedUrl, status, resourceType, summary, bodyReadError }) => ({
      requestedUrl, status, resourceType, summary, bodyReadError,
    })),
    failures,
    calculatorEligible: false,
  }, null, 2));
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  collectCotoNetworkJson().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
