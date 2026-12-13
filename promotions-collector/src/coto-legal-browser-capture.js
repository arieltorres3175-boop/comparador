import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = 'https://www.coto.com.ar';
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output');
const normalizeText = value => String(value || '').replace(/\s+/g, ' ').trim();

async function inspectTermsPage(page) {
  await page.waitForTimeout(5000);
  return page.locator('.atg_store_company_content').first().evaluate(element => ({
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
}

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    viewport: { width: 1365, height: 900 },
  });
  // Establish a normal first-party session before opening the legal route.
  const warmup = {};
  for (const route of ['/', '/legales/']) {
    try {
      const response = await context.request.get(BASE_URL + route, { timeout: 30000 });
      warmup[route] = { status: response.status(), finalUrl: response.url(), bytes: (await response.body()).length };
    } catch (error) {
      warmup[route] = { error: String(error).slice(0, 300) };
    }
  }
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(60000);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error).slice(0, 500)));
  const mainResponse = await page.goto(BASE_URL + '/legales/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);

  let frame = page.frames().find(item => item.url().includes('/terminos-descuentos'));
  let capture = frame ? await inspectTermsPage(frame) : null;
  let captureMethod = frame ? 'official_hidden_iframe' : null;
  let frameUrls = page.frames().map(item => item.url());

  if (!capture || normalizeText(capture.text).length <= 1000 || !capture.cards?.length) {
    const directPage = await context.newPage();
    const directResponse = await directPage.goto(BASE_URL + '/terminos-descuentos', { waitUntil: 'domcontentloaded', referer: BASE_URL + '/legales/' }).catch(() => null);
    const directCapture = await inspectTermsPage(directPage);
    frameUrls = [...frameUrls, directPage.url()];
    if (directCapture && normalizeText(directCapture.text).length > normalizeText(capture?.text).length) {
      capture = directCapture;
      captureMethod = 'direct_official_terms_page';
    }
    var directHttpStatus = directResponse?.status() ?? null;
    var directTitle = await directPage.title().catch(() => '');
    var directBodyText = normalizeText(await directPage.locator('body').innerText().catch(() => ''));
    var directHtml = await directPage.content().catch(() => '');
    await directPage.close();
  }

  const text = normalizeText(capture?.text || '');
  const cards = capture?.cards || [];
  const status = text.length > 1000 && cards.length > 0 ? 'captured' : 'incomplete';
  const result = {
    retailer: 'Coto',
    sourceUrl: BASE_URL + '/legales/',
    capturedAt: new Date().toISOString(),
    mainNavigationHttpStatus: mainResponse?.status() ?? null,
    directTermsHttpStatus: directHttpStatus ?? null,
    directTermsTitle: directTitle ?? '',
    directTermsBodySample: directBodyText?.slice(0, 1500) ?? '',
    directTermsHtmlBytes: Buffer.byteLength(directHtml || ''),
    frameUrls,
    pageErrors,
    warmup,
    captureMethod,
    status,
    textLength: text.length,
    legalCardCount: cards.length,
    text,
    html: capture?.html || '',
    cards,
    mainPageHtmlBytes: Buffer.byteLength(await page.content()),
    method: 'Official public Coto legal page and same-origin terms iframe; direct official terms page used as fallback. No proxy, CAPTCHA bypass or access-control evasion.',
  };
  await mkdir(OUTPUT_DIR, { recursive: true });
  await writeFile(path.join(OUTPUT_DIR, 'coto-legal-browser.json'), JSON.stringify(result, null, 2));
  await page.screenshot({ path: path.join(OUTPUT_DIR, 'coto-legal-page.png'), fullPage: true }).catch(() => {});
  console.log(JSON.stringify({
    status: result.status,
    mainNavigationHttpStatus: result.mainNavigationHttpStatus,
    directTermsHttpStatus: result.directTermsHttpStatus,
    directTermsTitle: result.directTermsTitle,
    directTermsHtmlBytes: result.directTermsHtmlBytes,
    frameUrls: result.frameUrls,
    pageErrors: result.pageErrors,
    warmup: result.warmup,
    captureMethod,
    textLength: result.textLength,
    legalCardCount: result.legalCardCount,
  }, null, 2));
  if (status !== 'captured') process.exitCode = 1;
} finally {
  await browser.close();
}
