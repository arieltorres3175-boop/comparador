import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SOURCE_URL = process.env.COTO_PROMOTIONS_URL || 'https://www.coto.com.ar/';
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output');
const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const CHANNELS = ['Online', 'Sucursales'];
const MAX_CAROUSEL_STEPS = 35;

export function normalizeText(value = '') {
  return String(value).replace(/\s+/g, ' ').trim();
}

export function extractLegalReferences(links = []) {
  const found = links.filter(link => /legal|bases|condiciones|terminos|términos|promocion|promoción|consulte aquí/i.test(link.text + ' ' + link.href))
    .map(link => ({ label: normalizeText(link.text), url: link.href }))
    .filter(item => item.url);
  return found.filter((item, index, all) => all.findIndex(other => other.url === item.url) === index);
}

function parseISODate(value, fieldName) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) throw new Error(fieldName + ' debe tener formato AAAA-MM-DD');
  const date = new Date(value + 'T00:00:00.000Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error(fieldName + ' no es una fecha válida: ' + value);
  return date;
}

export function buildDateSchedule(from, to) {
  const start = parseISODate(from, 'COTO_DATE_FROM');
  const end = parseISODate(to, 'COTO_DATE_TO');
  if (end < start) throw new Error('COTO_DATE_TO no puede ser anterior a COTO_DATE_FROM');
  const days = [];
  for (let timestamp = start.getTime(); timestamp <= end.getTime(); timestamp += 86400000) {
    const date = new Date(timestamp);
    days.push({ selectedDate: date.toISOString().slice(0, 10), day: DAYS[(date.getUTCDay() + 6) % 7] });
    if (days.length > 7) throw new Error('Coto muestra una ventana semanal: cada ejecución debe cubrir como máximo siete días');
  }
  return days;
}

async function clickLabel(page, label) {
  const accentTolerantLabel = label.replace(/á/g, '[aá]').replace(/é/g, '[eé]').replace(/í/g, '[ií]').replace(/ó/g, '[oó]').replace(/ú/g, '[uú]');
  const pattern = CHANNELS.includes(label)
    ? new RegExp('^' + accentTolerantLabel + '$', 'i')
    : new RegExp('^' + accentTolerantLabel + '(?:\\s|$)', 'i');
  const candidates = page.getByText(pattern);
  const count = Math.min(await candidates.count(), 30);
  for (let i = 0; i < count; i++) {
    const item = candidates.nth(i);
    if (await item.isVisible().catch(() => false)) {
      await item.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(900);
      return true;
    }
  }
  return false;
}
async function collectVisibleCards(page) {
  return page.evaluate(() => {
    const visible = el => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();
    const legalPattern = /para más información|condiciones o limitaciones|consulte aquí|ver legal|bases y condiciones/i;
    const anchors = [...document.querySelectorAll('a[href]')].filter(a => visible(a) && legalPattern.test(normalize(a.innerText || a.getAttribute('aria-label'))));
    const cards = anchors.map((anchor, index) => {
      let card = anchor;
      for (let depth = 0; depth < 9 && card.parentElement; depth++) {
        const candidate = card.parentElement;
        const text = normalize(candidate.innerText);
        const images = [...candidate.querySelectorAll('img')].filter(visible);
        if (images.length && text.length > 35) card = candidate;
        if (images.length && text.length > 80 && candidate.getBoundingClientRect().height > 180) break;
      }
      const image = [...card.querySelectorAll('img')].find(visible);
      return {
        cardIndex: index + 1,
        text: normalize(card.innerText),
        imageUrl: image ? (image.currentSrc || image.src || image.getAttribute('data-src') || null) : null,
        imageAlt: image ? (image.alt || '') : '',
        legalLabel: normalize(anchor.innerText || anchor.getAttribute('aria-label') || 'Consultar legales'),
        legalUrl: anchor.href || null
      };
    }).filter(card => card.text.length > 25);
    const scrollables = [...document.querySelectorAll('body *')].filter(el => {
      const style = getComputedStyle(el);
      return visible(el) && /(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 30;
    });
    return {
      title: document.title || '',
      pageText: normalize(document.body?.innerText),
      cards,
      scrollables: scrollables.map((el, index) => ({ index, scrollLeft: el.scrollLeft, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth })),
      canonical: document.querySelector('link[rel="canonical"]')?.href || null
    };
  });
}

async function captureCarousel(page) {
  const byKey = new Map();
  const scrollStates = [];
  for (let step = 0; step < MAX_CAROUSEL_STEPS; step++) {
    const view = await collectVisibleCards(page);
    for (const card of view.cards) {
      const key = [card.legalUrl, card.imageUrl, card.text].join('|');
      if (!byKey.has(key)) byKey.set(key, card);
    }
    const moved = await page.evaluate(() => {
      const visible = el => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      };
      const containers = [...document.querySelectorAll('body *')].filter(el => {
        const style = getComputedStyle(el);
        return visible(el) && /(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 30;
      });
      let changed = false;
      for (const el of containers) {
        const before = el.scrollLeft;
        el.scrollLeft = Math.min(el.scrollWidth, before + Math.max(240, Math.floor(el.clientWidth * 0.8)));
        if (el.scrollLeft > before) changed = true;
      }
      return changed;
    });
    scrollStates.push({ step, cardsSeen: byKey.size, moved });
    if (!moved) break;
    await page.waitForTimeout(350);
  }
  const finalView = await collectVisibleCards(page);
  for (const card of finalView.cards) {
    const key = [card.legalUrl, card.imageUrl, card.text].join('|');
    if (!byKey.has(key)) byKey.set(key, card);
  }
  return { cards: [...byKey.values()], scrollStates, pageText: finalView.pageText, title: finalView.title, canonical: finalView.canonical };
}

async function captureLegalDocuments(context, cards) {
  const cache = new Map();
  for (const card of cards) {
    if (!card.legalUrl || cache.has(card.legalUrl)) continue;
    const legalPage = await context.newPage();
    try {
      const response = await legalPage.goto(card.legalUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await legalPage.waitForTimeout(500);
      const legal = await legalPage.evaluate(() => ({
        title: document.title || '',
        text: (document.body?.innerText || '').replace(/\s+/g, ' ').trim(),
        canonical: document.querySelector('link[rel="canonical"]')?.href || location.href
      }));
      cache.set(card.legalUrl, {
        url: card.legalUrl,
        httpStatus: response?.status() ?? 0,
        ...legal,
        capturedAt: new Date().toISOString(),
        status: legal.text.length > 100 ? 'captured_candidate' : 'insufficient_content'
      });
    } catch (error) {
      cache.set(card.legalUrl, { url: card.legalUrl, status: 'navigation_error', error: String(error).slice(0, 500) });
    } finally {
      await legalPage.close();
    }
  }
  return cards.map(card => ({ ...card, legal: card.legalUrl ? cache.get(card.legalUrl) || null : null }));
}

export async function collectCotoPromotions() {
  const argentinaToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
  const from = process.env.COTO_DATE_FROM || argentinaToday;
  const defaultEnd = new Date(from + 'T00:00:00.000Z');
  defaultEnd.setUTCDate(defaultEnd.getUTCDate() + 6);
  const to = process.env.COTO_DATE_TO || defaultEnd.toISOString().slice(0, 10);
  const schedule = buildDateSchedule(from, to);
  await mkdir(OUTPUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'es-AR' });
  const page = await context.newPage();
  const results = [];
  const navigationErrors = [];
  try {
    const response = await page.goto(SOURCE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);
    const initial = await collectVisibleCards(page);
    if (initial.pageText.length < 250 || /no pudimos completar tu solicitud|intentá nuevamente/i.test(initial.pageText)) {
      throw new Error('Coto devolvió una pantalla de error o contenido insuficiente; HTTP ' + (response?.status() ?? 0));
    }
    for (const entry of schedule) {
      const daySelected = await clickLabel(page, entry.day);
      for (const channel of CHANNELS) {
        const channelSelected = await clickLabel(page, channel);
        const carousel = await captureCarousel(page);
        const legalCards = await captureLegalDocuments(context, carousel.cards);
        const legalReferences = extractLegalReferences(legalCards.filter(card => card.legalUrl).map(card => ({ text: card.legalLabel, href: card.legalUrl })));
        const goodCards = legalCards.filter(card => card.text.length > 25 && card.imageUrl);
        const snapshot = {
          retailer: 'Coto', sourceUrl: SOURCE_URL, observedAt: new Date().toISOString(),
          selectedDate: entry.selectedDate, day: entry.day, channel,
          title: carousel.title, pageText: carousel.pageText,
          cards: legalCards, cardCount: legalCards.length, cardsWithImage: goodCards.length,
          legalReferences, containsMercadoPago: /mercado\s*pago/i.test(carousel.pageText),
          navigation: { daySelected, channelSelected },
          scrollStates: carousel.scrollStates,
          status: daySelected && channelSelected && goodCards.length > 0 ? 'captured_candidate' : 'partial_candidate',
          calculatorEligible: false
        };
        results.push(snapshot);
      }
    }
  } catch (error) {
    navigationErrors.push(String(error).slice(0, 1000));
  } finally {
    await browser.close();
  }
  const expectedViews = schedule.length * CHANNELS.length;
  const capturedViews = results.filter(item => item.navigation?.daySelected && item.navigation?.channelSelected && item.cardsWithImage > 0).length;
  const promotionCandidates = results.reduce((sum, item) => sum + (item.cardCount || 0), 0);
  const legalDocumentsCaptured = results.reduce((sum, item) => sum + (item.cards || []).filter(card => card.legal?.status === 'captured_candidate').length, 0);
  const report = {
    retailer: 'Coto', sourceUrl: SOURCE_URL, capturedAt: new Date().toISOString(),
    dateFrom: from, dateTo: to, dateSchedule: schedule,
    expectedViews, capturedViews, promotionCandidates, legalDocumentsCaptured,
    cardsWithImage: results.reduce((sum, item) => sum + (item.cardsWithImage || 0), 0),
    legalReferences: [...new Map(results.flatMap(item => item.legalReferences || []).map(item => [item.url, item])).values()],
    calculatorEligible: false, results, navigationErrors
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    dateFrom: report.dateFrom, dateTo: report.dateTo, scheduledDates: report.dateSchedule.length,
    capturedViews, expectedViews, promotionCandidates, cardsWithImage: report.cardsWithImage,
    legalDocumentsCaptured, navigationErrors: navigationErrors.length
  }, null, 2));
  if (navigationErrors.length || capturedViews !== expectedViews || promotionCandidates === 0 ||
      report.cardsWithImage !== promotionCandidates || legalDocumentsCaptured === 0) {
    process.exitCode = 1;
  }
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  collectCotoPromotions().catch(error => { console.error(error); process.exitCode = 1; });
}
, 'i')
    : new RegExp('^' + accentTolerantLabel + '(?:\\s|$)', 'i');
  const candidates = page.getByText(pattern);
  const count = Math.min(await candidates.count(), 30);
  for (let i = 0; i < count; i++) {
    const item = candidates.nth(i);
    if (await item.isVisible().catch(() => false)) {
      await item.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(900);
      return true;
    }
  }
  return false;
}

async function collectVisibleCards(page) {
  return page.evaluate(() => {
    const visible = el => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();
    const legalPattern = /para más información|condiciones o limitaciones|consulte aquí|ver legal|bases y condiciones/i;
    const anchors = [...document.querySelectorAll('a[href]')].filter(a => visible(a) && legalPattern.test(normalize(a.innerText || a.getAttribute('aria-label'))));
    const cards = anchors.map((anchor, index) => {
      let card = anchor;
      for (let depth = 0; depth < 9 && card.parentElement; depth++) {
        const candidate = card.parentElement;
        const text = normalize(candidate.innerText);
        const images = [...candidate.querySelectorAll('img')].filter(visible);
        if (images.length && text.length > 35) card = candidate;
        if (images.length && text.length > 80 && candidate.getBoundingClientRect().height > 180) break;
      }
      const image = [...card.querySelectorAll('img')].find(visible);
      return {
        cardIndex: index + 1,
        text: normalize(card.innerText),
        imageUrl: image ? (image.currentSrc || image.src || image.getAttribute('data-src') || null) : null,
        imageAlt: image ? (image.alt || '') : '',
        legalLabel: normalize(anchor.innerText || anchor.getAttribute('aria-label') || 'Consultar legales'),
        legalUrl: anchor.href || null
      };
    }).filter(card => card.text.length > 25);
    const scrollables = [...document.querySelectorAll('body *')].filter(el => {
      const style = getComputedStyle(el);
      return visible(el) && /(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 30;
    });
    return {
      title: document.title || '',
      pageText: normalize(document.body?.innerText),
      cards,
      scrollables: scrollables.map((el, index) => ({ index, scrollLeft: el.scrollLeft, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth })),
      canonical: document.querySelector('link[rel="canonical"]')?.href || null
    };
  });
}

async function captureCarousel(page) {
  const byKey = new Map();
  const scrollStates = [];
  for (let step = 0; step < MAX_CAROUSEL_STEPS; step++) {
    const view = await collectVisibleCards(page);
    for (const card of view.cards) {
      const key = [card.legalUrl, card.imageUrl, card.text].join('|');
      if (!byKey.has(key)) byKey.set(key, card);
    }
    const moved = await page.evaluate(() => {
      const visible = el => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      };
      const containers = [...document.querySelectorAll('body *')].filter(el => {
        const style = getComputedStyle(el);
        return visible(el) && /(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 30;
      });
      let changed = false;
      for (const el of containers) {
        const before = el.scrollLeft;
        el.scrollLeft = Math.min(el.scrollWidth, before + Math.max(240, Math.floor(el.clientWidth * 0.8)));
        if (el.scrollLeft > before) changed = true;
      }
      return changed;
    });
    scrollStates.push({ step, cardsSeen: byKey.size, moved });
    if (!moved) break;
    await page.waitForTimeout(350);
  }
  const finalView = await collectVisibleCards(page);
  for (const card of finalView.cards) {
    const key = [card.legalUrl, card.imageUrl, card.text].join('|');
    if (!byKey.has(key)) byKey.set(key, card);
  }
  return { cards: [...byKey.values()], scrollStates, pageText: finalView.pageText, title: finalView.title, canonical: finalView.canonical };
}

async function captureLegalDocuments(context, cards) {
  const cache = new Map();
  for (const card of cards) {
    if (!card.legalUrl || cache.has(card.legalUrl)) continue;
    const legalPage = await context.newPage();
    try {
      const response = await legalPage.goto(card.legalUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await legalPage.waitForTimeout(500);
      const legal = await legalPage.evaluate(() => ({
        title: document.title || '',
        text: (document.body?.innerText || '').replace(/\s+/g, ' ').trim(),
        canonical: document.querySelector('link[rel="canonical"]')?.href || location.href
      }));
      cache.set(card.legalUrl, {
        url: card.legalUrl,
        httpStatus: response?.status() ?? 0,
        ...legal,
        capturedAt: new Date().toISOString(),
        status: legal.text.length > 100 ? 'captured_candidate' : 'insufficient_content'
      });
    } catch (error) {
      cache.set(card.legalUrl, { url: card.legalUrl, status: 'navigation_error', error: String(error).slice(0, 500) });
    } finally {
      await legalPage.close();
    }
  }
  return cards.map(card => ({ ...card, legal: card.legalUrl ? cache.get(card.legalUrl) || null : null }));
}

export async function collectCotoPromotions() {
  const argentinaToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
  const from = process.env.COTO_DATE_FROM || argentinaToday;
  const defaultEnd = new Date(from + 'T00:00:00.000Z');
  defaultEnd.setUTCDate(defaultEnd.getUTCDate() + 6);
  const to = process.env.COTO_DATE_TO || defaultEnd.toISOString().slice(0, 10);
  const schedule = buildDateSchedule(from, to);
  await mkdir(OUTPUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'es-AR' });
  const page = await context.newPage();
  const results = [];
  const navigationErrors = [];
  try {
    const response = await page.goto(SOURCE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);
    const initial = await collectVisibleCards(page);
    if (initial.pageText.length < 250 || /no pudimos completar tu solicitud|intentá nuevamente/i.test(initial.pageText)) {
      throw new Error('Coto devolvió una pantalla de error o contenido insuficiente; HTTP ' + (response?.status() ?? 0));
    }
    for (const entry of schedule) {
      const daySelected = await clickLabel(page, entry.day);
      for (const channel of CHANNELS) {
        const channelSelected = await clickLabel(page, channel);
        const carousel = await captureCarousel(page);
        const legalCards = await captureLegalDocuments(context, carousel.cards);
        const legalReferences = extractLegalReferences(legalCards.filter(card => card.legalUrl).map(card => ({ text: card.legalLabel, href: card.legalUrl })));
        const goodCards = legalCards.filter(card => card.text.length > 25 && card.imageUrl);
        const snapshot = {
          retailer: 'Coto', sourceUrl: SOURCE_URL, observedAt: new Date().toISOString(),
          selectedDate: entry.selectedDate, day: entry.day, channel,
          title: carousel.title, pageText: carousel.pageText,
          cards: legalCards, cardCount: legalCards.length, cardsWithImage: goodCards.length,
          legalReferences, containsMercadoPago: /mercado\s*pago/i.test(carousel.pageText),
          navigation: { daySelected, channelSelected },
          scrollStates: carousel.scrollStates,
          status: daySelected && channelSelected && goodCards.length > 0 ? 'captured_candidate' : 'partial_candidate',
          calculatorEligible: false
        };
        results.push(snapshot);
      }
    }
  } catch (error) {
    navigationErrors.push(String(error).slice(0, 1000));
  } finally {
    await browser.close();
  }
  const expectedViews = schedule.length * CHANNELS.length;
  const capturedViews = results.filter(item => item.navigation?.daySelected && item.navigation?.channelSelected && item.cardsWithImage > 0).length;
  const promotionCandidates = results.reduce((sum, item) => sum + (item.cardCount || 0), 0);
  const legalDocumentsCaptured = results.reduce((sum, item) => sum + (item.cards || []).filter(card => card.legal?.status === 'captured_candidate').length, 0);
  const report = {
    retailer: 'Coto', sourceUrl: SOURCE_URL, capturedAt: new Date().toISOString(),
    dateFrom: from, dateTo: to, dateSchedule: schedule,
    expectedViews, capturedViews, promotionCandidates, legalDocumentsCaptured,
    cardsWithImage: results.reduce((sum, item) => sum + (item.cardsWithImage || 0), 0),
    legalReferences: [...new Map(results.flatMap(item => item.legalReferences || []).map(item => [item.url, item])).values()],
    calculatorEligible: false, results, navigationErrors
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    dateFrom: report.dateFrom, dateTo: report.dateTo, scheduledDates: report.dateSchedule.length,
    capturedViews, expectedViews, promotionCandidates, cardsWithImage: report.cardsWithImage,
    legalDocumentsCaptured, navigationErrors: navigationErrors.length
  }, null, 2));
  if (navigationErrors.length || capturedViews !== expectedViews || promotionCandidates === 0 ||
      report.cardsWithImage !== promotionCandidates || legalDocumentsCaptured === 0) {
    process.exitCode = 1;
  }
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  collectCotoPromotions().catch(error => { console.error(error); process.exitCode = 1; });
}
