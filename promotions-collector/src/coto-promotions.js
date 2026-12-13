import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SOURCE_URL = process.env.COTO_PROMOTIONS_URL || 'https://www.coto.com.ar/descuentos';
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

function parseISODate(value, fieldName) {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(value || '')) {
    throw new Error(`${fieldName} debe tener formato AAAA-MM-DD`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error(`${fieldName} no es una fecha válida: ${value}`);
  }
  return date;
}

export function buildDateSchedule(from, to) {
  const start = parseISODate(from, 'COTO_DATE_FROM');
  const end = parseISODate(to, 'COTO_DATE_TO');
  if (end < start) throw new Error('COTO_DATE_TO no puede ser anterior a COTO_DATE_FROM');

  const days = [];
  for (let timestamp = start.getTime(); timestamp <= end.getTime(); timestamp += 86400000) {
    const date = new Date(timestamp);
    const weekdayIndex = (date.getUTCDay() + 6) % 7;
    days.push({
      selectedDate: date.toISOString().slice(0, 10),
      day: DAYS[weekdayIndex]
    });
    if (days.length > 31) throw new Error('El rango de Coto no puede superar 31 días por ejecución');
  }
  return days;
}

async function readView(page, day, channel, selectedDate = null) {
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
  return {
    retailer: 'Coto', sourceUrl: SOURCE_URL, observedAt: new Date().toISOString(),
    selectedDate, day, channel, ...view, legalReferences,
    containsMercadoPago, status: view.pageText.length > 250 ? 'captured_candidate' : 'insufficient_content',
    calculatorEligible: false
  };
}

async function clickLabel(page, label) {
  const pattern = CHANNELS.includes(label)
    ? new RegExp('^' + label + '$', 'i')
    : new RegExp('^' + label + '(?:\\\\s|$)', 'i');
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
  const from = process.env.COTO_DATE_FROM || new Date().toISOString().slice(0, 10);
  const to = process.env.COTO_DATE_TO || from;
  const schedule = buildDateSchedule(from, to);
  await mkdir(OUTPUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ locale: 'es-AR' });
  const results = [];
  const navigationErrors = [];
  try {
    const response = await page.goto(SOURCE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);
    results.push({ ...(await readView(page, 'sin_seleccionar', 'sin_seleccionar')), httpStatus: response?.status() ?? 0 });
    for (const entry of schedule) {
      const daySelected = await clickLabel(page, entry.day);
      for (const channel of CHANNELS) {
        const channelSelected = await clickLabel(page, channel);
        const snapshot = await readView(page, entry.day, channel, entry.selectedDate);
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
    retailer: 'Coto', sourceUrl: SOURCE_URL, capturedAt: new Date().toISOString(),
    dateFrom: from, dateTo: to, dateSchedule: schedule,
    expectedViews: schedule.length * CHANNELS.length,
    capturedViews: results.filter(item => item.navigation?.daySelected && item.navigation?.channelSelected).length,
    promotionCandidates: results.filter(item => item.containsMercadoPago || item.cards?.length).length,
    legalReferences: [...new Map(results.flatMap(item => item.legalReferences || []).map(item => [item.url, item])).values()],
    calculatorEligible: false, results, navigationErrors
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    dateFrom: report.dateFrom, dateTo: report.dateTo, scheduledDates: report.dateSchedule.length,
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
