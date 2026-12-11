import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { interpretPromotionText } from './promotion-interpreter.js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SOURCE_URL = process.env.COTO_PROMOTIONS_URL || 'https://www.coto.com.ar/legales/';
const FALLBACK_URLS = [SOURCE_URL, 'https://www.coto.com.ar/legales/index.html', 'https://www.coto.com.ar/terminos-descuentos'];
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output');
const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const CHANNELS = ['Online', 'Sucursales'];

export function normalizeText(value = '') {
  return String(value).replace(/\s+/g, ' ').trim();
}

export function extractLegalReferences(links = []) {
  return links.filter(link => /legal|bases|condiciones|terminos|términos|promocion|promoción/i.test(link.text + ' ' + link.href))
    .map(link => ({ label: normalizeText(link.text), url: link.href }))
    .filter((item, index, all) => item.url && all.findIndex(other => other.url === item.url) === index);
}

export function parseCotoFallbackText({ text = '', httpStatus = 0, retrievalUrl = null, officialUrl = SOURCE_URL }) {
  const normalized = normalizeText(text);
  const blocked = /no pudimos completar tu solicitud|error al obtener el menu|access denied|request blocked|captcha|ups!?/i.test(normalized);
  const hasRetailerLegalContent = /coto/i.test(normalized) && /(?:promoci[oó]n|descuento|beneficio|t[eé]rminos)/i.test(normalized);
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
  const interpretedCandidates = interpretPromotionText(normalized, {
    retailer: 'Coto', sourceId: 'coto-promotions', sourceUrl: officialUrl,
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
    for (const scheme of ['https://', 'http://']) {
      const readerUrl = `https://r.jina.ai/${scheme}${officialUrl.replace(/^https?:\\/\\//, '')}`;
      try {
        const response = await fetch(readerUrl, {
          headers: { Accept: 'text/plain', 'X-Respond-With': 'markdown', 'X-Timeout': '90', 'X-No-Cache': 'true' },
          signal: AbortSignal.timeout(100_000),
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

async function readView(page, day, channel) {
  await page.waitForTimeout(1200);
  const view = await page.evaluate(() => {
    const visible = element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const links = [...document.querySelectorAll('a[href]')].filter(visible).map(a => ({
      href: a.href, text: (a.innerText || a.getAttribute('aria-label') || '').trim()
    }));
    const cards = [...document.querySelectorAll('article, [class*="card"], [class*="promo"], [class*="benefit"], [class*="descuento"]')]
      .filter(visible).map(el => (el.innerText || '').replace(/\s+/g, ' ').trim())
      .filter(text => text.length >= 25).filter((text, i, all) => !all.some((other, j) => j !== i && other.length > text.length && other.includes(text)));
    return {
      title: document.title || '',
      pageText: (document.body?.innerText || '').replace(/\s+/g, ' ').trim(),
      cards: [...new Set(cards)].slice(0, 300),
      links,
      canonical: document.querySelector('link[rel="canonical"]')?.href || null
    };
  });
  const legalReferences = extractLegalReferences(view.links);
  const containsMercadoPago = /mercado\s*pago/i.test(view.pageText);
  return {
    retailer: 'Coto', sourceUrl: SOURCE_URL, observedAt: new Date().toISOString(),
    day, channel, ...view, legalReferences,
    containsMercadoPago, status: view.pageText.length > 250 ? 'captured_candidate' : 'insufficient_content',
    calculatorEligible: false
  };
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
  const results = [];
  const navigationErrors = [];
  try {
    const response = await page.goto(SOURCE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);
    results.push({ ...(await readView(page, 'sin_seleccionar', 'sin_seleccionar')), httpStatus: response?.status() ?? 0 });
    for (const day of DAYS) {
      const daySelected = await clickLabel(page, day);
      for (const channel of CHANNELS) {
        const channelSelected = await clickLabel(page, channel);
        const snapshot = await readView(page, day, channel);
        results.push({
          ...snapshot,
          navigation: { daySelected, channelSelected },
          status: snapshot.status === 'captured_candidate' && daySelected && channelSelected
            ? 'captured_candidate' : 'partial_candidate'
        });
      }
    }
  } catch (error) {
    navigationErrors.push(String(error).slice(0, 1000));
  } finally {
    await context.close();
    await browser.close();
  }
  const selectedViews = results.filter(item => item.navigation?.daySelected && item.navigation?.channelSelected).length;
  const directCapturedViews = results.filter(item => item.navigation?.daySelected && item.navigation?.channelSelected && item.status === 'captured_candidate').length;
  const fallback = directCapturedViews === 0 ? await captureCotoFallback() : {
    captureStatus: 'not_needed', documents: [], interpretedCandidates: [], legalReferences: [], failure: null,
  };
  const report = {
    retailer: 'Coto', sourceUrl: SOURCE_URL, capturedAt: new Date().toISOString(),
    expectedViews: DAYS.length * CHANNELS.length,
    selectedViews,
    capturedViews: directCapturedViews,
    promotionCandidates: results.filter(item => item.containsMercadoPago || item.cards?.length).length + fallback.interpretedCandidates.length,
    legalReferences: [...new Map([...results.flatMap(item => item.legalReferences || []), ...fallback.legalReferences].map(item => [item.url, item])).values()],
    calculatorEligible: false,
    captureStatus: directCapturedViews === DAYS.length * CHANNELS.length
      ? 'crawl_completed_discovered_scope'
      : directCapturedViews > 0 || fallback.documents.length > 0 ? 'partial' : 'failed',
    documents: fallback.documents,
    interpretedCandidates: fallback.interpretedCandidates,
    failures: [...navigationErrors.map(error => ({ error })), ...(fallback.failure ? [{ error: fallback.failure, attempts: fallback.attempts ?? [] }] : [])],
    fallbackAttempts: fallback.attempts ?? [],
    fallbackCaptureStatus: fallback.captureStatus,
    results, navigationErrors
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions.json'), JSON.stringify(report, null, 2));
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions-result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    capturedViews: report.capturedViews, expectedViews: report.expectedViews,
    promotionCandidates: report.promotionCandidates, legalReferences: report.legalReferences.length,
    navigationErrors: report.navigationErrors.length
  }, null, 2));
  if (!results.length || navigationErrors.length) process.exitCode = 1;
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  collectCotoPromotions().catch(error => { console.error(error); process.exitCode = 1; });
}
