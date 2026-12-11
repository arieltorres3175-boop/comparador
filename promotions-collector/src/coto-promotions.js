import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { interpretCotoLegalText } from './promotion-interpreter.js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SOURCE_URL = process.env.COTO_PROMOTIONS_URL || 'https://www.coto.com.ar/descuentos';
const LEGAL_TERMS_URL = 'https://www.coto.com.ar/terminos-descuentos';
const FALLBACK_URLS = [LEGAL_TERMS_URL, 'https://www.coto.com.ar/legales/', 'https://www.coto.com.ar/legales/index.html'];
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
  const hasTermsHeading = /T[eé]rminos y Condiciones de Descuentos/i.test(text);
  const hasLegalIdentity = /LEGALES COTO|COTO C\.I\.C\.S\.A\.|coto\.com\.ar/i.test(text);
  const hasDatedOffer = /(?:DESCUENTOS? V[AÁ]LIDOS? EN LA REP[ÚU]BLICA ARGENTINA|OFERTAS V[AÁ]LIDAS? EN LA REP[ÚU]BLICA ARGENTINA)/i.test(text);
  const hasActualTerms = /\b\d{1,3}\s*%|\b\d{1,2}\s+cuotas?\b/i.test(text);
  const blocked = /cargando promociones|no pudimos completar tu solicitud|access denied|request blocked|captcha|ups!?/i.test(text);
  return hasTermsHeading && hasLegalIdentity && hasDatedOffer && hasActualTerms && !blocked && text.length >= 500;
}

export function extractLegalReferences(links = []) {
  return links.filter(link => /legal|bases|condiciones|terminos|términos|promocion|promoción/i.test(link.text + ' ' + link.href))
    .map(link => ({ label: normalizeText(link.text), url: link.href }))
    .filter((item, index, all) => item.url && all.findIndex(other => other.url === item.url) === index);
}

export function parseCotoFallbackText({ text = '', httpStatus = 0, retrievalUrl = null, officialUrl = LEGAL_TERMS_URL }) {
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
  const results = [];
  try {
    const response = await page.goto(SOURCE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(12000);
    const initial = await readView(page);
    if ((response?.status() ?? 0) < 200 || (response?.status() ?? 0) >= 400) {
      navigationErrors.push('coto_discounts_page_http_' + (response?.status() ?? 0));
    } else if (!/coto/i.test(initial.title) && !/descuentos/i.test(initial.pageText)) {
      navigationErrors.push('coto_discounts_page_identity_not_verified');
    } else {
      // The live Coto discounts carousel is a separate route from /legales/.
      // Capture each weekday and each purchase channel independently; do not
      // mistake the legal index for the promotional calendar.
      for (const day of DAYS) {
        const daySelected = await clickLabel(page, day);
        for (const channel of CHANNELS) {
          const channelSelected = await clickLabel(page, channel);
          await page.waitForTimeout(500);
          const snapshot = await readView(page);
          const cardText = snapshot.cards.join('\n\n');
          const usefulCards = snapshot.cards.filter(text =>
            /descuento|reintegro|cuotas?|sin inter[eé]s|mercado\s*pago|banco|tarjeta/i.test(text)
          );
          const links = extractLegalReferences(snapshot.links);
          results.push({
            retailer: 'Coto', sourceUrl: SOURCE_URL,
            observedAt: new Date().toISOString(), day,
            channel, daySelected, channelSelected,
            title: snapshot.title, pageText: snapshot.pageText,
            cards: usefulCards, cardText,
            legalReferences: links,
            containsMercadoPago: /mercado\s*pago/i.test(snapshot.pageText + ' ' + cardText),
            status: usefulCards.length ? 'captured_candidate' : 'insufficient_content',
            calculatorEligible: false,
          });
        }
      }
    }
  } catch (error) {
    navigationErrors.push(String(error).slice(0, 1000));
  } finally {
    await context.close();
    await browser.close();
  }
  const capturedViews = results.filter(result => result.status === 'captured_candidate').length;
  const promotionCandidates = results.reduce((sum, result) => sum + result.cards.length, 0);
  const legalReferences = [...new Map(results.flatMap(result => result.legalReferences)
    .map(item => [item.url, item])).values()];

  // If Coto blocks the interactive discounts page, use the retailer's own
  // published legal index as a separately labelled fallback. This does not
  // pretend that weekday/channel carousel views were captured.
  const fallback = capturedViews === 0 ? await captureCotoFallback() : {
    captureStatus: 'not_needed', documents: [], interpretedCandidates: [], legalReferences: [], attempts: [],
  };
  const report = {
    retailer: 'Coto', sourceUrl: SOURCE_URL, capturedAt: new Date().toISOString(),
    expectedViews: DAYS.length * CHANNELS.length,
    selectedViews: results.filter(result => result.daySelected && result.channelSelected).length,
    capturedViews,
    calendarPromotionCandidates: promotionCandidates,
    fallbackPromotionCandidates: fallback.interpretedCandidates.length,
    promotionCandidates: promotionCandidates + fallback.interpretedCandidates.length,
    legalReferences: [...new Map([...legalReferences, ...fallback.legalReferences].map(item => [item.url, item])).values()],
    calculatorEligible: false,
    calendarCaptureStatus: capturedViews > 0 ? capturedViews === DAYS.length * CHANNELS.length ? 'complete' : 'partial' : 'failed',
    captureStatus: capturedViews > 0 ? capturedViews === DAYS.length * CHANNELS.length ? 'complete' : 'partial' : fallback.documents.length ? 'partial' : 'failed',
    documents: fallback.documents,
    interpretedCandidates: fallback.interpretedCandidates,
    fallbackCaptureStatus: fallback.captureStatus,
    fallbackAttempts: fallback.attempts,
    fallbackLegalReferences: fallback.legalReferences,
    fallbackFailure: fallback.failure ?? null,
    failures: navigationErrors.map(error => ({ error })),
    results, navigationErrors,
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions.json'), JSON.stringify(report, null, 2));
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions-result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    capturedViews: report.capturedViews, expectedViews: report.expectedViews,
    promotionCandidates: report.promotionCandidates, legalReferences: report.legalReferences.length,
    navigationErrors: report.navigationErrors.length, captureStatus: report.captureStatus,
  }, null, 2));
  if (report.captureStatus === 'failed') process.exitCode = 1;
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  collectCotoPromotions().catch(error => { console.error(error); process.exitCode = 1; });
}
