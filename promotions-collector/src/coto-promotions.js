import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { interpretCotoLegalText } from './promotion-interpreter.js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SOURCE_URL = process.env.COTO_PROMOTIONS_URL || 'https://www.coto.com.ar/legales/';
const FALLBACK_URLS = [SOURCE_URL, 'https://www.coto.com.ar/legales/index.html'];
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output');
const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const CHANNELS = ['Online', 'Sucursales'];

export function normalizeText(value = '') {
  return String(value).replace(/\s+/g, ' ').trim();
}

function normalizeLegalText(value = '') {
  return String(value).replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function isCompleteCotoLegalText(value = '') {
  const text = normalizeLegalText(value);
  return /LEGALES COTO/i.test(text) &&
    /T[eé]rminos y Condiciones de Descuentos/i.test(text) &&
    /(?:DESCUENTOS? V[AÁ]LIDOS? EN LA REP[ÚU]BLICA ARGENTINA|OFERTAS V[AÁ]LIDAS? EN LA REP[ÚU]BLICA ARGENTINA)/i.test(text) &&
    /\b\d{1,3}\s*%/.test(text) && text.length >= 500;
}

export function extractLegalReferences(links = []) {
  return links.filter(link => /legal|bases|condiciones|terminos|términos|promocion|promoción/i.test(link.text + ' ' + link.href))
    .map(link => ({ label: normalizeText(link.text), url: link.href }))
    .filter((item, index, all) => item.url && all.findIndex(other => other.url === item.url) === index);
}

export function parseCotoFallbackText({ text = '', httpStatus = 0, retrievalUrl = null, officialUrl = SOURCE_URL }) {
  const normalized = normalizeLegalText(text);
  const blocked = /no pudimos completar tu solicitud|error al obtener el menu|access denied|request blocked|captcha|ups!?/i.test(normalized);
  const hasRetailerLegalContent = isCompleteCotoLegalText(normalized);
  if (httpStatus < 200 || httpStatus >= 300 || normalized.length < 250 || blocked || !hasRetailerLegalContent) {
    return {
      captureStatus: 'failed', documents: [], interpretedCandidates: [],
      legalReferences: [], failure: 'fallback_page_unavailable_or_not_useful',
    };
  }
  const sha256 = createHash('sha256').update(normalized).digest('hex');
  const document = {
    requestedUrl: officialUrl, finalUrl: officialUrl, retrieval: 'jina-reader',
    retrievalUrl, httpStatus, title: 'Coto - legales y promociones', text: normalized,
    sha256, contentType: 'text/markdown', captureQuality: 'captured_text',
    quality: { status: 'captured', reason: null },
  };
  const legalReferences = [...normalized.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)]
    .map((match) => ({ label: normalizeText(match[1]), url: match[2] }))
    .filter((item) => /legal|bases|condiciones|termin|promoc/i.test(item.label + ' ' + item.url));
  const interpretedCandidates = interpretCotoLegalText(normalized, {
    retailer: 'Coto', sourceId: 'coto-retailer-legal', sourceUrl: officialUrl,
    observedAt: new Date().toISOString(), evidencePart: 'jina_reader',
  }).map((candidate) => ({
    ...candidate,
    evidence: {
      requestedUrl: officialUrl, finalUrl: officialUrl, sha256,
      httpStatus, captureQuality: 'captured_text', evidencePart: 'jina_reader',
    },
  }));
  return {
    captureStatus: 'partial', documents: [document],
    interpretedCandidates, legalReferences, failure: null,
  };
}

async function captureCotoFallback() {
  const attempts = [];
  for (const officialUrl of FALLBACK_URLS) {
    for (const scheme of ['https://']) {
      const readerUrl = 'https://r.jina.ai/' + scheme + officialUrl.replace(/^https?:\/\//, '');
      try {
        const response = await fetch(readerUrl, {
          headers: { Accept: 'text/plain', 'X-Respond-With': 'markdown', 'X-Timeout': '90', 'X-No-Cache': 'true' },
          signal: AbortSignal.timeout(30_000),
        });
        const text = await response.text();
        attempts.push({ officialUrl, retrievalUrl: readerUrl, httpStatus: response.status, textLength: text.length });
        const parsed = parseCotoFallbackText({ text, httpStatus: response.status, retrievalUrl: readerUrl, officialUrl });
        if (parsed.documents.length) return { ...parsed, attempts };
      } catch (error) {
        attempts.push({ officialUrl, retrievalUrl: readerUrl, httpStatus: 0, error: String(error).slice(0, 300) });
      }
    }
  }
  return {
    captureStatus: 'failed', documents: [], interpretedCandidates: [], legalReferences: [],
    failure: 'all_official_coto_reader_fallbacks_unavailable_or_unverified', attempts,
  };
}

async function readView(page) {
  await page.waitForTimeout(1200);
  return page.evaluate(() => {
    const visible = element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const links = [...document.querySelectorAll('a[href]')].map(a => ({
      href: a.href, text: (a.innerText || a.getAttribute('aria-label') || '').trim()
    }));
    const cards = [...document.querySelectorAll('article, [class*="card"], [class*="promo"], [class*="benefit"], [class*="descuento"]')]
      .filter(visible).map(el => (el.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim())
      .filter(text => text.length >= 25)
      .filter((text, i, all) => !all.some((other, j) => j !== i && other.length > text.length && other.includes(text)));
    const hiddenLegal = [...document.querySelectorAll('[id*="legal" i], [class*="legal" i], [id*="promo" i], [class*="promo" i], details, [aria-hidden="true"]')]
      .map(el => (el.innerText || el.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim())
      .filter(text => text.length > 100 && /mercado\s*pago|beneficio\s+v[aá]lido|promoci[oó]n\s+v[aá]lida/i.test(text));
    return {
      title: document.title || '',
      pageText: [...new Set([(document.body?.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim(), ...hiddenLegal])]
        .filter(Boolean).join(' '),
      cards: [...new Set(cards)].slice(0, 300),
      links,
      canonical: document.querySelector('link[rel="canonical"]')?.href || null
    };
  });
}

async function clickLabel(page, label) {
  const pattern = CHANNELS.includes(label)
    ? new RegExp('^' + label + '$', 'i')
    : new RegExp('^' + label + '(?:\\s|$)', 'i');
  const candidates = page.getByText(pattern);
  const count = Math.min(await candidates.count(), 30);
  for (let i = 0; i < count; i++) {
    const item = candidates.nth(i);
    if (await item.isVisible().catch(() => false)) {
      await item.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(700);
      return true;
    }
  }
  return false;
}

export async function collectCotoPromotions() {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'es-AR' });
  const page = await context.newPage();
  const navigationErrors = [];
  let directResult = null;
  try {
    const response = await page.goto(SOURCE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(15000);
    const snapshot = await readView(page);
    directResult = {
      retailer: 'Coto', sourceUrl: SOURCE_URL, observedAt: new Date().toISOString(),
      day: 'all_legal_terms', channel: 'all_channels', ...snapshot,
      httpStatus: response?.status() ?? 0,
      legalReferences: extractLegalReferences(snapshot.links),
      containsMercadoPago: /mercado\s*pago/i.test(snapshot.pageText),
      status: (response?.status() ?? 0) >= 200 && (response?.status() ?? 0) < 300 && isCompleteCotoLegalText(snapshot.pageText)
        ? 'captured_candidate' : 'insufficient_content',
      calculatorEligible: false
    };
  } catch (error) {
    navigationErrors.push(String(error).slice(0, 1000));
  } finally {
    await context.close();
    await browser.close();
  }
  const directCaptured = directResult?.status === 'captured_candidate';
  const fallback = directCaptured ? {
    captureStatus: 'not_needed', documents: [], interpretedCandidates: [], legalReferences: [], failure: null, attempts: [],
  } : await captureCotoFallback();
  const directHash = directCaptured ? createHash('sha256').update(directResult.pageText).digest('hex') : null;
  const directDocument = directCaptured ? {
    requestedUrl: SOURCE_URL, finalUrl: SOURCE_URL, url: SOURCE_URL,
    httpStatus: directResult.httpStatus, title: directResult.title, text: directResult.pageText,
    sha256: directHash, contentType: 'text/html', captureQuality: 'captured_text',
    quality: { status: 'captured', reason: null },
  } : null;
  const directCandidates = directCaptured ? interpretCotoLegalText(directResult.pageText, {
    retailer: 'Coto', sourceId: 'coto-retailer-legal', sourceUrl: SOURCE_URL,
    observedAt: new Date().toISOString(), evidencePart: 'retailer_legal_page',
  }).map(candidate => ({ ...candidate, evidence: {
    requestedUrl: SOURCE_URL, finalUrl: SOURCE_URL, sha256: directHash,
    httpStatus: directResult.httpStatus, captureQuality: 'captured_text', evidencePart: 'retailer_legal_page',
  } })) : [];
  const documents = fallback.documents.length ? fallback.documents : (directDocument ? [directDocument] : []);
  const interpretedCandidates = fallback.interpretedCandidates.length ? fallback.interpretedCandidates : directCandidates;
  const legalReferences = [...new Map([
    ...(directResult?.legalReferences ?? []), ...fallback.legalReferences
  ].map(item => [item.url, item])).values()];
  const report = {
    retailer: 'Coto', sourceUrl: SOURCE_URL, capturedAt: new Date().toISOString(),
    expectedViews: 1, selectedViews: directResult ? 1 : 0, capturedViews: directCaptured ? 1 : 0,
    promotionCandidates: interpretedCandidates.length,
    legalReferences, calculatorEligible: false,
    captureStatus: directCaptured ? 'crawl_completed_discovered_scope' : documents.length ? 'partial' : 'failed',
    documents,
    interpretedCandidates,
    failures: [...navigationErrors.map(error => ({ error })), ...(fallback.failure ? [{ error: fallback.failure, attempts: fallback.attempts ?? [] }] : [])],
    fallbackCaptureStatus: fallback.captureStatus,
    fallbackAttempts: fallback.attempts ?? [],
    results: directResult ? [directResult] : [],
    navigationErrors
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions.json'), JSON.stringify(report, null, 2));
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions-result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    capturedViews: report.capturedViews, expectedViews: report.expectedViews,
    promotionCandidates: report.promotionCandidates, legalReferences: report.legalReferences.length,
    navigationErrors: report.navigationErrors.length, fallbackCaptureStatus: report.fallbackCaptureStatus
  }, null, 2));
  if (!directResult && navigationErrors.length) process.exitCode = 1;
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  collectCotoPromotions().catch(error => { console.error(error); process.exitCode = 1; });
}
