import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = 'https://www.coto.com.ar';
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output');

function normalizeText(value = '') {
  return String(value).replace(/\s+/g, ' ').trim();
}

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    viewport: { width: 1365, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(60000);
  const navigation = await page.goto(BASE_URL + '/legales/', { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  const iframeHandle = await page.waitForSelector('iframe[src*="terminos-descuentos"]', { state: 'attached', timeout: 30000 });
  const iframe = await iframeHandle.evaluateHandle(element => element.contentWindow);
  let frame = page.frames().find(item => item.url().includes('/terminos-descuentos'));
  if (!frame) {
    await page.waitForTimeout(5000);
    frame = page.frames().find(item => item.url().includes('/terminos-descuentos'));
  }
  if (!frame) throw new Error('La página oficial no creó el iframe público de términos y condiciones.');

  let container = null;
  let lastFrameUrl = frame.url();
  for (let attempt = 0; attempt < 18; attempt++) {
    lastFrameUrl = frame.url();
    container = await frame.locator('.atg_store_company_content').first().evaluate(element => ({
      html: element.innerHTML,
      text: element.innerText,
      cards: Array.from(element.querySelectorAll('.legal-card')).map((card, index) => ({
        index: index + 1,
        id: card.id || null,
        title: card.querySelector('.legal-header')?.innerText?.trim() || '',
        text: card.innerText || '',
        html: card.outerHTML,
      })),
    })).catch(() => null);
    if (container && normalizeText(container.text).length > 1000 && container.cards.length > 0) break;
    await page.waitForTimeout(2500);
  }

  const text = normalizeText(container?.text || '');
  const cards = container?.cards || [];
  const status = text.length > 1000 && cards.length > 0 ? 'captured' : 'incomplete';
  const result = {
    retailer: 'Coto',
    sourceUrl: BASE_URL + '/legales/',
    iframeUrl: lastFrameUrl,
    capturedAt: new Date().toISOString(),
    navigationHttpStatus: navigation?.status() ?? null,
    status,
    textLength: text.length,
    legalCardCount: cards.length,
    text,
    html: container?.html || '',
    cards,
    method: 'Official public /legales/ page iframe; extracted .atg_store_company_content and .legal-card elements with standard browser navigation.',
  };
  await mkdir(OUTPUT_DIR, { recursive: true });
  await writeFile(path.join(OUTPUT_DIR, 'coto-legal-browser.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({
    status: result.status,
    navigationHttpStatus: result.navigationHttpStatus,
    iframeUrl: result.iframeUrl,
    textLength: result.textLength,
    legalCardCount: result.legalCardCount,
  }, null, 2));
  if (status !== 'captured') process.exitCode = 1;
} finally {
  await browser.close();
}
