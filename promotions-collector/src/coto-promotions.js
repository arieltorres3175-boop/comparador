import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const URL = process.env.COTO_PROMOTIONS_URL || 'https://www.coto.com.ar/descuentos';
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output');
const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const CHANNELS = ['Online', 'Sucursales'];

export function normalizeText(value = '') {
  return String(value).replace(/\\s+/g, ' ').trim();
}

export function extractLegalReferences(links = []) {
  return links.filter(link => /legal|bases|condiciones|terminos|términos|promocion|promoción/i.test(link.text + ' ' + link.href))
    .map(link => ({ label: normalizeText(link.text), url: link.href }))
    .filter((item, index, all) => item.url && all.findIndex(other => other.url === item.url) === index);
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
      .filter(visible).map(el => (el.innerText || '').replace(/\\s+/g, ' ').trim())
      .filter(text => text.length >= 25).filter((text, i, all) => !all.some((other, j) => j !== i && other.length > text.length && other.includes(text)));
    return {
      title: document.title || '',
      pageText: (document.body?.innerText || '').replace(/\\s+/g, ' ').trim(),
      cards: [...new Set(cards)].slice(0, 300),
      links,
      canonical: document.querySelector('link[rel="canonical"]')?.href || null
    };
  });
  const legalReferences = extractLegalReferences(view.links);
  const containsMercadoPago = /mercado\\s*pago/i.test(view.pageText);
  const contentOk = view.pageText.length > 250;
  return {
    retailer: 'Coto', sourceUrl: URL, observedAt: new Date().toISOString(),
    day, channel, ...view, legalReferences,
    containsMercadoPago, status: contentOk ? 'captured_candidate' : 'insufficient_content',
    calculatorEligible: false
  };
}

async function clickLabel(page, label) {
  const pattern = label === 'Online' || label === 'Sucursales' ? new RegExp('^' + label + '
  const count = Math.min(await candidates.count(), 20);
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
  const page = await browser.newPage({ locale: 'es-AR' });
  const results = [];
  const navigationErrors = [];
  try {
    const response = await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);
    const initial = await readView(page, 'sin_seleccionar', 'sin_seleccionar');
    results.push({ ...initial, httpStatus: response?.status() ?? 0 });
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
    await browser.close();
  }
  const report = {
    retailer: 'Coto', sourceUrl: URL, capturedAt: new Date().toISOString(),
    expectedViews: DAYS.length * CHANNELS.length,
    capturedViews: results.filter(item => item.navigation?.daySelected && item.navigation?.channelSelected).length,
    promotionCandidates: results.filter(item => item.containsMercadoPago || item.cards?.length).length,
    legalReferences: [...new Map(results.flatMap(item => item.legalReferences || []).map(item => [item.url, item])).values()],
    calculatorEligible: false,
    results, navigationErrors
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions.json'), JSON.stringify(report, null, 2));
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
, 'i') : new RegExp('^' + label + '(?:\\\\s|$)', 'i');\n  const candidates = page.getByText(pattern);
  const count = Math.min(await candidates.count(), 20);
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
  const page = await browser.newPage({ locale: 'es-AR' });
  const results = [];
  const navigationErrors = [];
  try {
    const response = await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);
    const initial = await readView(page, 'sin_seleccionar', 'sin_seleccionar');
    results.push({ ...initial, httpStatus: response?.status() ?? 0 });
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
    await browser.close();
  }
  const report = {
    retailer: 'Coto', sourceUrl: URL, capturedAt: new Date().toISOString(),
    expectedViews: DAYS.length * CHANNELS.length,
    capturedViews: results.filter(item => item.navigation?.daySelected && item.navigation?.channelSelected).length,
    promotionCandidates: results.filter(item => item.containsMercadoPago || item.cards?.length).length,
    legalReferences: [...new Map(results.flatMap(item => item.legalReferences || []).map(item => [item.url, item])).values()],
    calculatorEligible: false,
    results, navigationErrors
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions.json'), JSON.stringify(report, null, 2));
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
